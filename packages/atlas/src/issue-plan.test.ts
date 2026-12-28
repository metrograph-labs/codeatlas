import { context } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { callerOf } from "@procedures/client";
import { afterAll, describe, expect, it } from "vitest";
import { factsOfRepo } from "./blobs.ts";
import { PLANNED_STEPS_METRIC, PLAN_DURATION_METRIC } from "./issue-plan.ts";
import type { Finding } from "./finding.ts";
import { ISSUE_LABEL, issueBody } from "./issues.ts";
import { queryOf } from "./query.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { issueReply } from "./testing/issue-reply.ts";
import { atlasTools, ISSUE_PLAN_EFFECTS } from "./tools.ts";

const repos = new GitRepos();
const catalog = new Catalog(":memory:");
afterAll(() => {
  catalog.close();
  repos.removeAll();
});
const flat = (name: string, count: number): string => `export function ${name}(v: number) {\n${"  if (v > 1) v--;\n".repeat(count)}  return v;\n}\n`;
const root = repos.with({ "src/a.ts": flat("f", 20), "src/b.ts": "export function b( {" });
const facts = factsOfRepo("r", root, catalog);
catalog.putSnapshot("r", "c1", "2026-12-24T00:00:00Z", "test", facts.files, facts.counts);

/** A false GitHub with one open issue of the file that does not parse. It keeps each call. */
function falseGithub(fail = false) {
  const old: Finding = { key: "complex-function:src/b.ts#b", kind: "complex-function", title: "t", path: "src/b.ts", line: 1, endLine: 2, value: 20, limit: 15 };
  const rows = [{ number: 4, state: "OPEN", title: "t", body: issueBody(old, { owner: "o", repo: "r", commit: "c0" }), labels: [{ name: ISSUE_LABEL }, { name: "atlas:fix" }] }];
  const calls: string[] = [];
  const github = async (args: readonly string[]): Promise<string> => {
    calls.push([...args.slice(0, 2), ...args.filter((arg) => /^(?:owner|name)=/.test(arg))].join(" "));
    if (fail) throw new TypeError("no network");
    return issueReply(rows);
  };
  return { calls, call: callerOf(atlasTools(queryOf(catalog.db), { github }).module) };
}

describe("atlas.issuePlan", () => {
  it("plans from the catalog and from a checkout, and only reads GitHub", async () => {
    const { call, calls } = falseGithub();
    const want = { repo: "o/r", findings: 1, steps: [{ kind: "create", key: "complex-function:src/a.ts#f" }], waiting: 0, noRead: [4], precision: [{ kind: "complex-function", right: 1, judged: 1 }] };
    expect(await call(["atlas", "issuePlan"], { repo: "o/r" })).toMatchObject({ ...want, commit: "c1" });
    expect(await call(["atlas", "issuePlan"], { repo: "o/r", path: root })).toMatchObject(want);
    expect(await call(["atlas", "issuePlan"], { repo: "o/r", limit: 0 })).toMatchObject({ steps: [], waiting: 1 });
    expect(calls).toEqual(Array.from({ length: 3 }, () => "api graphql owner=o name=r"));
    expect(ISSUE_PLAN_EFFECTS.writes).toEqual([]);
  });

  it("refuses a name with no owner, and a repository with no read before it asks GitHub", async () => {
    const { call, calls } = falseGithub();
    await expect(call(["atlas", "issuePlan"], { repo: "r" })).rejects.toThrow();
    await expect(call(["atlas", "issuePlan"], { repo: "o/none" })).rejects.toThrow("no snapshot of o/none");
    expect(calls).toEqual([]);
  });

  it("has a span, a count for each step, a duration, and a log record for a file with no read", async () => {
    const capture = captureTelemetry();
    capture.register();
    // The capture registers no context manager, and the logger reads the span from the active context
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    try {
      await falseGithub().call(["atlas", "issuePlan"], { repo: "o/r" });
      await falseGithub(true).call(["atlas", "issuePlan"], { repo: "o/r" }).catch(() => undefined);
      const spans = (await capture.spans()).filter((span) => span.name === "codeatlas.issues.plan");
      expect(spans.map((span) => [span.attributes["codeatlas.issues.steps"], span.attributes["codeatlas.issues.no_read"], span.attributes["error.type"]])).toEqual([[1, 1, undefined], [undefined, undefined, "TypeError"]]);
      const points = await capture.metricPoints();
      expect(points.find((point) => point.name === PLANNED_STEPS_METRIC)?.attributes).toEqual({ "codeatlas.issues.step": "create", "codeatlas.finding.kind": "complex-function" });
      expect(points.some((point) => point.name === PLAN_DURATION_METRIC)).toBe(true);
      const record = (await capture.logRecords()).find((log) => log.attributes["codeatlas.issues.no_read"] === 1);
      expect(record?.spanContext?.traceId).toBe(spans[0]?.spanContext().traceId);
    } finally {
      context.disable();
      await capture.shutdown();
    }
  });
});
