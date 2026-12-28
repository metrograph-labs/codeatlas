import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { defaultBase, type GitCall } from "./ratchet-base.ts";
import { GitRepos } from "./testing/git-repo.ts";

const repos = new GitRepos();
afterAll(() => repos.removeAll());

const git = (root: string, ...args: string[]): string => execFileSync("git", ["-C", root, "-c", "user.name=atlas", "-c", "user.email=atlas@example.com", ...args], { encoding: "utf8", stdio: "pipe" }).trim();
const callOf = (root: string): GitCall => async (args) => git(root, ...args);

/** This function writes the file of an event of GitHub into the git folder of a checkout, and gives its path. */
function eventFile(root: string, event: unknown): string {
  const path = join(root, ".git", "event.json");
  writeFileSync(path, JSON.stringify(event));
  return path;
}

/** The source of a function with `count` conditions, so its cognitive complexity is `count`. */
const flat = (name: string, count: number): string => `export function ${name}(v: number) {\n${"  if (v > 1) v--;\n".repeat(count)}  return v;\n}\n`;

/** This function makes the merge commit of a pull request. A change of main comes after the base of the event. */
function pullCheckout(): { root: string; base: string; main: string; head: string } {
  const root = repos.with({ "src/a.ts": flat("a", 2) });
  const base = git(root, "rev-parse", "HEAD");
  git(root, "checkout", "-q", "-b", "work");
  repos.commit(root, { "src/b.ts": flat("b", 3) });
  const head = git(root, "rev-parse", "HEAD");
  git(root, "checkout", "-q", "-b", "trunk", base);
  repos.commit(root, { "src/other.ts": flat("other", 30) });
  const main = git(root, "rev-parse", "HEAD");
  git(root, "merge", "-q", "--no-ff", "-m", "merge", "work");
  return { root, base, main, head };
}

describe("defaultBase", () => {
  it("gives the first parent of the merge commit of a pull request, also when the base of the event is older", async () => {
    const { root, base, main, head } = pullCheckout();
    const env = { GITHUB_EVENT_PATH: eventFile(root, { pull_request: { base: { sha: base }, head: { sha: head } } }) };
    const found = await defaultBase(callOf(root), env);
    expect(git(root, "rev-parse", found)).toBe(main);
  });

  it("gives the base of the event for a checkout of the head of a pull request", async () => {
    const { root, base, head } = pullCheckout();
    git(root, "checkout", "-q", "work");
    const env = { GITHUB_EVENT_PATH: eventFile(root, { pull_request: { base: { sha: base }, head: { sha: head } } }) };
    expect(await defaultBase(callOf(root), env)).toBe(base);
  });

  it("gives the commit before a push, and throws when the checkout does not have it", async () => {
    const { root, base } = pullCheckout();
    expect(await defaultBase(callOf(root), { GITHUB_EVENT_PATH: eventFile(root, { before: base }) })).toBe(base);
    await expect(defaultBase(callOf(root), { GITHUB_EVENT_PATH: eventFile(root, { before: "a".repeat(40) }) })).rejects.toThrow("fetch-depth 0");
    expect(await defaultBase(callOf(root), { GITHUB_EVENT_PATH: eventFile(root, { merge_group: { base_sha: base } }) })).toBe(base);
  });

  it("gives the default branch after a force push of another branch, and throws after one of the default branch", async () => {
    const { root, main } = pullCheckout();
    git(root, "update-ref", "refs/remotes/origin/trunk", main);
    // A force push leaves no ref on the commit before it, so also a full history does not have the commit
    const forced = { before: "a".repeat(40), forced: true, repository: { default_branch: "trunk" } };
    const baseAfter = async (event: object): Promise<string> => await defaultBase(callOf(root), { GITHUB_EVENT_PATH: eventFile(root, { ...forced, ...event }) });
    expect(await baseAfter({ ref: "refs/heads/work" })).toBe(main);
    await expect(baseAfter({ ref: "refs/heads/trunk" })).rejects.toThrow("Give a base with --base");
    await expect(baseAfter({ ref: "refs/heads/work", forced: false })).rejects.toThrow("fetch-depth 0");
  });

  it("gives the default branch for a new branch and for a run that a person starts, but not on the default branch", async () => {
    const { root, main } = pullCheckout();
    const repository = { default_branch: "trunk" };
    // Without the default branch, the earlier commits of the branch have no read
    await expect(defaultBase(callOf(root), { GITHUB_EVENT_PATH: eventFile(root, { before: "0".repeat(40), repository }) })).rejects.toThrow("does not have the default branch trunk");
    git(root, "update-ref", "refs/remotes/origin/trunk", main);
    for (const event of [{ before: "0".repeat(40), repository }, { inputs: {}, repository }]) expect(await defaultBase(callOf(root), { GITHUB_EVENT_PATH: eventFile(root, event) })).toBe(main);
    git(root, "update-ref", "refs/remotes/origin/trunk", "HEAD");
    expect(await defaultBase(callOf(root), { GITHUB_EVENT_PATH: eventFile(root, { inputs: {}, repository }) })).toBe("HEAD^1");
  });

  it("gives the first parent for an event with no commit, and the variable of the shared CI before each event", async () => {
    const { root } = pullCheckout();
    const env = { GITHUB_EVENT_PATH: eventFile(root, { before: "0".repeat(40) }) };
    expect(await defaultBase(callOf(root), env)).toBe("HEAD^1");
    expect(await defaultBase(callOf(root), { ...env, CONVENTIONS_BASE: "abc" })).toBe("abc");
    expect(await defaultBase(callOf(root), { ...env, CONVENTIONS_BASE: "" })).toBe("HEAD^1");
  });

  it("gives the main branch of origin outside CI, and throws with no origin", async () => {
    const root = repos.with({ "a.ts": "" });
    await expect(defaultBase(callOf(root), {})).rejects.toThrow("has no base");
    git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
    expect(await defaultBase(callOf(root), {})).toBe("origin/main");
    git(root, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    expect(await defaultBase(callOf(root), {})).toBe("origin/HEAD");
  });
});

describe("the script lint of this repository", () => {
  const cli = join(import.meta.dirname, "cli.ts");
  const run = (root: string, event: unknown) =>
    spawnSync(process.execPath, [cli, "ratchet"], { cwd: root, encoding: "utf8", env: { ...process.env, CONVENTIONS_BASE: "", GITHUB_EVENT_PATH: eventFile(root, event) } });

  it("runs the ratchet, so the check CI OK needs it", () => {
    const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "../../../package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(manifest.scripts["lint"]).toBe("node packages/atlas/src/cli.ts ratchet");
  });

  it("reads only the change of the pull request, and works in a checkout of two levels", () => {
    const { root, base, head } = pullCheckout();
    const shallow = repos.empty();
    git(shallow, "fetch", "-q", "--depth=2", `file://${root}`, "HEAD");
    git(shallow, "checkout", "-q", "FETCH_HEAD");
    const passed = run(shallow, { pull_request: { base: { sha: base }, head: { sha: head } } });
    expect([passed.status, passed.stdout]).toEqual([0, ""]);
    expect(passed.stderr).toContain("1 functions in 1 changed files");
    repos.commit(root, { "src/c.ts": flat("c", 16) });
    expect(run(root, { before: base }).status).toBe(1);
  }, 30_000);

  it("reads each commit of a push in a checkout that has only the commit before the push and the last two", () => {
    const root = repos.with({ "src/a.ts": flat("a", 2) });
    const before = git(root, "rev-parse", "HEAD");
    for (const [name, count] of [["b", 16], ["c", 1], ["d", 1], ["e", 1]] as const) repos.commit(root, { [`src/${name}.ts`]: flat(name, count) });
    const shallow = repos.empty();
    git(shallow, "fetch", "-q", "--depth=2", `file://${root}`, "HEAD");
    git(shallow, "checkout", "-q", "FETCH_HEAD");
    expect(run(shallow, { before }).stdout).toContain("fetch-depth 0");
    git(root, "config", "uploadpack.allowAnySHA1InWant", "true");
    git(shallow, "fetch", "-q", "--depth=1", `file://${root}`, before);
    const failed = run(shallow, { before });
    expect([failed.status, failed.stderr]).toEqual([1, expect.stringContaining("4 functions in 4 changed files")]);
    // A pull request with no merge base still has no read: main can have changes of its own
    expect(run(shallow, { pull_request: { base: { sha: before }, head: { sha: "a".repeat(40) } } }).stdout).toContain("merge-base failed");
  }, 30_000);

  it("gives 2 for a base option with no value", () => {
    const root = repos.with({ "a.ts": "" });
    expect(spawnSync(process.execPath, [cli, "ratchet", "--base"], { cwd: root, encoding: "utf8" }).status).toBe(2);
  }, 30_000);
});
