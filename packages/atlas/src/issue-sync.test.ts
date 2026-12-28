import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { callerOf } from "@procedures/client";
import { createMcpHost } from "@procedures/mcp-server";
import { execFileSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import type { GhCall } from "./gh.ts";
import { syncIssues } from "./issue-sync.ts";
import { ISSUE_APPLY_DURATION_METRIC, ISSUE_STEPS_METRIC } from "./issues.ts";
import { queryOf } from "./query.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { issueReply, type IssueRow } from "./testing/issue-reply.ts";
import { ISSUE_SYNC_EFFECTS, atlasTools } from "./tools.ts";

const flat = (name: string, count: number): string => `export function ${name}(v: number) {\n${"  if (v > 1) v--;\n".repeat(count)}  return v;\n}\n`;
const repos = new GitRepos();
const catalog = new Catalog(":memory:");
afterAll(() => {
  catalog.close();
  repos.removeAll();
});

/** This function gives a GitHub that keeps its issues, and the list of the commands that it got. */
function github(): { call: GhCall; commands: string[]; rows: IssueRow[] } {
  const commands: string[] = [];
  const rows: IssueRow[] = [];
  const call: GhCall = async (args) => {
    const command = args.slice(0, 2).join(" ");
    commands.push(command);
    if (command === "api graphql") return issueReply(rows);
    if (command !== "issue create") return "";
    const after = (name: string): string => args[args.indexOf(name) + 1] ?? "";
    rows.push({ number: rows.length + 1, state: "OPEN", title: after("--title"), body: after("--body"), labels: [{ name: "atlas" }] });
    return `https://github.com/o/r/issues/${rows.length}\n`;
  };
  return { call, commands, rows };
}

describe("atlas.issueSync", () => {
  const input = { repo: "o/r", path: repos.with({ "src/a.ts": flat("f", 30), "src/b.ts": flat("g", 20) }) };
  const origin = (root: string, url: string): void => void execFileSync("git", ["-C", root, "remote", "add", "origin", url], { stdio: "pipe" });
  origin(input.path, "https://github.com/o/r.git");

  it("is a tool only when the host can write issues", () => {
    const names = (writeIssues: boolean, readOnly: boolean): string[] =>
      createMcpHost({ modules: [atlasTools(queryOf(catalog.db), { writeIssues }).module], surface: { namespaces: ["atlas"] }, readOnly, name: "codeatlas", version: "0.1.0" })
        .tools()
        .map((tool) => tool.name);
    expect(names(false, false)).not.toContain("atlas.issueSync");
    expect(names(true, true)).not.toContain("atlas.issueSync");
    expect(names(true, false)).toContain("atlas.issueSync");
    expect(ISSUE_SYNC_EFFECTS.writes).toEqual(["network"]);
  });

  it("makes one issue for each finding, a second call makes none, and each call has its telemetry", async () => {
    const { call, commands, rows } = github();
    const sync = callerOf(atlasTools(queryOf(catalog.db), { writeIssues: true, github: call }).module);
    const capture = captureTelemetry();
    capture.register();
    try {
      expect(await sync(["atlas", "issueSync"], { ...input, limit: 1 })).toMatchObject({ applied: true, waiting: 1, created: ["https://github.com/o/r/issues/1"] });
      expect(await sync(["atlas", "issueSync"], { ...input, limit: 1 })).toMatchObject({ applied: true, waiting: 0, created: ["https://github.com/o/r/issues/2"] });
      expect(await sync(["atlas", "issueSync"], { ...input, limit: 1 })).toMatchObject({ applied: true, steps: [], created: [] });
      expect(rows).toHaveLength(2);
      expect(commands.filter((command) => command === "issue create")).toHaveLength(2);
      const spans = (await capture.spans()).filter((span) => span.name === "codeatlas.issues.sync");
      expect(spans.map((span) => [span.attributes["codeatlas.issues.applied"], span.attributes["codeatlas.issues.created"]])).toEqual([[true, 1], [true, 1], [true, 0]]);
      const metrics = new Set((await capture.metricPoints()).map((point) => point.name));
      expect([ISSUE_APPLY_DURATION_METRIC, ISSUE_STEPS_METRIC].filter((name) => !metrics.has(name))).toEqual([]);
      expect((await capture.logRecords()).filter((record) => record.attributes["codeatlas.issues.waiting"] === 1)).toHaveLength(1);
    } finally {
      await capture.shutdown();
    }
  }, 60_000);

  it("refuses a checkout of another repository, so no issue shows the code of that one", async () => {
    const { call, commands } = github();
    const sync = callerOf(atlasTools(queryOf(catalog.db), { writeIssues: true, github: call }).module);
    const other = repos.with({ "src/a.ts": flat("f", 30) });
    await expect(sync(["atlas", "issueSync"], { repo: "o/r", path: other })).rejects.toThrow("is not a clone of o/r");
    origin(other, "https://github.com/p/r.git");
    await expect(sync(["atlas", "issueSync"], { repo: "o/r", path: other })).rejects.toThrow("is not a clone of o/r");
    expect(commands).toEqual([]);
  });

  it("writes nothing with no apply", async () => {
    const { call, commands } = github();
    const read = { place: { owner: "o", repo: "r", commit: "c1" }, findings: [], unread: [] };
    expect(await syncIssues("o/r", read, { apply: false, call })).toMatchObject({ applied: false, created: [] });
    expect(commands).toEqual(["api graphql"]);
  });
});
