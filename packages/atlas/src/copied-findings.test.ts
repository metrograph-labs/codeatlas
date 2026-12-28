import { readFileSync } from "node:fs";
import { wilson } from "@mark1russell7/rigor-statistics";
import { afterAll, describe, expect, it } from "vitest";
import { factsOfRepo } from "./blobs.ts";
import { COPIED_KIND, copiedFindings } from "./copied-findings.ts";
import { DIMENSION_PRECISION_GATE } from "./dimensions.ts";
import type { Finding } from "./finding.ts";
import { findingsOfRepo, inTurns, ISSUE_LABEL, issueBody, ISSUE_VERDICTS, planIssues, type AtlasIssue, type FindingPlace } from "./issues.ts";
import { queryOf } from "./query.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";

const repos = new GitRepos();
afterAll(() => repos.removeAll());

const BODY = "const s = [...v].sort((x, y) => x - y); if (s.length === 0) return 0; const at = Math.floor(s.length / 2); return s[at] ?? 0;";
const median = `export function median(v: number[]) { ${BODY} }\n`;
const flat = (name: string, count: number): string => `export function ${name}(v: number) {\n${"  if (v > 1) v--;\n".repeat(count)}  return v;\n}\n`;

async function withRepos<T>(files: Record<string, Record<string, string>>, work: (catalog: Catalog) => Promise<T>): Promise<T> {
  const catalog = new Catalog(":memory:");
  try {
    for (const [name, tree] of Object.entries(files)) {
      const result = factsOfRepo(name, repos.with(tree), catalog);
      catalog.putSnapshot(name, "c1", "2026-12-24T00:00:00Z", "test", result.files, result.counts);
    }
    return await work(catalog);
  } finally {
    catalog.close();
  }
}

const place: FindingPlace = { owner: "o", repo: "r", commit: "c1" };
const copy = (...paths: string[]): Finding => ({ key: `${COPIED_KIND}:src/a.ts#f`, kind: COPIED_KIND, title: "t", path: "src/a.ts", line: 1, endLine: 9, value: paths.length, limit: 1, places: paths.map((path) => ({ path, line: 1, endLine: 9 })) });
const issueOf = (finding: Finding): AtlasIssue => ({ number: 5, url: "https://github.com/o/r/issues/5", open: true, title: finding.title, body: issueBody(finding, place), labels: [ISSUE_LABEL] });

describe("copiedFindings", () => {
  it("gives a function that one repository has more than one time, and no copy of a test or of another repository", async () => {
    const files = { r: { "src/a.ts": median, "src/b.ts": `// a line\n${median}`, "src/c.test.ts": median, "src/d.ts": median.replace("median", "other").replace("/ 2", "/ 3") }, far: { "src/a.ts": median } };
    await withRepos(files, async (catalog) => {
      const q = queryOf(catalog.db);
      expect(await copiedFindings(q, "r")).toEqual([
        { key: "copied-function:src/a.ts#median", kind: "copied-function", title: "The function median is in this repository more than one time", path: "src/a.ts", line: 1, endLine: 1, value: 2, limit: 1, places: [{ path: "src/a.ts", line: 1, endLine: 1 }, { path: "src/b.ts", line: 2, endLine: 2 }] },
      ]);
      expect(await copiedFindings(q, "far")).toEqual([]);
    });
  });

  it("leaves out a callback with no name, and a function in the copies of a larger function", async () => {
    const callback = (name: string): string => `export const ${name} = [[1]].map((v) => { ${BODY} });\n`;
    const outer = `export function outer(w: number[]) { const inner = (v: number[]) => { ${BODY} }; return inner(w) + inner(w.slice(1)); }\n`;
    await withRepos({ calls: { "src/a.ts": callback("one"), "src/b.ts": callback("two") }, nested: { "src/a.ts": outer, "src/b.ts": outer } }, async (catalog) => {
      const q = queryOf(catalog.db);
      expect(await copiedFindings(q, "calls")).toEqual([]);
      expect((await copiedFindings(q, "nested")).map((f) => f.key)).toEqual(["copied-function:src/a.ts#outer"]);
    });
  });

  it("takes turns with the complex functions, so each kind gets an issue", async () => {
    expect(inTurns([[1, 2, 3], [], [4]])).toEqual([1, 4, 2, 3]);
    await withRepos({ r: { "src/a.ts": `${median}${flat("low", 16)}${flat("top", 30)}`, "src/b.ts": median } }, async (catalog) => {
      expect((await findingsOfRepo(queryOf(catalog.db), "r", "o"))?.findings.map((f) => f.key)).toEqual(["complex-function:src/a.ts#top", "copied-function:src/a.ts#median", "complex-function:src/a.ts#low"]);
    });
  });
});

describe("the issue of a copied function", () => {
  it("links each place in its own repository only", () => {
    const body = issueBody(copy("src/a.ts", "src/b.ts"), place);
    expect(body.match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+/g)).toEqual(["https://github.com/o/r", "https://github.com/o/r", "https://github.com/metrograph-labs/codeatlas"]);
    expect(body).toContain("2 places with the same code");
  });

  it("changes when a file of the copies changes, and stays when the parser did not read one of them", () => {
    const before = issueOf(copy("src/a.ts", "src/b.ts"));
    expect(planIssues([copy("src/a.ts", "src/b.ts")], [before], place).steps).toEqual([]);
    expect(planIssues([copy("src/a.ts", "src/c.ts")], [before], place).steps).toMatchObject([{ kind: "update", number: 5 }]);
    expect(planIssues([], [before], place, 1, ["src/b.ts"])).toMatchObject({ steps: [], noRead: [5] });
    expect(planIssues([copy("src/a.ts", "src/c.ts")], [before], place, 1, ["src/b.ts"])).toMatchObject({ steps: [], noRead: [5] });
    expect(planIssues([], [before], place, 1, ["src/z.ts"])).toMatchObject({ steps: [{ kind: "close", number: 5 }], noRead: [] });
  });
});

describe("the labels of the copied functions", () => {
  const rows = readFileSync(new URL("../../../labels/copied-1.jsonl", import.meta.url), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { kind: string; repo: string; key: string; verdict: string; reason: string; by: string; person: string | null });

  it("tell who gave each label, and leave the place of a person open", () => {
    expect(rows.every((row) => row.kind === COPIED_KIND && row.by === "agent" && (row.person === null || (ISSUE_VERDICTS as readonly string[]).includes(row.person)) && row.reason !== "")).toBe(true);
    expect(new Set(rows.map((row) => `${row.repo} ${row.key}`)).size).toBe(rows.length);
  });

  it("give the precision that the documents tell", () => {
    const right = rows.filter((row) => row.verdict === "fix" || row.verdict === "fine").length;
    const { low } = wilson(right, rows.length);
    expect([right, rows.length, Number(low.toFixed(2))]).toEqual([61, 63, 0.89]);
    // The lower bound is under the gate of the dimensions, so the kind stays a lead that an owner reads
    expect(low).toBeLessThan(DIMENSION_PRECISION_GATE);
  });
});
