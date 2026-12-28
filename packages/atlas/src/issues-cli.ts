/**
 * The command `issues` (CA22 of `docs/ROADMAP.md`). It reads the findings from a catalog, or it scans one checkout. With a
 * checkout, a repository keeps its own issues in step in its own CI, with its own token and no catalog.
 */
import { writeFileSync } from "node:fs";
import { isSafeName } from "./clone.ts";
import { scanFindings } from "./issue-plan.ts";
import { checkOrigin, syncIssues, type IssuesResult } from "./issue-sync.ts";
import { findingsOfRepo, NEW_ISSUES_LIMIT, type FindingsRead } from "./issues.ts";
import { notes, printer } from "./print.ts";
import { queryOf } from "./query.ts";
import { readOnlyCatalog } from "./store.ts";

const USAGE = "Usage: codeatlas issues (--db <catalog.sqlite> | --root <folder>) --repo <owner>/<name> [--limit 1] [--markdown issues.md] [--apply]";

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
  const apply = argv.includes("--apply");
  try {
    if (apply && root !== undefined) checkOrigin(root, slug);
    const read = root === undefined ? await catalogFindings(db ?? "", owner, repo) : await scanFindings(root, owner, repo);
    const result = await syncIssues(slug, read, { limit, apply });
    if (markdown !== undefined) writeFileSync(markdown, issuesMarkdown(result));
    printer.json(result);
    return 0;
  } catch (error) {
    printer.line(`::error::${String(error instanceof Error ? error.message : error).split("\n")[0]}`);
    return 1;
  }
}
