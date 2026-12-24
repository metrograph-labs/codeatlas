import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { afterAll, describe, expect, it } from "vitest";
import { scanFindings } from "./issue-plan.ts";
import { issuesMarkdown, type IssuesResult } from "./issues-cli.ts";
import type { Finding } from "./finding.ts";
import { issueBody } from "./issues.ts";
import { GitRepos } from "./testing/git-repo.ts";

const repos = new GitRepos();
afterAll(() => repos.removeAll());

const ROOT = join(import.meta.dirname, "../../..");
const cli = join(import.meta.dirname, "cli.ts");

/** The source of a function with `count` conditions, so its cognitive complexity is `count`. */
const flat = (name: string, count: number): string => `export function ${name}(v: number) {\n${"  if (v > 1) v--;\n".repeat(count)}  return v;\n}\n`;

/** This function makes a false GitHub CLI. It writes each call to a file, and gives `issues` as the list of the issues. */
function falseGh(issues: readonly unknown[] = []): { bin: string; calls: () => string[] } {
  const bin = repos.empty();
  const log = join(bin, "calls.txt");
  writeFileSync(join(bin, "issues.json"), JSON.stringify(issues));
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$1 $2" >> "${log}"\ncase "$1 $2" in\n"issue list") cat "${bin}/issues.json" ;;\n"issue create") echo https://github.com/o/r/issues/7 ;;\nesac\n`);
  chmodSync(join(bin, "gh"), 0o755);
  return { bin, calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []) };
}

const envOf = (bin: string, more: Record<string, string> = {}): Record<string, string | undefined> => ({ ...process.env, PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`, ...more });

const run = (bin: string, ...args: string[]) => spawnSync(process.execPath, [cli, "issues", "--repo", "o/r", ...args], { encoding: "utf8", env: envOf(bin) });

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
  it("only reads GitHub with no --apply, and makes the first issue with it", () => {
    const root = repos.with({ "src/a.ts": flat("f", 20) });
    const dry = falseGh();
    const plan = run(dry.bin, "--root", root);
    expect([plan.status, JSON.parse(plan.stdout)]).toMatchObject([0, { applied: false, findings: 1, created: [], steps: [{ kind: "create" }] }]);
    expect(dry.calls()).toEqual(["issue list"]);
    const wet = falseGh();
    const markdown = join(wet.bin, "issues.md");
    expect(JSON.parse(run(wet.bin, "--root", root, "--apply", "--markdown", markdown).stdout)).toMatchObject({ applied: true, created: ["https://github.com/o/r/issues/7"] });
    expect(wet.calls().at(-1)).toBe("issue create");
    expect(readFileSync(markdown, "utf8")).toContain("| create | new | `complex-function:src/a.ts#f` |");
  }, 60_000);

  it("does not close the issue of a file that does not parse", () => {
    const old: Finding = { key: "complex-function:src/a.ts#f", kind: "complex-function", title: "t", path: "src/a.ts", line: 1, endLine: 2, value: 20, limit: 15 };
    const github = falseGh([{ number: 4, state: "OPEN", title: "t", body: issueBody(old, { owner: "o", repo: "r", commit: "c" }), labels: [{ name: "atlas" }] }]);
    const result = JSON.parse(run(github.bin, "--root", repos.with({ "src/a.ts": "export function f( {" }), "--apply").stdout) as IssuesResult;
    expect([result.steps, result.noRead, github.calls()]).toEqual([[], [4], ["issue list"]]);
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
  /** This function gives the script of a step of an action, by the name of the step. */
  const scriptOf = (action: string, step: string): string => {
    const text = readFileSync(join(ROOT, ".github/actions", action, "action.yml"), "utf8");
    const block = text.slice(text.indexOf(`name: ${step}`)).split("      run: |\n")[1] ?? "";
    const lines = block.split("\n");
    const end = lines.findIndex((line) => line !== "" && !line.startsWith("        "));
    return lines.slice(0, end < 0 ? undefined : end).map((line) => line.slice(8)).join("\n");
  };

  /** This function starts a script as GitHub starts it for `shell: bash`: the shell stops at the first error. */
  const start = (script: string, bin: string, env: Record<string, string>) => {
    const temp = join(bin, "temp");
    mkdirSync(temp, { recursive: true });
    const files = { GITHUB_OUTPUT: join(temp, "output"), GITHUB_STEP_SUMMARY: join(temp, "summary") };
    const result = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], { encoding: "utf8", env: envOf(bin, { ATLAS: ROOT, RUNNER_TEMP: temp, ...files, ...env }) });
    const read = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "");
    return { status: result.status, stdout: result.stdout, output: read(files.GITHUB_OUTPUT), summary: read(files.GITHUB_STEP_SUMMARY) };
  };

  it("findings: writes the issues of its own repository and gives their addresses", () => {
    const github = falseGh();
    const env = { GITHUB_WORKSPACE: repos.with({ "src/a.ts": flat("f", 20) }), GITHUB_REPOSITORY: "o/r", LIMIT: "1" };
    expect(start(scriptOf("findings", "Issues of the findings"), github.bin, { ...env, APPLY: "false" })).toMatchObject({ status: 0, output: "created=\n" });
    expect(github.calls()).toEqual(["issue list"]);
    const applied = start(scriptOf("findings", "Issues of the findings"), github.bin, { ...env, APPLY: "true" });
    expect(applied.output).toContain("created=https://github.com/o/r/issues/7");
    expect(applied.summary).toContain("## The findings as issues");
    expect(start(scriptOf("findings", "Issues of the findings"), github.bin, { ...env, APPLY: "true", LIMIT: "all" }).status).toBe(2);
  }, 60_000);

  it("findings: does not write from a branch", () => {
    const check = scriptOf("findings", "Check the inputs");
    const bin = repos.empty();
    const at = (APPLY: string, GITHUB_REF: string) => start(check, bin, { APPLY, GITHUB_REF, MAIN: "refs/heads/main" }).status;
    expect([at("true", "refs/heads/main"), at("true", "refs/heads/work"), at("false", "refs/heads/work"), at("yes", "refs/heads/main")]).toEqual([0, 2, 0, 2]);
  });

  it("ratchet: writes the summary and the verdict of a broken rule too", () => {
    const root = repos.with({ "src/a.ts": flat("f", 2) });
    repos.commit(root, { "src/b.ts": flat("g", 16) });
    const result = start(scriptOf("ratchet", "Ratchet of the functions"), repos.empty(), { GITHUB_WORKSPACE: root, BASE: "HEAD^1", MODE: "fail", COVERAGE: "" });
    expect([result.status, result.output]).toEqual([1, "verdict=fail\n"]);
    expect(result.summary).toContain("The ratchet fails.");
  }, 60_000);
});
