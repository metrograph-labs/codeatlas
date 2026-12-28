// The life of an issue over many runs of the action findings, with the script of the action and a false GitHub that
// keeps its issues: the acceptance of CA22 of docs/ROADMAP.md.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { scriptOf, startStep } from "./testing/action-step.ts";
import { FalseGitHub } from "./testing/false-github.ts";
import { GitRepos } from "./testing/git-repo.ts";

const repos = new GitRepos();
afterAll(() => repos.removeAll());

/** The source of a function with `count` conditions, so its cognitive complexity is `count`. */
const flat = (name: string, count: number): string => `export function ${name}(v: number) {\n${"  if (v > 1) v--;\n".repeat(count)}  return v;\n}\n`;

describe("the action findings over many runs", () => {
  let github: FalseGitHub;
  let root: string;
  beforeEach(() => {
    github = new FalseGitHub(repos.empty());
    root = repos.origin(repos.with({ "src/a.ts": flat("f", 30), "src/b.ts": flat("g", 20) }), "o/r");
  });

  /** This function runs the step of the action on the checkout, and gives the state of each issue after it. */
  const run = (): string[] => {
    const step = startStep(scriptOf("findings", "Issues of the findings"), github.bin, { GITHUB_WORKSPACE: root, GITHUB_REPOSITORY: "o/r", LIMIT: "5", APPLY: "true" });
    expect(step.status, step.stdout).toBe(0);
    return github.issues().map((issue) => `${issue.number} ${issue.state} ${issue.title}`);
  };
  const BOTH = ["1 OPEN The function f is hard to read", "2 OPEN The function g is hard to read"];

  it("makes one issue for each finding, and a second run makes no second issue", () => {
    expect(run()).toEqual(BOTH);
    const first = github.issues();
    expect(run()).toEqual(BOTH);
    expect(github.issues()).toEqual(first);
    // An edit above the function moves its line, and the key stays
    repos.commit(root, { "src/a.ts": `export const above = 1;\n${flat("f", 31)}` });
    expect(run()).toEqual(BOTH);
  }, 120_000);

  it("closes the issue of a repaired finding, and opens the same issue when the finding comes back", () => {
    run();
    repos.commit(root, { "src/a.ts": flat("f", 3) });
    expect(run()).toEqual(["1 CLOSED The function f is hard to read", BOTH[1]]);
    repos.commit(root, { "src/a.ts": flat("f", 30) });
    expect(run()).toEqual(BOTH);
  }, 120_000);

  it("keeps the verdict of the owner: a refused finding stays closed, and a finding to repair stays open", () => {
    run();
    github.label(1, "atlas:wrong");
    github.label(2, "atlas:fix");
    const after = ["1 CLOSED The function f is hard to read", BOTH[1]];
    expect(run()).toEqual(after);
    repos.commit(root, { "src/a.ts": flat("f", 40) });
    expect(run()).toEqual(after);
    expect(github.issues().map((issue) => issue.labels.map((label) => label.name))).toEqual([["atlas", "atlas:wrong"], ["atlas", "atlas:fix"]]);
  }, 120_000);

  it("keeps a verdict on the issue of a repaired finding, when the finding comes back", () => {
    run();
    repos.commit(root, { "src/a.ts": flat("f", 3) });
    run();
    github.label(1, "atlas:wrong");
    repos.commit(root, { "src/a.ts": flat("f", 30) });
    expect(run()).toEqual(["1 CLOSED The function f is hard to read", BOTH[1]]);
  }, 120_000);
});
