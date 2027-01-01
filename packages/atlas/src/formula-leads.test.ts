import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { formulaLeads, formulaLeadsMarkdown } from "./formula-leads.ts";
import { formulaClasses, formulaHash, formulaPrecision, type FormulaClass, type FormulaRow, type FormulaVerdict } from "./formulas.ts";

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

describe("the agent read of the second round", () => {
  const text = (name: string): string => readFileSync(new URL(`../../../labels/${name}`, import.meta.url), "utf8");
  const rowsOf = (name: string): (FormulaVerdict & { readonly by?: string; readonly person?: string | null })[] =>
    text(name)
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as FormulaVerdict);
  const reads = rowsOf("formula-reads-2.jsonl");
  const leads = new Set([...text("formula-leads-2.md").matchAll(/^### `(\w{16})`$/gm)].map((match) => match[1]));

  it("names a lead of the round one time, and it says that an agent gave it", () => {
    expect(new Set(reads.map(({ hash }) => hash)).size).toBe(reads.length);
    expect(reads.filter(({ hash }) => !leads.has(hash))).toEqual([]);
    expect(reads.filter(({ by, version, person }) => by !== "agent" || version !== "formulas/2" || person !== null)).toEqual([]);
  });

  it("stays apart from the owner verdicts, so it does not decide the gate", () => {
    const owners = rowsOf("formulas-1.jsonl");
    expect(owners.filter(({ by }) => by === "agent")).toEqual([]);
    expect(formulaPrecision(owners, 0, "formulas/2").home).toMatchObject({ judged: 0, decision: "open" });
  });

  it("gives the provisional precision of the home that the README states", () => {
    const { copy, home, members } = formulaPrecision(reads, 0, "formulas/2");
    expect([copy, home, members].map(({ right, judged, low, high }) => [right, judged, low, high])).toEqual([
      [28, 30, 0.787, 0.982],
      [19, 26, 0.539, 0.863],
      [26, 28, 0.774, 0.98],
    ]);
  });
});
