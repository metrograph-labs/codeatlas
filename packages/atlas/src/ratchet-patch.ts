/**
 * The change of a workflow that puts the ratchet into the check of the ruleset `CI OK` (CA18 of `docs/ROADMAP.md`). The change
 * is a patch for `git apply`: a new job `ratchet`, and its id in the field `needs` of the summary job. The ruleset of
 * the repository stays the same, because its check of the ruleset is the summary job already.
 */
import { workflowOfCheck, type RepoGates } from "./ratchet-use.ts";

/** The name of the summary job, which is the check of the ruleset. */
export const SUMMARY_CHECK: string = "CI OK";

/** The unchanged lines before and after a change in a patch. */
const CONTEXT = 3;

/** The actions of the job, used when the workflow has no pin of its own. */
const PINS: Readonly<Record<string, string>> = {
  "actions/checkout": "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1",
  "mark1russell7/template/.github/actions/setup-pnpm": "mark1russell7/template/.github/actions/setup-pnpm@a55d71a690c38429fdaee0ec15e8863f1df45970 # main",
  "actions/setup-node": "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0",
};

/** This function gives the pin that the workflow has for an action, with its comment, or the pin of `PINS`. */
function pinOf(action: string, lines: readonly string[]): string {
  for (const line of lines) {
    const pin = /^\s*(?:- )?uses: (\S+@[0-9a-f]{40}(?: #.*)?)$/.exec(line.trimEnd())?.[1];
    if (pin?.startsWith(`${action}@`) === true) return pin;
  }
  return PINS[action] ?? action;
}

/** This function gives the lines of the new job. */
function jobLines(commit: string, lines: readonly string[]): string[] {
  return [
    "  # The ratchet of the functions: a new function over a limit fails, and so does a rise of the total excess",
    "  ratchet:",
    "    runs-on: ubuntu-latest",
    "    timeout-minutes: 10",
    "    permissions:",
    "      contents: read",
    "    steps:",
    "      # The merge base needs the history",
    `      - uses: ${pinOf("actions/checkout", lines)}`,
    "        with:",
    "          persist-credentials: false",
    "          fetch-depth: 0",
    `      - uses: ${pinOf("mark1russell7/template/.github/actions/setup-pnpm", lines)}`,
    `      - uses: ${pinOf("actions/setup-node", lines)}`,
    "        with:",
    '          node-version: "26"',
    `      - uses: metrograph-labs/codeatlas/.github/actions/ratchet@${commit} # main`,
    "",
  ];
}

/** This function gives the range of the lines of the summary job, with the comment before it as its start. */
function summaryRange(lines: readonly string[]): { readonly comment: number; readonly start: number; readonly end: number } {
  const name = lines.findIndex((line) => new RegExp(`^ {4}name: .*\\b${SUMMARY_CHECK}\\b`).test(line));
  if (name === -1) throw new Error(`The workflow has no job with the name ${SUMMARY_CHECK}.`);
  const start = lines.findLastIndex((line, at) => at < name && /^ {2}[\w-]+:/.test(line));
  const next = lines.findIndex((line, at) => at > name && /^ {0,2}[\w-]+:/.test(line));
  let comment = start;
  while (/^ {2}#/.test(lines[comment - 1] ?? "")) comment -= 1;
  return { comment, start, end: next === -1 ? lines.length : next };
}

/** This function adds the job to the field `needs` of the summary job. It gives the lines from `start` to the end of the field. */
function withNeed(lines: readonly string[], start: number, end: number): { readonly last: number; readonly text: string[] } {
  const at = lines.findIndex((line, index) => index > start && index < end && /^ {4}needs:/.test(line));
  const line = lines[at] ?? "";
  const flow = /^( {4}needs: \[)([^\]]*)(\].*)$/.exec(line);
  if (flow !== null) return { last: at, text: [...lines.slice(start, at), `${flow[1]}${(flow[2] ?? "").trimEnd()}, ratchet${flow[3]}`] };
  const one = /^ {4}needs: ([\w-]+)$/.exec(line);
  if (one !== null) return { last: at, text: [...lines.slice(start, at), `    needs: [${one[1]}, ratchet]`] };
  let last = at;
  while (/^ {6}- [\w-]+/.test(lines[last + 1] ?? "")) last += 1;
  if (at === -1 || last === at) throw new Error("The field needs of the summary job has a form that the patch does not know.");
  return { last, text: [...lines.slice(start, last + 1), "      - ratchet"] };
}

/** This function gives the patch of one workflow, with the ratchet at the commit `commit` of the atlas. */
export function ratchetPatch(facts: Pick<RepoGates, "workflows">, commit: string): string {
  const file = workflowOfCheck(facts, SUMMARY_CHECK);
  if (file === undefined) throw new Error(`No workflow of pull requests has the check ${SUMMARY_CHECK}.`);
  if (!file.text.endsWith("\n")) throw new Error("The workflow has no line end after its last line.");
  const crlf = file.text.includes("\r\n");
  const lines = file.text.split(/\r?\n/);
  if (lines.some((line) => /^ {2}ratchet:/.test(line))) throw new Error("The workflow has a job ratchet already.");
  const { comment, start, end } = summaryRange(lines);
  const { last, text } = withNeed(lines, start, end);
  const [from, to] = [Math.max(0, comment - CONTEXT), Math.min(lines.length - 1, last + 1 + CONTEXT)];
  // The changed lines of the field needs, after the lines that stay the same
  const same = text.findIndex((line, index) => line !== lines[start + index]);
  const kept = (a: number, b: number): string[] => lines.slice(a, b).map((line) => ` ${line}`);
  const job = jobLines(commit, lines).map((line) => `+${line}`);
  const [old, changed] = [lines.slice(start + same, last + 1), text.slice(same)];
  const body = [...kept(from, comment), ...job, ...kept(comment, start + same), ...old.map((line) => `-${line}`), ...changed.map((line) => `+${line}`), ...kept(last + 1, to)];
  const size = (mark: string): number => body.filter((line) => line.startsWith(" ") || line.startsWith(mark)).length;
  const hunk = `@@ -${from + 1},${size("-")} +${from + 1},${size("+")} @@`;
  const eol = crlf ? "\r\n" : "\n";
  return `diff --git a/${file.path} b/${file.path}\n--- a/${file.path}\n+++ b/${file.path}\n${hunk}\n${body.join(eol)}${eol}`;
}
