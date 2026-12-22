import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { codeIndex, DIMENSIONS, dimensionCatalog, dimensionCounts, dimensionSummaries, dimensionsMarkdown, type Dimension } from "./dimensions.ts";
import { queryOf } from "./query.ts";
import { scanRepoInto } from "./rescan.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";

const SOURCE = `import { readFileSync } from "node:fs";
import { join } from "node:path";

export function load(dir: string, name: string): string {
  if (dir === "") {
    return "";
  }
  const text = readFileSync(join(dir, name), "utf8") as unknown as string;
  return trim(text);
}

function trim(text: any): string {
  return text!.trim();
}

export function twice(dir: string): string {
  return trim(load(dir, "a")) + trim(load(dir, "b"));
}
`;

describe("DIMENSIONS", () => {
  it("has unique ids in snake case, and a definition and a unit for each", () => {
    const ids = DIMENSIONS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const d of DIMENSIONS) {
      expect(d.id).toMatch(/^[a-z]+(_[a-z]+)*$/);
      expect(d.definition.length).toBeGreaterThan(20);
      expect(d.unit.length).toBeGreaterThan(0);
    }
  });

  it("gives each dimension that does not count a gap, with a cause, a next step and an item of the roadmap", () => {
    const roadmap = readFileSync(new URL("../../../docs/ROADMAP.md", import.meta.url), "utf8");
    for (const d of DIMENSIONS) {
      if (dimensionCounts(d)) {
        expect(d.gap, d.id).toBeUndefined();
        continue;
      }
      expect(d.gap?.cause.length, d.id).toBeGreaterThan(20);
      expect(d.gap?.next.length, d.id).toBeGreaterThan(20);
      expect(roadmap, d.id).toContain(`| ${d.gap?.item} |`);
    }
    const markdown = dimensionsMarkdown([], DIMENSIONS);
    expect(markdown).toContain("### The gaps");
    expect(markdown).toContain("| Syntax nodes | not checked |");
    const catalog = dimensionCatalog([]);
    expect(catalog.dimensions.map((d) => d.id)).toEqual(DIMENSIONS.map((d) => d.id));
    expect(catalog.dimensions.find((d) => d.id === "length")).toMatchObject({ counts: true, summary: null });
  });

  it("counts a dimension only after a check with a lower bound at the gate", () => {
    const base = DIMENSIONS[0] as Dimension;
    expect(dimensionCounts({ ...base, precision: null })).toBe(false);
    expect(dimensionCounts({ ...base, precision: { method: "tsc", agree: 50, checked: 50, at: "2026-11-09" } })).toBe(true);
    expect(dimensionCounts({ ...base, precision: { method: "tsc", agree: 45, checked: 50, at: "2026-11-09" } })).toBe(false);
  });
});

describe("a dimension with parts", () => {
  it("counts when each part counts, and not when one part has no check or is not there", () => {
    const hotspot = DIMENSIONS.find((d) => d.id === "hotspot") as Dimension;
    expect(dimensionCounts(hotspot)).toBe(true);
    for (const id of hotspot.parts ?? []) {
      const unchecked = DIMENSIONS.map((d) => (d.id === id ? { ...d, precision: null } : d));
      expect([id, dimensionCounts(hotspot, unchecked)]).toEqual([id, false]);
      expect([id, dimensionCounts(hotspot, DIMENSIONS.filter((d) => d.id !== id))]).toEqual([id, false]);
    }
    expect(hotspot.parts).toHaveLength(3);
    expect(dimensionsMarkdown([{ id: "hotspot", count: 1, median: 0, p95: 3, max: 9, top: "a:b.ts:1", counts: true }])).toContain("| Hotspot | points | derived | from its parts |");
  });
});

describe("codeIndex", () => {
  const repos = new GitRepos();
  afterAll(() => repos.removeAll());

  it("gives the value of each dimension for each function and each file outside the tests", async () => {
    const root = repos.with({ "src/load.ts": SOURCE, "src/load.test.ts": SOURCE });
    const catalog = new Catalog(":memory:");
    try {
      // The churn window ends at the time of the scan, so the scan is after the commit
      scanRepoInto(catalog, "app", root, [], new Date(Date.now() + 60_000).toISOString());
      const index = await codeIndex(queryOf(catalog.db));
      const byName = new Map(index.functions.map((f) => [f.name, f]));
      expect([...byName.keys()]).toEqual(["load", "trim", "twice"]);
      expect(byName.get("load")?.values).toEqual({ length: 7, params: 2, nodes: byName.get("load")?.values["nodes"], cyclomatic: 2, depth: 1, cognitive: 1, tokens: 52, fan_out: 3, fan_in: 2, unsafe_types: 1, churn: 1 });
      // `text.trim()` is a call of another function, so it does not count for `trim`
      expect(byName.get("trim")?.values).toMatchObject({ length: 3, params: 1, tokens: 19, fan_out: 1, fan_in: 3, unsafe_types: 2 });
      expect(byName.get("twice")?.values).toMatchObject({ fan_out: 2, fan_in: 0 });
      expect(index.modules).toEqual([{ repo: "app", path: "src/load.ts", values: { imports: 2, debt_marker: 0 } }]);

      const summaries = dimensionSummaries(index);
      expect(summaries.find((s) => s.id === "length")).toMatchObject({ count: 3, max: 7, top: "app:src/load.ts:4", counts: true });
      const markdown = dimensionsMarkdown(summaries);
      expect(markdown).toContain(`The catalog has ${DIMENSIONS.length} dimensions. 16 passed a check of their precision, so only they count.`);
      expect(markdown).toContain("| Length | lines | parser | 200 of 200 | 3 |");
    } finally {
      catalog.close();
    }
  });

  it("takes the coverage of a function from its hits, and the hotspot from the coverage", async () => {
    const root = repos.with({ "src/load.ts": SOURCE });
    const catalog = new Catalog(":memory:");
    try {
      const { snapshot, commit } = scanRepoInto(catalog, "app", root, [], new Date(Date.now() + 60_000).toISOString());
      const none = { total: 0, covered: 0 };
      catalog.putCoverage(snapshot, {
        runId: 1,
        commit: commit ?? "",
        createdAt: "2026-11-08T00:00:00Z",
        artifacts: ["coverage"],
        unmatched: 0,
        files: [{ path: "src/load.ts", statements: none, branches: none, functions: none, lines: { total: 10, covered: 5 } }],
        functions: [
          { path: "src/load.ts", line: 4, name: "load", hits: 3 },
          { path: "src/load.ts", line: 12, name: "trim", hits: 0 },
        ],
      });
      const index = await codeIndex(queryOf(catalog.db));
      const byName = new Map(index.functions.map((f) => [f.name, f.values]));
      expect(byName.get("load")).toMatchObject({ cognitive: 1, churn: 1, coverage: 1, hotspot: 0 });
      expect(byName.get("trim")).toMatchObject({ coverage: 0, hotspot: 0 });
      // The report has no record of the function, so it has no value: the line coverage of the file is not a hit
      expect(byName.get("twice")).not.toHaveProperty("coverage");
      expect(byName.get("twice")).not.toHaveProperty("hotspot");
    } finally {
      catalog.close();
    }
  });

  it("gives no coverage to a function of a file that changed after the commit of the report", async () => {
    const root = repos.with({ "src/same.ts": "export function same() {\n  return 1;\n}\n", "src/moved.ts": "\nexport function moved() {\n  return 1;\n}\n", "src/lost.ts": "export function lost() {\n  return 1;\n}\n" });
    const catalog = new Catalog(":memory:");
    try {
      const { snapshot } = scanRepoInto(catalog, "app", root, [], "2026-12-22T00:00:00Z");
      const oid = catalog.db.prepare("SELECT oid FROM file WHERE path = 'src/same.ts'").get() as { oid: string };
      const functions = ["same", "moved", "lost"].map((name) => ({ path: `src/${name}.ts`, line: name === "moved" ? 2 : 1, name, hits: 2 }));
      const run = { runId: 1, commit: "older", createdAt: "2026-12-21T00:00:00Z", artifacts: ["coverage"], unmatched: 0, files: [], functions };
      catalog.putCoverage(snapshot, { ...run, blobs: new Map([["src/same.ts", oid.oid], ["src/moved.ts", "0".repeat(40)]]) });
      const index = await codeIndex(queryOf(catalog.db));
      expect(index.functions.filter((f) => f.values["coverage"] !== undefined).map((f) => f.name)).toEqual(["same"]);
    } finally {
      catalog.close();
    }
  });
});
