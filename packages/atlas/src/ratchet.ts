/**
 * The ratchet (CA18 of `docs/ROADMAP.md`): a change keeps the functions of a repository at their limits or better.
 *
 * It has four rules. A new function outside the tests is at most at each limit. An earlier function does not go from a
 * limit or below to over it. The total excess of the repository does not rise. With a coverage report of the base, a
 * hotspot does not get more complex (`ratchet-hotspot.ts`).
 *
 * The excess of a function is its value over the limit, or 0. An unchanged file has the same excess before
 * and after, so the changed files alone give the rise of the full total. Thus the ratchet needs no stored baseline.
 *
 * What the ratchet cannot compare does not pass. A function of a file with no read before the change is new. A file with
 * no read after it gives the verdict `no-read`. An exception gives no room to the other functions.
 */
import { diagnostics } from "@mark1russell7/otel-ts/log";
import { SpanStatusCode, metrics, trace } from "@opentelemetry/api";
import { runCommand } from "@procedures/shell/command";
import * as z from "zod";
import { churnLogArgs, churnOfLog, CHURN_DAYS } from "./churn.ts";
import { coverageOfDir } from "./coverage.ts";
import { factsOf, type FunctionFact } from "./facts.ts";
import { ATLAS_SCOPE } from "./gh.ts";
import { commitBefore, defaultBase } from "./ratchet-base.ts";
import { placeOf, RATCHET_DIMENSIONS, type RatchetDimension, type RatchetFunction, type RatchetValues } from "./ratchet-function.ts";
import { hotspotAnnotations, hotspotLines, hotspotReading, type HotspotReading } from "./ratchet-hotspot.ts";
import { countedFunctions, isRatchetSource, RATCHET_MAX_BYTES } from "./ratchet-scope.ts";
import { hasGeneratedHeader, linguistGenerated } from "./scan.ts";

/** The version of the report of the ratchet. New limits or a new rule give a new version. */
export const RATCHET_VERSION: string = "ratchet/4";

const diagnostic = diagnostics(ATLAS_SCOPE);

/** The time limit of one start of git. */
const GIT_TIMEOUT_MS = 120_000;

/** The metric that counts the checks of the ratchet, by their verdict. */
export const RATCHET_CHECKS_METRIC: string = "codeatlas.ratchet.checks";

/** The metric of the duration of a check of the ratchet, in seconds. */
export const RATCHET_DURATION_METRIC: string = "codeatlas.ratchet.duration";

export { RATCHET_DIMENSIONS } from "./ratchet-function.ts";
export type { RatchetDimension, RatchetFunction, RatchetValues } from "./ratchet-function.ts";

/** The limits: the default of the SonarJS rule `cognitive-complexity`, and of the ESLint rules `complexity` and `max-depth`. */
export const RATCHET_LIMITS: RatchetValues = { cognitive: 15, cyclomatic: 20, depth: 4 };

/** A function that the ratchet does not count, with the reason. It comes from `package.json`. */
export interface RatchetAllowance {
  /** The place: `<path>#<qualified name>`. */
  readonly function: string;
  readonly reason: string;
}

/** A function whose excess is higher than before. For a new function, `before` is null. */
export interface RatchetRow {
  readonly path: string;
  readonly name: string;
  readonly line: number;
  readonly dimension: RatchetDimension;
  readonly before: number | null;
  readonly after: number;
  readonly limit: number;
}

/** The comparison of the functions before and after a change. */
export interface RatchetComparison {
  /** The new functions over a limit. Each row breaks the first rule. */
  readonly added: readonly RatchetRow[];
  /** The functions that were there before and have more excess after the change. */
  readonly worse: readonly RatchetRow[];
  /** The change of the total excess. A number over 0 breaks the third rule. */
  readonly rise: RatchetValues;
}

/**
 * This function gives the earlier functions that went over a limit: at the limit or below before, and over it after.
 * Each row breaks the second rule, also when another function got simpler.
 */
export function crossedOf(comparison: RatchetComparison): RatchetRow[] {
  return comparison.worse.filter((row) => row.before !== null && row.before <= row.limit);
}

const excess = (value: number, limit: number): number => Math.max(0, value - limit);

/** The name of a callback or of a function with no name. Two such functions can have the same name and nothing in common. */
const NO_NAME = /<anonymous>|\[\d*\]|\(\)/;

/**
 * This function finds the earlier form of each function of `after`. The same place is the first match. A function that
 * left its place matches by its code, and then by its name when it has a name of its own. A function with no match is new.
 */
export function earlierForms(before: readonly RatchetFunction[], after: readonly RatchetFunction[]): Map<RatchetFunction, RatchetFunction> {
  const left = new Set(before);
  const pairs = new Map<RatchetFunction, RatchetFunction>();
  const keys: readonly ((fn: RatchetFunction) => string | null)[] = [placeOf, (fn) => fn.hash, (fn) => (NO_NAME.test(fn.name) ? null : fn.name)];
  for (const key of keys) {
    const waiting = Map.groupBy(left, key);
    for (const fn of after) {
      const wanted = key(fn);
      if (pairs.has(fn) || wanted === null) continue;
      const match = waiting.get(wanted)?.shift();
      if (match === undefined) continue;
      pairs.set(fn, match);
      left.delete(match);
    }
  }
  return pairs;
}

/** This function compares the functions of the changed files before and after a change. */
export function compareRatchet(before: readonly RatchetFunction[], after: readonly RatchetFunction[], limits: RatchetValues = RATCHET_LIMITS): RatchetComparison {
  const earlier = earlierForms(before, after);
  const added: RatchetRow[] = [];
  const worse: RatchetRow[] = [];
  const rise = { cognitive: 0, cyclomatic: 0, depth: 0 };
  for (const dimension of RATCHET_DIMENSIONS) {
    const limit = limits[dimension];
    for (const fn of before) rise[dimension] -= excess(fn.values[dimension], limit);
    for (const fn of after) {
      const value = fn.values[dimension];
      const over = excess(value, limit);
      rise[dimension] += over;
      const old = earlier.get(fn);
      const row = { path: fn.path, name: fn.name, line: fn.line, dimension, before: old?.values[dimension] ?? null, after: value, limit };
      if (old === undefined && over > 0) added.push(row);
      if (old !== undefined && over > excess(old.values[dimension], limit)) worse.push(row);
    }
  }
  return { added, worse, rise };
}

/** One changed file, with its git blob ids. An id is null when the file is not on that side. */
export interface ChangedFile {
  readonly path: string;
  readonly before: string | null;
  readonly after: string | null;
}

const NO_BLOB = /^0+$/;

/** This function reads the output of `git diff --raw -z --no-renames --no-abbrev`. Links and submodules stay out. */
export function changedFilesOf(output: string): ChangedFile[] {
  const parts = output.split("\0");
  const files: ChangedFile[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const match = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) [A-Z]/.exec(parts[i] ?? "");
    const path = parts[i + 1] ?? "";
    if (match === null) throw new Error(`git diff gave a line that the ratchet does not know: ${parts[i]}`);
    const [, oldMode = "", newMode = "", before = "", after = ""] = match;
    const blob = (mode: string, id: string): string | null => (mode.startsWith("100") && !NO_BLOB.test(id) ? id : null);
    files.push({ path, before: blob(oldMode, before), after: blob(newMode, after) });
  }
  return files;
}

/** This function reads the output of `git cat-file --batch`, in which each byte is one character, into texts by blob id. */
export function blobsOf(output: string): Map<string, string> {
  const texts = new Map<string, string>();
  let at = 0;
  while (at < output.length) {
    const end = output.indexOf("\n", at);
    const header = output.slice(at, end < 0 ? output.length : end);
    const match = /^([0-9a-f]+) blob (\d+)$/.exec(header);
    if (match === null) throw new Error(`git did not give a blob: ${header}`);
    const [, id = "", size = "0"] = match;
    const start = end + 1;
    const stop = start + Number(size);
    texts.set(id, Buffer.from(output.slice(start, stop), "latin1").toString("utf8"));
    at = stop + 1;
  }
  return texts;
}

/** This function starts git in `root` and gives its output. It throws when git fails. */
export async function git(root: string, args: readonly string[], options: { readonly input?: string; readonly encoding?: BufferEncoding } = {}): Promise<string> {
  const result = await runCommand("git", { args: ["-C", root, ...args], timeout: GIT_TIMEOUT_MS, maxOutputBytes: 256 * 1024 * 1024, ...options });
  if (result.success && result.truncated === undefined) return result.stdout;
  const reason = result.timedOut === true ? "it took too long" : result.truncated === undefined ? result.stderr.trim().split(/\r?\n/)[0] : "its output is too long";
  throw new Error(`git ${args[0]} failed: ${reason}`);
}

const commitOf = async (root: string, ref: string): Promise<string> => (await git(root, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`])).trim();

/** The two commits of a change. */
export interface ChangeRange {
  /** The merge base of the branch that the change goes into and the changed commit. In a shallow checkout of a push, it is the commit before the push. */
  readonly base: string;
  readonly head: string;
}

/** This function gives the two commits of a change. The default base is `defaultBase`, and the default head is `HEAD`. */
export async function changeRange(options: { readonly root: string; readonly base?: string | undefined; readonly head?: string | undefined }): Promise<ChangeRange> {
  const { root } = options;
  const head = await commitOf(root, options.head ?? "HEAD");
  const into = await commitOf(root, options.base ?? (await defaultBase((args) => git(root, args))));
  try {
    return { base: (await git(root, ["merge-base", into, head])).trim(), head };
  } catch (error) {
    // The shared CI fetches only the commit before a push, with no history between it and the head
    if (options.base === undefined && into === commitBefore()) return { base: into, head };
    throw error;
  }
}

/** This function gives the files that differ between the two commits. */
export async function changedFiles(root: string, { base, head }: ChangeRange): Promise<ChangedFile[]> {
  return changedFilesOf(await git(root, ["diff", "--raw", "-z", "--no-renames", "--no-abbrev", base, head]));
}

/** This function gives the text of each blob id, from one start of git. */
export async function textsOfBlobs(root: string, ids: Iterable<string>): Promise<Map<string, string>> {
  const all = [...new Set(ids)];
  return all.length === 0 ? new Map<string, string>() : blobsOf(await git(root, ["cat-file", "--batch"], { input: `${all.join("\n")}\n`, encoding: "latin1" }));
}

/** This function gives the values of each function of one source. */
export function functionsOfSource(path: string, text: string): RatchetFunction[] {
  return factsOf(path, text).symbols.flatMap((symbol) => {
    const fn: FunctionFact | null = symbol.fn;
    if (fn === null) return [];
    return [{ path, name: symbol.qualifiedName, line: symbol.line, values: { cognitive: fn.cognitive, cyclomatic: fn.cyclomatic, depth: fn.depth }, hash: fn.hashRenamed }];
  });
}

const Manifest = z.object({
  ratchet: z
    .strictObject({ allow: z.array(z.strictObject({ function: z.string().regex(/^[^#]+#.+$/, "It needs the form <path>#<name>"), reason: z.string().trim().min(1, "It needs a reason") })) })
    .optional(),
});

/**
 * This function reads the field `ratchet.allow` of a `package.json`: a list of `{ "function", "reason" }`. A list with
 * an entry that has no place or no reason throws, so an exception always has its reason.
 */
export function allowancesOf(manifest: string): RatchetAllowance[] {
  const read = Manifest.safeParse(JSON.parse(manifest));
  if (read.success) return read.data.ratchet?.allow ?? [];
  const issue = read.error.issues[0];
  throw new Error(`package.json has a wrong field ${issue?.path.join(".") ?? "ratchet"}: ${issue?.message ?? "no reason"}`);
}

/** The options of `ratchet`. */
export interface RatchetOptions {
  /** The folder of the checkout. */
  readonly root: string;
  /** The branch or commit that the change goes into. The check compares with the merge base. The default is `defaultBase`. */
  readonly base?: string | undefined;
  /** The changed commit. The default is `HEAD`. */
  readonly head?: string | undefined;
  /** The folder of the coverage report of the base (`coverage-final.json`). With no folder, the hotspot rule does not run. */
  readonly coverage?: string | undefined;
}

/** A changed source that the parser could not read. */
export interface RatchetUnread {
  readonly path: string;
  readonly side: "before" | "after";
  readonly error: string;
}

/** The verdict: `pass`, `fail` for a broken rule, or `no-read` when a source after the change did not parse. */
export type RatchetVerdict = "pass" | "fail" | "no-read";

/** The report of one check. */
export interface RatchetReport extends RatchetComparison {
  readonly version: string;
  readonly base: string;
  readonly head: string;
  readonly limits: RatchetValues;
  /** The changed sources that the check compared. */
  readonly files: number;
  /** The functions of these files after the change. */
  readonly functions: number;
  readonly allowed: readonly RatchetAllowance[];
  readonly unread: readonly RatchetUnread[];
  /** The reading of the hotspot rule, or null when the check got no coverage report. */
  readonly hotspots: HotspotReading | null;
  readonly verdict: RatchetVerdict;
}

/** This function gives the verdict of a comparison. A source with no read is not a pass. */
export function ratchetVerdict(comparison: RatchetComparison, unread: readonly RatchetUnread[], hotspots: HotspotReading | null = null): RatchetVerdict {
  if ((hotspots?.grown.length ?? 0) > 0 || comparison.added.length > 0 || crossedOf(comparison).length > 0 || RATCHET_DIMENSIONS.some((d) => comparison.rise[d] > 0)) return "fail";
  return unread.some((row) => row.side === "after") ? "no-read" : "pass";
}

/**
 * This function reads the hotspot rule: the churn from the history of `base`, and the coverage from the report in the
 * folder `coverage`. It throws for a cut history, because a churn of a cut history is too low.
 */
async function hotspotsOf(root: string, base: string, coverage: string, pairs: ReadonlyMap<RatchetFunction, RatchetFunction>): Promise<HotspotReading> {
  if ((await git(root, ["rev-parse", "--is-shallow-repository"])).trim() === "true") throw new Error("The hotspot rule needs the full history (fetch-depth 0).");
  const until = new Date((await git(root, ["show", "-s", "--format=%cI", base])).trim()).toISOString();
  const paths = new Set([...pairs.values()].map((fn) => fn.path));
  // The first two arguments are the folder, and `git` adds them
  const log = await git(root, churnLogArgs(root, until, CHURN_DAYS, base).slice(2));
  return hotspotReading(pairs, { churn: new Map(churnOfLog(log, paths).map((file) => [file.path, file.commits])), coverage: coverageOfDir(coverage, paths).functions });
}

/** The functions of the changed sources outside the tests, before and after a change. */
export interface ChangeRead {
  readonly base: string;
  readonly head: string;
  /** The changed sources that the read chose. */
  readonly files: number;
  readonly allowed: readonly RatchetAllowance[];
  readonly unread: readonly RatchetUnread[];
  readonly before: readonly RatchetFunction[];
  readonly after: readonly RatchetFunction[];
}

/** This function reads the root `package.json` at a commit. With no such file, it gives an empty object. */
async function manifestAt(root: string, commit: string): Promise<string> {
  const names = await git(root, ["ls-tree", "--name-only", commit, "package.json"]);
  return names.trim() === "" ? "{}" : await git(root, ["show", `${commit}:package.json`]);
}

const EarlierManifest = z.object({ ratchet: z.object({ allow: z.array(z.unknown()) }) });
const EarlierEntry = z.object({ function: z.string() });

/** This function gives the places of the exceptions before a change. A wrong field there is not a fault of the change, so it leaves out only that entry. */
function earlierPlaces(manifest: string): Set<string> {
  let json: unknown;
  try {
    json = JSON.parse(manifest);
  } catch {
    return new Set();
  }
  const entries = EarlierManifest.safeParse(json).data?.ratchet.allow ?? [];
  return new Set(entries.flatMap((entry) => EarlierEntry.safeParse(entry).data?.function ?? []));
}

/** This function reads the changed sources outside the tests between the merge base of `base` and `head`. */
export async function readChange(options: Omit<RatchetOptions, "coverage">): Promise<ChangeRead> {
  const { root } = options;
  const range = await changeRange(options);
  const { base, head } = range;
  const diff = await changedFiles(root, range);
  const sources = diff.filter((file) => isRatchetSource(file.path));
  const allFiles = (await git(root, ["ls-files", "-z"])).split("\0").filter((file) => file !== "");
  const marked = linguistGenerated(root, allFiles, sources.map((file) => file.path));
  const chosen = sources.filter((file) => !marked.has(file.path));
  const texts = await textsOfBlobs(root, chosen.flatMap((file) => [file.before, file.after].filter((id) => id !== null)));
  const allowed = allowancesOf(await manifestAt(root, head));
  const allowedBefore = earlierPlaces(await manifestAt(root, base));

  const unread: RatchetUnread[] = [];
  const read = (path: string, side: RatchetUnread["side"], id: string | null): RatchetFunction[] | null => {
    const text = id === null ? undefined : texts.get(id);
    if (text === undefined || hasGeneratedHeader(text)) return [];
    try {
      if (Buffer.byteLength(text) > RATCHET_MAX_BYTES) throw new Error(`The file is too large for a read. The limit is ${RATCHET_MAX_BYTES} bytes`);
      return functionsOfSource(path, text);
    } catch (error) {
      unread.push({ path, side, error: String(error instanceof Error ? error.message : error).split("\n")[0] ?? "" });
      return null;
    }
  };
  const before: RatchetFunction[] = [];
  const after: RatchetFunction[] = [];
  for (const file of chosen) {
    const old = read(file.path, "before", file.before);
    const now = read(file.path, "after", file.after);
    // With no read after the change, the functions are not known. With no read before it, each function is new
    if (now === null) continue;
    before.push(...(old ?? []));
    after.push(...now);
  }
  return { base, head, files: chosen.length, allowed, unread, ...countedFunctions(before, after, earlierForms(before, after), { before: allowedBefore, after: new Set(allowed.map((entry) => entry.function)) }) };
}

/** This function reads the change and compares its functions with the limits. */
async function check(options: RatchetOptions): Promise<RatchetReport> {
  const { base, head, files, allowed, unread, before, after } = await readChange(options);
  const comparison = compareRatchet(before, after);
  const hotspots = options.coverage === undefined ? null : await hotspotsOf(options.root, base, options.coverage, earlierForms(before, after));
  return {
    version: RATCHET_VERSION,
    base,
    head,
    limits: RATCHET_LIMITS,
    files,
    functions: after.length,
    allowed,
    unread,
    ...comparison,
    hotspots,
    verdict: ratchetVerdict(comparison, unread, hotspots),
  };
}

/**
 * This function checks the ratchet of the change from `base` to `head` in the checkout `root`. It throws when git cannot
 * give the two commits, for example in a clone with a cut history. Each check has one span and one metric point.
 */
export async function ratchet(options: RatchetOptions): Promise<RatchetReport> {
  const meter = metrics.getMeter(ATLAS_SCOPE);
  const checks = meter.createCounter(RATCHET_CHECKS_METRIC, { unit: "{check}", description: "The checks of the ratchet." });
  const duration = meter.createHistogram(RATCHET_DURATION_METRIC, { unit: "s", description: "The duration of a check of the ratchet." });
  const started = performance.now();
  return await trace.getTracer(ATLAS_SCOPE).startActiveSpan("codeatlas.ratchet", async (span) => {
    let verdict: RatchetVerdict | "error" = "error";
    try {
      const report = await check(options);
      verdict = report.verdict;
      const counts = { "codeatlas.ratchet.files": report.files, "codeatlas.ratchet.functions": report.functions, "codeatlas.ratchet.added": report.added.length, "codeatlas.ratchet.crossed": crossedOf(report).length, "codeatlas.ratchet.unread": report.unread.length, ...(report.hotspots === null ? {} : { "codeatlas.ratchet.hotspots": report.hotspots.grown.length }) };
      span.setAttributes(counts);
      if (verdict !== "pass") diagnostic.warn(`The verdict of the ratchet is ${verdict}.`, { "codeatlas.ratchet.verdict": verdict, ...counts });
      return report;
    } catch (error) {
      span.setAttribute("error.type", error instanceof Error ? error.name : "_OTHER");
      span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally {
      span.setAttribute("codeatlas.ratchet.verdict", verdict);
      span.end();
      checks.add(1, { "codeatlas.ratchet.verdict": verdict });
      duration.record((performance.now() - started) / 1000, { "codeatlas.ratchet.verdict": verdict });
    }
  });
}

const TITLES: Readonly<Record<RatchetDimension, string>> = { cognitive: "Cognitive complexity", cyclomatic: "Cyclomatic complexity", depth: "Nesting depth" };

const signed = (value: number): string => (value > 0 ? `+${value}` : String(value));

/** This function writes the report as Markdown, for the step summary of the CI. */
export function ratchetMarkdown(report: RatchetReport): string {
  const words: Readonly<Record<RatchetVerdict, string>> = {
    pass: "The ratchet passes.",
    fail: "The ratchet fails.",
    "no-read": "The ratchet has no read of a changed file, so it does not pass.",
  };
  const lines = [
    "## The ratchet of the functions",
    "",
    `${words[report.verdict]} It compared ${report.functions} functions in ${report.files} changed files with \`${report.base.slice(0, 10)}\`.`,
    "",
    "| Dimension | Limit of a function | Change of the total excess |",
    "| --- | --- | --- |",
    ...RATCHET_DIMENSIONS.map((d) => `| ${TITLES[d]} | ${report.limits[d]} | ${signed(report.rise[d])} |`),
    "",
  ];
  const rows = [...report.added, ...report.worse];
  if (rows.length > 0) {
    lines.push(
      "| Function | Dimension | Before | After | Limit |",
      "| --- | --- | --- | --- | --- |",
      ...rows.map((row) => `| \`${row.path}:${row.line}\` \`${row.name}\` | ${TITLES[row.dimension]} | ${row.before ?? "new"} | ${row.after} | ${row.limit} |`),
      "",
    );
  }
  lines.push(...hotspotLines(report.hotspots));
  for (const row of report.unread) lines.push(`- No read of \`${row.path}\` ${row.side} the change: ${row.error}`);
  if (report.allowed.length > 0) lines.push(`${report.allowed.length} functions have an exception in \`package.json\`.`, "");
  return `${lines.join("\n")}\n`;
}

/** This function gives the annotations of the report for GitHub Actions: an error for each cause of a fail. */
export function ratchetAnnotations(report: RatchetReport): string[] {
  const place = (row: RatchetRow): string => `file=${row.path},line=${row.line}`;
  const risen = RATCHET_DIMENSIONS.filter((d) => report.rise[d] > 0);
  const crossed = new Set(crossedOf(report));
  return [
    ...report.added.map((row) => `::error ${place(row)}::The new function ${row.name} has a ${TITLES[row.dimension].toLowerCase()} of ${row.after}. The limit is ${row.limit}.`),
    ...report.worse
      .filter((row) => crossed.has(row) || risen.includes(row.dimension))
      .map((row) => `::error ${place(row)}::The ${TITLES[row.dimension].toLowerCase()} of ${row.name} went from ${row.before} to ${row.after}. The limit is ${row.limit}.`),
    ...hotspotAnnotations(report.hotspots),
    ...risen.map((d) => `::error::The total excess of the ${TITLES[d].toLowerCase()} rises by ${report.rise[d]}. Make a function simpler until the change is 0 or less.`),
    ...report.unread.map((row) => `::${row.side === "after" ? "error" : "warning"} file=${row.path}::The parser did not read the file ${row.side} the change: ${row.error}`),
  ];
}
