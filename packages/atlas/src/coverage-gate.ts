/**
 * The gate of the coverage reports (CA19 of `docs/ROADMAP.md`): each repository with tests has a function report of `main`
 * in the catalog. Each scan reads the reports again, so the gate fails when a repository loses its report.
 */
import { diagnostics } from "@mark1russell7/otel-ts/log";
import { metrics } from "@opentelemetry/api";
import { coverageGaps, type CoverageCause, type CoverageGap } from "./coverage.ts";
import { ATLAS_SCOPE } from "./gh.ts";
import { notes, printer } from "./print.ts";
import { queryOf, type CatalogQuery } from "./query.ts";
import { spanOf } from "./span.ts";
import { readOnlyCatalog } from "./store.ts";

/** The gauge of the repositories with a function report, with no report, and with a read that failed. */
export const COVERAGE_GATE_METRIC: string = "codeatlas.coverage.gate.repositories";

/** The causes that need no report: the repository has no code or no test. */
const EXEMPT: ReadonlySet<CoverageCause> = new Set<CoverageCause>(["no-code", "no-tests"]);

const diagnostic = diagnostics(ATLAS_SCOPE);

/** A repository whose coverage did not read, with the cause of the failed read. */
export interface CoverageUnread {
  readonly repo: string;
  readonly cause: string;
}

/** The states of the gate. Only `pass` lets a change or a run go on. */
export const COVERAGE_GATE_STATES = ["pass", "fail", "no-read"] as const;
export type CoverageGateState = (typeof COVERAGE_GATE_STATES)[number];

/** The answer of the gate. */
export interface CoverageGateReport {
  /** `fail`: a repository misses its report. `no-read`: no one misses it, but a read failed or the catalog has no report. */
  readonly state: CoverageGateState;
  /** The number of the repositories with a function report. */
  readonly reported: number;
  /** The repositories with tests and no function report. */
  readonly missing: readonly CoverageGap[];
  /** The repositories with no report and no good read. They can have a report, so the gate does not know. */
  readonly unread: readonly CoverageUnread[];
}

/** This function gives the repositories with tests and no function report, from the catalog `q`. */
export async function coverageGate(q: CatalogQuery): Promise<CoverageGateReport> {
  return await spanOf("codeatlas.coverage.gate", async (span) => {
    const gaps = await coverageGaps(q);
    const repos = (await q.selectFrom("current_snapshot").select("repo").execute()).length;
    const misses = await q.selectFrom("current_snapshot as s").innerJoin("read_miss as m", "m.snapshot", "s.id").select(["s.repo as repo", "m.cause as cause"]).where("m.subject", "=", "coverage_run").execute();
    const causeOf = new Map(misses.map((miss) => [miss.repo, miss.cause]));
    const due = gaps.filter((gap) => !EXEMPT.has(gap.cause));
    const missing = due.filter((gap) => !causeOf.has(gap.repo));
    const unread = due.flatMap(({ repo }) => (causeOf.has(repo) ? [{ repo, cause: causeOf.get(repo) ?? "" }] : []));
    const reported = repos - gaps.length;
    const gauge = metrics.getMeter(ATLAS_SCOPE).createGauge(COVERAGE_GATE_METRIC, { unit: "{repository}", description: "The repositories of the gate of the coverage reports." });
    for (const [outcome, count] of [["reported", reported], ["missing", missing.length], ["unread", unread.length]] as const) gauge.record(count, { "codeatlas.coverage.outcome": outcome });
    span.setAttributes({ "codeatlas.coverage.reported": reported, "codeatlas.coverage.missing": missing.length, "codeatlas.coverage.unread": unread.length });
    if (unread.length > 0) diagnostic.warn(`The coverage of ${unread.length} repositories did not read, so the gate does not know if they have a report.`, { "codeatlas.coverage.unread": unread.length });
    return { state: missing.length > 0 ? "fail" : unread.length > 0 || reported === 0 ? "no-read" : "pass", reported, missing, unread };
  });
}

/** This function is the command `coverage --gate`. It reads the catalog `db` only, and its exit code is 0 only for `pass`. */
export async function coverageGateCommand(db: string): Promise<number> {
  const catalog = readOnlyCatalog(db);
  try {
    const { state, reported, missing, unread } = await coverageGate(queryOf(catalog));
    for (const { repo, cause } of unread) printer.line(`::warning::The coverage of ${repo} did not read: ${cause}`);
    notes.line(`coverage gate: ${state}, ${reported} repositories with a function report, ${missing.length} with none, ${unread.length} not read`);
    if (missing.length > 0) printer.line(`::error::No function report on main: ${missing.map((gap) => `${gap.repo} (${gap.cause})`).join(", ")}.`);
    else if (state === "no-read") printer.line("::error::The coverage did not read for each repository, and a no read is not a pass.");
    return state === "pass" ? 0 : 1;
  } finally {
    catalog.close();
  }
}
