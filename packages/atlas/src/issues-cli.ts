/**
 * The command `issues` (CA22 of `docs/ROADMAP.md`). It reads the findings from a catalog, or it scans one checkout. With a
 * checkout, a repository keeps its own issues in step in its own CI, with its own token and no catalog.
 */
import { writeFileSync } from "node:fs";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { factsOfRepo, treeOf } from "./blobs.ts";
import { isSafeName, ownerOfCheckout } from "./clone.ts";
import { FACTS_VERSION } from "./facts.ts";
import { ATLAS_SCOPE } from "./gh.ts";
import { applyIssues, findingPrecision, findingsOfRepo, issuesOf, NEW_ISSUES_LIMIT, planIssues, type FindingPrecision, type FindingsRead, type IssuePlan } from "./issues.ts";
import { notes, printer } from "./print.ts";
import { queryOf } from "./query.ts";
import { commitTimeOf, headOf } from "./scan.ts";
import { Catalog, readOnlyCatalog } from "./store.ts";

const USAGE = "Usage: codeatlas issues (--db <catalog.sqlite> | --root <folder>) --repo <owner>/<name> [--limit 1] [--markdown issues.md] [--apply]";

/** The answer of the command. */
export interface IssuesResult extends IssuePlan {
  readonly repo: string;
  readonly commit: string;
  readonly applied: boolean;
  readonly findings: number;
  /** The address of each new issue. */
  readonly created: readonly string[];
  readonly precision: readonly FindingPrecision[];
}

/**
 * This function scans the clean checkout `root` and gives its findings, or null for a repository with no commit. The
 * scan has one span.
 */
export async function scanFindings(root: string, owner: string, repo: string): Promise<FindingsRead | null> {
  return await trace.getTracer(ATLAS_SCOPE).startActiveSpan("codeatlas.issues.scan", async (span) => {
    const db = new Catalog(":memory:");
    try {
      const { files, counts } = factsOfRepo(repo, root, db, treeOf(root));
      db.putSnapshot(repo, headOf(root), new Date().toISOString(), FACTS_VERSION, files, counts, commitTimeOf(root), ownerOfCheckout(root));
      span.setAttributes({ "codeatlas.issues.files": counts.files, "codeatlas.issues.unread": counts.errors });
      return await findingsOfRepo(queryOf(db.db), repo, owner);
    } catch (error) {
      span.setAttribute("error.type", error instanceof Error ? error.name : "_OTHER");
      span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally {
      db.close();
      span.end();
    }
  });
}

/** This function reads the findings of the repository from the catalog `path`. */
async function catalogFindings(path: string, owner: string, repo: string): Promise<FindingsRead | null> {
  const catalog = readOnlyCatalog(path);
  try {
    return await findingsOfRepo(queryOf(catalog), repo, owner);
  } finally {
    catalog.close();
  }
}

const share = (value: number | null): string => (value === null ? "not known" : value.toFixed(2));

/** This function writes the answer as Markdown, for the step summary of the CI. */
export function issuesMarkdown(result: IssuesResult): string {
  const lines = ["## The findings as issues", "", `${result.findings} findings at the commit \`${result.commit.slice(0, 10)}\`. ${result.steps.length} steps${result.applied ? "" : ", not applied"}, ${result.waiting} findings wait.`, ""];
  if (result.steps.length > 0) {
    lines.push("| Step | Issue | Finding |", "| --- | --- | --- |", ...result.steps.map((step) => `| ${step.kind} | ${step.kind === "create" ? "new" : `#${step.number}`} | \`${step.key.replaceAll("|", "\\|")}\` |`), "");
  }
  if (result.noRead.length > 0) lines.push(`The parser did not read the file of these issues, so they stay open: ${result.noRead.map((number) => `#${number}`).join(", ")}.`, "");
  for (const row of result.precision) lines.push(`- ${row.kind}: ${row.right} of ${row.judged} verdicts are right. The precision is ${share(row.precision)}, with a lower bound of ${share(row.low)}.`);
  return `${lines.join("\n").trimEnd()}\n`;
}

/** This function plans the issues of the findings of one repository. It writes on GitHub only with `--apply`. */
export async function issuesCommand(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const [db, root, markdown] = [option("--db"), option("--root"), option("--markdown")];
  const [owner = "", repo = "", ...more] = (option("--repo") ?? "").split("/");
  const limit = Number(option("--limit") ?? NEW_ISSUES_LIMIT);
  const named = isSafeName(owner) && isSafeName(repo) && more.length === 0;
  if ((db === undefined) === (root === undefined) || !named || !Number.isInteger(limit) || limit < 0) {
    notes.line(USAGE);
    return 2;
  }
  const slug = `${owner}/${repo}`;
  try {
    const read = root === undefined ? await catalogFindings(db ?? "", owner, repo) : await scanFindings(root, owner, repo);
    if (read === null) throw new Error(`There is no snapshot of ${repo}. No issue changes.`);
    const current = await issuesOf(slug);
    const plan = planIssues(read.findings, current, read.place, limit, read.unread);
    const apply = argv.includes("--apply");
    const created = apply ? await applyIssues(slug, plan.steps) : [];
    const result: IssuesResult = { repo: slug, commit: read.place.commit, applied: apply, findings: read.findings.length, ...plan, created, precision: findingPrecision(current) };
    if (markdown !== undefined) writeFileSync(markdown, issuesMarkdown(result));
    printer.json(result);
    return 0;
  } catch (error) {
    printer.line(`::error::${String(error instanceof Error ? error.message : error).split("\n")[0]}`);
    return 1;
  }
}
