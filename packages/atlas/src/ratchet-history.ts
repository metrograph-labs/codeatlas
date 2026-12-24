/**
 * The replay of the ratchet (CA18 of `docs/ROADMAP.md`): the rules of the ratchet on the last changes of a branch. It
 * gives the share of the changes that each rule refuses, and the same share for other limits. Thus a limit has a
 * measure of real changes, and a new rule shows its cost before a repository uses it.
 *
 * A change is one commit of the first-parent line of the branch: a merge, a squash or a push. A change with no source
 * outside the tests has nothing to compare, so it does not count.
 */
import { basename } from "node:path";
import { diagnostics } from "@mark1russell7/otel-ts/log";
import { wilson } from "@mark1russell7/rigor-statistics";
import { SpanStatusCode, context, metrics, trace, type Span } from "@opentelemetry/api";
import { originOf } from "./clone.ts";
import { ATLAS_SCOPE } from "./gh.ts";
import { compareRatchet, crossedOf, git, RATCHET_LIMITS, RATCHET_VERSION, readChange, type ChangeRead, type RatchetComparison } from "./ratchet.ts";
import { RATCHET_DIMENSIONS, type RatchetDimension, type RatchetValues } from "./ratchet-function.ts";

/** The version of the record of a replay. */
export const RATCHET_HISTORY_VERSION: string = "ratchet-history/1";

/** The changes of each repository that a replay reads, when the caller gives no count. */
export const HISTORY_CHANGES: number = 40;

/** The fewest compared changes that give a share. With fewer, the share is null: there is no read. */
export const HISTORY_MIN_COMPARED: number = 5;

/** The limits that the replay tries for each dimension. The list has the limit of the ratchet. */
export const HISTORY_LIMITS: Readonly<Record<RatchetDimension, readonly number[]>> = { cognitive: [10, 15, 20, 25], cyclomatic: [10, 15, 20, 25], depth: [3, 4, 5, 6] };

/** The metric that counts the replayed changes, by their outcome. */
export const HISTORY_CHANGES_METRIC: string = "codeatlas.ratchet.history.changes";

/** The metric of the duration of the replay of one repository, in seconds. */
export const HISTORY_DURATION_METRIC: string = "codeatlas.ratchet.history.duration";

const diagnostic = diagnostics(ATLAS_SCOPE);

/** The rules that a change can break. The hotspot rule needs a coverage report of each base, so the replay leaves it out. */
export const HISTORY_RULES = ["added", "crossed", "rise"] as const;
export type HistoryRule = (typeof HISTORY_RULES)[number];

/** A change that the ratchet refuses, with each rule that it breaks. */
export interface HistoryBreak {
  readonly repo: string;
  readonly commit: string;
  readonly rules: readonly HistoryRule[];
}

/** A change with no read, and the cause. It is not a pass, and no share counts it. */
export interface HistoryNoRead {
  readonly repo: string;
  readonly commit: string;
  readonly cause: string;
}

/** A count of the compared changes, with the Wilson 95 % interval of its share. The share is null for too few changes. */
export interface HistoryShare {
  readonly broken: number;
  readonly compared: number;
  readonly share: number | null;
  readonly low: number;
  readonly high: number;
}

/** The share of the changes that one limit of one dimension refuses, with the three rules on that dimension only. */
export interface LimitShare extends HistoryShare {
  readonly dimension: RatchetDimension;
  readonly limit: number;
  /** True for the limit of the ratchet. */
  readonly current: boolean;
}

/** The changes of one repository. */
export interface HistoryRepo {
  readonly repo: string;
  readonly head: string;
  /** The changes that the replay read from the history. */
  readonly changes: number;
  /** The changes with one changed source or more, and a read of each. */
  readonly compared: number;
  readonly broken: number;
}

/** The record of a replay. */
export interface RatchetHistory {
  readonly version: string;
  readonly ratchet: string;
  readonly limits: RatchetValues;
  readonly repos: readonly HistoryRepo[];
  readonly total: HistoryShare;
  /** The changes that break each rule. One change can break more than one. */
  readonly rules: Readonly<Record<HistoryRule, number>>;
  /** The changes that break this rule only: the cost of the rule. */
  readonly only: Readonly<Record<HistoryRule, number>>;
  readonly tried: readonly LimitShare[];
  readonly breaks: readonly HistoryBreak[];
  readonly noRead: readonly HistoryNoRead[];
}

/** The options of `ratchetHistory`. */
export interface RatchetHistoryOptions {
  /** The folders of the checkouts. Each needs the history of its last changes. */
  readonly roots: readonly string[];
  /** The branch or commit of each checkout. The default is `origin/HEAD` or `HEAD`. */
  readonly head?: string | undefined;
  /** The changes of each repository. The default is `HISTORY_CHANGES`. */
  readonly changes?: number | undefined;
}

/** This function gives the count `broken` of `compared` with its share and its interval. */
export function shareOf(broken: number, compared: number): HistoryShare {
  const { low, high } = wilson(broken, compared);
  return { broken, compared, share: compared < HISTORY_MIN_COMPARED ? null : broken / compared, low, high };
}

/** This function gives the rules that a comparison breaks. With `dimension`, it reads that dimension only. */
export function brokenRules(comparison: RatchetComparison, dimension?: RatchetDimension): HistoryRule[] {
  const own = (row: { readonly dimension: RatchetDimension }): boolean => dimension === undefined || row.dimension === dimension;
  const read = dimension === undefined ? RATCHET_DIMENSIONS : [dimension];
  const broken: Readonly<Record<HistoryRule, boolean>> = { added: comparison.added.some(own), crossed: crossedOf(comparison).some(own), rise: read.some((d) => comparison.rise[d] > 0) };
  return HISTORY_RULES.filter((rule) => broken[rule]);
}

/** This function gives the name of the repository of a checkout: the last part of its remote, or else of its folder. */
const nameOf = (root: string): string => basename((originOf(root) ?? root).replace(/[\\/]+$/, "")).replace(/\.git$/, "");

const messageOf = (error: unknown): string => String(error instanceof Error ? error.message : error).split("\n")[0] ?? "";

/** The counts of a replay, which each change makes higher. */
interface Tally {
  readonly broken: Map<string, number>;
  readonly breaks: HistoryBreak[];
  readonly noRead: HistoryNoRead[];
}

const tryKey = (dimension: RatchetDimension, limit: number): string => `${dimension}:${limit}`;

/** This function adds one change to the counts, and gives its outcome. */
function count(tally: Tally, repo: string, change: ChangeRead): "pass" | "fail" | "no-read" {
  const unread = change.unread.find((row) => row.side === "after");
  if (unread !== undefined) {
    tally.noRead.push({ repo, commit: change.head, cause: `${unread.path}: ${unread.error}` });
    return "no-read";
  }
  for (const dimension of RATCHET_DIMENSIONS) {
    for (const limit of HISTORY_LIMITS[dimension]) {
      const comparison = compareRatchet(change.before, change.after, { ...RATCHET_LIMITS, [dimension]: limit });
      if (brokenRules(comparison, dimension).length > 0) tally.broken.set(tryKey(dimension, limit), (tally.broken.get(tryKey(dimension, limit)) ?? 0) + 1);
    }
  }
  const rules = brokenRules(compareRatchet(change.before, change.after));
  if (rules.length === 0) return "pass";
  tally.breaks.push({ repo, commit: change.head, rules });
  return "fail";
}

/** This function gives the last `changes` commits of the first-parent line of `head` that have a parent. */
async function changesOf(root: string, head: string, changes: number): Promise<string[]> {
  const commits = await git(root, ["log", "--first-parent", "--min-parents=1", `--max-count=${changes}`, "--format=%H", "--end-of-options", head]);
  return commits.split("\n").filter((line) => line !== "");
}

/** This function gives the commit of the first ref that the checkout has. */
async function headOfCheckout(root: string, given: string | undefined): Promise<string> {
  const refs = given === undefined ? ["origin/HEAD", "HEAD"] : [given];
  let fault: unknown;
  for (const ref of refs) {
    try {
      return (await git(root, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`])).trim();
    } catch (error) {
      fault = error;
    }
  }
  throw fault;
}

/** This function replays the changes of one checkout. A change that git cannot give has no read, and the replay goes on. */
async function replay(root: string, options: RatchetHistoryOptions, tally: Tally, span: Span): Promise<HistoryRepo> {
  const repo = nameOf(root);
  const counter = metrics.getMeter(ATLAS_SCOPE).createCounter(HISTORY_CHANGES_METRIC, { unit: "{change}", description: "The changes that a replay of the ratchet read." });
  const head = await headOfCheckout(root, options.head);
  const commits = await changesOf(root, head, options.changes ?? HISTORY_CHANGES);
  const counts = { pass: 0, fail: 0, "no-read": 0, "no-source": 0 };
  for (const commit of commits) {
    let outcome: keyof typeof counts;
    try {
      const change = await readChange({ root, base: `${commit}^1`, head: commit });
      outcome = change.files === 0 ? "no-source" : count(tally, repo, change);
    } catch (error) {
      tally.noRead.push({ repo, commit, cause: messageOf(error) });
      outcome = "no-read";
      context.with(trace.setSpan(context.active(), span), () => diagnostic.warn(`The replay has no read of ${repo} at ${commit}: ${messageOf(error)}`, { "vcs.repository.name": repo, "vcs.ref.head.revision": commit }));
    }
    counts[outcome]++;
    counter.add(1, { "codeatlas.ratchet.verdict": outcome });
  }
  span.setAttributes({ "vcs.repository.name": repo, "vcs.ref.head.revision": head, "codeatlas.ratchet.history.changes": commits.length, "codeatlas.ratchet.history.broken": counts.fail, "codeatlas.ratchet.history.no_read": counts["no-read"] });
  return { repo, head, changes: commits.length, compared: counts.pass + counts.fail, broken: counts.fail };
}

/** This function starts the replay of one checkout in one span. */
async function spanOfReplay(root: string, options: RatchetHistoryOptions, tally: Tally): Promise<HistoryRepo> {
  const duration = metrics.getMeter(ATLAS_SCOPE).createHistogram(HISTORY_DURATION_METRIC, { unit: "s", description: "The duration of the replay of the ratchet on one repository." });
  const started = performance.now();
  return await trace.getTracer(ATLAS_SCOPE).startActiveSpan("codeatlas.ratchet.history", async (span) => {
    try {
      return await replay(root, options, tally, span);
    } catch (error) {
      span.setAttribute("error.type", error instanceof Error ? error.name : "_OTHER");
      span.setStatus({ code: SpanStatusCode.ERROR, message: messageOf(error) });
      throw error;
    } finally {
      span.end();
      duration.record((performance.now() - started) / 1000);
    }
  });
}

/**
 * This function replays the ratchet on the last changes of each checkout. It throws when a checkout has no such commit.
 * A replay with a missing repository does not measure what the caller asked for.
 */
export async function ratchetHistory(options: RatchetHistoryOptions): Promise<RatchetHistory> {
  const tally: Tally = { broken: new Map(), breaks: [], noRead: [] };
  const repos: HistoryRepo[] = [];
  for (const root of options.roots) repos.push(await spanOfReplay(root, options, tally));
  const compared = repos.reduce((sum, repo) => sum + repo.compared, 0);
  const { breaks, noRead } = tally;
  const byRule = (test: (rules: readonly HistoryRule[], rule: HistoryRule) => boolean): Record<HistoryRule, number> => {
    const of = (rule: HistoryRule): number => breaks.filter((row) => test(row.rules, rule)).length;
    return { added: of("added"), crossed: of("crossed"), rise: of("rise") };
  };
  return {
    version: RATCHET_HISTORY_VERSION,
    ratchet: RATCHET_VERSION,
    limits: RATCHET_LIMITS,
    repos,
    total: shareOf(breaks.length, compared),
    rules: byRule((rules, rule) => rules.includes(rule)),
    only: byRule((rules, rule) => rules.length === 1 && rules[0] === rule),
    tried: RATCHET_DIMENSIONS.flatMap((dimension) =>
      HISTORY_LIMITS[dimension].map((limit): LimitShare => ({ dimension, limit, current: limit === RATCHET_LIMITS[dimension], ...shareOf(tally.broken.get(tryKey(dimension, limit)) ?? 0, compared) })),
    ),
    breaks,
    noRead,
  };
}

const percent = (value: number): string => `${(100 * value).toFixed(1)} %`;

const shareText = (row: HistoryShare): string => (row.share === null ? "no read" : `${percent(row.share)} [${percent(row.low)}, ${percent(row.high)}]`);

const RULE_TITLES: Readonly<Record<HistoryRule, string>> = { added: "A new function over a limit", crossed: "An earlier function that goes over a limit", rise: "A rise of the total excess" };

/** This function writes the record as Markdown, for the summary of a run. */
export function ratchetHistoryMarkdown(history: RatchetHistory): string {
  return `${[
    "## The replay of the ratchet",
    "",
    `The ratchet refuses ${history.total.broken} of ${history.total.compared} compared changes: ${shareText(history.total)}.`,
    "",
    "| Repository | Changes | Compared | Refused |",
    "| --- | --- | --- | --- |",
    ...history.repos.map((repo) => `| ${repo.repo} at \`${repo.head.slice(0, 10)}\` | ${repo.changes} | ${repo.compared} | ${repo.broken} |`),
    "",
    "| Rule | Refused changes | Refused by this rule only |",
    "| --- | --- | --- |",
    ...HISTORY_RULES.map((rule) => `| ${RULE_TITLES[rule]} | ${history.rules[rule]} | ${history.only[rule]} |`),
    "",
    "| Dimension | Limit | Refused changes | Share |",
    "| --- | --- | --- | --- |",
    ...history.tried.map((row) => `| ${row.dimension} | ${row.limit}${row.current ? " (now)" : ""} | ${row.broken} | ${shareText(row)} |`),
    ...(history.noRead.length === 0 ? [] : ["", ...history.noRead.map((row) => `- No read of ${row.repo} at \`${row.commit.slice(0, 10)}\`: ${row.cause}`)]),
  ].join("\n")}\n`;
}
