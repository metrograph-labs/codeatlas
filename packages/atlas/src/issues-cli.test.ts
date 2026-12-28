import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { afterAll, describe, expect, it } from "vitest";
import { scanFindings } from "./issue-plan.ts";
import type { IssuesResult } from "./issue-sync.ts";
import { issuesMarkdown } from "./issues-cli.ts";
import type { Finding } from "./finding.ts";
import { issueBody } from "./issues.ts";
import { scriptOf, startStep, withPrograms } from "./testing/action-step.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { issueReply, type IssueRow } from "./testing/issue-reply.ts";

const repos = new GitRepos();
afterAll(() => repos.removeAll());

const cli = join(import.meta.dirname, "cli.ts");

/** The source of a function with `count` conditions, so its cognitive complexity is `count`. */
const flat = (name: string, count: number): string => `export function ${name}(v: number) {\n${"  if (v > 1) v--;\n".repeat(count)}  return v;\n}\n`;

/** This function makes a false GitHub CLI. It writes each call to a file, and gives `issues` as the list of the issues. */
function falseGh(issues: readonly IssueRow[] = []): { bin: string; calls: () => string[] } {
  const bin = repos.empty();
  const log = join(bin, "calls.txt");
  writeFileSync(join(bin, "issues.json"), issueReply(issues));
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$1 $2" >> "${log}"\ncase "$1 $2" in\n"api graphql") cat "${bin}/issues.json" ;;\n"issue create") echo https://github.com/o/r/issues/7 ;;\nesac\n`);
  chmodSync(join(bin, "gh"), 0o755);
  return { bin, calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []) };
}

const run = (bin: string, ...args: string[]) => spawnSync(process.execPath, [cli, "issues", "--repo", "o/r", ...args], { encoding: "utf8", env: withPrograms(bin) });

describe("scanFindings", () => {
  it("gives the findings and the files with no read of a checkout, with one span", async () => {
    const root = repos.with({ "src/a.ts": `${flat("f", 20)}${flat("g", 3)}`, "src/b.ts": "export function b( {" });
    const capture = captureTelemetry();
    capture.register();
    try {
      const read = await scanFindings(root, "o", "r");
      expect([read?.findings.map((f) => [f.key, f.value]), read?.unread]).toEqual([[["complex-function:src/a.ts#f", 20]], ["src/b.ts"]]);
      expect(await scanFindings(repos.empty(), "o", "r").catch(() => null)).toBeNull();
      const [span] = await capture.spans();
      expect([span?.name, span?.attributes["codeatlas.issues.files"], span?.attributes["codeatlas.issues.unread"]]).toEqual(["codeatlas.issues.scan", 2, 1]);
    } finally {
      await capture.shutdown();
    }
  });
});

describe("the command issues with a checkout", () => {
  it("does not write the findings of a checkout into the issues of another repository", () => {
    const { bin, calls } = falseGh();
    const result = run(bin, "--root", repos.origin(repos.with({ "src/a.ts": flat("f", 20) }), "o/other"), "--apply");
    expect([result.status, calls()]).toEqual([1, []]);
    expect(result.stdout).toContain("is not a clone of o/r");
  });

  it("only reads GitHub with no --apply, and makes the first issue with it", () => {
    const root = repos.origin(repos.with({ "src/a.ts": flat("f", 20) }), "o/r");
    const dry = falseGh();
    const plan = run(dry.bin, "--root", root);
    expect([plan.status, JSON.parse(plan.stdout)]).toMatchObject([0, { applied: false, findings: 1, created: [], steps: [{ kind: "create" }] }]);
    expect(dry.calls()).toEqual(["api graphql"]);
    const wet = falseGh();
    const markdown = join(wet.bin, "issues.md");
    expect(JSON.parse(run(wet.bin, "--root", root, "--apply", "--markdown", markdown).stdout)).toMatchObject({ applied: true, created: ["https://github.com/o/r/issues/7"] });
    expect(wet.calls().at(-1)).toBe("issue create");
    expect(readFileSync(markdown, "utf8")).toContain("| create | new | `complex-function:src/a.ts#f` |");
  }, 60_000);

  it("does not close the issue of a file that does not parse", () => {
    const old: Finding = { key: "complex-function:src/a.ts#f", kind: "complex-function", title: "t", path: "src/a.ts", line: 1, endLine: 2, value: 20, limit: 15 };
    const github = falseGh([{ number: 4, state: "OPEN", title: "t", body: issueBody(old, { owner: "o", repo: "r", commit: "c" }), labels: [{ name: "atlas" }] }]);
    const result = JSON.parse(run(github.bin, "--root", repos.origin(repos.with({ "src/a.ts": "export function f( {" }), "o/r"), "--apply").stdout) as IssuesResult;
    expect([result.steps, result.noRead, github.calls()]).toEqual([[], [4], ["api graphql"]]);
    expect(issuesMarkdown(result)).toContain("stay open: #4");
  }, 60_000);

  it("refuses both sources, no source and a wrong limit", () => {
    const { bin } = falseGh();
    expect(run(bin).status).toBe(2);
    expect(run(bin, "--root", ".", "--db", "x.sqlite").status).toBe(2);
    expect(run(bin, "--root", ".", "--limit", "-1").status).toBe(2);
  }, 60_000);
});

describe("the actions of the atlas", () => {
  it("findings: writes the issues of its own repository and gives their addresses", () => {
    const github = falseGh();
    const env = { GITHUB_WORKSPACE: repos.origin(repos.with({ "src/a.ts": flat("f", 20) }), "o/r"), GITHUB_REPOSITORY: "o/r", LIMIT: "1" };
    expect(startStep(scriptOf("findings", "Issues of the findings"), github.bin, { ...env, APPLY: "false" })).toMatchObject({ status: 0, output: "created=\n" });
    expect(github.calls()).toEqual(["api graphql"]);
    const applied = startStep(scriptOf("findings", "Issues of the findings"), github.bin, { ...env, APPLY: "true" });
    expect(applied.output).toContain("created=https://github.com/o/r/issues/7");
    expect(applied.summary).toContain("## The findings as issues");
    expect(startStep(scriptOf("findings", "Issues of the findings"), github.bin, { ...env, APPLY: "true", LIMIT: "all" }).status).toBe(2);
  }, 60_000);

  it("findings: does not write from a branch", () => {
    const check = scriptOf("findings", "Check the inputs");
    const bin = repos.empty();
    const at = (APPLY: string, GITHUB_REF: string) => startStep(check, bin, { APPLY, GITHUB_REF, MAIN: "refs/heads/main" }).status;
    expect([at("true", "refs/heads/main"), at("true", "refs/heads/work"), at("false", "refs/heads/work"), at("yes", "refs/heads/main")]).toEqual([0, 2, 0, 2]);
  });

  it("ratchet: writes the summary and the verdict of a broken rule too", () => {
    const root = repos.with({ "src/a.ts": flat("f", 2) });
    repos.commit(root, { "src/b.ts": flat("g", 16) });
    const result = startStep(scriptOf("ratchet", "Ratchet of the functions"), repos.empty(), { GITHUB_WORKSPACE: root, BASE: "HEAD^1", MODE: "fail", COVERAGE: "" });
    expect([result.status, result.output]).toEqual([1, "verdict=fail\n"]);
    expect(result.summary).toContain("The ratchet fails.");
  }, 60_000);

  it("ratchet: a chain of changes cannot raise the total excess, and a repair passes", () => {
    const root = repos.with({ "src/a.ts": flat("f", 20) });
    const verdictOf = (count: number): string => {
      repos.commit(root, { "src/a.ts": flat("f", count) });
      return startStep(scriptOf("ratchet", "Ratchet of the functions"), repos.empty(), { GITHUB_WORKSPACE: root, BASE: "HEAD^1", MODE: "fail", COVERAGE: "" }).output;
    };
    expect([21, 18, 19, 15, 16].map(verdictOf)).toEqual(["verdict=fail\n", "verdict=pass\n", "verdict=fail\n", "verdict=pass\n", "verdict=fail\n"]);
  }, 60_000);
});
