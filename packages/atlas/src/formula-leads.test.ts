import { describe, expect, it } from "vitest";
import { formulaLeads, formulaLeadsMarkdown } from "./formula-leads.ts";
import { formulaClasses, formulaHash, type FormulaClass, type FormulaRow } from "./formulas.ts";

const GAUSS = "(* call( G:Math.sqrt (* u- N:2 call( G:Math.log V ) ) ) call( G:Math.cos (* (* N:2 G:Math.PI ) V ) ) )";
const ROUND = "(/ call( G:Math.round (* V N:100 ) ) N:100 )";
const SHAPE = "(+ (+ V (* V V ) ) (* V V ) )";

/** This helper gives the rows of one skeleton in `places` files of two repositories. */
const rows = (skeleton: string, arith: number, places: number): FormulaRow[] =>
  Array.from({ length: places }, (_, i) => ({ repo: i % 2 === 0 ? "lag" : "vex", path: `src/${arith}-${i}.ts`, line: 3, fn: i === 0 ? null : `f${i}|g`, fnLines: null, hash: formulaHash(skeleton), skeleton, arith }));

const classes: readonly FormulaClass[] = formulaClasses([...rows(GAUSS, 9, 2), ...rows(ROUND, 3, 10), ...rows(SHAPE, 4, 2)]);
const hashes = (verdicts: readonly { readonly hash: string }[], count = 30): string[] => formulaLeads("formulas/2", classes, verdicts, count).leads.map((lead) => lead.hash);

describe("formulaLeads", () => {
  it("leaves out a class with no home and a class with a verdict", () => {
    expect(hashes([])).toEqual([formulaHash(GAUSS), formulaHash(ROUND)]);
    expect(hashes([{ hash: formulaHash(GAUSS) }])).toEqual([formulaHash(ROUND)]);
    expect(formulaLeads("formulas/2", classes, [{ hash: formulaHash(GAUSS) }], 30)).toMatchObject({ open: 1, noHome: 1 });
  });

  it("gives at most the count", () => {
    expect(hashes([], 1)).toEqual([formulaHash(GAUSS)]);
    expect(formulaLeads("formulas/2", classes, [], 1).open).toBe(2);
  });
});

describe("formulaLeadsMarkdown", () => {
  const markdown = formulaLeadsMarkdown(formulaLeads("formulas/2", classes, [], 30));

  it("groups the leads by their home, with the version of the verdicts", () => {
    expect([...markdown.matchAll(/^## ([a-z-]+):/gm)].map((match) => match[1])).toEqual(["plain-text", "random"]);
    expect(markdown).toContain(`\`"version": "formulas/2"\``);
    expect(markdown).toContain(`- Skeleton: \`${GAUSS}\``);
  });

  it("shows 8 places of a lead and the count of the others, and it escapes a bar", () => {
    expect(markdown).toContain("| | 2 more in `formulas.json` | |");
    expect(markdown.match(/^\| (?:lag|vex) \| `src\/3-/gm)).toHaveLength(8);
    expect(markdown).toContain("f1\\|g");
    expect(markdown).toContain("| lag | `src/9-0.ts:3` | none |");
  });
});
