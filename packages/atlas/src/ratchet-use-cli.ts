/** The command `ratchet-use` (CA18 of `docs/ROADMAP.md`): the face of the procedure `atlas.ratchetUse` on the command line. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isSafeName } from "./clone.ts";
import { notes, printer } from "./print.ts";
import { ghGraphql, type GraphqlCall } from "./pulls.ts";
import { ratchetPatch } from "./ratchet-patch.ts";
import { ratchetUse, ratchetUseMarkdown, type RatchetUseRead, type WorkflowReplacement } from "./ratchet-use.ts";

const USAGE = "Usage: codeatlas ratchet-use [--out use.json] [--markdown use.md] [--require] [--patches <folder> --commit <40 hex digits>] [--replace <owner>/<repository>/<path>=<file>]";

/** This function reads the option `--replace`. It throws when the option is not complete or the file does not read. */
function replacementOf(value: string | undefined): WorkflowReplacement {
  const [, place, file] = /^([^=]+)=(.+)$/.exec(value ?? "") ?? [];
  if (place === undefined || file === undefined) throw new Error("The option --replace has the form <owner>/<repository>/<path>=<file>.");
  return { place, text: readFileSync(file, "utf8") };
}

/** The result of the patches: the files, and the cause of each repository with no patch. */
export interface PatchesWritten {
  readonly files: readonly string[];
  readonly failed: readonly { readonly name: string; readonly cause: string }[];
}

/** This function writes one patch into `folder` for each repository with a gated package whose checks of the ruleset do not run the ratchet. */
export function writePatches({ report, repos }: RatchetUseRead, folder: string, commit: string): PatchesWritten {
  const files: string[] = [];
  const failed: { name: string; cause: string }[] = [];
  for (const { owner, repo, state } of report.users) {
    const facts = repos.find((one) => one.owner === owner && one.repo === repo);
    if (state === "required" || facts === undefined || !isSafeName(owner) || !isSafeName(repo)) continue;
    try {
      const patch = ratchetPatch(facts, commit);
      mkdirSync(join(folder, owner), { recursive: true });
      const file = join(folder, owner, `${repo}.patch`);
      writeFileSync(file, patch);
      files.push(file);
    } catch (error) {
      failed.push({ name: `${owner}/${repo}`, cause: error instanceof Error ? error.message : String(error) });
    }
  }
  return { files, failed };
}

/** This function writes which repositories run the ratchet in a check of the ruleset. The exit code is 1 when a repository has no read or no patch. With `--require`, it is also 1 when a repository with a package does not run it there. */
export async function ratchetUseCommand(argv: readonly string[], call: GraphqlCall = ghGraphql): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const [out, markdown, patches, commit] = [option("--out"), option("--markdown"), option("--patches"), option("--commit")];
  if ((patches === undefined) !== (commit === undefined) || (commit !== undefined && !/^[0-9a-f]{40}$/.test(commit))) {
    notes.line(USAGE);
    return 2;
  }
  let read: RatchetUseRead;
  try {
    read = await ratchetUse(undefined, call, argv.includes("--replace") ? replacementOf(option("--replace")) : undefined);
  } catch (error) {
    printer.line(`::error::${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  const { report } = read;
  if (markdown !== undefined) writeFileSync(markdown, ratchetUseMarkdown(report));
  if (out === undefined) printer.json(report);
  else writeFileSync(out, `${JSON.stringify(report, null, 1)}\n`);
  let bad = report.unread.length + (argv.includes("--require") ? report.gated - report.requiring + report.ungated.length : 0);
  if (patches !== undefined && commit !== undefined) {
    const { files, failed } = writePatches(read, patches, commit);
    bad += failed.length;
    notes.line(`ratchet-use: ${files.length} patches in ${patches}`);
    for (const { name, cause } of failed) notes.line(`ratchet-use: no patch for ${name}: ${cause}`);
  }
  notes.line(`ratchet-use: ${report.requiring} of ${report.gated} repositories with a gated package run the ratchet in a required check, ${report.ungated.length} have a package and no check of a ruleset, ${report.unread.length} with no read`);
  return bad === 0 ? 0 : 1;
}
