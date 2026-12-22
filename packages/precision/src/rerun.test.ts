import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { afterAll, describe, expect, it } from "vitest";
import type { CodeIndexFile, IndexFunction } from "./check.ts";
import { checkCoverage, probeSource, RERUN_FUNCTIONS_METRIC, rerunPackage, rerunSample, testRunOf, type RunTests } from "./rerun.ts";

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

const SOURCE = [
  "export function used(x: number) {", // 1
  "  return twice(x);", // 2
  "}", // 3
  "const twice = (x: number) => x * 2;", // 4
  "export const make = () => ({", // 5
  "  get: () => 1,", // 6
  "});", // 7
  "export function unused() {", // 8
  "  return 0;", // 9
  "}", // 10
  "export const pair = [() => 1, () => 2];", // 11
  "",
].join("\n");

const row = (simple: string, line: number, endLine: number, coverage: number, path = "packages/a/src/x.ts", repo = "r"): IndexFunction => ({ repo, path, name: simple, simple, line, endLine, values: { coverage } });

const FUNCTIONS = [row("used", 1, 3, 1), row("twice", 4, 4, 1), row("make", 5, 7, 0), row("get", 6, 6, 0), row("unused", 8, 10, 1), row("", 11, 11, 1)];

/** A clone of one repository with two packages. Only the package `a` has a test script of Vitest. */
function clone(): string {
  const reposDir = mkdtempSync(join(tmpdir(), "rerun-"));
  folders.push(reposDir);
  const files = {
    "package.json": '{"type":"module"}',
    "packages/a/package.json": '{"type":"module","scripts":{"test":"vitest run"}}',
    "packages/a/src/x.ts": SOURCE,
    "packages/b/package.json": '{"scripts":{"test":"node --test"}}',
    "packages/b/src/y.ts": SOURCE,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(reposDir, "r", path)), { recursive: true });
    writeFileSync(join(reposDir, "r", path), text);
  }
  return reposDir;
}

const PASSED = { numTotalTests: 100, numFailedTests: 0, testResults: [{ name: "x.test.ts", status: "passed", assertionResults: [{ fullName: "one", status: "passed" }] }] };

/** This function stands for Vitest: it starts Node.js on `code`, as a test worker or as a child process, and writes the report. */
const testsOf = (code: string, worker = true, report: object = PASSED): RunTests => async (cwd, args, env) => {
  const mark = worker ? "globalThis.__vitest_worker__ = {};" : "";
  execFileSync(process.execPath, ["--input-type=module", "-e", `${mark} const x = await import("./src/x.ts"); ${code}`], { cwd, env: { ...process.env, ...env }, stdio: "pipe" });
  const file = args.find((arg) => arg.startsWith("--outputFile="))?.slice("--outputFile=".length);
  writeFileSync(file ?? "", JSON.stringify(report));
};

describe("probeSource", () => {
  it("puts one probe into each body, and adds no line", () => {
    const { text, found } = probeSource(SOURCE, "x.ts", FUNCTIONS.map((f, id) => ({ id, simple: f.simple, line: f.line, endLine: f.endLine })));
    const lines = text.split("\n");
    expect(lines).toHaveLength(SOURCE.split("\n").length);
    expect(lines[0]).toBe("export function used(x: number) {globalThis.__atlasProbe?.(0);");
    expect(lines[3]).toBe("const twice = (x: number) => (globalThis.__atlasProbe?.(1), x * 2);");
    expect(lines[4]).toBe("export const make = () => (globalThis.__atlasProbe?.(2), ({");
    expect(lines[5]).toBe("  get: () => (globalThis.__atlasProbe?.(3), 1),");
    // Two functions with no name are on line 11, so the probe cannot know which one the atlas means
    expect([...found]).toEqual([0, 1, 2, 3, 4]);
  });

  it("probes a function that is the body of an other function", () => {
    const { text } = probeSource("const f = () => () => 1;\n", "x.ts", [{ id: 7, simple: "f", line: 1, endLine: 1 }]);
    expect(text).toBe("const f = () => (globalThis.__atlasProbe?.(7), () => 1);\n");
  });
});

describe("testRunOf", () => {
  const file = (status: string, results: string[]) => ({ name: "a.test.ts", status, assertionResults: results.map((one, i) => ({ fullName: `t${i}`, status: one })) });

  it("counts a run where few tests failed, and names them", () => {
    expect(testRunOf(JSON.stringify({ numTotalTests: 100, numFailedTests: 2, testResults: [file("failed", ["failed", "failed", "passed"])] }))).toEqual({ ok: true, failed: ["t0", "t1"] });
    expect(testRunOf(JSON.stringify({ numTotalTests: 100, numFailedTests: 3, testResults: [] })).ok).toBe(false);
  });

  it("does not count a run with no report, with no test, or with a test file that did not start", () => {
    expect(testRunOf(undefined).ok).toBe(false);
    expect(testRunOf(JSON.stringify({ numTotalTests: 0, numFailedTests: 0, testResults: [] })).ok).toBe(false);
    expect(testRunOf(JSON.stringify({ numTotalTests: 100, numFailedTests: 0, testResults: [file("failed", [])] }))).toEqual({ ok: false, failed: ["a.test.ts"] });
  });
});

describe("the check of the coverage", () => {
  const index: CodeIndexFile = { functions: [...FUNCTIONS, row("used", 1, 3, 1, "packages/b/src/y.ts"), { ...row("other", 1, 3, 0), values: {} }], modules: [] };

  it("draws only functions with a coverage value, from packages with a test script of Vitest", () => {
    const reposDir = clone();
    const drawn = rerunSample(index, { reposDir, at: "x", seed: "s" });
    expect(drawn.map((one) => [one.repo, one.dir, one.functions.map((f) => f.simple).toSorted()])).toEqual([["r", "packages/a", ["", "get", "make", "twice", "unused", "used"]]]);
    expect(rerunSample(index, { reposDir, at: "x", seed: "s" })).toEqual(drawn);
  });

  it("compares each value with the probe of a new run, and puts the sources back", async () => {
    const reposDir = clone();
    const lines: string[] = [];
    const report = await checkCoverage(index, { reposDir, at: "2026-12-22", seed: "s", run: testsOf("x.used(1); x.make();"), log: (line) => lines.push(line) });
    // Correct: used, twice and get. Wrong: make has a hit, and unused has none. Not found: the pair of line 11
    expect(report.checks[0]).toMatchObject({ dimension: "coverage", agree: 3, checked: 5, unmatched: 1, counts: false });
    expect(report.checks[0]?.misses.toSorted((a, b) => (a.place < b.place ? -1 : 1))).toEqual([
      { place: "r:packages/a/src/x.ts:5", atlas: 0, reference: 1 },
      { place: "r:packages/a/src/x.ts:8", atlas: 1, reference: 0 },
    ]);
    expect(lines).toEqual(["r/packages/a: 6 functions, 3 with a hit, 0 with a hit in a child process only, the run counts"]);
    expect(readFileSync(join(reposDir, "r/packages/a/src/x.ts"), "utf8")).toBe(SOURCE);
  });

  it("puts the sources back and counts no function when the tests do not run", async () => {
    const reposDir = clone();
    const report = await checkCoverage(index, { reposDir, at: "x", seed: "s", run: async () => {} });
    expect(report.checks[0]).toMatchObject({ checked: 0, unmatched: 6, counts: false });
    const broken = rerunPackage(reposDir, { repo: "r", dir: "packages/a", functions: FUNCTIONS }, async () => Promise.reject(new Error("no pnpm")));
    await expect(broken).rejects.toThrow("no pnpm");
    expect(readFileSync(join(reposDir, "r/packages/a/src/x.ts"), "utf8")).toBe(SOURCE);
  });

  it("keeps a hit of a child process apart, because the report of the tests does not have it", async () => {
    const reposDir = clone();
    const hits = await rerunPackage(reposDir, { repo: "r", dir: "packages/a", functions: FUNCTIONS }, testsOf("x.used(1);", false));
    expect([hits.ok, [...hits.worker], [...hits.child]]).toEqual([true, [], [0, 1]]);
  });

  it("gives a span for each package and counts the functions by the outcome", async () => {
    const reposDir = clone();
    const capture = captureTelemetry();
    capture.register();
    try {
      const one = { repo: "r", dir: "packages/a", functions: FUNCTIONS };
      await rerunPackage(reposDir, one, testsOf("x.used(1);"));
      await rerunPackage(reposDir, one, async () => {});
      const points = (await capture.metricPoints()).filter((point) => point.name === RERUN_FUNCTIONS_METRIC);
      expect(points.map((point) => point.attributes["codeatlas.coverage_rerun.outcome"])).toEqual(["ok", "failed"]);
      expect((await capture.spans()).filter((span) => span.name === "coverage rerun")).toHaveLength(2);
    } finally {
      await capture.shutdown();
    }
  });
});
