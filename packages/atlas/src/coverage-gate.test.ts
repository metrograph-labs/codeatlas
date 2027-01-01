import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { callerOf } from "@procedures/client";
import { afterAll, describe, expect, it } from "vitest";
import { factsOfRepo } from "./blobs.ts";
import { COVERAGE_GATE_METRIC, coverageGate, coverageGateCommand } from "./coverage-gate.ts";
import { queryOf } from "./query.ts";
import { scanRepoInto } from "./rescan.ts";
import { Catalog, COVERAGE_NOT_READ } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { atlasTools } from "./tools.ts";

const repos = new GitRepos();
const folder = mkdtempSync(join(tmpdir(), "atlas-coverage-gate-"));
const open: Catalog[] = [];
afterAll(() => {
  for (const catalog of open) catalog.close();
  repos.removeAll();
  rmSync(folder, { recursive: true, force: true });
});

const tested = repos.with({ "src/a.ts": "export const a = 1;\n", "src/a.test.ts": "import { a } from './a';\n" });
const untested = repos.with({ "src/a.ts": "export const a = 1;\n" });
const docs = repos.with({ "README.md": "# Docs\n" });
const report = { runId: 1, commit: "c", createdAt: "2026-12-31T00:00:00Z", artifacts: ["coverage"], files: [], unmatched: 0, functions: [{ path: "src/a.ts", line: 1, name: "f", hits: 1 }] };

/** A catalog with one repository for each entry. The value true gives the repository a function report. */
function catalogOf(name: string, entries: Readonly<Record<string, readonly [root: string, reported: boolean]>>): { readonly file: string; readonly catalog: Catalog; readonly ids: ReadonlyMap<string, string> } {
  const file = join(folder, name);
  const catalog = new Catalog(file);
  open.push(catalog);
  const ids = new Map<string, string>();
  for (const [repo, [root, reported]] of Object.entries(entries)) {
    const facts = factsOfRepo(repo, root, catalog);
    const id = catalog.putSnapshot(repo, `${repo}-head`, "2026-12-31T00:00:00Z", "test", facts.files, facts.counts);
    ids.set(repo, id);
    if (reported) catalog.putCoverage(id, report);
    catalog.putCoverageMiss(id, undefined);
  }
  return { file, catalog, ids };
}

describe("coverageGate", () => {
  it("passes when each repository with tests has a report, and fails when one loses it", async () => {
    const { file, catalog, ids } = catalogOf("lost.sqlite", { a: [tested, true], b: [tested, true], bare: [untested, false], docs: [docs, false] });
    expect(await coverageGate(queryOf(catalog.db))).toEqual({ state: "pass", reported: 2, missing: [], unread: [] });
    expect(await coverageGateCommand(file)).toBe(0);
    catalog.putCoverage(ids.get("b") ?? "", { ...report, functions: [] });
    expect(await coverageGate(queryOf(catalog.db))).toMatchObject({ state: "fail", reported: 1, missing: [{ repo: "b" }] });
    expect(await coverageGateCommand(file)).toBe(1);
  });

  it("gives no-read for a read that failed, and names it", async () => {
    const { file, catalog, ids } = catalogOf("unread.sqlite", { a: [tested, true], b: [tested, false] });
    catalog.putCoverageMiss(ids.get("b") ?? "", "HTTP 500");
    expect(await coverageGate(queryOf(catalog.db))).toEqual({ state: "no-read", reported: 1, missing: [], unread: [{ repo: "b", cause: "HTTP 500" }] });
    expect(await coverageGateCommand(file)).toBe(1);
  });

  it("does not say that a repository lost its report when a new scan is not read yet", async () => {
    const { catalog } = catalogOf("scan.sqlite", { a: [tested, true], b: [tested, true] });
    scanRepoInto(catalog, "b", tested, [], "2026-12-31T01:00:00Z");
    expect(await coverageGate(queryOf(catalog.db))).toEqual({ state: "no-read", reported: 1, missing: [], unread: [{ repo: "b", cause: COVERAGE_NOT_READ }] });
  });

  it("gives no pass for a catalog with no report at all", async () => {
    const { file, catalog, ids } = catalogOf("blind.sqlite", { a: [tested, false] });
    catalog.putCoverageMiss(ids.get("a") ?? "", "HTTP 500");
    expect(await coverageGateCommand(file)).toBe(1);
    const docsOnly = catalogOf("docs.sqlite", { docs: [docs, false] });
    expect(await coverageGate(queryOf(docsOnly.catalog.db))).toMatchObject({ state: "no-read", reported: 0 });
  });

  it("answers as the tool atlas.coverageGate, with a span, a gauge and a log record", async () => {
    const { catalog, ids } = catalogOf("tool.sqlite", { a: [tested, true], b: [tested, false], c: [tested, false] });
    catalog.putCoverageMiss(ids.get("c") ?? "", "HTTP 500");
    const capture = captureTelemetry();
    capture.register();
    try {
      const answer = await callerOf(atlasTools(queryOf(catalog.db)).module)(["atlas", "coverageGate"], {});
      expect(answer).toMatchObject({ state: "fail", reported: 1, missing: [{ repo: "b" }], unread: [{ repo: "c" }] });
      const span = (await capture.spans()).find((one) => one.name === "codeatlas.coverage.gate");
      expect(span?.attributes).toMatchObject({ "codeatlas.coverage.reported": 1, "codeatlas.coverage.missing": 1, "codeatlas.coverage.unread": 1 });
      const points = (await capture.metricPoints()).filter((point) => point.name === COVERAGE_GATE_METRIC);
      expect(points.map((point) => point.attributes["codeatlas.coverage.outcome"]).sort()).toEqual(["missing", "reported", "unread"]);
      expect((await capture.logRecords()).some((log) => log.attributes["codeatlas.coverage.unread"] === 1)).toBe(true);
    } finally {
      await capture.shutdown();
    }
  });
});
