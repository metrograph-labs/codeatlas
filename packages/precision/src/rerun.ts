/**
 * The precision check of the coverage (CA26 of `docs/ROADMAP.md`). The check puts a probe at the start of the body of
 * each function of a sample, in a clone. Then it runs the tests of the package again. A probe that runs is a hit.
 *
 * The probe is one call in the source, so the check uses no coverage tool. The coverage report comes from the counters
 * of V8 and a source map. Thus the two are independent.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { SpanKind, SpanStatusCode, metrics, trace } from "@opentelemetry/api";
import { runCommand } from "@procedures/shell/command";
import { random } from "@mark1russell7/rigor-generators";
import ts from "typescript";
import { checkOf, PRECISION_VERSION, SAMPLE_SIZE, type CheckInput, type CodeIndexFile, type IndexFunction, type PrecisionReport } from "./check.ts";
import { isFunctionNode, nameOf, type FunctionNode } from "./declarations.ts";

/** The packages that the check of the coverage draws. The tests of each one run again. */
export const RERUN_PACKAGES: number = 12;

/** The time limit of the tests of one package. */
export const RERUN_TIMEOUT_MS: number = 600_000;

/** The metric that counts the functions of the check, by the outcome of the run of their package. */
export const RERUN_FUNCTIONS_METRIC: string = "codeatlas.coverage_rerun.functions";

const SCOPE = "@codeatlas/precision";
const PROBE = "__atlasProbe";
const CHECKED = /\.[cm]?[jt]sx?$/;

/** One function to probe: its place, and the number that its probe reports. */
export interface ProbedFunction {
  readonly id: number;
  /** The name of the function without the names of the declarations that hold it. */
  readonly simple?: string | undefined;
  readonly line: number;
  readonly endLine: number;
}

/** A source text with its probes, and the functions that have one. */
export interface ProbedSource {
  readonly text: string;
  readonly found: ReadonlySet<number>;
}

/** The function node of `wanted`: the only one with its lines, or the only one of them with its name. */
function nodeOf(file: ts.SourceFile, nodes: readonly FunctionNode[], wanted: ProbedFunction): FunctionNode | undefined {
  const lineAt = (position: number): number => file.getLineAndCharacterOfPosition(position).line + 1;
  const near = nodes.filter((node) => lineAt(node.end) === wanted.endLine && Math.abs(lineAt(node.getStart(file)) - wanted.line) <= 1);
  const pool = near.length > 1 ? near.filter((node) => nameOf(node) === wanted.simple) : near;
  return pool.length === 1 ? pool[0] : undefined;
}

/**
 * This function puts a probe at the start of the body of each function of `wanted`. The probes add no line. Two
 * functions with the same lines and the same name are ambiguous, so they get no probe.
 */
export function probeSource(text: string, path: string, wanted: readonly ProbedFunction[]): ProbedSource {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const nodes: FunctionNode[] = [];
  const visit = (node: ts.Node): void => {
    if (isFunctionNode(node) && node.body !== undefined) nodes.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  const found = new Set<number>();
  const edits: { readonly at: number; readonly order: number; readonly text: string }[] = [];
  for (const one of wanted) {
    const body = nodeOf(file, nodes, one)?.body;
    if (body === undefined) continue;
    const call = `globalThis.${PROBE}?.(${one.id})`;
    found.add(one.id);
    if (ts.isBlock(body)) edits.push({ at: body.getStart(file) + 1, order: edits.length, text: `${call};` });
    else edits.push({ at: body.getStart(file), order: edits.length, text: `(${call}, ` }, { at: body.end, order: edits.length, text: ")" });
  }
  // From the end of the file to its start, so each place stays correct. An end goes before a start at the same place
  let out = text;
  for (const edit of edits.toSorted((a, b) => b.at - a.at || b.order - a.order)) out = `${out.slice(0, edit.at)}${edit.text}${out.slice(edit.at)}`;
  return { text: out, found };
}

/** The module that each process of the tests loads first. It writes each probe one time, with `t` for a test worker. */
const preload = (log: string): string =>
  [
    'import { appendFileSync } from "node:fs";',
    "const append = appendFileSync;",
    "const seen = new Set();",
    `globalThis.${PROBE} = (id) => {`,
    '  const line = `${globalThis.__vitest_worker__ === undefined ? "p" : "t"}${id}\\n`;',
    "  if (seen.has(line)) return;",
    "  seen.add(line);",
    `  append(${JSON.stringify(log)}, line);`,
    "};",
    "",
  ].join("\n");

/** One package of a clone, with its functions of the sample. */
export interface RerunPackage {
  readonly repo: string;
  /** The folder of the package, from the root of the repository. The root gives the empty text. */
  readonly dir: string;
  readonly functions: readonly IndexFunction[];
}

/** The hits of one run of the tests: the functions that a test worker reached, and those that only a child process reached. */
export interface RerunHits extends TestRun {
  readonly found: ReadonlySet<number>;
  readonly worker: ReadonlySet<number>;
  readonly child: ReadonlySet<number>;
}

/** This function starts `pnpm` with `args` in the folder `cwd`, and waits for its end. */
export type RunTests = (cwd: string, args: readonly string[], env: Readonly<Record<string, string>>) => Promise<void>;

const runPnpm: RunTests = async (cwd, args, env) => {
  await runCommand("pnpm", { args: [...args], cwd, env: { ...env }, timeout: RERUN_TIMEOUT_MS });
};

const testArgs = (report: string): string[] => ["exec", "vitest", "run", "--coverage.enabled=false", "--maxWorkers=1", "--reporter=json", `--outputFile=${report}`];

/** The largest part of the tests that can fail in a run that counts. */
export const FAILED_TESTS: number = 0.02;

/** The parts of the JSON report of Vitest that the check reads. */
interface VitestReport {
  readonly numTotalTests: number;
  readonly numFailedTests: number;
  readonly testResults: readonly { readonly name: string; readonly status: string; readonly assertionResults: readonly { readonly fullName: string; readonly status: string }[] }[];
}

/** The end of one run of the tests. */
export interface TestRun {
  /** True when each test file started, and at most `FAILED_TESTS` of the tests failed. */
  readonly ok: boolean;
  /** The tests that failed, and the test files that did not start. */
  readonly failed: readonly string[];
}

/**
 * This function reads the JSON report of Vitest. A probe makes the source longer, so a test of the size or the text of
 * the source fails, and the run still counts. A test file that does not start can hide hits, so the run does not count.
 */
export function testRunOf(text: string | undefined): TestRun {
  if (text === undefined) return { ok: false, failed: ["The tests gave no report."] };
  const report = JSON.parse(text) as VitestReport;
  const unread = report.testResults.filter((file) => file.status === "failed" && file.assertionResults.length === 0).map((file) => file.name);
  const failed = report.testResults.flatMap((file) => file.assertionResults.filter((one) => one.status === "failed").map((one) => one.fullName));
  return { ok: report.numTotalTests > 0 && unread.length === 0 && report.numFailedTests <= report.numTotalTests * FAILED_TESTS, failed: [...unread, ...failed] };
}

/** This function writes the probes of `functions` into the clone, and gives the texts to put back and the probed functions. */
function writeProbes(root: string, functions: readonly IndexFunction[]): { readonly originals: ReadonlyMap<string, string>; readonly found: ReadonlySet<number> } {
  const originals = new Map<string, string>();
  const found = new Set<number>();
  for (const [path, group] of Map.groupBy(functions.keys(), (id) => functions[id]?.path ?? "")) {
    const target = join(root, path);
    if (!existsSync(target)) continue;
    const text = readFileSync(target, "utf8");
    const wanted = [...group].map((id): ProbedFunction => ({ id, simple: functions[id]?.simple, line: functions[id]?.line ?? 0, endLine: functions[id]?.endLine ?? 0 }));
    const probed = probeSource(text, path, wanted);
    originals.set(target, text);
    writeFileSync(target, probed.text);
    for (const id of probed.found) found.add(id);
  }
  return { originals, found };
}

/** This function reads the log of the probes. A function that a test worker reached is not in `child`. */
function hitsOf(log: string): { readonly worker: ReadonlySet<number>; readonly child: ReadonlySet<number> } {
  const lines = existsSync(log) ? readFileSync(log, "utf8").split("\n") : [];
  const idsOf = (mark: string): number[] => lines.filter((line) => line.startsWith(mark)).map((line) => Number(line.slice(1)));
  const worker = new Set(idsOf("t"));
  return { worker, child: new Set(idsOf("p").filter((id) => !worker.has(id))) };
}

/**
 * This function runs the tests of one package with a probe in each function of the sample. It puts the sources back
 * after the run. A run is not `ok` when a test file did not start or when many tests failed: `testRunOf` decides.
 */
export async function rerunPackage(reposDir: string, one: RerunPackage, run: RunTests = runPnpm): Promise<RerunHits> {
  const root = join(reposDir, one.repo);
  const counter = metrics.getMeter(SCOPE).createCounter(RERUN_FUNCTIONS_METRIC, { unit: "{function}", description: "The functions of the check of the coverage." });
  return await trace.getTracer(SCOPE).startActiveSpan("coverage rerun", { kind: SpanKind.INTERNAL, attributes: { "codeatlas.repo": one.repo, "codeatlas.package": one.dir } }, async (span) => {
    const folder = mkdtempSync(join(tmpdir(), "coverage-rerun-"));
    const log = join(folder, "hits.txt");
    let originals: ReadonlyMap<string, string> = new Map();
    const report = join(folder, "tests.json");
    let ok = false;
    try {
      const probed = writeProbes(root, one.functions);
      originals = probed.originals;
      writeFileSync(join(folder, "probe.mjs"), preload(log));
      const options = [process.env["NODE_OPTIONS"], `--import=${pathToFileURL(join(folder, "probe.mjs")).href}`].filter((text) => text !== undefined && text !== "").join(" ");
      await run(join(root, one.dir), testArgs(report), { NODE_OPTIONS: options });
      const end = testRunOf(existsSync(report) ? readFileSync(report, "utf8") : undefined);
      ok = end.ok;
      return { ...end, found: probed.found, ...hitsOf(log) };
    } finally {
      for (const [path, text] of originals) writeFileSync(path, text);
      rmSync(folder, { recursive: true, force: true });
      counter.add(one.functions.length, { "codeatlas.coverage_rerun.outcome": ok ? "ok" : "failed" });
      if (!ok) span.setStatus({ code: SpanStatusCode.ERROR, message: "The tests of the package did not pass." });
      span.end();
    }
  });
}

/** The folder of the nearest package of a file whose test script starts Vitest, or undefined. */
function packageOf(root: string, path: string): string | undefined {
  for (let dir = dirname(path); ; dir = dirname(dir)) {
    const manifest = join(root, dir, "package.json");
    if (existsSync(manifest)) {
      const { scripts } = JSON.parse(readFileSync(manifest, "utf8")) as { readonly scripts?: { readonly test?: string } };
      return /\bvitest\b/.test(scripts?.test ?? "") ? (dir === "." ? "" : dir) : undefined;
    }
    if (dir === ".") return undefined;
  }
}

/** The inputs of the check of the coverage. */
export interface RerunOptions {
  /** The folder with a clone of each repository, with its packages installed and built. The check changes and restores the sources. */
  readonly reposDir: string;
  readonly seed?: string;
  readonly size?: number;
  readonly packages?: number;
  readonly at: string;
  readonly run?: RunTests;
  /** This function gets one line for each package. */
  readonly log?: (line: string) => void;
}

/** This function draws the packages, and then the functions of these packages that have a coverage value. */
export function rerunSample(index: CodeIndexFile, options: RerunOptions): RerunPackage[] {
  const rng = random(options.seed ?? PRECISION_VERSION).fork("coverage");
  const folders = new Map<string, string | undefined>();
  const keyOf = (f: IndexFunction): string | undefined => {
    const file = `${f.repo}\0${dirname(f.path)}`;
    if (!folders.has(file)) folders.set(file, packageOf(join(options.reposDir, f.repo), f.path));
    const dir = folders.get(file);
    return dir === undefined ? undefined : `${f.repo}\0${dir}`;
  };
  const valued = index.functions.filter((f) => CHECKED.test(f.path) && f.values["coverage"] !== undefined);
  const byPackage = Map.groupBy(valued, keyOf);
  const keys = [...byPackage.keys()].filter((key) => key !== undefined).sort();
  const drawn = rng.fork("packages").sample(keys, Math.min(options.packages ?? RERUN_PACKAGES, keys.length));
  const pool = drawn.flatMap((key) => (byPackage.get(key) ?? []).map((f) => ({ key, f })));
  const sample = rng.fork("functions").sample(pool, Math.min(options.size ?? SAMPLE_SIZE, pool.length));
  return [...Map.groupBy(sample, (one) => one.key)].map(([key, group]) => {
    const [repo = "", dir = ""] = key.split("\0");
    return { repo, dir, functions: group.map((one) => one.f) };
  });
}

/**
 * This function checks the coverage: it compares the value of each function of the sample with the probe of a new run
 * of the tests. A function of a package whose run does not count has no reference value.
 */
export async function checkCoverage(index: CodeIndexFile, options: RerunOptions): Promise<PrecisionReport> {
  const inputs: CheckInput[] = [];
  for (const one of rerunSample(index, options)) {
    const hits = await rerunPackage(options.reposDir, one, options.run);
    options.log?.(`${one.repo}/${one.dir}: ${one.functions.length} functions, ${hits.worker.size} with a hit, ${hits.child.size} with a hit in a child process only, the run ${hits.ok ? "counts" : "does not count"}${hits.failed.length === 0 ? "" : `, ${hits.failed.length} failed: ${hits.failed.slice(0, 3).join(" | ")}`}`);
    for (const [id, f] of one.functions.entries()) {
      const known = hits.ok && hits.found.has(id);
      inputs.push({ place: `${f.repo}:${f.path}:${f.line}`, atlas: f.values["coverage"], reference: known ? Number(hits.worker.has(id)) : undefined });
    }
  }
  const check = checkOf("coverage", "a probe in the source of each function, and a new run of the tests", inputs);
  return { version: PRECISION_VERSION, seed: options.seed ?? PRECISION_VERSION, at: options.at, checks: [check] };
}
