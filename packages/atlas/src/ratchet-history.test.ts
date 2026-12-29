import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { callerOf } from "@procedures/client";
import * as fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { queryOf } from "./query.ts";
import { brokenRules, HISTORY_CHANGES_METRIC, HISTORY_DURATION_METRIC, HISTORY_LIMITS, HISTORY_MIN_COMPARED, HISTORY_RULES, ratchetHistory, ratchetHistoryMarkdown, shareOf, type RatchetHistory } from "./ratchet-history.ts";
import { compareRatchet, RATCHET_LIMITS, RATCHET_VERSION, ratchetVerdict } from "./ratchet.ts";
import { RATCHET_DIMENSIONS, type RatchetFunction } from "./ratchet-function.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { atlasTools } from "./tools.ts";

const repos = new GitRepos();
afterAll(() => repos.removeAll());

/** The source of a function with `count` conditions, so its cognitive complexity is `count`. */
const flat = (name: string, count: number): string => `export function ${name}(v: number) {\n${"  if (v > 1) v--;\n".repeat(count)}  return v;\n}\n`;

/** This function makes a repository whose five changes break each rule, no rule, and change no source. */
function history(): string {
  const root = repos.with({ "src/a.ts": flat("a", 40), "src/b.ts": flat("b", 15) });
  repos.commit(root, { "README.md": "text" });
  repos.commit(root, { "src/a.ts": flat("a", 30), "src/b.ts": flat("b", 16) });
  repos.commit(root, { "src/a.ts": flat("a", 20), "src/c.ts": flat("c", 16) });
  repos.commit(root, { "src/b.ts": flat("b", 18) });
  repos.commit(root, { "src/b.ts": flat("b", 10) });
  return root;
}

const fn = (name: string, cognitive: number, cyclomatic: number, depth: number): RatchetFunction => ({ path: "a.ts", name, line: 1, values: { cognitive, cyclomatic, depth }, hash: name });

describe("brokenRules", () => {
  it("is empty exactly when the ratchet passes, and the rules of all dimensions are the rules of each one", async () => {
    const functions = fc.uniqueArray(fc.record({ name: fc.constantFrom("a", "b", "c", "d"), cognitive: fc.nat(30), cyclomatic: fc.nat(30), depth: fc.nat(8) }), { selector: (f) => f.name }).map((list) => list.map((f) => fn(f.name, f.cognitive, f.cyclomatic, f.depth)));
    await fc.assert(
      fc.property(functions, functions, (before, after) => {
        const comparison = compareRatchet(before, after);
        const rules = brokenRules(comparison);
        expect(rules.length === 0).toBe(ratchetVerdict(comparison, []) === "pass");
        const each = new Set(RATCHET_DIMENSIONS.flatMap((dimension) => brokenRules(comparison, dimension)));
        expect(HISTORY_RULES.filter((rule) => each.has(rule))).toEqual(rules);
      }),
    );
  });
});

describe("shareOf", () => {
  it("gives no share for fewer changes than the minimum", () => {
    expect([shareOf(2, HISTORY_MIN_COMPARED - 1).share, shareOf(2, HISTORY_MIN_COMPARED).share]).toEqual([null, 0.4]);
    expect(shareOf(0, 0)).toMatchObject({ share: null, low: 0, high: 1 });
  });
});

describe("ratchetHistory", () => {
  it("gives the rules that each change breaks, and leaves a change with no source out", async () => {
    const record = await ratchetHistory({ roots: [history()] });
    expect(record.ratchet).toBe(RATCHET_VERSION);
    expect(record.repos).toMatchObject([{ changes: 5, compared: 4, broken: 3 }]);
    // The newest change comes first
    expect(record.breaks.map((row) => row.rules)).toEqual([["rise"], ["added"], ["crossed"]]);
    expect([record.rules, record.only]).toEqual([{ added: 1, crossed: 1, rise: 1 }, { added: 1, crossed: 1, rise: 1 }]);
  });

  it("gives the share of each limit, with the limits of the ratchet in the list", async () => {
    const { tried, total } = await ratchetHistory({ roots: [history()], changes: 4 });
    for (const dimension of RATCHET_DIMENSIONS) expect(HISTORY_LIMITS[dimension]).toContain(RATCHET_LIMITS[dimension]);
    const cognitive = tried.filter((row) => row.dimension === "cognitive");
    expect(cognitive.map((row) => [row.limit, row.current, row.broken])).toEqual([[10, false, 2], [15, true, 3], [20, false, 0], [25, false, 0]]);
    expect(total.compared).toBe(4);
  });

  it("does not count a change with no read as a pass", async () => {
    const root = repos.with({ "src/a.ts": flat("a", 2) });
    repos.commit(root, { "src/a.ts": "export function a( {" });
    const record = await ratchetHistory({ roots: [root] });
    expect([record.total.compared, record.noRead.length, record.noRead[0]?.cause.startsWith("src/a.ts: ")]).toEqual([0, 1, true]);
    expect(ratchetHistoryMarkdown(record)).toContain("- No read of ");
  });

  it("reads the first-parent line, so the commits of a branch are one change", async () => {
    const root = repos.with({ "src/a.ts": flat("a", 2) });
    const git = (...args: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=atlas", "-c", "user.email=atlas@example.com", ...args], { encoding: "utf8" }).trim();
    const trunk = git("rev-parse", "--abbrev-ref", "HEAD");
    git("checkout", "-q", "-b", "work");
    repos.commit(root, { "src/b.ts": flat("b", 20) });
    repos.commit(root, { "src/b.ts": flat("b", 3) });
    git("checkout", "-q", trunk);
    git("merge", "-q", "--no-ff", "-m", "merge", "work");
    expect(await ratchetHistory({ roots: [root] })).toMatchObject({ total: { compared: 1, broken: 0 } });
  });

  it("refuses a checkout with no such commit", async () => {
    await expect(ratchetHistory({ roots: [history()], head: "nowhere" })).rejects.toThrow("git rev-parse failed");
  });

  it("gives the same answer as a procedure and as the command", async () => {
    const root = history();
    const record = await ratchetHistory({ roots: [root], changes: 3 });
    const catalog = new Catalog(":memory:");
    try {
      expect(await callerOf(atlasTools(queryOf(catalog.db)).module)(["atlas", "ratchetHistory"], { paths: [root], changes: 3 })).toEqual(record);
    } finally {
      catalog.close();
    }
    const run = (...args: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, "cli.ts"), "ratchet-history", ...args], { encoding: "utf8" });
    expect(JSON.parse(run("--root", root, "--changes", "3").stdout)).toEqual(record);
    expect([run("--root", root, "--changes", "0").status, run("--root", root, "--head", "nowhere").status]).toEqual([2, 1]);
  }, 60_000);
});

describe("the telemetry of a replay", () => {
  it("has one span for each repository, and one count for each change by its outcome", async () => {
    const root = history();
    const capture = captureTelemetry();
    capture.register();
    try {
      await ratchetHistory({ roots: [root] });
      await ratchetHistory({ roots: [root], head: "nowhere" }).catch(() => undefined);
      const spans = (await capture.spans()).filter((span) => span.name === "codeatlas.ratchet.history");
      expect(spans.map((span) => [span.attributes["codeatlas.ratchet.history.changes"], span.attributes["codeatlas.ratchet.history.broken"], span.attributes["error.type"]])).toEqual([[5, 3, undefined], [undefined, undefined, "Error"]]);
      const points = await capture.metricPoints();
      const outcomes = new Set(points.filter((point) => point.name === HISTORY_CHANGES_METRIC).map((point) => point.attributes["codeatlas.ratchet.verdict"]));
      expect(outcomes).toEqual(new Set(["pass", "fail", "no-source"]));
      expect(points.some((point) => point.name === HISTORY_DURATION_METRIC)).toBe(true);
    } finally {
      await capture.shutdown();
    }
  });
});

describe("the measured record", () => {
  const record = JSON.parse(readFileSync(join(import.meta.dirname, "../../../labels/ratchet-history-2.json"), "utf8")) as RatchetHistory;

  it("is a measure of the rules and the limits of the ratchet of today, with enough changes", () => {
    expect([record.ratchet, record.limits]).toEqual([RATCHET_VERSION, RATCHET_LIMITS]);
    expect(record.repos.length).toBeGreaterThanOrEqual(5);
    expect(record.total.share).not.toBeNull();
    expect(record.tried.filter((row) => row.current)).toHaveLength(RATCHET_DIMENSIONS.length);
  });
});
