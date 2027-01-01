/**
 * The tools of agents over the catalog (CA16) are typed procedures of `@procedures/client`. They answer questions of the
 * catalog, so an agent asks the catalog in place of reading the code again. `codeatlas mcp` serves them as MCP
 * tools, and `codeatlas tool` calls one of them from the command line. Each tool reads the catalog and changes nothing,
 * except `atlas.rescan`. It is only in the package when the host gives a catalog that it can write.
 */
import { createProcedure, definePackage, type Effects, type PackageDefinition } from "@procedures/client";
import { sql } from "kysely";
import * as z from "zod";
import { API_KINDS, apiDeclarations, apiKinds, ghFiles, type ApiDeclaration, type ApiKindsReport } from "./api-kinds.ts";
import { homeOf } from "./atlas.ts";
import { homeCandidates, type HomeCandidate } from "./candidates.ts";
import { categoryAnswers, categorySheet, CategorySheetSchema, CheckAnswerSchema } from "./category-answers.ts";
import { categoryCheck, categorySample, CategoryCheckSchema, CHECK_PLAN, CHECK_TARGET, GivenLabelSchema, type CategoryCheckResult } from "./category-check.ts";
import type { CoverageCause } from "./coverage.ts";
import { COVERAGE_GATE_STATES, coverageGate, type CoverageGateReport } from "./coverage-gate.ts";
import { CLONE_LEVELS, copiesOf, importersOf, type CloneLevel, type FunctionPlace, type ImportPlace } from "./queries.ts";
import { nearClones, nearCopiesOf, NEAR_MIN_LIKENESS, type NearCopy, type NearGroupPair } from "./near.ts";
import type { CatalogQuery } from "./query.ts";
import type { GhCall } from "./gh.ts";
import { planOfFindings, scanFindings, type IssueDryRun } from "./issue-plan.ts";
import type { Finding } from "./finding.ts";
import { checkOrigin, syncIssues, type IssuesResult } from "./issue-sync.ts";
import { findingsOfRepo, ISSUES_READ_LIMIT, type FindingPlace, type FindingsRead, type IssueStep } from "./issues.ts";
import { fanOutPlan } from "./fan-out.ts";
import { fanOutRun, type FanOutRunResult, type Judge } from "./fan-out-run.ts";
import { changeContext, CONTEXT_BUDGET, type ChangeContext } from "./change-context.ts";
import { ATLAS_GATES, gateUse, type GateReport } from "./gates.ts";
import { graphqlOf } from "./pulls.ts";
import { ratchet, RATCHET_DIMENSIONS, type RatchetReport } from "./ratchet.ts";
import { HISTORY_RULES, ratchetHistory, type RatchetHistory } from "./ratchet-history.ts";
import { RATCHET_STATES, ratchetUse, type RatchetUseReport } from "./ratchet-use.ts";
import { rescanRepo, type RescanResult } from "./rescan.ts";
import type { Catalog } from "./store.ts";
import { tenetExport, type TenetExport } from "./tenets.ts";

/** The effects of a tool with no other effects: it reads the catalog and changes nothing. */
export const CATALOG_READ_EFFECTS: Effects = Object.freeze({ reads: Object.freeze(["catalog"]), writes: Object.freeze([]), idempotent: true, destructive: false });

/** The effects of `atlas.rescan`: it reads a checkout and writes the catalog. A second call with no new commit changes nothing. */
export const CATALOG_WRITE_EFFECTS: Effects = Object.freeze({ reads: Object.freeze(["catalog", "fs"]), writes: Object.freeze(["catalog"]), idempotent: true, destructive: false });

/** The effects of `atlas.ratchet` and `atlas.changeContext`: each one reads a checkout with git and changes nothing. */
export const CHECKOUT_READ_EFFECTS: Effects = Object.freeze({ reads: Object.freeze(["fs"]), writes: Object.freeze([]), idempotent: true, destructive: false });

/** The effects of `atlas.issuePlan`: it reads the catalog or a checkout, and the issues of GitHub. It changes nothing. */
export const ISSUE_PLAN_EFFECTS: Effects = Object.freeze({ reads: Object.freeze(["catalog", "fs", "network"]), writes: Object.freeze([]), idempotent: true, destructive: false });

/** The effects of `atlas.issueSync`: it writes the issues of one repository. A second call makes no second issue of a finding, but it can make the issue of a finding that waits. */
export const ISSUE_SYNC_EFFECTS: Effects = Object.freeze({ reads: Object.freeze(["catalog", "fs", "network"]), writes: Object.freeze(["network"]), idempotent: false, destructive: false });

/** The effects of `atlas.fanOutRun`: it starts a model, which costs tokens, and it adds lines to two files. */
export const FAN_OUT_RUN_EFFECTS: Effects = Object.freeze({ reads: Object.freeze(["catalog", "fs", "network"]), writes: Object.freeze(["fs", "process", "network"]), idempotent: false, destructive: false });

/** The effects of `atlas.apiKinds`, `atlas.apiNames` and `atlas.ratchetUse`: they read files of public repositories on GitHub. */
export const NETWORK_READ_EFFECTS: Effects = Object.freeze({ reads: Object.freeze(["network"]), writes: Object.freeze([]), idempotent: true, destructive: false });

/** The effects of `atlas.categoryCheck`, `atlas.categorySheet` and `atlas.categoryAnswers`: each one calculates from its input only. */
export const NO_EFFECTS: Effects = Object.freeze({ reads: Object.freeze([]), writes: Object.freeze([]), idempotent: true, destructive: false });

/** The most rows that one answer of a tool gives. A larger answer costs the tokens of the agent. */
export const TOOL_ROW_LIMIT = 200;

/** One repository of the catalog, with its current snapshot. */
export interface CatalogRepo {
  readonly repo: string;
  readonly commit: string | null;
  readonly scannedAt: string;
  readonly files: number;
}

/** The copies of a function outside tests at each clone level, the function itself not included. */
export interface CopyCounts {
  readonly exact: number;
  readonly renamed: number;
  readonly shape: number;
}

/** One function that `atlas.find` gives. */
export interface FoundFunction extends FunctionPlace {
  readonly endLine: number;
  readonly kind: string;
  readonly exported: boolean;
  readonly test: boolean;
  readonly nodes: number | null;
  readonly copies: CopyCounts;
  /** The home of the map of homes whose signature the name has, when the repository is not that home. */
  readonly home: { readonly area: string; readonly title: string; readonly packages: readonly string[] } | null;
}

/** The kinds of match of a name for `atlas.find`. */
export const NAME_MATCHES = ["exact", "prefix", "contains"] as const;

export type NameMatch = (typeof NAME_MATCHES)[number];

/** The options of `findFunctions`. */
export interface FindOptions {
  readonly match?: NameMatch | undefined;
  readonly repo?: string | undefined;
  readonly limit?: number | undefined;
}

const HASH = { exact: "s.hash_exact", renamed: "s.hash_renamed", shape: "s.hash_shape" } as const;

/** This function gives the copies outside tests of each hash of one level, in one query. */
async function classSizes(q: CatalogQuery, level: CloneLevel, hashes: readonly string[]): Promise<Map<string, number>> {
  if (hashes.length === 0) return new Map();
  const rows = await q
    .selectFrom("current_file as f")
    .innerJoin("symbol as s", "s.blob", "f.blob")
    .where("f.test", "=", 0)
    .where(HASH[level], "in", [...hashes])
    .select([`${HASH[level]} as hash`, (eb) => eb.fn.countAll<number>().as("n")])
    .groupBy(HASH[level])
    .execute();
  return new Map(rows.map((row) => [String(row.hash), Number(row.n)]));
}

/**
 * This function gives the functions and methods whose name matches `name`, with their copies at each clone level and
 * the home of their name. The order is repository, path and line.
 */
export async function findFunctions(q: CatalogQuery, name: string, options: FindOptions = {}): Promise<FoundFunction[]> {
  const match = options.match ?? "exact";
  let query = q
    .selectFrom("current_file as f")
    .innerJoin("symbol as s", "s.blob", "f.blob")
    .where("s.kind", "in", ["function", "method"]);
  if (match === "exact") query = query.where("s.name", "=", name);
  else if (match === "prefix") query = query.where(sql<number>`substr(s.name, 1, ${name.length}) = ${name}`, "=", 1);
  else query = query.where(sql<number>`instr(s.name, ${name})`, ">", 0);
  if (options.repo !== undefined) query = query.where("f.repo", "=", options.repo);
  const rows = await query
    .select([
      "f.repo as repo",
      "f.path as path",
      "f.test as test",
      "s.qualified_name as name",
      "s.line as line",
      "s.end_line as endLine",
      "s.kind as kind",
      "s.exported as exported",
      "s.nodes as nodes",
      "s.hash_exact as exact",
      "s.hash_renamed as renamed",
      "s.hash_shape as shape",
    ])
    .orderBy("repo")
    .orderBy("path")
    .orderBy("line")
    .limit(Math.min(options.limit ?? 50, TOOL_ROW_LIMIT))
    .execute();
  const sizes = new Map<CloneLevel, Map<string, number>>();
  for (const level of CLONE_LEVELS) {
    const hashes = [...new Set(rows.flatMap((row) => (row[level] === null ? [] : [row[level]])))];
    sizes.set(level, await classSizes(q, level, hashes));
  }
  const copies = (row: (typeof rows)[number], level: CloneLevel): number => {
    const hash = row[level];
    if (hash === null) return 0;
    const size = sizes.get(level)?.get(hash) ?? 0;
    return Math.max(0, size - (row.test === 0 ? 1 : 0));
  };
  return rows.map((row) => {
    const home = homeOf(row.name.slice(row.name.lastIndexOf(".") + 1), row.repo);
    return {
      repo: row.repo,
      path: row.path,
      name: row.name,
      line: row.line,
      endLine: row.endLine,
      kind: row.kind,
      exported: row.exported === 1,
      test: row.test === 1,
      nodes: row.nodes,
      copies: { exact: copies(row, "exact"), renamed: copies(row, "renamed"), shape: copies(row, "shape") },
      home: home === undefined ? null : { area: home.area, title: home.title, packages: [...home.packages] },
    };
  });
}

/** This function gives each repository of the catalog with its current snapshot, in name order. */
export async function catalogRepos(q: CatalogQuery): Promise<CatalogRepo[]> {
  const rows = await q.selectFrom("current_snapshot").select(["repo", "commit", "scanned_at", "files"]).orderBy("repo").execute();
  return rows.map((row) => ({ repo: row.repo, commit: row.commit, scannedAt: row.scanned_at, files: row.files }));
}

const place = z.object({ repo: z.string(), path: z.string(), name: z.string(), line: z.number() });

const ReposOutput: z.ZodType<{ repos: CatalogRepo[] }> = z.object({
  repos: z.array(z.object({ repo: z.string(), commit: z.string().nullable(), scannedAt: z.string(), files: z.number() })),
});

const FindInput = z.object({
  name: z.string().min(1).describe("The name of the function or method, without its class"),
  match: z.enum(NAME_MATCHES).optional().describe("How the name matches: exact (the default), prefix or contains"),
  repo: z.string().optional().describe("Only the functions of this repository"),
  limit: z.number().int().min(1).max(TOOL_ROW_LIMIT).optional().describe("The most functions to give. The default is 50"),
});

const FindOutput: z.ZodType<{ functions: FoundFunction[] }> = z.object({
  functions: z.array(
    place.extend({
      endLine: z.number(),
      kind: z.string(),
      exported: z.boolean(),
      test: z.boolean(),
      nodes: z.number().nullable(),
      copies: z.object({ exact: z.number(), renamed: z.number(), shape: z.number() }).describe("The copies outside tests at each clone level"),
      home: z.object({ area: z.string(), title: z.string(), packages: z.array(z.string()) }).nullable().describe("The home of the name, when it is another repository"),
    }),
  ),
});

const CopiesInput = z.object({
  repo: z.string().describe("The repository of the function"),
  path: z.string().describe("The path of the file of the function"),
  name: z.string().describe("The qualified name of the function, for example Class.method"),
  level: z.enum(["exact", "renamed", "shape"]).optional().describe("exact: the same code; renamed: the same code with other names; shape: the same structure. The default is renamed"),
});

const CopiesOutput: z.ZodType<{ copies: FunctionPlace[] }> = z.object({ copies: z.array(place) });

const minLikeness = z.number().gt(0).max(1).optional().describe(`The smallest likeness: the common statements, by size, divided by the larger function. The default is ${NEAR_MIN_LIKENESS}`);
const nearLimit = z.number().int().min(1).max(TOOL_ROW_LIMIT).optional().describe("The most answers to give. The default is 50");

const NearInput = CopiesInput.omit({ level: true }).extend({ minLikeness, limit: nearLimit });

const NearOutput: z.ZodType<{ near: NearCopy[] }> = z.object({
  near: z.array(
    place.extend({
      likeness: z.number(),
      commonNodes: z.number().describe("The syntax nodes of the common statements"),
      added: z.number().describe("The statements that this function has and the asked one does not"),
      removed: z.number().describe("The statements that the asked function has and this one does not"),
    }),
  ),
});

const NearPairsInput = z.object({ minLikeness, limit: nearLimit });

interface NearPairsValue {
  pairs: (Omit<NearGroupPair, "firstPlaces" | "secondPlaces"> & { firstPlaces: FunctionPlace[]; secondPlaces: FunctionPlace[] })[];
}

const NearPairsOutput: z.ZodType<NearPairsValue> = z.object({
  pairs: z.array(
    z.object({
      likeness: z.number(),
      commonNodes: z.number(),
      onlyFirst: z.number().describe("The statements that only the first functions have"),
      onlySecond: z.number().describe("The statements that only the second functions have"),
      firstPlaces: z.array(place).describe("The functions with one shape. The answer gives at most 5"),
      secondPlaces: z.array(place),
    }),
  ),
});

const HomesInput = z.object({
  area: z.string().optional().describe("Only this area of the map of homes, for example statistics"),
  limit: z.number().int().min(1).max(TOOL_ROW_LIMIT).optional().describe("The most copies to give for each area. The default is 20"),
});

interface HomesOutputValue {
  homes: (Omit<HomeCandidate, "copies" | "home" | "repos"> & { home: string[]; repos: string[]; copies: (FunctionPlace & { nodes: number })[]; more: number })[];
}

const HomesOutput: z.ZodType<HomesOutputValue> = z.object({
  homes: z.array(
    z.object({
      area: z.string(),
      title: z.string(),
      home: z.array(z.string()),
      repo: z.string(),
      state: z.string(),
      repos: z.array(z.string()).describe("The repositories with copies"),
      nodes: z.number(),
      classes: z.number(),
      copies: z.array(place.extend({ nodes: z.number() })),
      more: z.number().describe("The copies of the area that the limit leaves out"),
    }),
  ),
});

const ImportersInput = z.object({ specifier: z.string().min(1).describe("The import specifier, for example node:sqlite or kysely") });

const ImportersOutput: z.ZodType<{ importers: ImportPlace[] }> = z.object({
  importers: z.array(z.object({ repo: z.string(), path: z.string(), line: z.number(), kind: z.string() })),
});

const GatesInput = z.object({});

const GatesOutput: z.ZodType<GateReport> = z.object({
  gates: z.array(
    z.object({
      gate: z.enum(ATLAS_GATES),
      users: z.array(z.object({ repo: z.string(), enforced: z.boolean().describe("False for the mode warn and for a dry run"), steps: z.array(z.object({ path: z.string(), job: z.string(), ref: z.string() })) })),
      without: z.array(z.string()).describe("The repositories with a package and with no step of the gate"),
    }),
  ),
  unread: z.array(z.object({ repo: z.string(), cause: z.string() })).describe("The repositories whose workflows have no full read"),
});

const TenetsInput = z.object({ repo: z.string().optional().describe("Only the rows of this repository. The totals stay the totals of all repositories") });

const TenetsOutput: z.ZodType<TenetExport> = z.object({
  version: z.string(),
  repos: z.number().describe("The repositories of the catalog"),
  checks: z.array(
    z.object({
      id: z.enum(["debt-marker", "pin-drift", "ci-coverage", "pr-age"]),
      tenets: z.array(z.number()),
      dimension: z.string(),
      unit: z.string(),
      rule: z.string().describe("The rule that a unit passes"),
      at: z.string().nullable(),
      total: z.object({ numerator: z.number(), denominator: z.number(), low: z.number().nullable(), high: z.number().nullable() }),
      repos: z.array(z.object({ repo: z.string(), owner: z.string().nullable(), numerator: z.number(), denominator: z.number(), skipped: z.number().optional() })),
      unread: z.array(z.object({ repo: z.string(), owner: z.string().nullable(), cause: z.string() })).describe("The repositories whose read failed. They are not a pass"),
    }),
  ),
});

const meta = (description: string, effects: Effects = CATALOG_READ_EFFECTS) => ({ description, args: [], shorts: {}, output: "json", effects });

const RescanInput = z.object({
  repo: z.string().min(1).describe("The name of a repository of the catalog, for example codeatlas"),
  path: z.string().min(1).describe("The absolute path of a clean clone of the repository. Its remote origin must have the name of the repository"),
});

const RescanOutput: z.ZodType<RescanResult> = z.object({
  repo: z.string(),
  commit: z.string().nullable(),
  before: z.string().nullable().describe("The commit of the snapshot before the rescan"),
  files: z.number(),
  parsed: z.number().describe("The blobs that the rescan parsed. The other files come from the cache"),
  reused: z.number(),
  errors: z.number(),
  ms: z.number(),
});

const FindingsInput = z.object({
  repo: z.string().min(1).describe("The repository, for example codeatlas"),
  owner: z.string().min(1).describe("The GitHub owner of the repository"),
  limit: z.number().int().min(1).max(TOOL_ROW_LIMIT).optional().describe("The most findings to give. The default is 20"),
});

const CategorySampleInput = z.object({
  labels: z.array(GivenLabelSchema).min(1).describe("The labels of the labeler: one category for each function"),
  seed: z.string().min(1).default(CHECK_PLAN.seed),
  size: z.number().int().min(1).default(CHECK_PLAN.size).describe("The most functions of one category"),
});

const CategoryCheckInput = z.object({
  check: CategoryCheckSchema.describe("The drawn functions with the second labels"),
  labels: z.array(GivenLabelSchema).min(1).describe("The labels of the labeler that the draw used"),
  target: z.number().min(0).max(1).default(CHECK_TARGET).describe("The precision that each category needs"),
});

const CategorySheetInput = z.object({ check: CategoryCheckSchema.describe("The check whose functions a person labels") });

const CategoryAnswersInput = z.object({
  check: CategoryCheckSchema.describe("The check that gets the answers"),
  answers: z.array(CheckAnswerSchema).min(1).describe("The lines of the filled sheet"),
});

const CheckShareOutput = z.object({ value: z.number().nullable().describe("It is null when there is no read"), low: z.number(), high: z.number() });

const CategoryCheckOutput: z.ZodType<CategoryCheckResult> = z.object({
  version: z.string(),
  target: z.number(),
  frame: z.number().describe("The functions that the draw can take"),
  checked: z.number(),
  byPerson: z.number().describe("The items that a person settles. With 0, each figure is provisional"),
  open: z.number().describe("The items with no second label"),
  right: CheckShareOutput.describe("The share of the functions with the right category, with the weight of each category"),
  categories: z.array(z.object({ category: z.string(), frame: z.number(), checked: z.number(), right: z.number(), precision: CheckShareOutput, recall: CheckShareOutput, state: z.enum(["pass", "fail", "open", "no-read"]) })),
});

const COVERAGE_CAUSES = ["no-code", "no-tests", "no-coverage-v8", "summary-only", "no-shared-ci", "old-ci", "no-artifact"] as const satisfies readonly CoverageCause[];

const CoverageGateOutput: z.ZodType<CoverageGateReport> = z.object({
  state: z.enum(COVERAGE_GATE_STATES).describe("fail: a repository misses its report. no-read: no one misses it, but a read failed or the catalog has no report"),
  reported: z.number().describe("The number of the repositories with a function report"),
  missing: z.array(z.object({ repo: z.string(), cause: z.enum(COVERAGE_CAUSES), ref: z.string().exactOptional().describe("The pin of the old shared CI") })).describe("The repositories with tests and no function report"),
  unread: z.array(z.object({ repo: z.string(), cause: z.string() })).describe("The repositories with no report and no good read"),
});

const FanOutInput = z.object({
  prompt: z.string().min(1).describe("The version of the prompt, for example purpose-home/1"),
  model: z.string().min(1).describe("The id of the model"),
  budget: z.number().int().min(0).describe("The approved tokens. The plan stays under it"),
  judged: z
    .array(z.object({ subject: z.string().min(1), prompt: z.string().optional(), model: z.string().optional() }))
    .optional()
    .describe("The judgments that are paid: the code hash, the prompt version and the model of each"),
});

const FanOutOutput = z.object({
  subjects: z.number(),
  paid: z.number(),
  open: z.number(),
  openTokens: z.number().describe("The estimated tokens for each function with no judgment"),
  chosen: z.number().describe("The functions that the budget pays"),
  tokens: z.number().describe("The estimated tokens for the chosen functions"),
  next: z.array(z.object({ subject: z.string(), repo: z.string(), path: z.string(), name: z.string(), line: z.number(), endLine: z.number(), copies: z.number() })).describe("The first chosen functions"),
});

const FanOutRunInput = z.object({
  approvals: z.string().min(1).describe("The file of the approvals of a person"),
  approval: z.string().min(1).describe("The id of the approval. It gives the prompt, the model and the tokens"),
  homes: z.string().min(1).describe("The file of the map of homes of the prompt"),
  reposDir: z.string().min(1).describe("The folder with one clone for each repository, at the commit of the catalog"),
  rows: z.string().min(1).describe("The file of the judgments. The run adds its answers to it"),
  ledger: z.string().min(1).describe("The file of the ledger. The run adds the tokens of each call to it"),
  batch: z.number().int().min(1).optional().describe("The functions of one call"),
});

const FanOutRunOutput: z.ZodType<FanOutRunResult> = z.object({
  stop: z.enum(["done", "budget", "fault"]),
  fault: z.string().nullable(),
  batches: z.number(),
  judged: z.number(),
  missing: z.number().describe("The functions that the model got and that have no good answer"),
  unread: z.number().describe("The functions whose code no clone gives"),
  tokens: z.number().describe("The tokens of this run"),
  spent: z.number().describe("The tokens of all the runs of the approval"),
  approved: z.number(),
});

interface FindingsOutputValue {
  place: FindingPlace | null;
  findings: Finding[];
  more: number;
  unread: string[];
}

const FindingsOutput: z.ZodType<FindingsOutputValue> = z.object({
  place: z.object({ owner: z.string(), repo: z.string(), commit: z.string() }).nullable().describe("It is null when the catalog has no read of the repository"),
  findings: z.array(z.object({ key: z.string(), kind: z.string(), title: z.string(), path: z.string(), line: z.number(), endLine: z.number(), value: z.number(), limit: z.number(), places: z.array(z.object({ path: z.string(), line: z.number(), endLine: z.number() })).optional().describe("Each place of a function that is there more than one time") })),
  more: z.number().describe("The findings that the limit leaves out"),
  unread: z.array(z.string()).describe("The files that the parser did not read. Their findings are not known"),
});

const KindCountsSchema = z.object({ names: z.number(), reached: z.number().describe("The names with a procedure"), exempt: z.number().describe("The names that a wrap leaves out with a reason") });

const KindTableSchema = z.partialRecord(z.enum(API_KINDS), KindCountsSchema);

const ApiKindsOutput: z.ZodType<ApiKindsReport> = z.object({
  measuredAt: z.string(),
  homes: z.number().describe("The home packages of the map, with no package of @procedures"),
  totals: KindTableSchema,
  areas: z.array(z.object({ area: z.string(), title: z.string(), packages: z.number(), kinds: KindTableSchema })),
  packages: z.array(
    z.object({
      package: z.string(),
      area: z.string(),
      repo: z.string(),
      path: z.string(),
      entries: z.number(),
      wrapped: z.boolean().describe("True when a generated wrap has the package"),
      kinds: KindTableSchema,
      unmatched: z.array(z.string()).describe("The names of a wrap that the API report does not have"),
    }),
  ),
  noReport: z.array(z.string()).describe("The home packages with no API report"),
  noRead: z.array(z.object({ repo: z.string(), path: z.string().nullable(), reason: z.string() })).describe("The reads that failed. Their packages are in no count"),
});

const ApiNamesInput = z.object({
  package: z.string().min(1).describe("The name of a home package, for example @mark1russell7/packing"),
  kind: z.enum(API_KINDS).optional().describe("Only the declarations of this kind"),
  match: z.enum(["reached", "left-out", "open"]).optional().describe("reached: a procedure reaches the declaration. left-out: a wrap gives a reason. open: no wrap names it"),
  limit: z.number().int().min(1).max(TOOL_ROW_LIMIT).optional().describe("The most declarations of the answer. The default is 50"),
});

const ApiDeclarationSchema: z.ZodType<ApiDeclaration> = z.object({
  name: z.string(),
  entry: z.string().describe("The first entry that exports the declaration"),
  kind: z.enum(API_KINDS),
  procedure: z.string().nullable().describe("The path of the procedure that reaches the declaration"),
  leftOut: z.string().nullable().describe("The reason of the wrap to leave the declaration out"),
});

const ApiNamesOutput = z.object({
  package: z.string(),
  report: z.string().nullable().describe("The repository and the path of the API report. It is null for a package with no report"),
  wrapped: z.boolean(),
  names: z.array(ApiDeclarationSchema),
  more: z.number().describe("The declarations that the limit leaves out"),
  unmatched: z.array(z.string()).describe("The names of a wrap that the API report does not have"),
});

const IssuePlanInput = z.object({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/).describe("The owner and the name of the repository, for example metrograph-labs/codeatlas"),
  path: z.string().min(1).optional().describe("The absolute path of a clean checkout of the repository. With no path, the findings come from the catalog"),
  limit: z.number().int().min(0).max(TOOL_ROW_LIMIT).optional().describe("The most new issues of the plan. The default is 1"),
});

const issueText = { key: z.string(), title: z.string(), body: z.string() };

const IssueSteps: z.ZodType<IssueStep> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("create"), ...issueText }),
  z.object({ kind: z.enum(["update", "reopen"]), number: z.number(), ...issueText }),
  z.object({ kind: z.literal("close"), key: z.string(), number: z.number(), body: z.string(), reason: z.enum(["completed", "not planned"]), comment: z.string() }),
]);

const issuePlanFields = {
  repo: z.string(),
  commit: z.string(),
  findings: z.number(),
  steps: z.array(IssueSteps).describe(`The steps that bring the issues in step with the findings. atlas.issuePlan does not do them, and atlas.issueSync does. The tool reads at most ${ISSUES_READ_LIMIT} issues`),
  waiting: z.number().describe("The findings with no issue that the limit leaves out"),
  noRead: z.array(z.number()).describe("The open issues of a file that the parser did not read. They stay as they are"),
  precision: z.array(z.object({ kind: z.string(), right: z.number(), judged: z.number(), precision: z.number().nullable(), low: z.number().nullable() })).describe("The verdicts of the owner on each kind of finding"),
};

const IssuePlanOutput: z.ZodType<IssueDryRun> = z.object(issuePlanFields);

const IssueSyncOutput: z.ZodType<IssuesResult> = z.object({ ...issuePlanFields, applied: z.boolean(), created: z.array(z.string()).describe("The address of each new issue") });

const RatchetInput = z.object({
  path: z.string().min(1).describe("The absolute path of a checkout of the repository"),
  base: z.string().min(1).optional().describe("The branch or commit that the change goes into, for example origin/main. The default is the main branch of origin, and in CI the commit before the change"),
  head: z.string().min(1).optional().describe("The changed commit. The default is HEAD"),
  coverage: z.string().min(1).optional().describe("The absolute path of the folder with the coverage report of the base (coverage-final.json). With it, a hotspot cannot get more complex"),
});

const ChangeContextInput = RatchetInput.omit({ coverage: true }).extend({
  budget: z.number().int().min(1).max(100_000).optional().describe(`The most tokens of the blocks of code. The default is ${CONTEXT_BUDGET}`),
});

const ChangeContextOutput: z.ZodType<ChangeContext> = z.object({
  base: z.string(),
  head: z.string(),
  files: z.number().describe("The changed sources outside the tests"),
  changed: z.number().describe("The changed functions of these files"),
  functions: z.number().describe("The changed functions that have a caller or a callee"),
  blocks: z.number().describe("The callers and callees that the text shows"),
  dropped: z.number().describe("The callers and callees that did not fit in the budget"),
  tokens: z.number().describe("The estimate of the tokens of the text"),
  text: z.string().describe("The list of the changed functions, then one block of code for each caller and callee"),
});

const RatchetNumbers = z.object({ cognitive: z.number(), cyclomatic: z.number(), depth: z.number() });

const RatchetRows = z.array(
  z.object({ path: z.string(), name: z.string(), line: z.number(), dimension: z.enum(RATCHET_DIMENSIONS), before: z.number().nullable(), after: z.number(), limit: z.number() }),
);

const RatchetOutput: z.ZodType<RatchetReport> = z.object({
  version: z.string(),
  base: z.string(),
  head: z.string(),
  limits: RatchetNumbers,
  files: z.number(),
  functions: z.number(),
  allowed: z.array(z.object({ function: z.string(), reason: z.string() })),
  unread: z.array(z.object({ path: z.string(), side: z.enum(["before", "after"]), error: z.string() })),
  added: RatchetRows.describe("The new functions over a limit"),
  worse: RatchetRows.describe("The functions with more excess than before"),
  rise: RatchetNumbers.describe("The change of the total excess over the limits"),
  hotspots: z
    .object({
      limit: z.number(),
      functions: z.number(),
      valued: z.number(),
      grown: z.array(z.object({ path: z.string(), name: z.string(), line: z.number(), hotspot: z.number(), before: z.number(), after: z.number() })),
    })
    .nullable()
    .describe("The hotspots that are more complex than before, or null with no coverage report"),
  verdict: z.enum(["pass", "fail", "no-read"]),
});

const RatchetHistoryInput = z.object({
  paths: z.array(z.string().min(1)).min(1).max(TOOL_ROW_LIMIT).describe("The absolute paths of the checkouts, each with the history of its last changes"),
  head: z.string().min(1).optional().describe("The branch or commit of each checkout. The default is origin/HEAD, or else HEAD"),
  changes: z.number().int().min(1).max(1000).optional().describe("The last changes of each checkout to replay. The default is 40"),
});

const shareFields = {
  broken: z.number().describe("The changes that the ratchet refuses"),
  compared: z.number(),
  share: z.number().nullable().describe("It is null with fewer than 5 compared changes"),
  low: z.number(),
  high: z.number(),
};

const RuleCounts = z.object({ added: z.number(), crossed: z.number(), rise: z.number() });

const RatchetHistoryOutput: z.ZodType<RatchetHistory> = z.object({
  version: z.string(),
  ratchet: z.string(),
  limits: RatchetNumbers,
  repos: z.array(z.object({ repo: z.string(), head: z.string(), changes: z.number(), compared: z.number(), broken: z.number() })),
  total: z.object(shareFields),
  rules: RuleCounts.describe("The changes that break each rule"),
  only: RuleCounts.describe("The changes that break this rule only"),
  tried: z.array(z.object({ ...shareFields, dimension: z.enum(RATCHET_DIMENSIONS), limit: z.number(), current: z.boolean() })).describe("The share for each limit that the replay tried"),
  breaks: z.array(z.object({ repo: z.string(), commit: z.string(), rules: z.array(z.enum(HISTORY_RULES)) })),
  noRead: z.array(z.object({ repo: z.string(), commit: z.string(), cause: z.string() })),
});

const RatchetUseOutput: z.ZodType<RatchetUseReport> = z.object({
  repositories: z.number().describe("The public repositories that are not a fork, are not archived and got a read"),
  gated: z.number().describe("The repositories with a package whose default branch has a required check"),
  requiring: z.number().describe("The repositories of gated that run the ratchet in a required check"),
  users: z.array(
    z.object({
      owner: z.string(),
      repo: z.string(),
      packages: z.number(),
      required: z.array(z.string()).describe("The names of the required checks"),
      state: z.enum(RATCHET_STATES).describe("required: a required check fails with the ratchet. enforced: a job fails, but no required check needs it. shown: it cannot fail its job"),
      jobs: z.array(z.object({ path: z.string(), job: z.string(), state: z.enum(["required", "enforced", "shown"]), check: z.string().nullable() })),
    }),
  ),
  ungated: z.array(z.string()).describe("The repositories with a package whose default branch has no required check. They are not in gated"),
  unread: z.array(z.object({ name: z.string(), cause: z.string() })),
});

/** The options of `atlasTools`. */
export interface AtlasToolsOptions {
  /** A catalog that the tools can write. With it, the package has `atlas.rescan`. */
  readonly writable?: Catalog | undefined;
  /** With true, the package has `atlas.issueSync`, which writes the issues of a repository on GitHub. */
  readonly writeIssues?: boolean | undefined;
  /** The model of `atlas.fanOutRun`. With it, the package has that procedure. The MCP server does not give it, because each call costs tokens. */
  readonly judge?: Judge | undefined;
  /** The call of the GitHub CLI. The default is `gh`. */
  readonly github?: GhCall | undefined;
}

/** This function gives the package of the tools over the catalog that `q` reads. */
export function atlasTools(q: CatalogQuery, options: AtlasToolsOptions = {}): PackageDefinition {
  const writable = options.writable;
  const readFindings = async (slug: string, path: string | undefined): Promise<FindingsRead | null> => {
    const [owner = "", repo = ""] = slug.split("/");
    return path === undefined ? await findingsOfRepo(q, repo, owner) : await scanFindings(path, owner, repo);
  };
  const issueSync =
    options.writeIssues !== true
      ? []
      : [
          createProcedure()
            .path(["atlas", "issueSync"])
            .input(IssuePlanInput)
            .output(IssueSyncOutput)
            .meta(meta("Bring the GitHub issues of one repository in step with its findings: make, update, open again and close. It writes on GitHub, so read atlas.issuePlan first", ISSUE_SYNC_EFFECTS))
            .handler(async (input) => {
              if (input.path !== undefined) checkOrigin(input.path, input.repo);
              return await syncIssues(input.repo, await readFindings(input.repo, input.path), { limit: input.limit, apply: true, call: options.github });
            })
            .build(),
        ];
  const judge = options.judge;
  const fanOutRuns =
    judge === undefined
      ? []
      : [
          createProcedure()
            .path(["atlas", "fanOutRun"])
            .input(FanOutRunInput)
            .output(FanOutRunOutput)
            .meta(meta("Judge the open functions with a model, under the tokens that a person approved. Read atlas.fanOut first", FAN_OUT_RUN_EFFECTS))
            .handler(async (input) => await fanOutRun(q, input, judge))
            .build(),
        ];
  const rescan =
    writable === undefined
      ? []
      : [
          createProcedure()
            .path(["atlas", "rescan"])
            .input(RescanInput)
            .output(RescanOutput)
            .meta(meta("Scan one repository of the catalog again from a local clone. Only new blobs are parsed", CATALOG_WRITE_EFFECTS))
            .handler(async (input) => rescanRepo(writable, input.repo, input.path))
            .build(),
        ];
  return definePackage("codeatlas", [
    ...rescan,
    ...fanOutRuns,
    ...issueSync,
    createProcedure()
      .path(["atlas", "repos"])
      .input(z.object({}))
      .output(ReposOutput)
      .meta(meta("Give each repository of the catalog with the commit and the time of its scan"))
      .handler(async () => ({ repos: await catalogRepos(q) }))
      .build(),
    createProcedure()
      .path(["atlas", "find"])
      .input(FindInput)
      .output(FindOutput)
      .meta(meta("Find functions by name in all repositories, with their copies at each clone level and the home of the name"))
      .handler(async (input) => ({ functions: await findFunctions(q, input.name, input) }))
      .build(),
    createProcedure()
      .path(["atlas", "copies"])
      .input(CopiesInput)
      .output(CopiesOutput)
      .meta(meta("Give the copies of one function in all repositories at one clone level"))
      .handler(async (input) => ({ copies: (await copiesOf(q, input, input.level ?? "renamed")).slice(0, TOOL_ROW_LIMIT) }))
      .build(),
    createProcedure()
      .path(["atlas", "near"])
      .input(NearInput)
      .output(NearOutput)
      .meta(meta("Give the near copies of one function in all repositories: functions that differ from it by some statements"))
      .handler(async (input) => ({ near: await nearCopiesOf(q, input, { minLikeness: input.minLikeness, limit: input.limit ?? 50 }) }))
      .build(),
    createProcedure()
      .path(["atlas", "nearPairs"])
      .input(NearPairsInput)
      .output(NearPairsOutput)
      .meta(meta("Give the pairs of near copies outside tests in all repositories, the most common code first"))
      .handler(async (input) => {
        const pairs = await nearClones(q, { minLikeness: input.minLikeness, limit: input.limit ?? 50 });
        return { pairs: pairs.map((pair) => ({ ...pair, firstPlaces: pair.firstPlaces.slice(0, 5), secondPlaces: pair.secondPlaces.slice(0, 5) })) };
      })
      .build(),
    createProcedure()
      .path(["atlas", "homes"])
      .input(HomesInput)
      .output(HomesOutput)
      .meta(meta("Give the functions outside their home of the map of homes, for each home, the most nodes first"))
      .handler(async (input) => {
        const limit = input.limit ?? 20;
        const all = await homeCandidates(q);
        const homes = all.filter((home) => input.area === undefined || home.area === input.area);
        return {
          homes: homes.map((home) => ({
            ...home,
            home: [...home.home],
            repos: [...home.repos],
            copies: home.copies.slice(0, limit).map((copy) => ({ repo: copy.repo, path: copy.path, name: copy.name, line: copy.line, nodes: copy.nodes })),
            more: Math.max(0, home.copies.length - limit),
          })),
        };
      })
      .build(),
    createProcedure()
      .path(["atlas", "findings"])
      .input(FindingsInput)
      .output(FindingsOutput)
      .meta(meta("Give the findings of one repository, the most important first: the functions over the limit of the cognitive complexity, and the functions that are there more than one time with the same code"))
      .handler(async (input) => {
        const read = await findingsOfRepo(q, input.repo, input.owner);
        const limit = input.limit ?? 20;
        const findings = read?.findings ?? [];
        return { place: read?.place ?? null, findings: findings.slice(0, limit), more: Math.max(0, findings.length - limit), unread: [...(read?.unread ?? [])] };
      })
      .build(),
    createProcedure()
      .path(["atlas", "apiKinds"])
      .input(z.object({}))
      .output(ApiKindsOutput)
      .meta(meta("Count the public API of each home package by kind, with the share that a procedure reaches. It makes some hundred GitHub calls", NETWORK_READ_EFFECTS))
      .handler(async () => apiKinds(ghFiles(options.github), new Date().toISOString()))
      .build(),
    createProcedure()
      .path(["atlas", "apiNames"])
      .input(ApiNamesInput)
      .output(ApiNamesOutput)
      .meta(meta("Match each declaration of the public API of one home package to the procedure that reaches it", NETWORK_READ_EFFECTS))
      .handler(async (input) => {
        const read = await apiDeclarations(ghFiles(options.github), input.package);
        const matchOf = (row: ApiDeclaration): string => (row.procedure !== null ? "reached" : row.leftOut !== null ? "left-out" : "open");
        const rows = (read?.declarations ?? []).filter((row) => (input.kind === undefined || row.kind === input.kind) && (input.match === undefined || matchOf(row) === input.match));
        const limit = input.limit ?? 50;
        return { package: input.package, report: read === null ? null : `${read.repo}/${read.path}`, wrapped: read?.wrapped ?? false, names: rows.slice(0, limit), more: Math.max(0, rows.length - limit), unmatched: [...(read?.unmatched ?? [])] };
      })
      .build(),
    createProcedure()
      .path(["atlas", "issuePlan"])
      .input(IssuePlanInput)
      .output(IssuePlanOutput)
      .meta(meta("Plan the GitHub issues of the findings of one repository, and write nothing: the issues to make, to update and to close", ISSUE_PLAN_EFFECTS))
      .handler(async (input) => planOfFindings(input.repo, await readFindings(input.repo, input.path), input.limit, options.github))
      .build(),
    createProcedure()
      .path(["atlas", "ratchet"])
      .input(RatchetInput)
      .output(RatchetOutput)
      .meta(meta("Check a change before its pull request: no new function over a limit, and no rise of the total excess of the repository", CHECKOUT_READ_EFFECTS))
      .handler(async (input) => ratchet({ root: input.path, base: input.base, head: input.head, coverage: input.coverage }))
      .build(),
    createProcedure()
      .path(["atlas", "changeContext"])
      .input(ChangeContextInput)
      .output(ChangeContextOutput)
      .meta(meta("Give the code around a change in a local checkout: the functions that each changed function calls, and the functions that call it. Read it before you review a diff", CHECKOUT_READ_EFFECTS))
      .handler(async (input) => changeContext({ root: input.path, base: input.base, head: input.head, budget: input.budget }))
      .build(),
    createProcedure()
      .path(["atlas", "ratchetHistory"])
      .input(RatchetHistoryInput)
      .output(RatchetHistoryOutput)
      .meta(meta("Replay the ratchet on the last changes of local checkouts: the share that each rule and each limit refuses", CHECKOUT_READ_EFFECTS))
      .handler(async (input) => ratchetHistory({ roots: input.paths, head: input.head, changes: input.changes }))
      .build(),
    createProcedure()
      .path(["atlas", "ratchetUse"])
      .input(z.object({}))
      .output(RatchetUseOutput)
      .meta(meta("Give the public repositories that cannot merge past the ratchet, from their rulesets and workflows, and the ones that can", NETWORK_READ_EFFECTS))
      .handler(async () => (await ratchetUse(undefined, options.github === undefined ? undefined : graphqlOf(options.github))).report)
      .build(),
    createProcedure()
      .path(["atlas", "importers"])
      .input(ImportersInput)
      .output(ImportersOutput)
      .meta(meta("Give each import of a specifier in all repositories, test files included"))
      .handler(async (input) => ({ importers: (await importersOf(q, input.specifier)).slice(0, TOOL_ROW_LIMIT) }))
      .build(),
    createProcedure()
      .path(["atlas", "categorySample"])
      .input(CategorySampleInput)
      .output(CategoryCheckSchema)
      .meta(meta("Draw a check of the categories of a labeler: the same number of functions of each category, with no label shown"))
      .handler(async (input) => categorySample(q, input.labels, input.seed, input.size))
      .build(),
    createProcedure()
      .path(["atlas", "categorySheet"])
      .input(CategorySheetInput)
      .output(CategorySheetSchema)
      .meta(meta("Give the blind sheet of a check for a person: the functions that no person settled, with no label of an agent", NO_EFFECTS))
      .handler(async (input) => categorySheet(input.check))
      .build(),
    createProcedure()
      .path(["atlas", "categoryAnswers"])
      .input(CategoryAnswersInput)
      .output(CategoryCheckSchema)
      .meta(meta("Put the answers of a person into a check. It refuses an unknown function, an unknown category and a second answer that differs", NO_EFFECTS))
      .handler(async (input) => categoryAnswers(input.check, input.answers))
      .build(),
    createProcedure()
      .path(["atlas", "categoryCheck"])
      .input(CategoryCheckInput)
      .output(CategoryCheckOutput)
      .meta(meta("Give the precision and the recall of each category of a labeler from a check, with the weight of each category", NO_EFFECTS))
      .handler(async (input) => categoryCheck(input.check, input.labels, input.target))
      .build(),
    createProcedure()
      .path(["atlas", "fanOut"])
      .input(FanOutInput)
      .output(FanOutOutput)
      .meta(meta("Plan the next model judgments of functions under a budget of tokens. It starts no model, and it leaves out each judgment that is paid"))
      .handler(async (input) => {
        const { subjects, paid, open, openTokens, tokens, batches } = await fanOutPlan(q, input.judged ?? [], input);
        const chosen = batches.flat();
        const next = chosen.slice(0, TOOL_ROW_LIMIT).map(({ subject, repo, path, name, line, endLine, copies }) => ({ subject, repo, path, name, line, endLine, copies }));
        return { subjects, paid, open, openTokens, chosen: chosen.length, tokens, next };
      })
      .build(),
    createProcedure()
      .path(["atlas", "gates"])
      .input(GatesInput)
      .output(GatesOutput)
      .meta(meta("Give the repositories that run each gate of the atlas in their CI, and the repositories with a package and no gate"))
      .handler(async () => gateUse(q))
      .build(),
    createProcedure()
      .path(["atlas", "coverageGate"])
      .input(z.object({}))
      .output(CoverageGateOutput)
      .meta(meta("Tell if each repository with tests has a function report of its coverage, and give the repositories with none"))
      .handler(async () => coverageGate(q))
      .build(),
    createProcedure()
      .path(["atlas", "tenets"])
      .input(TenetsInput)
      .output(TenetsOutput)
      .meta(meta("Give the tenet checks: for each quality check, the units that pass and the units that apply in each repository"))
      .handler(async (input) => {
        const result = await tenetExport(q);
        if (input.repo === undefined) return result;
        const own = (row: { readonly repo: string }): boolean => row.repo === input.repo;
        return { ...result, checks: result.checks.map((check) => ({ ...check, repos: check.repos.filter(own), unread: check.unread.filter(own) })) };
      })
      .build(),
  ]);
}
