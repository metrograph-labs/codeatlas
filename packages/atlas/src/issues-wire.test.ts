// The action findings with its own script and the real GitHub CLI, against a scripted server: the acceptance of CA22 of
// docs/ROADMAP.md on the wire. No request goes to GitHub. The step uses the GitHub CLI of the computer, as the action does
// on a runner. A CLI that sends another query gets the status 404, so this test tells it before an issue goes wrong.
import { startScriptedServer } from "@mark1russell7/rigor-testkit/http";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { scriptOf } from "./testing/action-step.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { ScriptedGitHub } from "./testing/scripted-github.ts";

const repos = new GitRepos();
afterAll(() => repos.removeAll());

const flat = (name: string, count: number): string => `export function ${name}(v: number) {\n${"  if (v > 1) v--;\n".repeat(count)}  return v;\n}\n`;

describe("the action findings on the wire", () => {
  let github: ScriptedGitHub;
  let root: string;
  beforeEach(() => {
    github = new ScriptedGitHub(repos.empty(), startScriptedServer);
    root = repos.origin(repos.with({ "src/a.ts": flat("f", 30), "src/b.ts": flat("g", 20) }), "o/r");
  });

  /** This function runs the step one time, and gives its changes and the state of each issue after it. */
  const run = async (apply = "true"): Promise<{ changes: string[]; issues: string[] }> => {
    const { step, changes } = await github.run(scriptOf("findings", "Issues of the findings"), { GITHUB_WORKSPACE: root, GITHUB_REPOSITORY: "o/r", LIMIT: "5", APPLY: apply });
    expect(step.status, step.stdout).toBe(0);
    return { changes, issues: github.issues.map((issue) => `${issue.number} ${issue.state} ${issue.title} [${issue.labels.map((label) => label.name).join(" ")}]`) };
  };
  const F = "The function f is hard to read";
  const G = "2 OPEN The function g is hard to read [atlas]";

  it("makes one issue for each finding, and a second run sends no change", async () => {
    expect(await run("false")).toEqual({ changes: [], issues: [] });
    expect(await run()).toEqual({ changes: ["createIssue", "createIssue"], issues: [`1 OPEN ${F} [atlas]`, G] });
    expect(new Set(github.issues.map((issue) => /<!-- codeatlas-finding .*?-->/.exec(issue.body)?.[0])).size).toBe(2);
    expect(await run()).toEqual({ changes: [], issues: [`1 OPEN ${F} [atlas]`, G] });
  }, 120_000);

  it("closes the issue of a repaired finding, and makes no new issue when the finding comes back", async () => {
    await run();
    repos.commit(root, { "src/a.ts": flat("f", 3) });
    const closed = await run();
    expect([closed.changes.includes("closeIssue"), closed.changes.includes("createIssue"), closed.issues]).toEqual([true, false, [`1 CLOSED ${F} [atlas]`, G]]);
    repos.commit(root, { "src/a.ts": flat("f", 30) });
    const again = await run();
    expect([again.changes.includes("createIssue"), again.issues]).toEqual([false, [`1 OPEN ${F} [atlas]`, G]]);
  }, 120_000);

  it("keeps the verdict of an owner after the next runs", async () => {
    await run();
    github.issues[0]?.labels.push({ name: "atlas:wrong" });
    const after = [`1 CLOSED ${F} [atlas atlas:wrong]`, G];
    expect((await run()).issues).toEqual(after);
    expect(await run()).toEqual({ changes: [], issues: after });
  }, 120_000);
});
