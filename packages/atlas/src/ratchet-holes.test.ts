// The ways past the ratchet: each fixture plants a function over the limit, or lets the total excess rise. Each one
// passed before `ratchet/4` with no failed check.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ratchet, ratchetAnnotations, type RatchetReport } from "./ratchet.ts";
import { scriptOf, startStep } from "./testing/action-step.ts";
import { GitRepos } from "./testing/git-repo.ts";

const repos = new GitRepos();
afterAll(() => repos.removeAll());

/** The body of a function whose cognitive complexity is `count`. */
const body = (count: number): string => `{\n${"  if (v > 1) v--;\n".repeat(count)}  return v;\n}`;
const flat = (name: string, count: number): string => `export function ${name}(v: number) ${body(count)}\n`;

const allow = (...places: string[]): string => JSON.stringify({ ratchet: { allow: places.map((place) => ({ function: place, reason: "A table of cases" })) } });

/** This function makes a repository with one change, and gives the report of the ratchet on it. */
async function reportOf(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string | null>>): Promise<RatchetReport> {
  const root = repos.with(before);
  repos.commit(root, after);
  return await ratchet({ root, base: "HEAD^1" });
}

const added = (report: RatchetReport): string[] => report.added.filter((row) => row.dimension === "cognitive").map((row) => `${row.path}#${row.name}`);

describe("a planted function over the limit", () => {
  it("fails in a file that did not parse before the change", async () => {
    const report = await reportOf({ "src/a.ts": "export function a( {" }, { "src/a.ts": flat("planted", 16) });
    expect([report.verdict, added(report), report.unread.map((row) => row.side)]).toEqual(["fail", ["src/a.ts#planted"], ["before"]]);
  });

  it("fails in a file that is larger than the limit of the scan", async () => {
    const report = await reportOf({ "src/a.ts": "" }, { "src/a.ts": `${flat("planted", 16)}export const text = "${"x".repeat(400_001)}";\n` });
    expect([report.verdict, added(report)]).toEqual(["fail", ["src/a.ts#planted"]]);
  });

  it("does not pass in a file that is too large for each read", async () => {
    const report = await reportOf({ "src/a.ts": "" }, { "src/a.ts": `${flat("planted", 16)}export const text = "${"x".repeat(10_000_001)}";\n` });
    expect([report.verdict, report.unread.map((row) => [row.path, row.side])]).toEqual(["no-read", [["src/a.ts", "after"]]]);
    expect(ratchetAnnotations(report)[0]).toMatch(/^::error file=src\/a\.ts::.*too large/);
  });

  it.each(["build", "coverage", "out", "dist"])("fails in a TypeScript file of a folder with the name %s", async (folder) => {
    expect(added(await reportOf({ "src/a.ts": "" }, { [`site/${folder}/tool.ts`]: flat("planted", 16) }))).toEqual([`site/${folder}/tool.ts#planted`]);
  });

  it("fails when another function with no name goes away", async () => {
    const callback = (count: number): string => `export default (v: number) => ${body(count)};\n`;
    expect(await reportOf({ "src/a.ts": callback(30) }, { "src/a.ts": null, "src/b.ts": callback(20) })).toMatchObject({ verdict: "fail", added: [{ path: "src/b.ts", after: 20 }, {}] });
    const call = (count: number): string => `register((v: number) => ${body(count)});\n`;
    expect((await reportOf({ "src/a.ts": call(30) }, { "src/a.ts": null, "src/b.ts": call(18) })).verdict).toBe("fail");
  });
});

describe("the total excess", () => {
  it("does not get room from an exception that moves with its function", async () => {
    const before = { "package.json": allow("src/a.ts#table"), "src/a.ts": flat("table", 30), "src/b.ts": flat("old", 20) };
    const report = await reportOf(before, { "package.json": allow("src/c.ts#table"), "src/a.ts": null, "src/c.ts": flat("table", 30), "src/b.ts": flat("old", 25) });
    expect([report.verdict, report.rise.cognitive]).toEqual(["fail", 5]);
  });

  it("does not get room from a function with an exception that goes away", async () => {
    const report = await reportOf({ "package.json": allow("src/a.ts#table"), "src/a.ts": flat("table", 30), "src/b.ts": flat("old", 20) }, { "package.json": "{}", "src/a.ts": null, "src/b.ts": flat("old", 25) });
    expect([report.verdict, report.rise.cognitive]).toEqual(["fail", 5]);
  });

  it("does not get room from an earlier exception next to one with no reason", async () => {
    const list = JSON.stringify({ ratchet: { allow: [{ function: "src/a.ts#table", reason: "A table of cases" }, { function: "src/b.ts#x" }] } });
    const report = await reportOf({ "package.json": list, "src/a.ts": flat("table", 30), "src/b.ts": flat("old", 20) }, { "package.json": "{}", "src/a.ts": null, "src/b.ts": flat("old", 25) });
    expect([report.verdict, report.rise.cognitive]).toEqual(["fail", 5]);
  });

  it("does not get room from an exception for an earlier function", async () => {
    const report = await reportOf({ "package.json": "{}", "src/a.ts": flat("table", 30), "src/b.ts": flat("old", 20) }, { "package.json": allow("src/a.ts#table"), "src/a.ts": flat("table", 31), "src/b.ts": flat("old", 25) });
    expect([report.verdict, report.rise.cognitive]).toEqual(["fail", 5]);
  });

  it("does not rise in an earlier commit of a push or of a merge group", () => {
    const root = repos.with({ "src/a.ts": flat("a", 2) });
    const before = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    repos.commit(root, { "src/b.ts": flat("planted", 16) });
    repos.commit(root, { "README.md": "# Notes\n" });
    const event = join(repos.empty(), "event.json");
    for (const payload of [{ before, ref: "refs/heads/main" }, { merge_group: { base_sha: before } }]) {
      writeFileSync(event, JSON.stringify(payload));
      const step = startStep(scriptOf("ratchet", "Ratchet of the functions"), repos.empty(), { GITHUB_WORKSPACE: root, BASE: "", MODE: "fail", COVERAGE: "", GITHUB_EVENT_PATH: event, CONVENTIONS_BASE: "" });
      expect([step.status, step.output], step.stdout).toEqual([1, "verdict=fail\n"]);
    }
  }, 60_000);
});
