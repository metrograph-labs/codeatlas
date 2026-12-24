/**
 * The findings as issues (CA22 of `docs/ROADMAP.md`): each finding of a repository has one GitHub issue there. The issue
 * has a stable key, so a second run updates it and makes no second issue. The issue closes when the finding goes away.
 *
 * The owner gives a verdict with a label: `atlas:fix`, `atlas:fine` or `atlas:wrong`. The verdicts give the precision of
 * each kind of finding. A finding with the verdict fine or wrong does not come back.
 *
 * `planIssues` is a pure function. `issuesOf` and `applyIssues` are the only parts that call GitHub.
 */
import { wilson } from "@mark1russell7/rigor-statistics";
import { SpanStatusCode, metrics, trace } from "@opentelemetry/api";
import * as z from "zod";
import { copiedFindings } from "./copied-findings.ts";
import { codeIndex, type CodeIndex } from "./dimensions.ts";
import { ATLAS_SCOPE, gh, type GhCall } from "./gh.ts";
import type { CatalogQuery } from "./query.ts";
import { RATCHET_LIMITS } from "./ratchet.ts";

/** The label of each issue of the atlas. The reader of the issues asks for this label. */
export const ISSUE_LABEL: string = "atlas";

/** The verdicts of an owner: the finding is right and gets a change, it is right and stays, or it is not a problem. */
export const ISSUE_VERDICTS = ["fix", "fine", "wrong"] as const;
export type IssueVerdict = (typeof ISSUE_VERDICTS)[number];

/** The label of a verdict. */
export const verdictLabel = (verdict: IssueVerdict): string => `${ISSUE_LABEL}:${verdict}`;

/** The most new issues of one repository in one run. The highest values come first. */
export const NEW_ISSUES_LIMIT: number = 1;

/** The most issues of one repository that a run reads. With more, the run stops, because it can miss a key. */
export const ISSUES_READ_LIMIT: number = 1000;

/** The metric that counts the steps on the issues, by the kind of the step. */
export const ISSUE_STEPS_METRIC: string = "codeatlas.issues.steps";

/** One place of a function in the files of a repository. */
export interface FindingSpot {
  readonly path: string;
  readonly line: number;
  readonly endLine: number;
}

/** One finding of a repository. */
export interface Finding {
  /** The kind and the subject, with no line and no value, so an edit does not change it: `complex-function:<path>#<name>`. */
  readonly key: string;
  readonly kind: string;
  readonly title: string;
  readonly path: string;
  readonly line: number;
  readonly endLine: number;
  readonly value: number;
  readonly limit: number;
  /** Each place of a finding with more than one place, the place of the finding first. */
  readonly places?: readonly FindingSpot[] | undefined;
}

/** One issue of GitHub, as `gh issue list` gives it. */
export interface AtlasIssue {
  readonly number: number;
  readonly open: boolean;
  readonly title: string;
  readonly body: string;
  readonly labels: readonly string[];
}

/** One step that brings the issues in step with the findings. */
export type IssueStep =
  | { readonly kind: "create"; readonly key: string; readonly title: string; readonly body: string }
  | { readonly kind: "update" | "reopen"; readonly key: string; readonly number: number; readonly title: string; readonly body: string }
  | { readonly kind: "close"; readonly key: string; readonly number: number; readonly body: string; readonly reason: "completed" | "not planned"; readonly comment: string };

/** The plan of one repository. */
export interface IssuePlan {
  readonly steps: readonly IssueStep[];
  /** The findings with no issue that the limit of new issues leaves out. */
  readonly waiting: number;
  /** The open issues of a file that did not parse. They stay as they are, because no read is not a fix. */
  readonly noRead: readonly number[];
}

/** The findings of one repository with their place, and the files that the parser did not read. */
export interface FindingsRead {
  readonly place: FindingPlace;
  readonly findings: readonly Finding[];
  readonly unread: readonly string[];
}

/** The place of the findings: the repository and the commit that the catalog read. */
export interface FindingPlace {
  readonly owner: string;
  readonly repo: string;
  readonly commit: string;
}

/**
 * This function gives the functions of the repository `repo` with a cognitive complexity over the limit, the highest
 * first. The catalog numbers a second function of one file with the same name, so each key is unique.
 */
export function complexFindings(index: CodeIndex, repo: string): Finding[] {
  const limit = RATCHET_LIMITS.cognitive;
  return index.functions
    .filter((fn) => fn.repo === repo && (fn.values["cognitive"] ?? 0) > limit)
    .map((fn): Finding => {
      const value = fn.values["cognitive"] ?? 0;
      return { key: `complex-function:${fn.path}#${fn.name}`, kind: "complex-function", title: `The function ${fn.name} is hard to read`, path: fn.path, line: fn.line, endLine: fn.endLine, value, limit };
    })
    .sort((a, b) => b.value - a.value || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The state of the finding of an issue: `gone` tells that the atlas closed it, so the finding can open it again. */
type MarkState = "found" | "gone";

interface Mark {
  readonly key: string;
  readonly value: number;
  readonly state: MarkState;
  /** The files of a finding with more than one place. */
  readonly paths?: readonly string[] | undefined;
}

const MARK = /<!-- codeatlas-finding (\S+) -->/;

/** The mark is in base64url, so a name with `-->` in it cannot end the comment. */
const markOf = (mark: Mark): string => `<!-- codeatlas-finding ${Buffer.from(JSON.stringify(mark)).toString("base64url")} -->`;

const MarkShape: z.ZodType<Mark> = z.object({ key: z.string(), value: z.number(), state: z.enum(["found", "gone"]), paths: z.array(z.string()).optional() });

/** This function reads the mark of the body of an issue. A body with no mark is an issue of a person. */
export function markOfBody(body: string): Mark | undefined {
  const text = MARK.exec(body)?.[1];
  if (text === undefined) return undefined;
  try {
    const read = MarkShape.safeParse(JSON.parse(Buffer.from(text, "base64url").toString("utf8")));
    return read.success ? read.data : undefined;
  } catch {
    return undefined;
  }
}

/** This function puts a text in a code span. A name with a backtick gets a longer fence. */
const code = (text: string): string => (text.includes("`") ? `\`\` ${text} \`\`` : `\`${text}\``);

/** This function gives the link to a place at the commit. */
function linkOf(spot: FindingSpot, place: FindingPlace): string {
  const path = spot.path.split("/").map(encodeURIComponent).join("/");
  return `[${code(`${spot.path}:${spot.line}`)}](https://github.com/${place.owner}/${place.repo}/blob/${place.commit}/${path}#L${spot.line}-L${spot.endLine})`;
}

/** This function gives the lines that tell what the finding is. */
function claimOf(finding: Finding, place: FindingPlace): string[] {
  const { places } = finding;
  if (places === undefined) return [`The function at ${linkOf(finding, place)} has a cognitive complexity of ${finding.value}. The limit is ${finding.limit}.`, "", "Smaller functions with one task each make it easier to read and to test."];
  return [
    `This function is in ${places.length} places with the same code:`,
    "",
    ...places.map((spot) => `- ${linkOf(spot, place)}`),
    "",
    "With one shared function, a repair changes all the places. A copy can use a name of its own file. Compare these names before you join the copies.",
  ];
}

/** This function writes the body of the issue of a finding. It names only the repository of the issue. */
export function issueBody(finding: Finding, place: FindingPlace): string {
  return [
    ...claimOf(finding, place),
    "",
    "Give your verdict with one of these labels:",
    "",
    `- ${code(verdictLabel("fix"))}: the finding is right, and the function gets a change. The issue closes when the finding is gone.`,
    `- ${code(verdictLabel("fine"))}: the finding is right, and the function stays as it is.`,
    `- ${code(verdictLabel("wrong"))}: this is not a problem.`,
    "",
    "The [atlas](https://github.com/metrograph-labs/codeatlas) keeps this text current. Write your notes in a comment.",
    "",
    markOf({ key: finding.key, value: finding.value, state: "found", paths: pathsOf(finding) }),
    "",
  ].join("\n");
}

/** This function gives the files of a finding with more than one place, each one time. */
const pathsOf = (finding: Finding): string[] | undefined => (finding.places === undefined ? undefined : [...new Set(finding.places.map((spot) => spot.path))]);

/** This function tells if an issue has the value, the title and the files of its finding. */
const inStep = (issue: AtlasIssue, mark: Mark, finding: Finding): boolean =>
  mark.value === finding.value && issue.title === finding.title && JSON.stringify(mark.paths) === JSON.stringify(pathsOf(finding));

/** This function tells if the parser did not read a file of the finding of an issue. */
function isUnread(mark: Mark, unread: readonly string[]): boolean {
  const subject = mark.key.slice(mark.key.indexOf(":") + 1);
  return unread.some((path) => mark.paths?.includes(path) ?? subject.startsWith(`${path}#`));
}

/** This function gives the verdict of the labels of an issue. Two different verdicts are no verdict. */
export function verdictOfLabels(labels: readonly string[]): IssueVerdict | undefined {
  const given = ISSUE_VERDICTS.filter((verdict) => labels.includes(verdictLabel(verdict)));
  return given.length === 1 ? given[0] : undefined;
}

const gone = (body: string, mark: Mark): string => body.replace(MARK, () => markOf({ ...mark, state: "gone" }));

/** This function gives the step of one issue, or undefined when the issue is in step. */
function stepOf(issue: AtlasIssue, mark: Mark, finding: Finding | undefined, place: FindingPlace): IssueStep | undefined {
  const { key } = mark;
  const verdict = verdictOfLabels(issue.labels);
  const refused = verdict === "fine" || verdict === "wrong";
  if (issue.open && refused) return { kind: "close", key, number: issue.number, body: issue.body, reason: "not planned", comment: `The verdict is ${code(verdict)}, so the issue closes. The finding does not come back.` };
  if (finding === undefined) {
    if (!issue.open) return undefined;
    return { kind: "close", key, number: issue.number, body: gone(issue.body, mark), reason: "completed", comment: `The finding is not there at the commit ${place.commit}.` };
  }
  const text = { title: finding.title, body: issueBody(finding, place) };
  if (issue.open) return inStep(issue, mark, finding) ? undefined : { kind: "update", key, number: issue.number, ...text };
  // A person closed it, or the verdict refused it. Only an issue that the atlas closed opens again
  return mark.state === "gone" && !refused ? { kind: "reopen", key, number: issue.number, ...text } : undefined;
}

/**
 * This function gives the steps that bring the issues of a repository in step with its findings. `findings` are all the
 * findings of the repository, the most important first. An issue with no mark is not an issue of the atlas, so it stays.
 * An issue of a file in `unread` has no full finding to compare. Thus it does not change, but a verdict closes it.
 */
export function planIssues(findings: readonly Finding[], issues: readonly AtlasIssue[], place: FindingPlace, limit: number = NEW_ISSUES_LIMIT, unread: readonly string[] = []): IssuePlan {
  const byKey = new Map(findings.map((finding) => [finding.key, finding]));
  const first = new Map<string, number>();
  const steps: IssueStep[] = [];
  const noRead: number[] = [];
  for (const issue of [...issues].sort((a, b) => a.number - b.number)) {
    const mark = markOfBody(issue.body);
    if (mark === undefined) continue;
    const earlier = first.get(mark.key);
    if (earlier !== undefined) {
      // A create that GitHub did, with a reply that did not come, gives a second issue
      if (issue.open) steps.push({ kind: "close", key: mark.key, number: issue.number, body: issue.body, reason: "not planned", comment: `The issue #${earlier} has the same finding.` });
      continue;
    }
    first.set(mark.key, issue.number);
    const step = stepOf(issue, mark, byKey.get(mark.key), place);
    const fromFindings = step?.kind === "update" || (step?.kind === "close" && step.reason === "completed");
    if (fromFindings && isUnread(mark, unread)) noRead.push(issue.number);
    else if (step !== undefined) steps.push(step);
  }
  const fresh = findings.filter((finding) => !first.has(finding.key));
  for (const finding of fresh.slice(0, limit)) steps.push({ kind: "create", key: finding.key, title: finding.title, body: issueBody(finding, place) });
  return { steps, waiting: Math.max(0, fresh.length - limit), noRead };
}

/** The verdicts of one kind of finding. `low` is the lower end of the Wilson interval of the precision. */
export interface FindingPrecision {
  readonly kind: string;
  /** The verdicts fix and fine: the finding is right. */
  readonly right: number;
  readonly judged: number;
  readonly precision: number | null;
  readonly low: number | null;
}

/** This function gives the precision of each kind of finding from the verdicts of the issues, by kind. */
export function findingPrecision(issues: readonly AtlasIssue[]): FindingPrecision[] {
  const counts = new Map<string, { right: number; judged: number }>();
  for (const issue of issues) {
    const mark = markOfBody(issue.body);
    if (mark === undefined) continue;
    const kind = mark.key.slice(0, mark.key.indexOf(":"));
    const count = counts.get(kind) ?? { right: 0, judged: 0 };
    const verdict = verdictOfLabels(issue.labels);
    if (verdict !== undefined) count.judged++;
    if (verdict === "fix" || verdict === "fine") count.right++;
    counts.set(kind, count);
  }
  return [...counts]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([kind, { right, judged }]) => ({ kind, right, judged, precision: judged === 0 ? null : right / judged, low: judged === 0 ? null : wilson(right, judged).low }));
}

const IssueList = z.array(z.object({ number: z.number(), state: z.string(), title: z.string(), body: z.string(), labels: z.array(z.object({ name: z.string() })) }));

/** This function reads the issues of the atlas in a repository, the closed ones too. */
export async function issuesOf(slug: string, call: GhCall = gh): Promise<AtlasIssue[]> {
  const output = await call(["issue", "list", "--repo", slug, "--label", ISSUE_LABEL, "--state", "all", "--limit", String(ISSUES_READ_LIMIT), "--json", "number,state,title,body,labels"]);
  const issues = IssueList.parse(JSON.parse(output));
  if (issues.length >= ISSUES_READ_LIMIT) throw new Error(`${slug} has ${ISSUES_READ_LIMIT} issues of the atlas or more, so the read is not complete.`);
  return issues.map((issue) => ({ number: issue.number, open: issue.state.toUpperCase() === "OPEN", title: issue.title, body: issue.body, labels: issue.labels.map((label) => label.name) }));
}

/** This function gives the calls of the GitHub CLI for one step. */
export function stepCalls(slug: string, step: IssueStep): string[][] {
  const repo = ["--repo", slug];
  if (step.kind === "create") return [["issue", "create", ...repo, "--label", ISSUE_LABEL, "--title", step.title, "--body", step.body]];
  const number = String(step.number);
  if (step.kind === "close") {
    // The mark changes first: a run that stops between the two calls closes the issue next time
    return [
      ["issue", "edit", number, ...repo, "--body", step.body],
      ["issue", "close", number, ...repo, "--reason", step.reason, "--comment", step.comment],
    ];
  }
  const edit = ["issue", "edit", number, ...repo, "--title", step.title, "--body", step.body];
  return step.kind === "update" ? [edit] : [["issue", "reopen", number, ...repo], edit];
}

const LABELS: readonly (readonly [name: string, color: string, description: string])[] = [
  [ISSUE_LABEL, "5319e7", "A finding of the atlas"],
  [verdictLabel("fix"), "0e8a16", "The finding is right, and the code gets a change"],
  [verdictLabel("fine"), "c2e0c6", "The finding is right, and the code stays"],
  [verdictLabel("wrong"), "d93f0b", "The finding is not a problem"],
];

/**
 * This function does the steps on GitHub, one after the other, and gives the address of each new issue. With a new
 * issue, it first makes the labels.
 */
export async function applyIssues(slug: string, steps: readonly IssueStep[], call: GhCall = gh): Promise<string[]> {
  const counter = metrics.getMeter(ATLAS_SCOPE).createCounter(ISSUE_STEPS_METRIC, { unit: "{step}", description: "The steps on the issues of the findings." });
  return await trace.getTracer(ATLAS_SCOPE).startActiveSpan("codeatlas.issues.apply", { attributes: { "codeatlas.issues.steps": steps.length } }, async (span) => {
    try {
      if (steps.some((step) => step.kind === "create")) {
        for (const [name, color, description] of LABELS) await call(["label", "create", name, "--repo", slug, "--color", color, "--description", description, "--force"]);
      }
      const created: string[] = [];
      for (const step of steps) {
        for (const args of stepCalls(slug, step)) {
          const output = await call(args);
          if (step.kind === "create") created.push(output.trim());
        }
        counter.add(1, { "codeatlas.issues.step": step.kind });
      }
      return created;
    } catch (error) {
      span.setAttribute("error.type", error instanceof Error ? error.name : "_OTHER");
      span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally {
      span.end();
    }
  });
}

/** This function takes the first item of each list, then the second of each list, to the end of the longest list. */
export function inTurns<T>(lists: readonly (readonly T[])[]): T[] {
  return lists
    .flatMap((list, at) => list.map((item, rank) => ({ item, rank, at })))
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map(({ item }) => item);
}

/**
 * The findings of one repository of the catalog with their place. The kinds take turns, so the first kind does not hold
 * back the second one under the limit of new issues. The value is null when the catalog has no read of the repository.
 */
export async function findingsOfRepo(q: CatalogQuery, repo: string, owner: string): Promise<FindingsRead | null> {
  const snapshot = await q.selectFrom("current_snapshot").select("commit").where("repo", "=", repo).executeTakeFirst();
  const commit = snapshot?.commit ?? null;
  // With no snapshot, no finding is there. That is no read, and not a fix, so the issues must not close
  if (commit === null) return null;
  const unread = await q.selectFrom("current_file as f").innerJoin("blob as b", "b.key", "f.blob").select("f.path as path").where("f.repo", "=", repo).where("b.parse_error", "is not", null).orderBy("f.path").execute();
  return { place: { owner, repo, commit }, findings: inTurns([complexFindings(await codeIndex(q), repo), await copiedFindings(q, repo)]), unread: unread.map((file) => file.path) };
}
