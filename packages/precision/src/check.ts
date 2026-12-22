/**
 * The precision checks of the dimensions (CA20 of `docs/ROADMAP.md`). The check draws a seeded sample of the function
 * index. An independent tool gives the value of each dimension, and the check counts the values that agree.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { random, type Random } from "@mark1russell7/rigor-generators";
import { wilson } from "@mark1russell7/rigor-statistics";
import { declaredCallsOf, type DeclaredFunction } from "./declarations.ts";
import { atlasDrifts, drawnPins, pinDriftReader, type TemplateScan } from "./pins.ts";
import { importsOf, matchFunction, referenceOf, tokenLinesOf, type ReferenceFile, type ReferenceFunction } from "./reference.ts";

/** The version of the checks. A new check or a new reference tool gives a new version. */
export const PRECISION_VERSION: string = "precision/5";

/** A dimension counts when the Wilson lower bound of its agreement is this value or more. */
export const PRECISION_GATE: number = 0.9;

/** The functions and the files that each check draws. */
export const SAMPLE_SIZE: number = 200;

/** One row of the function index of the atlas, as the command `dimensions` writes it. */
export interface IndexFunction {
  readonly repo: string;
  readonly path: string;
  readonly name: string;
  /** The name of the function without the names of the declarations that hold it. */
  readonly simple?: string;
  readonly line: number;
  readonly endLine: number;
  readonly values: Readonly<Record<string, number>>;
}

/** One row of the file index of the atlas. */
export interface IndexModule {
  readonly repo: string;
  readonly path: string;
  readonly values: Readonly<Record<string, number>>;
}

/** One row of the repository index of the atlas. */
export interface IndexRepo {
  readonly repo: string;
  readonly values: Readonly<Record<string, number>>;
}

/** The index of the atlas: the output of the command `dimensions`. */
export interface CodeIndexFile {
  readonly functions: readonly IndexFunction[];
  readonly modules: readonly IndexModule[];
  /** The repositories. An index from before `dimensions/4` has none. */
  readonly repos?: readonly IndexRepo[];
}

/** One value that does not agree. */
export interface Miss {
  readonly place: string;
  readonly atlas: number;
  readonly reference: number;
}

/** The result of the check of one dimension. */
export interface DimensionCheck {
  readonly dimension: string;
  /** The independent tool of the check. */
  readonly method: string;
  readonly agree: number;
  readonly checked: number;
  /** The items of the sample that the tool could not find or read. They are not in `checked`. */
  readonly unmatched: number;
  readonly low: number;
  readonly counts: boolean;
  /** The first values that do not agree, at most 10. */
  readonly misses: readonly Miss[];
}

/** The report of all checks. */
export interface PrecisionReport {
  readonly version: string;
  readonly seed: string;
  readonly at: string;
  readonly checks: readonly DimensionCheck[];
}

/** The place where the atlas and the tool read one value. */
export interface CheckInput {
  readonly place: string;
  readonly atlas: number | undefined;
  readonly reference: number | undefined;
}

/** This function counts the agreement of the inputs of one dimension. An input with no value on a side is unmatched. */
export function checkOf(dimension: string, method: string, inputs: readonly CheckInput[]): DimensionCheck {
  let agree = 0;
  let checked = 0;
  let unmatched = 0;
  const misses: Miss[] = [];
  for (const input of inputs) {
    if (input.atlas === undefined || input.reference === undefined) {
      unmatched++;
      continue;
    }
    checked++;
    if (input.atlas === input.reference) agree++;
    else if (misses.length < 10) misses.push({ place: input.place, atlas: input.atlas, reference: input.reference });
  }
  const low = checked === 0 ? 0 : wilson(agree, checked).low;
  return { dimension, method, agree, checked, unmatched, low, counts: checked > 0 && low >= PRECISION_GATE, misses };
}

/** The function dimensions that one pass of ESLint checks, with the tool and the value of a function. */
const FUNCTION_CHECKS: readonly { readonly dimension: string; readonly method: string; readonly value: (f: ReferenceFunction) => number }[] = [
  { dimension: "length", method: "the lines of the function in the syntax tree of typescript-eslint", value: (f) => f.end - f.start + 1 },
  { dimension: "params", method: "the rule max-params of ESLint", value: (f) => f.params },
  { dimension: "cyclomatic", method: "the rule complexity of ESLint", value: (f) => f.cyclomatic },
  { dimension: "depth", method: "the rule max-depth of ESLint", value: (f) => f.depth },
  { dimension: "cognitive", method: "the rule cognitive-complexity of SonarJS", value: (f) => f.cognitive },
  { dimension: "fan_out", method: "the different callees of the calls in the syntax tree of typescript-eslint", value: (f) => f.fanOut },
];

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

const CHECKED_EXTENSIONS = /\.(?:[cm]?[jt]sx?)$/;

/** This function gives the commits of the window of `days` that ends at `until` and changed `path`, from a log of the path only. */
export function commitsOfPath(root: string, path: string, until: string, days: number): number {
  const since = new Date(Date.parse(until) - days * 86_400_000).toISOString();
  const out = execFileSync("git", ["-C", root, "log", "HEAD", `--since=${since}`, `--until=${until}`, "--no-renames", "--no-merges", "--format=%H", "--", path], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  return out.split("\n").filter((line) => line.trim() !== "").length;
}

/**
 * This function gives the functions whose name another function of the same repository has. Only such a name shows the
 * error of a count by name, so the sample of the fan-in comes from them. A name that no call can write is not in the list.
 */
export function sharedNames(functions: readonly IndexFunction[]): IndexFunction[] {
  const keyOf = (f: IndexFunction): string => `${f.repo}\0${f.simple ?? ""}`;
  const counts = new Map<string, number>();
  for (const f of functions) counts.set(keyOf(f), (counts.get(keyOf(f)) ?? 0) + 1);
  return functions.filter((f) => f.simple !== undefined && IDENTIFIER.test(f.simple) && (counts.get(keyOf(f)) ?? 0) > 1);
}

/** The inputs of the check of the fan-in. The compiler reads each repository of the sample one time. */
function fanInInputs(shared: readonly IndexFunction[], rng: Random, size: number, reposDir: string): CheckInput[] {
  const valued = shared.filter((f) => f.values["fan_in"] !== undefined);
  const byRepo = Map.groupBy(rng.sample(valued, Math.min(size, valued.length)), (f) => f.repo);
  return [...byRepo].flatMap(([repo, functions]) => {
    const wanted = functions.map((f) => ({ path: f.path, simple: f.simple ?? "", line: f.line, endLine: f.endLine }));
    const references = referencesOf(join(reposDir, repo), wanted);
    return functions.map((f, i): CheckInput => ({ place: `${f.repo}:${f.path}:${f.line}`, atlas: f.values["fan_in"], reference: references[i] }));
  });
}

/** The reference values of the functions of one clone. A folder that is not a clone gives no value. */
function referencesOf(root: string, wanted: readonly DeclaredFunction[]): readonly (number | undefined)[] {
  try {
    return declaredCallsOf(root, wanted);
  } catch {
    return [];
  }
}

/** The inputs of the check of the pin drift: the repositories that pin the template, and drawn pins of its history. */
async function pinDriftInputs(index: CodeIndexFile, rng: Random, size: number, reposDir: string, template: TemplateScan): Promise<CheckInput[]> {
  const pinned = (index.repos ?? []).filter((row) => row.values["pin_drift"] !== undefined);
  const reader = pinDriftReader(reposDir, template);
  const live = rng.fork("repos").sample(pinned, Math.min(size, pinned.length)).map((row): CheckInput => ({ place: row.repo, atlas: row.values["pin_drift"], reference: reader.ofRepo(row.repo) }));
  const root = join(reposDir, template.repo);
  const pins = drawnPins(root, template.commit, rng.fork("pins"), size);
  const drifts = await atlasDrifts(root, template, pins);
  return [...live, ...pins.map((pin, i): CheckInput => ({ place: `${pin.target}@${pin.ref.slice(0, 7)}`, atlas: drifts[i], reference: reader.ofUses([pin]) }))];
}

/** The inputs of the checks that do not come from the index. */
export interface CheckOptions {
  /** The folder with a clone of each repository, at the commit of its snapshot. */
  readonly reposDir: string;
  readonly seed: string;
  readonly size?: number;
  readonly at: string;
  /** The end of the churn window of each repository, from the table `churn_run`. */
  readonly churnUntil?: ReadonlyMap<string, { readonly until: string; readonly days: number }>;
  /** The scan of the template in the catalog. With no value, the pin drift has no check. */
  readonly template?: TemplateScan;
}

/** The place of a function in the report. */
const placeOf = (f: IndexFunction): string => `${f.repo}:${f.path}:${f.line}`;

/** The value of a reader for each key. The reader starts one time for a key, and a reader that fails gives no value. */
function readOnce<T>(): (key: string, read: () => T) => T | undefined {
  const values = new Map<string, T | undefined>();
  return (key, read) => {
    if (!values.has(key)) values.set(key, valueOf(read));
    return values.get(key);
  };
}

/** The value of a reader, or no value when it fails: a file that is not in the clone has no reference. */
function valueOf<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** The inputs of the check of the churn: a log of each file of the sample alone, in the window of the scan. */
function churnInputs(sample: readonly IndexFunction[], options: CheckOptions): CheckInput[] {
  const counted = readOnce<number | undefined>();
  return sample.map((f): CheckInput => {
    const window = options.churnUntil?.get(f.repo);
    const reference = window === undefined ? undefined : counted(`${f.repo}/${f.path}`, () => commitsOfPath(join(options.reposDir, f.repo), f.path, window.until, window.days));
    return { place: placeOf(f), atlas: f.values["churn"], reference };
  });
}

/** The inputs of the check of the size: the leaves of the syntax tree of the compiler that start in the lines of the function. */
function tokenInputs(sample: readonly IndexFunction[], reposDir: string): CheckInput[] {
  const lines = readOnce<readonly number[]>();
  return sample.map((f): CheckInput => {
    const starts = lines(`${f.repo}/${f.path}`, () => tokenLinesOf(readFileSync(join(reposDir, f.repo, f.path), "utf8"), f.path));
    return { place: placeOf(f), atlas: f.values["tokens"], reference: starts?.filter((line) => f.line <= line && line <= f.endLine).length };
  });
}

/** The inputs of the check of the module coupling: the imports that the compiler finds in each module of the sample. */
function importInputs(index: CodeIndexFile, rng: Random, size: number, reposDir: string): CheckInput[] {
  const importers = index.modules.filter((m) => CHECKED_EXTENSIONS.test(m.path) && m.values["imports"] !== undefined);
  return rng.sample(importers, Math.min(size, importers.length)).map((m): CheckInput => ({
    place: `${m.repo}:${m.path}`,
    atlas: m.values["imports"],
    reference: valueOf(() => importsOf(readFileSync(join(reposDir, m.repo, m.path), "utf8")).length),
  }));
}

/** This function checks each dimension that has an independent tool, on a seeded sample of the index. */
export async function checkIndex(index: CodeIndexFile, options: CheckOptions): Promise<PrecisionReport> {
  const size = options.size ?? SAMPLE_SIZE;
  const rng = random(options.seed);
  const population = index.functions.filter((f) => CHECKED_EXTENSIONS.test(f.path));
  const sample = rng.fork("functions").sample(population, Math.min(size, population.length));
  const files = readOnce<ReferenceFile>();

  const perDimension = new Map<string, CheckInput[]>(FUNCTION_CHECKS.map((c) => [c.dimension, []]));
  const unsafe: CheckInput[] = [];
  for (const f of sample) {
    const file = files(`${f.repo}/${f.path}`, () => referenceOf(readFileSync(join(options.reposDir, f.repo, f.path), "utf8"), f.path));
    const usable = file?.error === null ? file : undefined;
    const match = usable === undefined ? undefined : matchFunction(usable.functions, f.line, f.endLine);
    for (const c of FUNCTION_CHECKS) perDimension.get(c.dimension)?.push({ place: placeOf(f), atlas: f.values[c.dimension], reference: match === undefined ? undefined : c.value(match) });
    unsafe.push({ place: placeOf(f), atlas: f.values["unsafe_types"], reference: usable?.unsafeLines.filter((line) => f.line <= line && line <= f.endLine).length });
  }
  const checks: DimensionCheck[] = FUNCTION_CHECKS.map((c) => checkOf(c.dimension, c.method, perDimension.get(c.dimension) ?? []));
  checks.push(checkOf("unsafe_types", "the rules no-explicit-any, no-non-null-assertion and ban-ts-comment of typescript-eslint", unsafe));
  checks.push(checkOf("tokens", "the leaves of the syntax tree of the TypeScript compiler, in the lines of the function", tokenInputs(sample, options.reposDir)));
  checks.push(checkOf("churn", "git log of each file alone", churnInputs(sample, options)));
  checks.push(checkOf("fan_in", "the declaration of the callee of each call, from the TypeScript compiler", fanInInputs(sharedNames(population), rng.fork("fan-in"), size, options.reposDir)));
  checks.push(checkOf("imports", "ts.preProcessFile of the TypeScript compiler", importInputs(index, rng.fork("modules"), size, options.reposDir)));
  if (options.template !== undefined) checks.push(checkOf("pin_drift", "git log of each used file of the template alone", await pinDriftInputs(index, rng.fork("pin-drift"), size, options.reposDir, options.template)));
  return { version: PRECISION_VERSION, seed: options.seed, at: options.at, checks };
}

const round = (value: number): string => String(Math.round(value * 1000) / 1000);

/** This function writes the report as Markdown, with the first values that do not agree. */
export function precisionMarkdown(report: PrecisionReport): string {
  const counted = report.checks.filter((c) => c.counts).length;
  const lines = [
    "## Precision of the dimensions",
    "",
    `The checks compare ${report.checks.length} dimensions with an independent tool, on a sample with the seed \`${report.seed}\`. ${counted} pass the gate of ${PRECISION_GATE}.`,
    "",
    "| Dimension | Tool | Agree | Checked | Not found | Wilson lower bound | Counts |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...report.checks.map((c) => `| ${c.dimension} | ${c.method} | ${c.agree} | ${c.checked} | ${c.unmatched} | ${round(c.low)} | ${c.counts ? "yes" : "no"} |`),
    "",
  ];
  for (const c of report.checks.filter((check) => check.misses.length > 0)) {
    lines.push(`### ${c.dimension}: the first values that do not agree`, "", "| Place | Atlas | Tool |", "| --- | --- | --- |");
    for (const m of c.misses) lines.push(`| \`${m.place}\` | ${m.atlas} | ${m.reference} |`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}
