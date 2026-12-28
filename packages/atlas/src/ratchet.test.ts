import { execFileSync, spawnSync } from "node:child_process";
import { SpanStatusCode } from "@opentelemetry/api";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { callerOf } from "@procedures/client";
import * as fc from "fast-check";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DIMENSIONS, dimensionCounts } from "./dimensions.ts";
import { queryOf } from "./query.ts";
import {
  allowancesOf,
  blobsOf,
  changedFilesOf,
  compareRatchet,
  crossedOf,
  functionsOfSource,
  RATCHET_CHECKS_METRIC,
  RATCHET_DIMENSIONS,
  RATCHET_DURATION_METRIC,
  RATCHET_LIMITS,
  ratchet,
  ratchetAnnotations,
  ratchetMarkdown,
  ratchetVerdict,
  type RatchetFunction,
} from "./ratchet.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { atlasTools } from "./tools.ts";

const repos = new GitRepos();
afterAll(() => repos.removeAll());

/** The source of a function whose cognitive complexity is `count`: `count` conditions with no nesting. */
const flat = (name: string, count: number): string => `export function ${name}(v: number) {\n${"  if (v > 1) v--;\n".repeat(count)}  return v;\n}\n`;

const headOf = (root: string): string => execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

/** This function makes a repository with two commits, and gives its folder and the first commit. */
function change(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string | null>>): { root: string; base: string } {
  const root = repos.with(before);
  const base = headOf(root);
  repos.commit(root, after);
  return { root, base };
}

const fn = (path: string, name: string, cognitive: number, hash = `${path}#${name}`): RatchetFunction => ({ path, name, line: 1, values: { cognitive, cyclomatic: 1, depth: 0 }, hash });

describe("the limits", () => {
  it("are on dimensions that passed their precision check", () => {
    for (const id of [...RATCHET_DIMENSIONS, "hotspot"]) {
      const dimension = DIMENSIONS.find((d) => d.id === id);
      expect([id, dimension !== undefined && dimensionCounts(dimension)]).toEqual([id, true]);
    }
  });
});

describe("compareRatchet", () => {
  it("passes a new function at the limit and refuses it over the limit", () => {
    expect(compareRatchet([], [fn("a.ts", "f", 15)]).added).toEqual([]);
    expect(compareRatchet([], [fn("a.ts", "f", 16)]).added.map((row) => [row.name, row.dimension, row.before, row.after, row.limit])).toEqual([["f", "cognitive", null, 16, 15]]);
  });

  it("does not let a better function pay for a new function over the limit", () => {
    const { added, rise } = compareRatchet([fn("a.ts", "old", 30)], [fn("a.ts", "old", 15), fn("a.ts", "f", 20)]);
    expect([added.length, rise.cognitive]).toEqual([1, -10]);
  });

  it("lets a better function pay for a function that was over the limit before", () => {
    const comparison = compareRatchet([fn("a.ts", "a", 30), fn("a.ts", "b", 16)], [fn("a.ts", "a", 20), fn("a.ts", "b", 18)]);
    expect([comparison.added, comparison.worse.map((row) => row.name), crossedOf(comparison), comparison.rise.cognitive, ratchetVerdict(comparison, [])]).toEqual([[], ["b"], [], -8, "pass"]);
  });

  it("does not let a better function pay for a function that goes over the limit", () => {
    const comparison = compareRatchet([fn("a.ts", "a", 30), fn("a.ts", "b", 15)], [fn("a.ts", "a", 20), fn("a.ts", "b", 16)]);
    expect([crossedOf(comparison).map((row) => [row.name, row.before, row.after]), comparison.rise.cognitive, ratchetVerdict(comparison, [])]).toEqual([[["b", 15, 16]], -9, "fail"]);
  });

  it("knows a function that moved to another file, also with a new name or with an edit", () => {
    expect(compareRatchet([fn("a.ts", "f", 20, "h")], [fn("b.ts", "f", 20, "h")]).added).toEqual([]);
    expect(compareRatchet([fn("a.ts", "f", 20, "h")], [fn("b.ts", "g", 20, "h")]).added).toEqual([]);
    expect(compareRatchet([fn("a.ts", "f", 20, "h")], [fn("b.ts", "f", 19, "i")]).added).toEqual([]);
    // The function is at its place, so the copy in the other file is new
    expect(compareRatchet([fn("a.ts", "f", 20, "h")], [fn("a.ts", "f", 20, "h"), fn("b.ts", "f", 20, "h")]).added.map((row) => row.path)).toEqual(["b.ts"]);
  });

  it("gives the rise of the total, and two changes in a row give the sum of their rises", async () => {
    const functions = fc.uniqueArray(fc.record({ name: fc.constantFrom("a", "b", "c", "d", "e"), value: fc.nat(40) }), { selector: (f) => f.name }).map((list) => list.map((f) => fn("a.ts", f.name, f.value)));
    const total = (list: readonly RatchetFunction[]): number => list.reduce((sum, f) => sum + Math.max(0, f.values.cognitive - RATCHET_LIMITS.cognitive), 0);
    await fc.assert(
      fc.property(functions, functions, functions, (a, b, c) => {
        expect(compareRatchet(a, b).rise.cognitive).toBe(total(b) - total(a));
        expect(compareRatchet(a, b).rise.cognitive + compareRatchet(b, c).rise.cognitive).toBe(compareRatchet(a, c).rise.cognitive);
        expect(compareRatchet(a, a)).toEqual({ added: [], worse: [], rise: { cognitive: 0, cyclomatic: 0, depth: 0 } });
        // A rise always has a function that explains it
        const ab = compareRatchet(a, b);
        if (ab.rise.cognitive > 0) expect(ab.added.length + ab.worse.length).toBeGreaterThan(0);
      }),
    );
  });
});

describe("the readers of git", () => {
  it("reads the changed files, and leaves a link out", () => {
    const zero = "0".repeat(40);
    const a = "a".repeat(40);
    const text = `:000000 100644 ${zero} ${a} A\0new file.ts\0:100644 000000 ${a} ${zero} D\0old.ts\0:000000 120000 ${zero} ${a} A\0link.ts\0`;
    expect(changedFilesOf(text)).toEqual([
      { path: "new file.ts", before: null, after: a },
      { path: "old.ts", before: a, after: null },
      { path: "link.ts", before: null, after: null },
    ]);
    expect(changedFilesOf("")).toEqual([]);
    expect(() => changedFilesOf("x\0y\0")).toThrow("does not know");
  });

  it("reads blobs with any bytes", async () => {
    const id = (i: number): string => String(i).padStart(40, "0");
    await fc.assert(
      fc.property(fc.array(fc.string({ unit: "binary" })), (texts) => {
        const bytes = texts.map((text, i) => `${id(i)} blob ${Buffer.byteLength(text)}\n${Buffer.from(text).toString("latin1")}\n`).join("");
        expect([...blobsOf(bytes)]).toEqual(texts.map((text, i) => [id(i), Buffer.from(text).toString("utf8")]));
      }),
    );
    expect(() => blobsOf(`${id(1)} missing\n`)).toThrow("did not give a blob");
  });
});

describe("allowancesOf", () => {
  it("reads the exceptions, and refuses one with no reason or no place", () => {
    const manifest = (allow: unknown): string => JSON.stringify({ name: "x", ratchet: { allow } });
    expect(allowancesOf('{"name":"x"}')).toEqual([]);
    expect(allowancesOf(manifest([{ function: "a.ts#f", reason: "A table of cases" }]))).toEqual([{ function: "a.ts#f", reason: "A table of cases" }]);
    expect(() => allowancesOf(manifest([{ function: "a.ts#f", reason: " " }]))).toThrow("ratchet.allow.0.reason");
    expect(() => allowancesOf(manifest([{ function: "f", reason: "A table" }]))).toThrow("ratchet.allow.0.function");
    expect(() => allowancesOf(manifest("all"))).toThrow("ratchet.allow");
  });
});

describe("ratchet", () => {
  it("refuses a new function over the limit, and names its place", async () => {
    const { root, base } = change({ "src/a.ts": flat("a", 2) }, { "src/b.ts": `\n${flat("b", 16)}` });
    const report = await ratchet({ root, base });
    expect([report.verdict, report.base, report.files, report.rise.cognitive]).toEqual(["fail", base, 1, 1]);
    expect(report.added.map((row) => `${row.path}:${row.line} ${row.name} ${row.after}`)).toEqual(["src/b.ts:2 b 16"]);
    expect(ratchetAnnotations(report)[0]).toBe("::error file=src/b.ts,line=2::The new function b has a cognitive complexity of 16. The limit is 15.");
    expect(ratchetMarkdown(report)).toContain("| `src/b.ts:2` `b` | Cognitive complexity | new | 16 | 15 |");
  });

  it("refuses an earlier function that grows over the limit, and passes one that gets simpler", async () => {
    const worse = change({ "src/a.ts": flat("a", 15) }, { "src/a.ts": flat("a", 17) });
    const grown = await ratchet({ ...worse });
    expect([grown.verdict, grown.added, grown.worse.map((row) => [row.before, row.after])]).toEqual(["fail", [], [[15, 17]]]);
    expect(ratchetAnnotations(grown)).toHaveLength(2);
    const better = change({ "src/a.ts": flat("a", 30) }, { "src/a.ts": flat("a", 25) });
    expect(await ratchet({ ...better })).toMatchObject({ verdict: "pass", rise: { cognitive: -5 } });
  });

  it("refuses an earlier function that goes over the limit, also when the total goes down, and names its place", async () => {
    const crossed = change({ "src/a.ts": flat("a", 40), "src/b.ts": flat("b", 15) }, { "src/a.ts": flat("a", 20), "src/b.ts": flat("b", 16) });
    const report = await ratchet({ ...crossed });
    expect([report.verdict, report.rise.cognitive]).toEqual(["fail", -19]);
    expect(ratchetAnnotations(report)).toEqual(["::error file=src/b.ts,line=1::The cognitive complexity of b went from 15 to 16. The limit is 15."]);
  });

  it("does not count a test, a generated file, a vendored file or a function with an exception", async () => {
    const { root, base } = change(
      { ".gitattributes": "src/api.ts linguist-generated=true\n", "package.json": "{}" },
      {
        "src/a.test.ts": flat("a", 20),
        "src/b.generated.ts": flat("b", 20),
        "src/c.ts": `// This file is generated. Do not edit.\n${flat("c", 20)}`,
        "vendor/d.js": flat("d", 20),
        "src/api.ts": flat("e", 20),
        "src/f.ts": flat("f", 20),
        "package.json": JSON.stringify({ ratchet: { allow: [{ function: "src/f.ts#f", reason: "A table of cases" }] } }),
      },
    );
    const report = await ratchet({ root, base });
    expect([report.verdict, report.functions, report.allowed.length]).toEqual(["pass", 0, 1]);
  });

  it("refuses a new function over the limit, also when the total goes down", async () => {
    const { root, base } = change({ "src/a.ts": flat("a", 40) }, { "src/a.ts": flat("a", 20), "src/b.ts": flat("b", 16) });
    expect(await ratchet({ root, base })).toMatchObject({ verdict: "fail", rise: { cognitive: -19 } });
  });

  it("compares with the merge base, so a change of the base branch does not count", async () => {
    const root = repos.with({ "src/a.ts": flat("a", 2) });
    execFileSync("git", ["-C", root, "branch", "work"]);
    repos.commit(root, { "src/other.ts": flat("other", 30) });
    const main = headOf(root);
    execFileSync("git", ["-C", root, "checkout", "-q", "work"]);
    repos.commit(root, { "src/b.ts": flat("b", 3) });
    expect(await ratchet({ root, base: main })).toMatchObject({ verdict: "pass", files: 1, functions: 1 });
  });

  it("does not pass a source that does not parse", async () => {
    const broken = change({ "src/a.ts": flat("a", 2) }, { "src/a.ts": "export function a( {" });
    const report = await ratchet({ ...broken });
    expect([report.verdict, report.unread.map((row) => [row.path, row.side])]).toEqual(["no-read", [["src/a.ts", "after"]]]);
    expect(ratchetAnnotations(report)[0]).toMatch(/^::error file=src\/a\.ts::/);
    const mended = change({ "src/a.ts": "export function a( {" }, { "src/a.ts": flat("a", 15) });
    expect(await ratchet({ ...mended })).toMatchObject({ verdict: "pass", functions: 1, unread: [{ side: "before" }] });
  });

  it("refuses a base that git does not know, and an option in the place of a base", async () => {
    const root = repos.with({ "a.ts": "" });
    await expect(ratchet({ root, base: "nowhere" })).rejects.toThrow("git rev-parse failed");
    await expect(ratchet({ root, base: "--all" })).rejects.toThrow("git rev-parse failed");
  });

  it("gives the same answer as a procedure", async () => {
    const { root, base } = change({ "src/a.ts": flat("a", 2) }, { "src/b.ts": flat("b", 16) });
    const catalog = new Catalog(":memory:");
    try {
      const call = callerOf(atlasTools(queryOf(catalog.db)).module);
      expect(await call(["atlas", "ratchet"], { path: root, base })).toEqual(await ratchet({ root, base }));
    } finally {
      catalog.close();
    }
  });
});

describe("the command", () => {
  const cli = join(import.meta.dirname, "cli.ts");
  const run = (root: string, base: string, ...more: string[]) => spawnSync(process.execPath, [cli, "ratchet", "--root", root, "--base", base, ...more], { encoding: "utf8" });

  it("gives 1 for a broken rule, 0 with a warning for --warn, and 2 for no read", () => {
    const { root, base } = change({ "src/a.ts": flat("a", 2) }, { "src/b.ts": flat("b", 16) });
    const failed = run(root, base);
    expect([failed.status, failed.stdout.startsWith("::error file=src/b.ts")]).toEqual([1, true]);
    const warned = run(root, base, "--warn");
    expect([warned.status, warned.stdout.startsWith("::warning file=src/b.ts"), warned.stdout.includes("::error")]).toEqual([0, true, false]);
    expect(run(root, "nowhere", "--warn").status).toBe(2);
  }, 30_000);
});

describe("the telemetry of a check", () => {
  it("has one span and one point for each verdict, and an error status for a fault", async () => {
    const { root, base } = change({ "src/a.ts": flat("a", 2) }, { "src/b.ts": flat("b", 16) });
    const capture = captureTelemetry();
    capture.register();
    try {
      await ratchet({ root, base });
      await ratchet({ root, base: "nowhere" }).catch(() => undefined);
      const spans = await capture.spans();
      expect(spans.map((s) => [s.name, s.attributes["codeatlas.ratchet.verdict"], s.attributes["codeatlas.ratchet.added"], s.status.code])).toEqual([
        ["codeatlas.ratchet", "fail", 1, SpanStatusCode.UNSET],
        ["codeatlas.ratchet", "error", undefined, SpanStatusCode.ERROR],
      ]);
      // Each verdict that is not a pass has a log record
      expect((await capture.logRecords()).map((log) => [log.severityText, log.attributes["codeatlas.ratchet.verdict"], log.attributes["codeatlas.ratchet.added"]])).toEqual([["WARN", "fail", 1]]);
      const points = await capture.metricPoints();
      for (const name of [RATCHET_CHECKS_METRIC, RATCHET_DURATION_METRIC]) {
        expect(new Set(points.filter((p) => p.name === name).map((p) => p.attributes["codeatlas.ratchet.verdict"]))).toEqual(new Set(["fail", "error"]));
      }
    } finally {
      await capture.shutdown();
    }
  });
});

describe("functionsOfSource", () => {
  it("reads the three values of a function", () => {
    expect(functionsOfSource("a.ts", flat("a", 3)).map((f) => [f.name, f.values])).toEqual([["a", { cognitive: 3, cyclomatic: 4, depth: 1 }]]);
  });
});
