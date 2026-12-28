import { parseSync } from "@swc/core";
import * as fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { factsOfRepo } from "./blobs.ts";
import { cloneHashes, statementHashes, type StatementHash } from "./hashes.ts";
import { likenessOf, nearClones, nearCopiesOf, nearPairs, statementsOf, statementText } from "./near.ts";
import { queryOf } from "./query.ts";
import type { AstNode } from "./shape.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";

/** The parts of the first function of a text, as the scan gives them to the hash. */
function partsOf(text: string): unknown[] {
  const fn = parseSync(text, { syntax: "typescript" }).body[0] as unknown as AstNode;
  return [fn["params"], fn["body"]];
}
const listOf = (text: string): StatementHash[] => statementHashes(partsOf(text));

const BASE = "function f(xs) { let sum = 0; for (const x of xs) { if (x > 1) { sum += x; } } return sum; }";

describe("statementHashes", () => {
  it("gives one item for the head and for each statement, nested ones too", () => {
    // The head, let, for, if, sum += x, return
    expect(listOf(BASE)).toHaveLength(6);
    expect(listOf("function f(x) { switch (x) { case 1: go(); break; default: stop(); } }")).toHaveLength(5);
  });

  it("changes only the added item for an added statement, at each depth", () => {
    const top = listOf(BASE.replace("return sum", "log(sum); return sum"));
    expect(top.filter((_, i) => i !== 5)).toEqual(listOf(BASE));
    const deep = listOf(BASE.replace("sum += x;", "sum += x; log(sum);"));
    expect(deep.filter((_, i) => i !== 5)).toEqual(listOf(BASE));
  });

  it("gives the nodes of cloneHashes as the sum of the items", () => {
    for (const text of [BASE, "function f(a, b) { try { a(); } catch (e) { b(e); } finally { a(b); } }"]) {
      expect(listOf(text).reduce((sum, s) => sum + s.nodes, 0)).toBe(cloneHashes(partsOf(text)).nodes);
    }
  });

  it("keeps the law: one renamed hash gives one list", () => {
    const renamed = BASE.replaceAll("sum", "total").replaceAll("xs", "list").replace("= 0", "= 7");
    expect(cloneHashes(partsOf(renamed)).renamed).toBe(cloneHashes(partsOf(BASE)).renamed);
    expect(listOf(renamed)).toEqual(listOf(BASE));
  });
});

/** Lists over few hashes, so that many lists have common statements. One hash has one size, as in the catalog. */
const lists = fc.array(fc.array(fc.integer({ min: 0, max: 9 }).map((n) => ({ hash: `h${n}`, nodes: 1 + ((n * 7) % 11) })), { minLength: 1, maxLength: 9 }), { maxLength: 14 });

describe("likenessOf", () => {
  it("is symmetric, between 0 and 1, and 1 only for one list", async () => {
    await fc.assert(
      fc.property(lists, (all) => {
        for (const a of all) {
          for (const b of all) {
            const ab = likenessOf(a, b);
            const ba = likenessOf(b, a);
            expect(ab.likeness).toBe(ba.likeness);
            expect(ab.likeness).toBeGreaterThanOrEqual(0);
            expect(ab.likeness).toBeLessThanOrEqual(1);
            expect(ab.likeness === 1).toBe(JSON.stringify(a) === JSON.stringify(b));
          }
        }
      }),
      { numRuns: 60 },
    );
  });

  it("counts the statements of only one list", () => {
    const s = (hash: string, nodes: number): StatementHash => ({ hash, nodes });
    expect(likenessOf([s("a", 4), s("b", 6)], [s("a", 4), s("c", 10), s("b", 6)])).toEqual({ likeness: 0.5, commonNodes: 10, onlyFirst: 0, onlySecond: 1 });
    expect(likenessOf([], [])).toEqual({ likeness: 0, commonNodes: 0, onlyFirst: 0, onlySecond: 0 });
  });
});

describe("nearPairs", () => {
  it("gives the same pairs as a comparison of each pair", async () => {
    await fc.assert(
      fc.property(lists, fc.constantFrom(0.3, 0.5, 0.7, 0.9, 1), (all, min) => {
        const each = all.flatMap((a, first) => all.slice(first + 1).map((b, i) => ({ first, second: first + 1 + i, ...likenessOf(a, b) }))).filter((p) => p.likeness >= min);
        expect(nearPairs(all, min)).toEqual(each);
      }),
      { numRuns: 300 },
    );
  });

  it("refuses a likeness of 0, because each pair has it", () => {
    expect(() => nearPairs([], 0)).toThrow("above 0");
  });
});

describe("the text of the column", () => {
  it("reads back what it writes, and gives null for a small function", () => {
    const list = listOf(BASE);
    expect(statementsOf(statementText(list, 40) ?? "")).toEqual(list);
    expect(statementText(list, 39)).toBeNull();
    expect(statementText(list.slice(0, 3), 400)).toBeNull();
  });
});

describe("the near copies of a catalog", () => {
  const repos = new GitRepos();
  afterAll(() => repos.removeAll());
  const body = (extra: string, tail = ""): string => `(rows: number[]) { ${extra} let total = 0; for (const row of rows) { if (row > 0) total += row * 2; } const mean = total / rows.length; ${tail} return { total, mean, rows: rows.slice(0, 10) }; }\n`;
  const one = `export function load${body("")}`;
  const guarded = `export function loadSafe${body("if (rows.length === 0) return null;")}`;
  // The inner functions are a pair too, and one outer function holds each of them
  const outer = (name: string, extra: string): string => `export function ${name}(size: number) { const cache = new Map<number, number>(); cache.set(size, size * 2 + 1); return function inner${body(extra).trim()} }\n`;
  const catalog = new Catalog(":memory:");
  afterAll(() => catalog.close());
  const add = (name: string, files: Record<string, string>): void => {
    const result = factsOfRepo(name, repos.with(files), catalog);
    catalog.putSnapshot(name, "c0", "2026-12-22T00:00:00Z", "test", result.files, result.counts);
  };
  add("a", { "src/one.ts": one, "src/one.test.ts": guarded });
  add("b", { "src/two.ts": guarded, "src/same.ts": one.replaceAll("rows", "lines") });
  const q = queryOf(catalog.db);

  it("gives a copy with an added guard, and no copy of one shape or in a test", async () => {
    expect((await nearCopiesOf(q, { repo: "a", path: "src/one.ts", name: "load" })).map(({ likeness, commonNodes, ...rest }) => ({ ...rest, high: likeness > 0.7 && likeness < 1 && commonNodes > 40 }))).toEqual([
      { repo: "b", path: "src/two.ts", name: "loadSafe", line: 1, added: 2, removed: 0, high: true },
    ]);
    expect(await nearCopiesOf(q, { repo: "a", path: "src/one.ts", name: "none" })).toEqual([]);
  });

  it("gives one pair for two shapes, with each copy", async () => {
    const pairs = await nearClones(q);
    expect(pairs.map((p) => [p.firstPlaces.map((f) => `${f.repo}:${f.name}`), p.secondPlaces.map((f) => `${f.repo}:${f.name}`)])).toEqual([[["a:load", "b:load"], ["b:loadSafe"]]]);
    expect(await nearClones(q, { minLikeness: 1 })).toEqual([]);
    expect(await nearClones(q, { limit: 0 })).toEqual([]);
  });

  it("leaves out a function with the function that holds it, and a pair inside a larger pair", async () => {
    const nestedCatalog = new Catalog(":memory:");
    try {
      const result = factsOfRepo("n", repos.with({ "src/x.ts": outer("first", ""), "src/y.ts": outer("second", "if (rows.length === 0) return null;") }), nestedCatalog);
      nestedCatalog.putSnapshot("n", "c0", "2026-12-22T00:00:00Z", "test", result.files, result.counts);
      const pairs = await nearClones(queryOf(nestedCatalog.db));
      expect(pairs.map((p) => [p.firstPlaces.map((f) => f.name), p.secondPlaces.map((f) => f.name)])).toEqual([[["first"], ["second"]]]);
    } finally {
      nestedCatalog.close();
    }
  });
});
