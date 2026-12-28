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

const Sha = z.object({ sha: z.string() });

/** The fields of an event of GitHub that tell the commit before the change. */
const ChangeEvent = z.object({
  pull_request: z.object({ base: Sha, head: Sha }).optional(),
  merge_group: z.object({ base_sha: z.string() }).optional(),
  before: z.string().optional(),
  ref: z.string().optional(),
  forced: z.boolean().optional(),
  repository: z.object({ default_branch: z.string() }).optional(),
});

/** The commit before a push that makes a branch. */
const NO_COMMIT = /^0+$/;

/** This function gives the commit of a ref, or undefined when the checkout does not have it. */
async function commitOrNone(git: GitCall, ref: string): Promise<string | undefined> {
  try {
    return (await git(["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`])).trim();
  } catch {
    return undefined;
  }
}

/**
 * This function gives the base of a run that names no commit before it: a new branch, or a run that a person starts. A
 * branch compares with the default branch, because each of its commits is a part of the change.
 */
async function baseOfBranch(git: GitCall, main: string | undefined): Promise<string> {
  if (main === undefined) return "HEAD^1";
  const [into, head] = [await commitOrNone(git, `refs/remotes/origin/${main}`), await commitOrNone(git, "HEAD")];
  if (into === undefined || head === undefined) throw new Error(`The checkout does not have the default branch ${main}. Give it the full history (fetch-depth 0).`);
  // A commit that is in the default branch has no change against it
  return (await git(["merge-base", into, head])).trim() === head ? "HEAD^1" : into;
}

const eventOf = (path: string): z.infer<typeof ChangeEvent> => ChangeEvent.parse(JSON.parse(readFileSync(path, "utf8")));

/**
 * This function gives the commit before a push or a merge group, or undefined for each other run. The commit is the state
 * that the change starts from, so a shallow checkout with no merge base can compare with it.
 */
export function commitBefore(env: Readonly<Record<string, string | undefined>> = process.env): string | undefined {
  const path = env["GITHUB_EVENT_PATH"] ?? "";
  if (path === "" || (env[CI_BASE_VARIABLE] ?? "") !== "") return undefined;
  const event = eventOf(path);
  return event.pull_request === undefined ? (event.merge_group?.base_sha ?? event.before) : undefined;
}

/**
 * This function gives the base of a push whose earlier commit is not in the checkout. A force push leaves no ref on that
 * commit, so the full history does not have it. The base is then the default branch. It throws for the default branch
 * itself, because no other commit shows the state before the push.
 */
async function baseOfLostCommit(git: GitCall, event: z.infer<typeof ChangeEvent>): Promise<string> {
  const main = event.repository?.default_branch;
  if (event.forced !== true || main === undefined) throw new Error("The checkout does not have the commit before the push. Give it the full history (fetch-depth 0).");
  if (event.ref === `refs/heads/${main}`) throw new Error(`A force push of ${main} took away the commit before it. Give a base with --base, or with the input base of the action.`);
  return await baseOfBranch(git, main);
}

/** This function gives the base of a run of GitHub Actions from the file of its event. */
async function baseOfEvent(git: GitCall, path: string): Promise<string> {
  const event = eventOf(path);
  const { pull_request: pull, merge_group: group, before } = event;
  // A checkout of a pull request is the merge commit. Its first parent is the base that GitHub merged. The base in the
  // event can be older, and the changes of main after it are not changes of the pull request.
  if (pull !== undefined) return (await commitOrNone(git, "HEAD^2")) === pull.head.sha ? "HEAD^1" : pull.base.sha;
  // A merge group and a push can have more than one commit. The first parent leaves out the earlier ones
  if (group !== undefined) return group.base_sha;
  if (before === undefined || NO_COMMIT.test(before)) return await baseOfBranch(git, event.repository?.default_branch);
  return (await commitOrNone(git, before)) === undefined ? await baseOfLostCommit(git, event) : before;
}

/**
 * This function gives the base of the change in a checkout. For a pull request, it is the first parent of the merge
 * commit. For a push or a merge group, it is the commit before all its commits. For a new branch, a force push or a run
 * that a person starts, it is the default branch. The variable of the shared CI comes before each of them. On a computer, it is the
 * main branch of `origin`. It throws when no base is there, because a ratchet with no base has no read.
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
