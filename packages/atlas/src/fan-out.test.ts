import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callerOf } from "@procedures/client";
import * as fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { FIRST_PROMPT_VERSION, fanOutMarkdown, fanOutPlan, JUDGMENT_COST, judgmentTokens, planFanOut, type FanOutPlan } from "./fan-out.ts";
import { queryOf } from "./query.ts";
import { scanRepoInto } from "./rescan.ts";
import type { SampleItem } from "./sample.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { atlasTools } from "./tools.ts";

const repos = new GitRepos();
const folder = mkdtempSync(join(tmpdir(), "fan-out-"));
afterAll(() => {
  repos.removeAll();
  rmSync(folder, { recursive: true, force: true });
});

const item = (subject: string, lines: number, copies = 1): SampleItem => ({ subject, repo: "r", commit: null, path: "a.ts", name: subject, line: 1, endLine: lines, nodes: 50, copies });
const plan = (population: readonly SampleItem[], budget: number, judged: Parameters<typeof planFanOut>[1] = []) => planFanOut(population, judged, { prompt: "home/2", model: "m", budget, batch: 2 });
const names = (result: FanOutPlan): string[][] => result.batches.map((batch) => batch.map((one) => one.subject));

const population = fc.uniqueArray(fc.record({ subject: fc.string({ minLength: 1 }), lines: fc.integer({ min: 1, max: 300 }), copies: fc.integer({ min: 1, max: 9 }) }), { selector: (one) => one.subject, maxLength: 30 }).map((rows) => rows.map((row) => item(row.subject, row.lines, row.copies)));

describe("planFanOut", () => {
  it("puts the function with the most copies first, in batches, and stops at the budget", () => {
    const functions = [item("a", 10), item("b", 20, 3), item("c", 5), item("d", 400)];
    expect(names(plan(functions, judgmentTokens(35)))).toEqual([["b", "c"], ["a"]]);
    expect(plan(functions, judgmentTokens(34)).batches.flat()).toHaveLength(2);
    expect(plan(functions, 0)).toMatchObject({ open: 4, openLines: 435, openTokens: judgmentTokens(435), tokens: 0, batches: [] });
  });

  it("pays again only for a new prompt version or a new model", () => {
    const functions = ["a", "b", "c", "d"].map((name) => item(name, 10));
    const judged = [{ subject: "a", prompt: "home/2", model: "m" }, { subject: "b", prompt: "home/2" }, { subject: "c", prompt: "home/2", model: "other" }, { subject: "d" }];
    expect(plan(functions, 1e9, judged).batches.flat().map((one) => one.subject)).toEqual(["c", "d"]);
    expect(planFanOut(functions, judged, { prompt: FIRST_PROMPT_VERSION, model: "m", budget: 1e9 })).toMatchObject({ paid: 1, open: 3 });
  });

  it("stays under the budget, and the runs of a plan end with no open function", async () => {
    await fc.assert(
      fc.property(population, fc.nat(40_000), (functions, budget) => {
        const first = plan(functions, budget);
        expect(first.tokens).toBeLessThanOrEqual(budget);
        const paid = first.batches.flat().map(({ subject }) => ({ subject, prompt: "home/2", model: "m" }));
        const second = plan(functions, 1e9, paid);
        expect(second.paid).toBe(paid.length);
        expect([...paid, ...second.batches.flat()].map((one) => one.subject).sort()).toEqual(functions.map((one) => one.subject).sort());
      }),
    );
  });

  it("refuses a budget or a batch that is not a count", () => {
    expect(() => plan([], Number.NaN)).toThrow("The budget is a count of tokens");
    expect(() => planFanOut([], [], { prompt: "p", model: "m", budget: 1, batch: 0 })).toThrow("The batch is a count of functions");
  });

  it("takes the cost of the first run", () => {
    expect(judgmentTokens(JUDGMENT_COST.lines)).toBe(JUDGMENT_COST.tokens);
    expect(readFileSync(new URL("../../../labels/README.md", import.meta.url), "utf8")).toContain("The cost was 1,290,881 tokens for 25,076 lines.");
  });
});

describe("the plan over a catalog", () => {
  const body = (name: string, op: string): string => `export function ${name}(values: number[]): number {\n  let sum = 0;\n  for (const value of values) {\n    if (value > 10) sum = sum ${op} value * 2;\n    else sum = sum ${op} value;\n  }\n  return sum;\n}\n`;

  it("pays only for the function that changed after a new scan", async () => {
    const root = repos.with({ "src/a.ts": body("a", "+"), "src/b.ts": body("b", "-") });
    const catalog = new Catalog(":memory:");
    try {
      scanRepoInto(catalog, "app", root, [], "2026-12-22T00:00:00Z");
      const options = { prompt: "home/2", model: "m", budget: 1e9 };
      const first = await fanOutPlan(queryOf(catalog.db), [], options);
      expect(first).toMatchObject({ subjects: 2, paid: 0, open: 2 });
      const judged = first.batches.flat().map(({ subject }) => ({ subject, prompt: "home/2", model: "m" }));
      // A new line above the function and a new function name change no code hash
      repos.commit(root, { "src/a.ts": `\n${body("other", "+")}`, "src/b.ts": body("b", "/") });
      scanRepoInto(catalog, "app", root, [], "2026-12-22T01:00:00Z");
      const second = await fanOutPlan(queryOf(catalog.db), judged, options);
      expect(second.batches.flat().map((one) => one.name)).toEqual(["b"]);
      expect(fanOutMarkdown(second)).toContain("| With a paid judgment | 1 of 2 | 0 |");
    } finally {
      catalog.close();
    }
  });

  it("gives the same plan as a tool and as the command, and the command needs a budget", async () => {
    const db = join(folder, "catalog.sqlite");
    const root = repos.with({ "src/a.ts": body("a", "+"), "src/b.ts": body("b", "-") });
    const catalog = new Catalog(db);
    let subject = "";
    try {
      scanRepoInto(catalog, "app", root, [], "2026-12-22T00:00:00Z");
      const call = callerOf(atlasTools(queryOf(catalog.db)).module);
      const answer = (await call(["atlas", "fanOut"], { prompt: "home/2", model: "m", budget: 100_000 })) as { open: number; next: SampleItem[] };
      expect([answer.open, answer.next.length]).toEqual([2, 2]);
      subject = answer.next[0]?.subject ?? "";
    } finally {
      catalog.close();
    }
    const judged = join(folder, "judged.jsonl");
    writeFileSync(judged, `${JSON.stringify({ subject, prompt: "home/2", model: "m" })}\n`);
    const out = join(folder, "plan.json");
    const run = (...more: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, "cli.ts"), "fan-out", "--db", db, "--prompt", "home/2", "--model", "m", ...more], { encoding: "utf8" });
    expect(run().status).toBe(2);
    expect(run("--budget", "much").status).toBe(2);
    expect(run("--budget", "100000", "--judged", judged, "--out", out).status).toBe(0);
    expect(JSON.parse(readFileSync(out, "utf8"))).toMatchObject({ paid: 1, open: 1 });
  }, 30_000);
});
