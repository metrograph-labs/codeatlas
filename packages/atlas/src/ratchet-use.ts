/**
 * The use of the ratchet in the checks of the ruleset of GitHub (CA18 of `docs/ROADMAP.md`). A ratchet that no check of the ruleset
 * runs holds no gain: a change with a broken rule merges. `gates.ts` tells which workflows run the ratchet. This module
 * also reads the rulesets, so it tells which repositories cannot merge past it.
 *
 * A gated package is a package of a public repository that is not a fork and not archived. The default branch of the repository has an
 * active ruleset with a check of the ruleset.
 *
 * A job can also call a shared workflow that runs the ratchet. `shared-workflow.ts` reads that workflow at the commit of
 * the call, so one step in a shared CI counts for each repository that calls it. A call of a workflow of the same
 * repository counts too.
 */
import { matchesGlob } from "node:path";
import { diagnostics } from "@mark1russell7/otel-ts/log";
import { metrics } from "@opentelemetry/api";
import { parseYaml } from "@procedures/json";
import * as z from "zod";
import { ATLAS_REPO, onPullRequest, passesOnFail } from "./gates.ts";
import { ATLAS_SCOPE } from "./gh.ts";
import { LOGINS } from "./owners.ts";
import { cell } from "./planned.ts";
import { ghGraphql, type GraphqlCall } from "./pulls.ts";
import { filled, inputsOf, isSharedCall, sharedTexts } from "./shared-workflow.ts";
import { spanOf } from "./span.ts";

const diagnostic = diagnostics(ATLAS_SCOPE);

/** The gauge of the repositories with a gated package, by the state of the ratchet. */
export const RATCHET_USE_METRIC: string = "codeatlas.ratchet.use.repositories";

/** The metric of the duration of a read, in seconds, by the outcome: ok, no-read or failed. */
export const RATCHET_USE_DURATION_METRIC: string = "codeatlas.ratchet.use.duration";

/** The repositories of one page. Each one brings the text of its workflows, and GitHub ends a larger query with a 502. */
export const USE_PAGE = 8;

/**
 * The state of the ratchet in a repository. `required`: a check of the ruleset fails with it. `enforced`: a job of pull
 * requests fails, but no check of the ruleset needs that job. `shown`: it runs and cannot fail the job. `none`: no job runs it.
 */
export const RATCHET_STATES = ["required", "enforced", "shown", "none"] as const;
export type RatchetState = (typeof RATCHET_STATES)[number];

/** One workflow file. */
export interface WorkflowText {
  readonly path: string;
  readonly text: string;
}

/** The facts of one repository that the state comes from. */
export interface RepoGates {
  readonly owner: string;
  readonly repo: string;
  /** The names of the packages: the root `package.json` and each folder of `packages`. */
  readonly packages: readonly string[];
  /** The names of the checks of the ruleset of the default branch. */
  readonly required: readonly string[];
  readonly workflows: readonly WorkflowText[];
  /** The script `lint` of the root `package.json`, or an empty text. */
  readonly lint: string;
  /** The texts of the shared workflows that the jobs call, by the field `uses` of the job. Without it, no call counts. */
  readonly shared?: ReadonlyMap<string, string>;
}

/** One job that runs the ratchet. */
export interface RatchetJob {
  readonly path: string;
  readonly job: string;
  readonly state: Exclude<RatchetState, "none">;
  /** The check of the ruleset that needs the job, or null. */
  readonly check: string | null;
}

/** The use of the ratchet in one repository. */
export interface RatchetUser {
  readonly owner: string;
  readonly repo: string;
  readonly packages: number;
  readonly required: readonly string[];
  readonly state: RatchetState;
  readonly jobs: readonly RatchetJob[];
}

/** The answer over all owners. The two counts of the gate are `gated` and `requiring`. */
export interface RatchetUseReport {
  /** The public repositories that are not a fork, are not archived and got a read. */
  readonly repositories: number;
  /** The repositories with a gated package. */
  readonly gated: number;
  /** The repositories with a gated package that run the ratchet in a check of the ruleset. */
  readonly requiring: number;
  /** The repositories with a gated package. */
  readonly users: readonly RatchetUser[];
  /** The repositories with a package and no check of the ruleset. No check there can need the ratchet, so they are not in `gated`. */
  readonly ungated: readonly string[];
  /** The repositories and the owners with no read, each with its cause. */
  readonly unread: readonly { readonly name: string; readonly cause: string }[];
}

const Text = z.union([z.string(), z.number(), z.boolean()]).nullish();
const Step = z.object({ uses: z.string().nullish(), if: Text, "continue-on-error": Text, run: z.string().nullish(), with: z.record(z.string(), z.unknown()).nullish(), env: z.record(z.string(), z.unknown()).nullish() });
const Job = z.object({
  name: Text,
  uses: z.string().nullish(),
  if: Text,
  needs: z.union([z.string(), z.array(z.string())]).nullish(),
  "continue-on-error": Text,
  with: z.record(z.string(), z.unknown()).nullish(),
  steps: z.array(Step).nullish(),
});
const Workflow = z.object({ on: z.unknown(), jobs: z.record(z.string(), Job).nullish() });
type Job = z.infer<typeof Job>;
type Step = z.infer<typeof Step>;

const RATCHET = /^(?:metrograph-labs\/codeatlas\/|\.\/)\.github\/actions\/ratchet(?:@\S+)?$/;
const SHARED_CI = /\/\.github\/workflows\/reusable-ci\.yml@/;
const LINT_RATCHET = /\bcli\.ts ratchet(?=\s|$)(?!.*--warn)/;
/** The conditions that let a job run after a failed job. */
const AFTER_FAIL = /\balways\(\)|!\s*cancelled\(\)/;
/** The condition that is true for each pull request. */
const PULL_ONLY = /^(?:\$\{\{\s*)?github\.event_name\s*==\s*'pull_request'(?:\s*\}\})?$/;

// A job or a step that its condition skips passes a check of the ruleset, so only a condition that is true for each pull request counts
const conditional = (value: unknown): boolean => value !== undefined && value !== null && value !== true && !PULL_ONLY.test(String(value)) && !/^(?:\$\{\{\s*)?(?:always\(\)|!\s*cancelled\(\))(?:\s*\}\})?$/.test(String(value));

/** This function tells if the job runs the script `lint` through the shared CI. */
function runsLint(job: Job): boolean {
  const scripts = job.with?.["scripts"];
  return SHARED_CI.test(job.uses ?? "") && (scripts === undefined || String(scripts).split(/\s+/).includes("lint"));
}

/** This function tells if a step that runs the ratchet fails its job for a broken rule. */
function stepFails(step: Step): boolean {
  return !passesOnFail(step["continue-on-error"]) && !conditional(step.if) && [undefined, null, "fail"].includes(step.with?.["mode"] as string | undefined);
}

type Run = "fails" | "shows" | undefined;

/** The text of the workflow that a job calls, and the facts that its jobs see. */
interface CalledWorkflow {
  readonly text: string;
  readonly facts: RepoGates;
}

/** This function gives the workflow that a job calls: a file of the same repository, or a shared workflow. */
function calledOf(job: Job, facts: RepoGates): CalledWorkflow | undefined {
  const uses = job.uses ?? "";
  const own = facts.workflows.find((file) => `./${file.path}` === uses);
  // A workflow cannot call itself, so its own jobs do not see it
  if (own !== undefined) return { text: own.text, facts: { ...facts, workflows: facts.workflows.filter((file) => file !== own) } };
  const text = facts.shared?.get(uses);
  // The local form of an action in a shared workflow is an action of the caller, so the name of the repository stays empty
  return text === undefined ? undefined : { text, facts: { ...facts, repo: "", workflows: [], shared: new Map() } };
}

/**
 * This function tells how the workflow that a job calls runs the ratchet. A job of that workflow that fails also fails the
 * caller. A call inside a shared workflow does not count.
 */
function calledRun(job: Job, facts: RepoGates): Run {
  const called = calledOf(job, facts);
  if (called === undefined) return undefined;
  const { on, jobs } = Workflow.parse(parseYaml(called.text));
  const inputs = inputsOf(on, job.with ?? {});
  const withMode = (step: Step): Step => ({ ...step, with: { ...step.with, mode: filled(step.with?.["mode"], inputs) } });
  const runs = Object.values(jobs ?? {}).map((one) => runOf({ ...one, steps: (one.steps ?? []).map(withMode) }, called.facts));
  return runs.find((run) => run === "fails") ?? runs.find((run) => run === "shows");
}

/** This function tells how a job runs the ratchet, or gives undefined when it does not run it. */
function runOf(job: Job, facts: RepoGates): Run {
  const local = facts.repo === ATLAS_REPO;
  const steps = (job.steps ?? []).filter((step) => RATCHET.test(step.uses ?? "") && (local || !step.uses?.startsWith("./")));
  // The shared CI runs the script lint of the repository, and only the atlas has the ratchet in it
  const shared = local && runsLint(job) && LINT_RATCHET.test(facts.lint);
  const called = calledRun(job, facts);
  if (steps.length === 0 && !shared && called === undefined) return undefined;
  const fails = shared || called === "fails" || steps.some(stepFails);
  return fails && !passesOnFail(job["continue-on-error"]) && !conditional(job.if) ? "fails" : "shows";
}

const needsOf = (job: Job): readonly string[] => (typeof job.needs === "string" ? [job.needs] : (job.needs ?? []));

/** This function tells if a summary job fails with a job that it needs. It runs after a fail, and a step of it reads the results. */
function summarizes(job: Job): boolean {
  return AFTER_FAIL.test(String(job.if ?? "")) && (job.steps ?? []).some((step) => /\bneeds\b/.test(JSON.stringify([step.run, step.with, step.env])) && !passesOnFail(step["continue-on-error"]));
}

/** This function tells if a job has the check name `check`. The name can be an expression that gives the check for a ready pull request. */
function hasCheck(id: string, job: Job, check: string): boolean {
  const name = String(job.name ?? id);
  return name === check || (name.includes("${{") && name.includes(`'${check}'`));
}

/** This function gives the check of the ruleset that fails with the job `id`, or null. */
function requiredCheck(id: string, jobs: Readonly<Record<string, Job>>, required: readonly string[]): string | null {
  for (const [other, job] of Object.entries(jobs)) {
    const check = required.find((name) => hasCheck(other, job, name));
    if (check !== undefined && (other === id || (needsOf(job).includes(id) && summarizes(job)))) return check;
  }
  return null;
}

/** This function gives the jobs of one workflow that run the ratchet. It throws when the text is not a workflow. */
export function ratchetJobsOf(file: WorkflowText, facts: RepoGates): RatchetJob[] {
  const { on, jobs } = Workflow.parse(parseYaml(file.text));
  const pulls = onPullRequest(on);
  return Object.entries(jobs ?? {}).flatMap(([id, job]): RatchetJob[] => {
    const run = runOf(job, facts);
    if (run === undefined) return [];
    if (run === "shows" || !pulls) return [{ path: file.path, job: id, state: "shown", check: null }];
    const check = requiredCheck(id, jobs ?? {}, facts.required);
    return [{ path: file.path, job: id, state: check === null ? "enforced" : "required", check }];
  });
}

/** This function gives the workflow of pull requests that has a job with the check name `check`, or undefined. */
export function workflowOfCheck(facts: Pick<RepoGates, "workflows">, check: string): WorkflowText | undefined {
  return facts.workflows.find((file) => {
    const { on, jobs } = Workflow.parse(parseYaml(file.text));
    return onPullRequest(on) && Object.entries(jobs ?? {}).some(([id, job]) => hasCheck(id, job, check));
  });
}

/** This function gives the use of the ratchet in one repository. It throws when a workflow does not parse. */
export function ratchetUserOf(facts: RepoGates): RatchetUser {
  const jobs = facts.workflows.flatMap((file) => {
    try {
      return ratchetJobsOf(file, facts);
    } catch {
      throw new Error(`The workflow does not parse: ${file.path}`);
    }
  });
  const state = RATCHET_STATES.find((one) => jobs.some((job) => job.state === one)) ?? "none";
  return { owner: facts.owner, repo: facts.repo, packages: facts.packages.length, required: facts.required, state, jobs };
}

const Blob = z.object({ text: z.string().nullish(), isTruncated: z.boolean().nullish() }).nullish();
const Tree = z.object({ entries: z.array(z.object({ name: z.string(), type: z.string(), object: Blob })).nullish() }).nullish();
/** A ruleset of a repository, as the GraphQL API gives it. */
export interface RepositoryRuleset {
  readonly name: string;
  readonly enforcement: string;
  readonly target?: string | null | undefined;
  readonly conditions?: { readonly refName?: { readonly include: readonly string[]; readonly exclude: readonly string[] } | null | undefined } | null | undefined;
  readonly rules: { readonly nodes: readonly { readonly parameters?: { readonly requiredStatusChecks?: readonly { readonly context: string }[] | undefined } | null | undefined }[] };
}

const Ruleset: z.ZodType<RepositoryRuleset> = z.object({
  name: z.string(),
  enforcement: z.string(),
  target: z.string().nullish(),
  conditions: z.object({ refName: z.object({ include: z.array(z.string()), exclude: z.array(z.string()) }).nullish() }).nullish(),
  rules: z.object({ nodes: z.array(z.object({ parameters: z.object({ requiredStatusChecks: z.array(z.object({ context: z.string() })).optional() }).nullish() })) }),
});
const Repository = z.object({
  name: z.string(),
  defaultBranchRef: z.object({ name: z.string() }).nullable(),
  rulesets: z.object({ totalCount: z.number(), nodes: z.array(Ruleset) }).nullable(),
  manifest: Blob,
  packages: Tree,
  workflows: Tree,
});
type Repository = z.infer<typeof Repository>;
const Reply = z.object({
  errors: z.array(z.object({ message: z.string() })).optional(),
  data: z.object({ repositoryOwner: z.object({ repositories: z.object({ pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }), nodes: z.array(z.unknown()) }) }).nullable() }).nullish(),
});
const Manifest = z.object({ name: z.string().optional(), scripts: z.record(z.string(), z.string()).optional() });

const RULESETS = 50;

const USE_QUERY = `query($login: String!, $after: String) {
  repositoryOwner(login: $login) {
    repositories(first: ${USE_PAGE}, after: $after, privacy: PUBLIC, isArchived: false, isFork: false, ownerAffiliations: OWNER, orderBy: { field: NAME, direction: ASC }) {
      pageInfo { hasNextPage endCursor }
      nodes {
        name
        defaultBranchRef { name }
        rulesets(first: ${RULESETS}, includeParents: true) {
          totalCount
          nodes {
            name enforcement target
            conditions { refName { include exclude } }
            rules(first: 50) { nodes { parameters { ... on RequiredStatusChecksParameters { requiredStatusChecks { context } } } } }
          }
        }
        manifest: object(expression: "HEAD:package.json") { ... on Blob { text isTruncated } }
        packages: object(expression: "HEAD:packages") { ... on Tree { entries { name type } } }
        workflows: object(expression: "HEAD:.github/workflows") { ... on Tree { entries { name type object { ... on Blob { text isTruncated } } } } }
      }
    }
  }
}`;

/** This function tells if a condition of a ruleset names the default branch `branch`. */
function namesBranch(patterns: readonly string[], branch: string): boolean {
  return patterns.some((pattern) => pattern === "~ALL" || pattern === "~DEFAULT_BRANCH" || matchesGlob(`refs/heads/${branch}`, pattern));
}

/** This function gives the checks of the ruleset of the default branch, from the active rulesets. */
export function requiredChecks(rulesets: readonly RepositoryRuleset[], branch: string): string[] {
  const checks = rulesets
    .filter(({ enforcement, target, conditions }) => enforcement === "ACTIVE" && target === "BRANCH" && namesBranch(conditions?.refName?.include ?? [], branch) && !namesBranch(conditions?.refName?.exclude ?? [], branch))
    .flatMap((ruleset) => ruleset.rules.nodes.flatMap((rule) => rule.parameters?.requiredStatusChecks ?? []));
  return [...new Set(checks.map((check) => check.context))].sort();
}

/** This function gives the text of a blob. A text that GitHub cut is not a read, so it throws. */
function fullTextOf(blob: z.infer<typeof Blob>, path: string): string {
  if (blob?.isTruncated === true || typeof blob?.text !== "string") throw new Error(`GitHub gave no full text of ${path}`);
  return blob.text;
}

/** This function gives the facts of one repository from its node of the reply. */
function factsOfNode(owner: string, node: Repository): RepoGates {
  if (node.rulesets === null) throw new Error("GitHub gave no rulesets.");
  if (node.rulesets.totalCount > node.rulesets.nodes.length) throw new Error(`GitHub gave ${node.rulesets.nodes.length} of ${node.rulesets.totalCount} rulesets.`);
  const manifest = node.manifest == null ? undefined : Manifest.parse(JSON.parse(fullTextOf(node.manifest, "package.json")));
  const folders = (node.packages?.entries ?? []).filter((entry) => entry.type === "tree").map((entry) => entry.name);
  return {
    owner,
    repo: node.name,
    packages: [...(manifest === undefined ? [] : [manifest.name ?? node.name]), ...folders.map((name) => `packages/${name}`)],
    required: node.defaultBranchRef === null ? [] : requiredChecks(node.rulesets.nodes, node.defaultBranchRef.name),
    workflows: (node.workflows?.entries ?? []).filter((entry) => /\.ya?ml$/.test(entry.name)).map((entry) => ({ path: `.github/workflows/${entry.name}`, text: fullTextOf(entry.object, entry.name) })),
    lint: manifest?.scripts?.["lint"] ?? "",
  };
}

const messageOf = (error: unknown): string => String(error instanceof Error ? error.message : error).split("\n")[0] ?? "";

/** The read of the repositories of one owner. */
export interface GatesRead {
  readonly repos: readonly RepoGates[];
  readonly unread: readonly { readonly name: string; readonly cause: string }[];
}

type Page = NonNullable<NonNullable<z.infer<typeof Reply>["data"]>["repositoryOwner"]>["repositories"];

/** This function gives one page of the repositories of an owner. A reply with an error is not a read, also when it has data. */
async function pageOf(login: string, after: string | null, call: GraphqlCall): Promise<Page> {
  const { errors = [], data } = Reply.parse(JSON.parse(await call(USE_QUERY, { login, ...(after === null ? {} : { after }) })));
  if (errors.length > 0) throw new Error(errors.map((error) => error.message).join(" "));
  const page = data?.repositoryOwner?.repositories;
  if (page === undefined) throw new Error(`GitHub has no owner ${login}.`);
  if (page.pageInfo.hasNextPage && page.pageInfo.endCursor === null) throw new Error("A page has no cursor of the next page.");
  return page;
}

/** This function reads the public repositories of one owner that are not a fork and not archived. It throws when a page does not read. */
export async function gatesOfOwner(login: string, call: GraphqlCall = ghGraphql): Promise<GatesRead> {
  const repos: RepoGates[] = [];
  const unread: { name: string; cause: string }[] = [];
  let after: string | null = null;
  do {
    const page: Page = await pageOf(login, after, call);
    for (const node of page.nodes) {
      try {
        repos.push(factsOfNode(login, Repository.parse(node)));
      } catch (error) {
        unread.push({ name: `${login}/${z.object({ name: z.string() }).safeParse(node).data?.name ?? "?"}`, cause: messageOf(error) });
      }
    }
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after !== null);
  return { repos, unread };
}

/** This function reads the repositories of the owners at the same time. The fail of one owner does not stop the read of the others. */
export async function gatesOfOwners(logins: readonly string[] = LOGINS, call: GraphqlCall = ghGraphql): Promise<GatesRead> {
  const reads = await Promise.all(logins.map(async (login) => await gatesOfOwner(login, call).catch((error: unknown): GatesRead => ({ repos: [], unread: [{ name: login, cause: messageOf(error) }] }))));
  return { repos: reads.flatMap((read) => read.repos), unread: reads.flatMap((read) => read.unread) };
}

/** This function tells if a workflow starts for a pull request, or if another workflow can call it. */
const reachable = (on: unknown): boolean => onPullRequest(on) || (typeof on === "object" && on !== null && "workflow_call" in on);

/** This function gives the shared workflows that the jobs of the pull requests of a repository can call. */
function callsOf(facts: RepoGates): string[] {
  if (facts.packages.length === 0 || facts.required.length === 0) return [];
  return facts.workflows.flatMap((file) => {
    try {
      const { on, jobs } = Workflow.parse(parseYaml(file.text));
      return reachable(on) ? Object.values(jobs ?? {}).flatMap(({ uses }) => (typeof uses === "string" && isSharedCall(uses) ? [uses] : [])) : [];
    } catch {
      // The report names a workflow that does not parse
      return [];
    }
  });
}

/** This function adds the texts of the shared workflows. A repository that calls one with no read is in `unread`, because its state is not known. */
export async function withShared(read: GatesRead, call: GraphqlCall = ghGraphql): Promise<GatesRead> {
  const calls = new Map(read.repos.map((facts) => [facts, callsOf(facts)]));
  const { texts, failed } = await sharedTexts([...calls.values()].flat(), call);
  const repos: RepoGates[] = [];
  const unread = [...read.unread];
  for (const [facts, uses] of calls) {
    const missing = uses.find((one) => failed.has(one));
    if (missing === undefined) repos.push({ ...facts, shared: texts });
    else unread.push({ name: `${facts.owner}/${facts.repo}`, cause: `No read of the shared workflow ${missing}: ${failed.get(missing)}` });
  }
  return { repos, unread };
}

/** A text that takes the place of one workflow. The place is `<owner>/<repository>/<path>`, for example of a shared workflow. */
export interface WorkflowReplacement {
  readonly place: string;
  readonly text: string;
}

/**
 * This function gives the read with `text` in place of the workflow at `place`: in its own repository, and at each pin of
 * it. Thus a patch of a shared workflow shows its result before the merge. It throws when no repository has the workflow.
 */
export function withReplacement(read: GatesRead, { place, text }: WorkflowReplacement): GatesRead {
  let hits = 0;
  const swap = (at: string, before: string): string => {
    if (at !== place) return before;
    hits++;
    return text;
  };
  const repos = read.repos.map((facts) => ({
    ...facts,
    workflows: facts.workflows.map((file) => ({ ...file, text: swap(`${facts.owner}/${facts.repo}/${file.path}`, file.text) })),
    ...(facts.shared === undefined ? {} : { shared: new Map([...facts.shared].map(([uses, before]) => [uses, swap(uses.slice(0, uses.lastIndexOf("@")), before)])) }),
  }));
  if (hits === 0) throw new Error(`No repository has or calls the workflow ${place}.`);
  return { ...read, repos };
}

/** This function gives the report of a read. A repository with a workflow that does not parse is in `unread`. */
export function ratchetUseOf(read: GatesRead): RatchetUseReport {
  const unread = [...read.unread];
  const users: RatchetUser[] = [];
  const ungated: string[] = [];
  for (const facts of read.repos) {
    if (facts.packages.length === 0) continue;
    if (facts.required.length === 0) {
      ungated.push(`${facts.owner}/${facts.repo}`);
      continue;
    }
    try {
      users.push(ratchetUserOf(facts));
    } catch (error) {
      unread.push({ name: `${facts.owner}/${facts.repo}`, cause: messageOf(error) });
    }
  }
  return { repositories: read.repos.length, gated: users.length, requiring: users.filter((user) => user.state === "required").length, users, ungated, unread };
}

/** The report, with the facts that it comes from. */
export interface RatchetUseRead {
  readonly report: RatchetUseReport;
  readonly repos: readonly RepoGates[];
}

/** This function records the count of each state. A read with a missing part has no counts, because its 0 is not a count. */
function recordStates({ users }: RatchetUseReport): void {
  const gauge = metrics.getMeter(ATLAS_SCOPE).createGauge(RATCHET_USE_METRIC, { unit: "{repository}", description: "The repositories with a gated package, by the state of the ratchet." });
  for (const state of RATCHET_STATES) gauge.record(users.filter((user) => user.state === state).length, { "codeatlas.ratchet.state": state });
}

/** This function reads the repositories of each owner, and gives which ones run the ratchet in a check of the ruleset. */
export async function ratchetUse(logins: readonly string[] = LOGINS, call: GraphqlCall = ghGraphql, replacement?: WorkflowReplacement): Promise<RatchetUseRead> {
  const meter = metrics.getMeter(ATLAS_SCOPE);
  const duration = meter.createHistogram(RATCHET_USE_DURATION_METRIC, { unit: "s", description: "The duration of a read of the repositories that run the ratchet." });
  const started = performance.now();
  let outcome = "failed";
  try {
    return await spanOf("codeatlas.ratchet.use", async (span) => {
      const live = await withShared(await gatesOfOwners(logins, call), call);
      const read = replacement === undefined ? live : withReplacement(live, replacement);
      const report = ratchetUseOf(read);
      outcome = report.unread.length === 0 ? "ok" : "no-read";
      // A replay is not the state of the repositories, so it has no point in the gauge
      if (report.unread.length === 0 && replacement === undefined) recordStates(report);
      span.setAttributes({ "codeatlas.ratchet.use.replay": replacement !== undefined, "codeatlas.ratchet.use.repositories": report.repositories, "codeatlas.ratchet.use.gated": report.gated, "codeatlas.ratchet.use.requiring": report.requiring, "codeatlas.ratchet.use.ungated": report.ungated.length, "codeatlas.ratchet.use.unread": report.unread.length });
      if (report.unread.length > 0) diagnostic.warn(`${report.unread.length} repositories or owners have no read, so their required checks are not known.`, { "codeatlas.ratchet.use.unread": report.unread.length });
      return { report, repos: read.repos };
    });
  } finally {
    duration.record((performance.now() - started) / 1000, { "codeatlas.ratchet.use.outcome": outcome });
  }
}

/** This function writes the report as Markdown. */
export function ratchetUseMarkdown(report: RatchetUseReport): string {
  const lines = [
    "## The ratchet in the required checks",
    "",
    `${report.gated} of ${report.repositories} public repositories hold a gated package. ${report.requiring} of them run the ratchet in a required check.`,
    "",
    "| Repository | Packages | Required checks | Ratchet | Job |",
    "| --- | ---: | --- | --- | --- |",
    ...report.users.map((user) => `| \`${user.owner}/${user.repo}\` | ${user.packages} | ${cell(user.required.join(", "))} | ${user.state} | ${user.jobs.map((job) => `\`${job.path}\` ${job.job}`).join(", ")} |`),
  ];
  if (report.ungated.length > 0) lines.push("", ...report.ungated.map((name) => `- Not gated: \`${name}\`. It has a package, but its ruleset has no check.`));
  if (report.unread.length > 0) lines.push("", ...report.unread.map((row) => `- Not read: \`${row.name}\`. ${cell(row.cause)}`));
  return `${lines.join("\n")}\n`;
}
