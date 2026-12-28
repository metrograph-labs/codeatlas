import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { callerOf } from "@procedures/client";
import * as fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { queryOf } from "./query.ts";
import { ratchet, ratchetAnnotations, ratchetMarkdown, type RatchetFunction } from "./ratchet.ts";
import { HOTSPOT_LIMIT, hotspotReading } from "./ratchet-hotspot.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { atlasTools } from "./tools.ts";

const repos = new GitRepos();
afterAll(() => repos.removeAll());

const fn = (name: string, cognitive: number, path = "a.ts"): RatchetFunction => ({ path, name, line: 1, values: { cognitive, cyclomatic: 1, depth: 0 }, hash: name });
const pair = (before: number, after: number): Map<RatchetFunction, RatchetFunction> => new Map([[fn("f", after, "b.ts"), fn("f", before)]]);
const facts = (commits: number, hits: number) => ({ churn: new Map([["a.ts", commits]]), coverage: [{ path: "a.ts", line: 1, name: "f", hits }] });

/** The source of a function whose cognitive complexity is `count`. */
const flat = (name: string, count: number): string => `export function ${name}(v: number) {\n${"  if (v > 1) v--;\n".repeat(count)}  return v;\n}\n`;

/** This function makes a repository whose file `src/a.ts` has 5 commits before the change, and the coverage report of the base. */
function hot(after: number, hits: number, files: Readonly<Record<string, string>> = {}): { root: string; base: string; coverage: string } {
  const root = repos.with({ "src/a.ts": flat("a", 9) });
  for (const count of [10, 11, 12, 13]) repos.commit(root, { "src/a.ts": flat("a", count) });
  const base = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  repos.commit(root, { "src/a.ts": flat("a", after), ...files });
  const coverage = join(root, ".git", "report");
  mkdirSync(coverage);
  const report = { "/home/runner/work/x/x/src/a.ts": { fnMap: { 0: { name: "a", decl: { start: { line: 1 } } } }, f: { 0: hits } } };
  writeFileSync(join(coverage, "coverage-final.json"), JSON.stringify(report));
  return { root, base, coverage };
}

describe("hotspotReading", () => {
  it("refuses a hotspot that gets more complex, and gives the place after the change", () => {
    expect(hotspotReading(pair(13, 14), facts(5, 0)).grown).toEqual([{ path: "b.ts", name: "f", line: 1, hotspot: 65, before: 13, after: 14 }]);
  });

  it("passes a function that a test reaches, that few commits changed, or that has no record", () => {
    expect(hotspotReading(pair(13, 14), facts(5, 1))).toMatchObject({ valued: 1, grown: [] });
    expect(hotspotReading(pair(15, 16), facts(4, 0))).toMatchObject({ valued: 1, grown: [] });
    expect(hotspotReading(pair(13, 14), { churn: new Map([["a.ts", 9]]), coverage: [] })).toMatchObject({ functions: 1, valued: 0, grown: [] });
  });

  it("refuses exactly the untested functions over the limit whose complexity rises", async () => {
    await fc.assert(
      fc.property(fc.nat(40), fc.nat(40), fc.nat(12), fc.nat(2), (before, after, commits, hits) => {
        const { grown } = hotspotReading(pair(before, after), facts(commits, hits));
        expect(grown.length === 1).toBe(hits === 0 && before * commits > HOTSPOT_LIMIT && after > before);
      }),
    );
  });
});

describe("the hotspot rule of the ratchet", () => {
  it("fails a change under each limit, because the function is a hotspot", async () => {
    const { root, base, coverage } = hot(14, 0);
    const report = await ratchet({ root, base, coverage });
    expect([report.verdict, report.added, report.worse, report.rise.cognitive]).toEqual(["fail", [], [], 0]);
    expect(report.hotspots).toEqual({ limit: 60, functions: 1, valued: 1, grown: [{ path: "src/a.ts", name: "a", line: 1, hotspot: 65, before: 13, after: 14 }] });
    expect(ratchetAnnotations(report)).toEqual([expect.stringMatching(/^::error file=src\/a\.ts,line=1::a is a hotspot of 65: /)]);
    expect(ratchetMarkdown(report)).toContain("| `src/a.ts:1` `a` | 65 | 13 | 14 |");
  });

  it("passes the same change with a test, and a hotspot that gets simpler", async () => {
    expect(await ratchet(hot(14, 1))).toMatchObject({ verdict: "pass", hotspots: { valued: 1, grown: [] } });
    expect(await ratchet(hot(12, 0))).toMatchObject({ verdict: "pass", hotspots: { valued: 1, grown: [] } });
  });

  it("does not run with no report, and the text tells it", async () => {
    const { root, base } = hot(14, 0);
    const report = await ratchet({ root, base });
    expect([report.verdict, report.hotspots]).toEqual(["pass", null]);
    expect(ratchetMarkdown(report)).toContain("The hotspot rule did not run: the check got no coverage report of the base.");
  });

  it("refuses a cut history and a folder that does not exist", async () => {
    const { root, base, coverage } = hot(14, 0);
    await expect(ratchet({ root, base, coverage: join(root, "nowhere") })).rejects.toThrow("ENOENT");
    // The two commits are there, but the history before them is not
    writeFileSync(join(root, ".git", "shallow"), `${base}\n`);
    await expect(ratchet({ root, base, coverage })).rejects.toThrow("full history");
  });

  it("gives the same answer as a procedure and as the command", async () => {
    const { root, base, coverage } = hot(14, 0);
    const catalog = new Catalog(":memory:");
    try {
      const call = callerOf(atlasTools(queryOf(catalog.db)).module);
      expect(await call(["atlas", "ratchet"], { path: root, base, coverage })).toEqual(await ratchet({ root, base, coverage }));
    } finally {
      catalog.close();
    }
    const run = spawnSync(process.execPath, [join(import.meta.dirname, "cli.ts"), "ratchet", "--root", root, "--base", base, "--coverage", coverage], { encoding: "utf8" });
    expect([run.status, run.stdout.startsWith("::error file=src/a.ts,line=1::a is a hotspot")]).toEqual([1, true]);
  }, 30_000);

  it("puts the count of the grown hotspots on the span, only when the rule ran", async () => {
    const { root, base, coverage } = hot(14, 0);
    const capture = captureTelemetry();
    capture.register();
    try {
      await ratchet({ root, base, coverage });
      await ratchet({ root, base });
      expect((await capture.spans()).map((s) => [s.attributes["codeatlas.ratchet.verdict"], s.attributes["codeatlas.ratchet.hotspots"]])).toEqual([["fail", 1], ["pass", undefined]]);
    } finally {
      await capture.shutdown();
    }
  });
});
