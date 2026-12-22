/**
 * The tenet checks: quality checks of each repository, as counts. A tenet is a numbered rule of quality, and one tenet
 * can have many checks. Each check has a numerator (the units that pass) and a denominator (the units that apply), so
 * a reader can add the counts of repositories and give an interval. A repository with no unit has no row.
 * A read that failed is in `unread`: it is not a pass and not a fail.
 */
import { wilson } from "@mark1russell7/rigor-statistics";
import { coverageGaps } from "./coverage.ts";
import { DEBT_KINDS, debtOf } from "./debt.ts";
import { cell } from "./planned.ts";
import type { CatalogQuery } from "./query.ts";
import { PIN_AGE_LIMIT, pinAge } from "./templates.ts";

/** The version of the export. A change of a field or of the rule of a check gives a new version. */
export const TENETS_VERSION: string = "tenets/1";

/** The days that a pull request can stay open. An older one fails the check `pr-age`. */
export const PULL_AGE_LIMIT = 7;

const DAY_MS = 86_400_000;

/** The names of the tenet checks. */
export type TenetCheckId = "debt-marker" | "pin-drift" | "ci-coverage" | "pr-age";

/** One tenet check, as data. */
export interface TenetCheckRule {
  readonly id: TenetCheckId;
  /** The numbers of the tenets that the check measures. */
  readonly tenets: readonly number[];
  /** The dimension of `DIMENSIONS` with the values of the check. */
  readonly dimension: string;
  /** The name of the units, in the plural. */
  readonly unit: string;
  /** The rule that a unit passes. */
  readonly rule: string;
}

/** The checks of the export. */
export const TENET_CHECKS: readonly TenetCheckRule[] = [
  { id: "debt-marker", tenets: [3], dimension: "debt_marker", unit: "debt markers", rule: "The line of a TODO, FIXME, HACK or XXX comment names an issue or a date. The files of tests do not count." },
  { id: "pin-drift", tenets: [5], dimension: "pin_drift", unit: "repositories", rule: `The pin of the shared template is at most ${PIN_AGE_LIMIT} days old.` },
  { id: "ci-coverage", tenets: [6], dimension: "coverage", unit: "repositories", rule: "The CI of main gives a function report of the test coverage. A repository with no code does not count." },
  { id: "pr-age", tenets: [8], dimension: "pr_age", unit: "open pull requests", rule: `An open pull request is at most ${PULL_AGE_LIMIT} days old. A draft counts too.` },
];

/** The counts of one repository. */
export interface TenetRow {
  readonly repo: string;
  /** The GitHub owner, or null when the clone had no remote. */
  readonly owner: string | null;
  /** The units that pass. */
  readonly numerator: number;
  /** The units that apply. It is 1 or more. */
  readonly denominator: number;
  /** Only for `debt-marker`: the files that the parser did not read. Their markers are not in the counts. */
  readonly skipped?: number | undefined;
}

/** One repository with a failed read. */
export interface TenetUnread {
  readonly repo: string;
  readonly owner: string | null;
  readonly cause: string;
}

/** The sum of the repositories of a check, with the Wilson interval of 95 % of its rate. */
export interface TenetTotal {
  readonly numerator: number;
  readonly denominator: number;
  readonly low: number | null;
  readonly high: number | null;
}

/** One check of the export. */
export interface TenetCheck extends TenetCheckRule {
  /** The time of the newest read of the facts, in ISO 8601 form, or null for no read. */
  readonly at: string | null;
  readonly total: TenetTotal;
  /** The repositories with one unit or more, in name order. */
  readonly repos: readonly TenetRow[];
  readonly unread: readonly TenetUnread[];
}

/** The export of all checks. */
export interface TenetExport {
  readonly version: string;
  /** The repositories of the catalog. */
  readonly repos: number;
  readonly checks: readonly TenetCheck[];
}

/** One debt marker outside the tests, from the current snapshots. */
export interface DebtMarker {
  readonly repo: string;
  readonly path: string;
  readonly line: number;
  /** True when the line names an issue or a date. */
  readonly named: boolean;
}

/** This function gives each debt marker outside the tests. A line with two kinds of marker is one debt. */
export async function debtMarkers(q: CatalogQuery): Promise<DebtMarker[]> {
  const rows = await q
    .selectFrom("current_file as f")
    .innerJoin("marker as m", "m.blob", "f.blob")
    .where("f.test", "=", 0)
    .where("m.kind", "in", [...DEBT_KINDS])
    .select(["f.repo as repo", "f.path as path", "m.line as line", "m.text as text"])
    .distinct()
    .orderBy("repo")
    .orderBy("path")
    .orderBy("line")
    .execute();
  return rows.flatMap((row) => {
    const debt = debtOf(row.text);
    return debt === undefined ? [] : [{ repo: row.repo, path: row.path, line: row.line, named: debt.named }];
  });
}

/** One open pull request of the current snapshots, with its age at the time of the read. */
export interface PullAge {
  readonly repo: string;
  readonly number: number;
  readonly days: number;
}

/** This function gives the age of each open pull request of the current snapshots. */
export async function pullAges(q: CatalogQuery): Promise<PullAge[]> {
  const rows = await q
    .selectFrom("current_snapshot as s")
    .innerJoin("pull_run as r", "r.snapshot", "s.id")
    .innerJoin("open_pull as p", "p.snapshot", "s.id")
    .select(["s.repo as repo", "p.number as number", "p.created_at as createdAt", "r.at as at"])
    .orderBy("repo")
    .orderBy("number")
    .execute();
  return rows.map((row) => ({ repo: row.repo, number: row.number, days: (Date.parse(row.at) - Date.parse(row.createdAt)) / DAY_MS }));
}

interface Counts {
  readonly at: string | null;
  readonly counts: ReadonlyMap<string, { readonly numerator: number; readonly denominator: number; readonly skipped?: number }>;
  readonly unread: ReadonlyMap<string, string>;
}

/** This function counts the units of each repository. */
function countOf<T extends { readonly repo: string }>(units: readonly T[], passes: (unit: T) => boolean): Map<string, { numerator: number; denominator: number }> {
  const counts = new Map<string, { numerator: number; denominator: number }>();
  for (const unit of units) {
    const count = counts.get(unit.repo) ?? { numerator: 0, denominator: 0 };
    counts.set(unit.repo, count);
    count.denominator++;
    if (passes(unit)) count.numerator++;
  }
  return counts;
}

const newest = (times: readonly string[]): string | null => times.reduce<string | null>((last, time) => (last === null || time > last ? time : last), null);

/** This function gives the export of the tenet checks from the current snapshots of the catalog. */
export async function tenetExport(q: CatalogQuery): Promise<TenetExport> {
  const snapshots = await q.selectFrom("current_snapshot as s").innerJoin("repo as r", "r.name", "s.repo").select(["s.id as id", "s.repo as repo", "s.scanned_at as at", "r.owner as owner"]).orderBy("repo").execute();
  const scanned = newest(snapshots.map((s) => s.at));
  const misses = await q.selectFrom("current_snapshot as s").innerJoin("read_miss as m", "m.snapshot", "s.id").select(["s.repo as repo", "m.subject as subject", "m.cause as cause"]).execute();
  const missOf = (subject: string): Map<string, string> => new Map(misses.filter((m) => m.subject === subject).map((m) => [m.repo, m.cause]));

  const skipped = await q
    .selectFrom("current_file as f")
    .innerJoin("blob as b", "b.key", "f.blob")
    .where("f.test", "=", 0)
    .where("b.parse_error", "is not", null)
    .select(["f.repo as repo", (eb) => eb.fn.countAll<number>().as("n")])
    .groupBy("f.repo")
    .execute();
  const skippedOf = new Map(skipped.map((row) => [row.repo, Number(row.n)]));
  const debts = new Map([...countOf(await debtMarkers(q), (debt) => debt.named)].map(([repo, count]) => [repo, { ...count, ...(skippedOf.has(repo) ? { skipped: skippedOf.get(repo) ?? 0 } : {}) }]));

  const pins = await pinAge(q);
  const gaps = await coverageGaps(q);
  const noReport = new Set(gaps.map((gap) => gap.repo));
  const noCode = new Set(gaps.filter((gap) => gap.cause === "no-code").map((gap) => gap.repo));
  // A report of the same commit from an earlier read stays valid, so only a repository with no report can be unread
  const coverageMisses = new Map([...missOf("coverage_run")].filter(([repo]) => noReport.has(repo) && !noCode.has(repo)));

  const runs = await q.selectFrom("current_snapshot as s").innerJoin("pull_run as r", "r.snapshot", "s.id").select(["s.repo as repo", "r.at as at"]).execute();
  const readPulls = new Set(runs.map((run) => run.repo));
  const pullMisses = missOf("open_pull");

  const byCheck: Readonly<Record<TenetCheckId, Counts>> = {
    "debt-marker": { at: scanned, counts: debts, unread: new Map() },
    "pin-drift": { at: pins.at, counts: countOf(pins.repos, (repo) => repo.days <= PIN_AGE_LIMIT), unread: new Map(pins.unknown.map((repo) => [repo, "The template does not have the commit of a pin."])) },
    "ci-coverage": {
      at: scanned,
      counts: countOf(snapshots.filter((s) => !noCode.has(s.repo) && !coverageMisses.has(s.repo)), (s) => !noReport.has(s.repo)),
      unread: coverageMisses,
    },
    "pr-age": {
      at: newest(runs.map((run) => run.at)),
      counts: countOf(await pullAges(q), (pull) => pull.days <= PULL_AGE_LIMIT),
      unread: new Map(snapshots.filter((s) => !readPulls.has(s.repo)).map((s) => [s.repo, pullMisses.get(s.repo) ?? "The catalog has no read of the pull requests."])),
    },
  };
  return {
    version: TENETS_VERSION,
    repos: snapshots.length,
    checks: TENET_CHECKS.map((rule): TenetCheck => {
      const { at, counts, unread } = byCheck[rule.id];
      const repos = snapshots.flatMap(({ repo, owner }): TenetRow[] => {
        const count = counts.get(repo);
        return count === undefined ? [] : [{ repo, owner, ...count }];
      });
      const numerator = repos.reduce((sum, row) => sum + row.numerator, 0);
      const denominator = repos.reduce((sum, row) => sum + row.denominator, 0);
      const interval = denominator === 0 ? { low: null, high: null } : wilson(numerator, denominator);
      return {
        ...rule,
        at,
        total: { numerator, denominator, low: interval.low, high: interval.high },
        repos,
        unread: snapshots.flatMap(({ repo, owner }) => {
          const cause = unread.get(repo);
          return cause === undefined ? [] : [{ repo, owner, cause }];
        }),
      };
    }),
  };
}

const percent = (value: number): string => `${(100 * value).toFixed(1)} %`;

/** This function writes the export as Markdown: one row for each check, and the repositories with the most units that fail. */
export function tenetsMarkdown(result: TenetExport): string {
  const lines = ["## Tenet checks", "", `The checks read ${result.repos} repositories. A failed read is in the column "Not read", and it is not a pass.`, "", "| Check | Tenet | Pass | Units | Rate | 95 % interval | Repositories | Not read | Most units that fail |", "| --- | --- | ---: | ---: | ---: | --- | ---: | ---: | --- |"];
  for (const check of result.checks) {
    const { numerator, denominator, low, high } = check.total;
    const fails = (row: TenetRow): number => row.denominator - row.numerator;
    const worst = [...check.repos].filter((row) => fails(row) > 0).sort((a, b) => fails(b) - fails(a) || (a.repo < b.repo ? -1 : 1)).slice(0, 5);
    lines.push(
      `| \`${check.id}\` | ${check.tenets.join(", ")} | ${numerator} | ${denominator} ${check.unit} | ${denominator === 0 ? "no unit" : percent(numerator / denominator)} | ${low === null || high === null ? "" : `${percent(low)} to ${percent(high)}`} | ${check.repos.length} | ${check.unread.length} | ${worst.map((row) => `\`${row.repo}\` ${fails(row)}`).join(", ")} |`,
    );
  }
  const unread = result.checks.filter((check) => check.unread.length > 0);
  if (unread.length > 0) {
    lines.push("", "### Not read", "", "| Check | Repository | Cause |", "| --- | --- | --- |");
    for (const check of unread) for (const row of check.unread) lines.push(`| \`${check.id}\` | \`${row.repo}\` | ${cell(row.cause)} |`);
  }
  return `${lines.join("\n")}\n`;
}
