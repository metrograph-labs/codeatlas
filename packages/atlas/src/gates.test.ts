import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { type Attributes, metrics } from "@opentelemetry/api";
import { AggregationTemporality, InMemoryMetricExporter, MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { callerOf } from "@procedures/client";
import { afterAll, describe, expect, it } from "vitest";
import { ATLAS_REPO, GATE_REPOS_METRIC, gateRecordsOfRepo, gatesMarkdown, gateStepsOf, gateUse, type GateReport } from "./gates.ts";
import { queryOf } from "./query.ts";
import { scanRepoInto } from "./rescan.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { atlasTools } from "./tools.ts";

const repos = new GitRepos();
afterAll(() => repos.removeAll());

const SHA = "a".repeat(40);
const ACTION = "metrograph-labs/codeatlas/.github/actions";

/** This function gives a workflow with one step: its event, the action and the inputs. */
const workflow = (on: string, uses: string, inputs: Readonly<Record<string, string>> = {}): string =>
  `name: w\non: ${on}\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo a\n      - uses: ${uses}\n        with:\n${Object.entries({ other: "1", ...inputs }).map(([key, value]) => `          ${key}: ${value}\n`).join("")}`;

const enforced = (text: string): boolean[] => gateStepsOf("w.yml", text).map((step) => step.enforced);

describe("gateStepsOf", () => {
  it("gives the gate, the job and the commit of each step", () => {
    expect(gateStepsOf("w.yml", workflow("pull_request", `${ACTION}/ratchet@${SHA}`))).toEqual([{ path: "w.yml", job: "check", gate: "ratchet", ref: SHA, enforced: true }]);
    for (const other of ["actions/checkout@v7", `${ACTION}/ratchet-of-another@${SHA}`, `x/${ACTION}/ratchet@${SHA}`]) expect(gateStepsOf("w.yml", workflow("pull_request", other))).toEqual([]);
  });

  it("knows a ratchet that can stop a pull request, in each form of the event", () => {
    const uses = `${ACTION}/ratchet@${SHA}`;
    for (const on of ["pull_request", "[push, pull_request]", "{ pull_request: { branches: [main] } }"]) expect(enforced(workflow(on, uses)), on).toEqual([true]);
    expect(enforced(workflow("pull_request", uses, { mode: "fail" }))).toEqual([true]);
    expect(enforced(workflow("pull_request", uses, { mode: "warn" }))).toEqual([false]);
    expect(enforced(workflow("pull_request", uses, { mode: "${{ inputs.mode }}" }))).toEqual([false]);
    for (const on of ["push", "[push]", "{ schedule: [{ cron: 1 2 3 4 5 }] }"]) expect(enforced(workflow(on, uses)), on).toEqual([false]);
  });

  it("knows findings that write the issues, with the value as a text or as YAML true", () => {
    const uses = `${ACTION}/findings@main`;
    expect(enforced(workflow("push", uses))).toEqual([false]);
    for (const apply of ["true", '"true"']) expect(enforced(workflow("push", uses, { apply }))).toEqual([true]);
    expect(enforced(workflow("push", uses, { apply: '"false"' }))).toEqual([false]);
  });

  it("reads the local form only in the repository of the actions", () => {
    const files = { ".github/workflows/w.yaml": workflow("pull_request", "./.github/actions/ratchet"), "docs/w.yml": workflow("pull_request", `${ACTION}/ratchet@${SHA}`) };
    const root = repos.with(files);
    expect(gateRecordsOfRepo("other", root)).toEqual({ steps: [], error: null });
    expect(gateRecordsOfRepo(ATLAS_REPO, root).steps).toEqual([{ path: ".github/workflows/w.yaml", job: "check", gate: "ratchet", ref: "", enforced: true }]);
  });
});

/** This function gives a catalog: `strict` and `soft` run the ratchet, `bare` runs none, `broken` does not parse and `notes` has no package. */
function catalogOf(): Catalog {
  const catalog = new Catalog(":memory:");
  const manifest = { "package.json": '{ "name": "p", "version": "0.0.1" }' };
  const uses = `${ACTION}/ratchet@${SHA}`;
  for (const [name, files] of Object.entries({
    strict: { ...manifest, ".github/workflows/ci.yml": workflow("pull_request", uses) },
    soft: { ...manifest, ".github/workflows/ci.yml": workflow("pull_request", uses, { mode: "warn" }) },
    bare: manifest,
    broken: { ...manifest, ".github/workflows/ci.yml": "jobs: [", ".github/workflows/ok.yml": workflow("push", `${ACTION}/findings@${SHA}`) },
    notes: { "README.md": "# Notes\n" },
  })) {
    scanRepoInto(catalog, name, repos.with(files), [], "2026-12-25T00:00:00.000Z");
  }
  return catalog;
}

describe("gateUse", () => {
  it("gives the users of each gate, and a workflow that does not parse is not a repository without the gate", async () => {
    const catalog = catalogOf();
    try {
      const report = await gateUse(queryOf(catalog.db));
      const [ratchet, findings] = report.gates;
      expect(ratchet?.users.map((user) => [user.repo, user.enforced])).toEqual([["soft", false], ["strict", true]]);
      expect(ratchet?.without).toEqual(["bare"]);
      expect(findings?.users).toEqual([{ repo: "broken", enforced: false, steps: [{ path: ".github/workflows/ok.yml", job: "check", ref: SHA }] }]);
      expect(findings?.without).toEqual(["bare", "soft", "strict"]);
      expect(report.unread).toEqual([{ repo: "broken", cause: "The workflow does not parse: .github/workflows/ci.yml" }]);
      const markdown = gatesMarkdown(report);
      expect(markdown).toContain("| `ratchet` | `strict` | `soft` | 1 |");
      expect(markdown).toContain("- Not read: `broken`. The workflow does not parse");
      expect(await callerOf(atlasTools(queryOf(catalog.db)).module)<GateReport>(["atlas", "gates"], {})).toEqual(report);
    } finally {
      catalog.close();
    }
  });

  it("gives a snapshot of an older scan as not read, and a new scan replaces the steps", async () => {
    const catalog = catalogOf();
    try {
      const q = queryOf(catalog.db);
      const { id } = catalog.db.prepare("SELECT id FROM current_snapshot WHERE repo = 'strict'").get() as { id: string };
      catalog.db.exec("DELETE FROM gate_run; DELETE FROM gate_step");
      expect((await gateUse(q)).unread).toHaveLength(5);
      catalog.putGates(id, { steps: [{ path: "a.yml", job: "j", gate: "ratchet", ref: "", enforced: true }], error: null });
      catalog.putGates(id, { steps: [], error: null });
      const after = await gateUse(q);
      expect([after.gates[0]?.users, after.gates[0]?.without, after.unread.length]).toEqual([[], ["strict"], 4]);
    } finally {
      catalog.close();
    }
  });

  it("has one span, the count of the repositories that enforce each gate, and a log record for a read that failed", async () => {
    const capture = captureTelemetry();
    capture.register();
    const catalog = catalogOf();
    try {
      await gateUse(queryOf(catalog.db));
      const span = (await capture.spans()).find((one) => one.name === "codeatlas.gates");
      expect(span?.attributes).toMatchObject({ "codeatlas.gates.repositories": 4, "codeatlas.gates.unread": 1 });
      const points = (await capture.metricPoints()).filter((point) => point.name === GATE_REPOS_METRIC);
      expect(points.map((point) => point.attributes)).toEqual([{ "codeatlas.gate": "ratchet" }, { "codeatlas.gate": "findings" }]);
      expect((await capture.logRecords()).some((log) => log.attributes["codeatlas.gates.unread"] === 1)).toBe(true);
    } finally {
      catalog.close();
      await capture.shutdown();
    }
  });

  it("counts only the repositories that enforce the gate", async () => {
    const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const provider = new MeterProvider({ readers: [new PeriodicExportingMetricReader({ exporter })] });
    metrics.disable();
    metrics.setGlobalMeterProvider(provider);
    const catalog = catalogOf();
    try {
      await gateUse(queryOf(catalog.db));
      await provider.forceFlush();
      const points = exporter.getMetrics().flatMap((one) => one.scopeMetrics).flatMap((one) => one.metrics).filter((one) => one.descriptor.name === GATE_REPOS_METRIC).flatMap((one): { attributes: Attributes; value: unknown }[] => one.dataPoints);
      expect(points.map((point) => [point.attributes["codeatlas.gate"], point.value])).toEqual([["ratchet", 1], ["findings", 0]]);
    } finally {
      catalog.close();
      metrics.disable();
      await provider.shutdown();
    }
  });
});
