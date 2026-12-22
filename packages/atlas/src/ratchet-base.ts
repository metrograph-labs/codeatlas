/**
 * The default base of the ratchet: the commit before the change. With it, a script of `package.json` can start the ratchet
 * with no option, on a computer and in each kind of CI run.
 */
import { readFileSync } from "node:fs";
import * as z from "zod";

/** The environment variable of the shared CI: the tip of the base branch, for a run on a branch that a person starts. */
export const CI_BASE_VARIABLE: string = "CONVENTIONS_BASE";

/** The branches to compare with outside CI, the best first. */
const LOCAL_BASES: readonly string[] = ["origin/HEAD", "origin/main"];

/** This function starts git in the checkout and gives its output. It throws when git fails. */
export type GitCall = (args: readonly string[]) => Promise<string>;

const PullEvent = z.object({ pull_request: z.object({ base: z.object({ sha: z.string() }), head: z.object({ sha: z.string() }) }) });

/** This function gives the commit of a ref, or undefined when the checkout does not have it. */
async function commitOrNone(git: GitCall, ref: string): Promise<string | undefined> {
  try {
    return (await git(["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`])).trim();
  } catch {
    return undefined;
  }
}

/** This function gives the base of a run of GitHub Actions from the file of its event. */
async function baseOfEvent(git: GitCall, path: string): Promise<string> {
  const event = PullEvent.safeParse(JSON.parse(readFileSync(path, "utf8")));
  // A checkout of a pull request is the merge commit. Its first parent is the base that GitHub merged. The base in the
  // event can be older, and the changes of main after it are not changes of the pull request.
  if (event.success && (await commitOrNone(git, "HEAD^2")) !== event.data.pull_request.head.sha) return event.data.pull_request.base.sha;
  return "HEAD^1";
}

/**
 * This function gives the base of the change in a checkout. In CI, it is the first parent of a push or of the merge
 * commit of a pull request. On a branch that a person starts, it is the variable of the shared CI. On a computer, it is
 * the main branch of `origin`. It throws when no base is there, because a ratchet with no base has no read.
 */
export async function defaultBase(git: GitCall, env: Readonly<Record<string, string | undefined>> = process.env): Promise<string> {
  const given = env[CI_BASE_VARIABLE] ?? "";
  if (given !== "") return given;
  const event = env["GITHUB_EVENT_PATH"] ?? "";
  if (event !== "") return await baseOfEvent(git, event);
  for (const ref of LOCAL_BASES) {
    if ((await commitOrNone(git, ref)) !== undefined) return ref;
  }
  throw new Error(`The ratchet has no base: the checkout has no ${LOCAL_BASES.join(" and no ")}. Give one with --base.`);
}
