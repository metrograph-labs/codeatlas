import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { callerOf } from "@procedures/client";
import * as fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { factsOfRepo } from "./blobs.ts";
import type { Finding } from "./finding.ts";
import { GH_TRIES, GhError, type GhCall } from "./gh.ts";
import {
  applyIssues,
  findingPrecision,
  findingsOfRepo,
  ISSUE_APPLY_DURATION_METRIC,
  ISSUE_LABEL,
  ISSUE_STEPS_METRIC,
  ISSUES_READ_LIMIT,
  issueBody,
  issuesOf,
  markOfBody,
  planIssues,
  stepCalls,
  verdictOfLabels,
  type AtlasIssue,
  type FindingPlace,
  type IssueStep,
} from "./issues.ts";
import { queryOf } from "./query.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { issuePage, issueReply, type IssueRow } from "./testing/issue-reply.ts";
import { atlasTools } from "./tools.ts";

const place: FindingPlace = { owner: "o", repo: "r", commit: "c1" };

const finding = (name: string, value = 20): Finding => ({ key: `complex-function:src/a.ts#${name}`, kind: "complex-function", title: `The function ${name} is hard to read`, path: "src/a.ts", line: 3, endLine: 9, value, limit: 15 });

const issue = (number: number, of: Finding, more: Partial<AtlasIssue> = {}): AtlasIssue => ({ number, url: `https://github.com/o/r/issues/${number}`, open: true, title: of.title, body: issueBody(of, place), labels: [ISSUE_LABEL], ...more });

/** A model of GitHub: it does the steps on a list of issues. */
function after(issues: readonly AtlasIssue[], steps: readonly IssueStep[]): AtlasIssue[] {
  const list = issues.map((i) => ({ ...i }));
  for (const step of steps) {
    if (step.kind === "create") {
      list.push({ number: list.length + 1, url: "", open: true, title: step.title, body: step.body, labels: [ISSUE_LABEL] });
      continue;
    }
    const at = list.findIndex((i) => i.number === step.number);
    const old = list[at]!;
    list[at] = step.kind === "close" ? { ...old, open: false, body: step.body } : { ...old, open: true, title: step.title, body: step.body };
  }
  return list;
}

describe("planIssues", () => {
  it("makes an issue for the first finding only, and tells how many wait", () => {
    const plan = planIssues([finding("f", 40), finding("g", 30)], [], place);
    expect([plan.steps.map((s) => [s.kind, s.key]), plan.waiting]).toEqual([[["create", "complex-function:src/a.ts#f"]], 1]);
  });

  it("does not change an issue in step, and updates one with a new value", () => {
    expect(planIssues([finding("f")], [issue(1, finding("f"))], { ...place, commit: "c2" }).steps).toEqual([]);
    const plan = planIssues([finding("f", 25)], [issue(1, finding("f"))], place);
    expect(plan.steps).toMatchObject([{ kind: "update", number: 1 }]);
    expect(markOfBody((plan.steps[0] as { body: string }).body)?.value).toBe(25);
  });

  it("closes the issue of a finding that is gone, and opens it again when the finding comes back", () => {
    const closed = after([issue(1, finding("f"))], planIssues([], [issue(1, finding("f"))], place).steps);
    expect(closed.map((i) => i.open)).toEqual([false]);
    expect(planIssues([], closed, place).steps).toEqual([]);
    expect(planIssues([finding("f", 18)], closed, place).steps).toMatchObject([{ kind: "reopen", number: 1 }]);
  });

  it("obeys the owner: a refused finding closes and stays closed, and an issue that a person closed stays closed", () => {
    for (const verdict of ["atlas:fine", "atlas:wrong"]) {
      const refused = issue(1, finding("f"), { labels: [ISSUE_LABEL, verdict] });
      const plan = planIssues([finding("f")], [refused], place);
      expect(plan.steps).toMatchObject([{ kind: "close", reason: "not planned" }]);
      const closed = after([refused], plan.steps);
      expect(planIssues([finding("f", 60)], closed, place)).toEqual({ steps: [], waiting: 0, noRead: [] });
      // The finding goes and comes back: the verdict still holds
      expect(planIssues([finding("f")], [{ ...refused, open: false, body: after([issue(1, finding("f"))], planIssues([], [issue(1, finding("f"))], place).steps)[0]!.body }], place).steps).toEqual([]);
    }
    expect(planIssues([finding("f")], [issue(1, finding("f"), { open: false })], place).steps).toEqual([]);
    expect(planIssues([finding("f")], [issue(1, finding("f"), { labels: [ISSUE_LABEL, "atlas:fix"] })], place).steps).toEqual([]);
  });

  it("closes a second issue of one finding, and leaves an issue of a person alone", () => {
    const plan = planIssues([finding("f")], [issue(7, finding("f")), issue(3, finding("f"))], place);
    expect(plan.steps).toMatchObject([{ kind: "close", number: 7, comment: "The issue #3 has the same finding." }]);
    expect(planIssues([], [issue(1, finding("f"), { body: "I found a bug" })], place).steps).toEqual([]);
  });

  it("is in step after its own steps, and has one open issue at most for each finding", async () => {
    const names = fc.subarray(["a", "b", "c", "d"]);
    const round = fc.record({ names, value: fc.integer({ min: 16, max: 30 }), limit: fc.nat(3) });
    await fc.assert(
      fc.property(fc.array(round, { maxLength: 6 }), (rounds) => {
        let issues: AtlasIssue[] = [];
        for (const { names: list, value, limit } of rounds) {
          const findings = list.map((name) => finding(name, value));
          issues = after(issues, planIssues(findings, issues, place, limit).steps);
          expect(planIssues(findings, issues, place, 0).steps).toEqual([]);
          const open = issues.filter((i) => i.open).map((i) => markOfBody(i.body)?.key);
          expect(new Set(open).size).toBe(open.length);
          expect(open.every((key) => findings.some((f) => f.key === key))).toBe(true);
          expect(new Set(issues.map((i) => markOfBody(i.body)?.key)).size).toBe(issues.length);
        }
      }),
    );
  });
});

describe("the text of an issue", () => {
  it("links the place at the commit, and keeps a mark that no name can break", () => {
    const odd = { ...finding("f"), key: "complex-function:src/a -->.ts#`x`", path: "src/a -->.ts" };
    const body = issueBody(odd, place);
    expect(body).toContain("https://github.com/o/r/blob/c1/src/a%20--%3E.ts#L3-L9");
    expect(markOfBody(body)?.key).toBe(odd.key);
    expect(markOfBody("<!-- codeatlas-finding x -->")).toBeUndefined();
  });
});

describe("a file with no read", () => {
  it("keeps its open issues, and a verdict still closes one", () => {
    const issues = [issue(1, finding("f")), issue(2, finding("g"), { labels: [ISSUE_LABEL, "atlas:wrong"] })];
    expect(planIssues([], issues, place, 1, ["src/a.ts"])).toMatchObject({ steps: [{ kind: "close", number: 2, reason: "not planned" }], noRead: [1] });
    expect(planIssues([], issues, place, 1, ["src/a"])).toMatchObject({ steps: [{ number: 1 }, { number: 2 }], noRead: [] });
  });
});

describe("the verdicts", () => {
  it("give the precision of each kind, and two verdicts on one issue give none", () => {
    expect(verdictOfLabels(["atlas:fix", "atlas:wrong"])).toBeUndefined();
    const issues = [["atlas:fix"], ["atlas:fine"], ["atlas:wrong"], ["atlas:fix", "atlas:wrong"], []].map((labels, i) => issue(i + 1, finding(`f${i}`), { labels }));
    const [row] = findingPrecision(issues);
    expect([row?.kind, row?.right, row?.judged]).toEqual(["complex-function", 2, 3]);
    expect(row?.low).toBeCloseTo(0.208, 2);
    expect(findingPrecision([issue(1, finding("f"))])).toEqual([{ kind: "complex-function", right: 0, judged: 0, precision: null, low: null }]);
  });
});

describe("the calls of GitHub", () => {
  const row = (number: number, state: string, body = "b"): IssueRow => ({ number, state, title: "t", body, labels: [{ name: "atlas" }] });

  it("reads each page of the issues, and does not use the search of GitHub", async () => {
    const calls: string[] = [];
    const read = await issuesOf("o/r", async (args) => (calls.push(args.join(" ")), calls.length === 1 ? issueReply([row(1, "OPEN")], "next", 2) : issueReply([row(2, "CLOSED")], null, 2)));
    expect(read.map((one) => [one.number, one.open, one.url, one.labels])).toEqual([
      [1, true, "https://github.com/o/r/issues/1", ["atlas"]],
      [2, false, "https://github.com/o/r/issues/2", ["atlas"]],
    ]);
    expect(calls.map((call) => [call.startsWith("api graphql"), call.includes("search("), call.includes("after=next")])).toEqual([
      [true, false, false],
      [true, false, true],
    ]);
  });

  it("refuses a part of the issues, because a missing key makes a second issue", async () => {
    const read = async (output: string): Promise<unknown> => await issuesOf("o/r", async () => output);
    await expect(read(issueReply([row(1, "OPEN")], null, 2))).rejects.toThrow("The pages have 1 of 2 issues");
    await expect(read(issueReply([row(1, "OPEN")], null, ISSUES_READ_LIMIT))).rejects.toThrow("not complete");
    await expect(read(JSON.stringify({ data: { repository: null } }))).rejects.toThrow("no repository o/r");
    await expect(read(JSON.stringify({ errors: [{ message: "Slow down." }], data: null }))).rejects.toThrow("Slow down.");
    await expect(read(JSON.stringify({ data: { repository: { ...issuePage([]), hasIssuesEnabled: false } } }))).rejects.toThrow("turned them off");
  });

  it("does not send a new issue again after a fault, and finds the issue that GitHub made", async () => {
    const steps = planIssues([finding("f")], [], place).steps;
    const run = async (made: readonly IssueRow[], status: number): Promise<{ result: unknown; creates: number }> => {
      let creates = 0;
      const call: GhCall = async (args, options) => {
        if (args[0] === "api") return issueReply(made);
        if (args[1] !== "create" || args[0] !== "issue") return "";
        // As the real call does it, a try after a fault sends the issue again
        creates += options?.tries ?? GH_TRIES;
        throw new GhError("gh issue create", `HTTP ${status}`, { status, transient: status >= 500 });
      };
      return { result: await applyIssues("o/r", steps, call).catch((error: unknown) => String(error)), creates };
    };
    const body = issueBody(finding("f"), place);
    expect(await run([row(7, "OPEN", body)], 502)).toEqual({ result: ["https://github.com/o/r/issues/7"], creates: 1 });
    expect(await run([row(7, "OPEN")], 502)).toEqual({ result: "GhError: gh issue create failed: HTTP 502", creates: 1 });
    expect(await run([row(7, "OPEN", body)], 403)).toEqual({ result: "GhError: gh issue create failed: HTTP 403", creates: 1 });
  });

  it("writes the mark before it closes an issue", () => {
    const [step] = planIssues([], [issue(4, finding("f"))], place).steps;
    expect(stepCalls("o/r", step!).map((args) => args.slice(0, 3))).toEqual([
      ["issue", "edit", "4"],
      ["issue", "close", "4"],
    ]);
  });

  it("makes the labels before the first issue, and has one span and one point for each step", async () => {
    const calls: string[] = [];
    const capture = captureTelemetry();
    capture.register();
    try {
      const created = await applyIssues("o/r", planIssues([finding("f")], [issue(9, finding("g"))], place).steps, async (args) => (calls.push(args.slice(0, 2).join(" ")), "https://github.com/o/r/issues/10\n"));
      expect(created).toEqual(["https://github.com/o/r/issues/10"]);
      await applyIssues("o/r", planIssues([finding("f")], [], place).steps, async () => Promise.reject(new Error("no"))).catch(() => undefined);
      expect(calls).toEqual([...Array.from({ length: 4 }, () => "label create"), "issue edit", "issue close", "issue create"]);
      expect((await capture.spans()).map((s) => [s.name, s.attributes["codeatlas.issues.steps"], s.attributes["error.type"]])).toEqual([
        ["codeatlas.issues.apply", 2, undefined],
        ["codeatlas.issues.apply", 1, "Error"],
      ]);
      const all = await capture.metricPoints();
      expect(new Set(all.filter((p) => p.name === ISSUE_APPLY_DURATION_METRIC).map((p) => p.attributes["codeatlas.issues.outcome"]))).toEqual(new Set(["ok", "failed"]));
      const points = all.filter((p) => p.name === ISSUE_STEPS_METRIC);
      expect(new Set(points.map((p) => p.attributes["codeatlas.issues.step"]))).toEqual(new Set(["close", "create"]));
    } finally {
      await capture.shutdown();
    }
  });
});

describe("the findings of the catalog", () => {
  const repos = new GitRepos();
  afterAll(() => repos.removeAll());
  const flat = (name: string, count: number): string => `export function ${name}(v: number) {\n${"  if (v > 1) v--;\n".repeat(count)}  return v;\n}\n`;

  it("gives the complex functions of one repository, the highest first, and no read for one that is not there", async () => {
    const catalog = new Catalog(":memory:");
    try {
      for (const [name, files] of Object.entries({ r: { "src/a.ts": `${flat("low", 15)}${flat("mid", 16)}${flat("top", 30)}export const box = {};\n{\n${flat("mid", 18).replace("export ", "")}}\n`, "src/a.test.ts": flat("test", 40) }, other: { "src/b.ts": flat("far", 50) } })) {
        const result = factsOfRepo(name, repos.with(files), catalog);
        catalog.putSnapshot(name, "c1", "2026-12-22T00:00:00Z", "test", result.files, result.counts);
      }
      const q = queryOf(catalog.db);
      const read = await findingsOfRepo(q, "r", "o");
      expect([read?.place, read?.findings.map((f) => [f.key, f.value])]).toEqual([place, [["complex-function:src/a.ts#top", 30], ["complex-function:src/a.ts#mid[2]", 18], ["complex-function:src/a.ts#mid", 16]]]);
      expect(await findingsOfRepo(q, "nowhere", "o")).toBeNull();
      const call = callerOf(atlasTools(q).module);
      expect(await call(["atlas", "findings"], { repo: "r", owner: "o", limit: 1 })).toMatchObject({ place, findings: [{ value: 30 }], more: 2 });
      expect(await call(["atlas", "findings"], { repo: "nowhere", owner: "o" })).toEqual({ place: null, findings: [], more: 0, unread: [] });
    } finally {
      catalog.close();
    }
  });
});
