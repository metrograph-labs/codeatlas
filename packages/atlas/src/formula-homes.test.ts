import { readFileSync } from "node:fs";
import { HOMES } from "@mark1russell7/conventions";
import { describe, expect, it } from "vitest";
import { KNOWN_FORMULAS, formulaHome } from "./formula-homes.ts";
import { formulaHash, type FormulaVerdict } from "./formulas.ts";

const read = (file: string): string => readFileSync(new URL(`../../../labels/${file}`, import.meta.url), "utf8");

/** The home of each real copy of the first round, from the reason of its verdict. Null: the copies have two homes. */
const OWNER_HOMES: Readonly<Record<string, string | null>> = {
  "8a5ff41327c15467": "repo-structure",
  "40921d279bc181af": "repo-structure",
  ce281ac2f0356af4: "geometry",
  "040cb680dd2aeddd": "plain-text",
  d71f0088141ff3fe: "repo-structure",
  "1d05167241992e45": "statistics",
  "4a73658942f7899d": "repo-structure",
  "5e214e81caec5a24": "repo-structure",
  "77c0cb725e525cda": null,
  "01aee560c6703fe9": "exact-math",
  bb23b77b50aff42e: "geometry",
  c9b49cb7eb83c21f: "geometry",
  e5930e993fdd02f2: "geometry",
  d9e5d170e37a1ef3: "geometry",
  e4e1990cfbfa096c: "geometry",
  "384fc87b37f69d00": "plain-text",
  "0ab882fdca454546": "repo-structure",
  "987f9419309b590b": "strategy-space",
  a74c34b4b3512523: "random",
  c57044fe1e64eb75: "random",
  c4d9f11f81d0af6a: "random",
  "5f4e11676bad7bd7": "random",
  "48c82a1ffeba0ef5": "plain-text",
  "7b9ed84e7523057c": "repo-structure",
};

describe("formulaHome", () => {
  const skeletons = new Map([...read("formula-leads-1.md").matchAll(/^- Skeleton: `(.*)`$/gm)].map((match) => [formulaHash(match[1] ?? ""), match[1] ?? ""]));
  const verdicts = read("formulas-1.jsonl")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as FormulaVerdict);
  const copies = verdicts.filter((verdict) => verdict.verdict !== "wrong");

  it("gives no wrong home for the copies of the first round, and a home for 19 of the 24", () => {
    expect(copies.map((verdict) => verdict.hash).sort()).toEqual(Object.keys(OWNER_HOMES).sort());
    const given = copies.flatMap(({ hash }) => {
      const home = formulaHome(skeletons.get(hash) ?? "");
      return home === null ? [] : [[hash, home.area]];
    });
    expect(given).toEqual(given.map(([hash]) => [hash, OWNER_HOMES[hash ?? ""]]));
    expect(given).toHaveLength(19);
  });

  it("gives no home to a class that only shares a shape", () => {
    const shapes = verdicts.filter((verdict) => verdict.verdict === "wrong").map(({ hash }) => skeletons.get(hash) ?? "");
    expect(shapes).toHaveLength(6);
    expect(shapes.map(formulaHome)).toEqual(shapes.map(() => null));
  });

  it("gives the home of formulas that are not in the first round", () => {
    expect(formulaHome("(* call( G:Math.sqrt (* u- N:2 call( G:Math.log V ) ) ) call( G:Math.cos (* (* N:2 G:Math.PI ) V ) ) )")?.area).toBe("random");
    expect(formulaHome("(* (* N:2 V ) call( G:Math.asin call( G:Math.sqrt (+ (** call( G:Math.sin V ) N:2 ) V ) ) ) )")?.area).toBe("geography");
    expect(formulaHome("(/ call( G:Math.round (* V N:100 ) ) N:10 )")).toBeNull();
  });

  it.each([
    ["(/ call( G:Math.round (* (/ V V ) N:10 ) ) N:10 )", "plain-text"],
    ["call( V (/ call( G:Math.round (* V N:1000 ) ) N:1000 ) )", "plain-text"],
    ["call( G:Math.min (- V N:1 ) call( G:Math.floor (* V V ) ) )", "statistics"],
    ["(+ V (** (- V V ) N:2 ) )", "statistics"],
    ["(* (/ V V ) call( G:Math.sqrt (+ (/ (* V (- N:1 V ) ) V ) (/ V (* (* N:4 V ) V ) ) ) ) )", "statistics"],
    ["(| (| (<< (- V N:1980 ) N:9 ) (<< (+ call( V ) N:1 ) N:5 ) ) call( V ) )", "files"],
    ["(* call( G:Math.ceil (/ V N:512 ) ) N:512 )", "files"],
    ["(+ (** call( G:Math.sin (/ V N:2 ) ) N:2 ) (* (* call( G:Math.cos V ) call( G:Math.cos V ) ) (** call( G:Math.sin (/ V N:2 ) ) N:2 ) ) )", "geography"],
    ["(- call( G:Math.min (+ V V ) (+ V V ) ) call( G:Math.max V V ) )", "geometry"],
    ["call( G:Math.max N:0 call( G:Math.min N:1 (/ (+ (* (- V V ) V ) (* (- V V ) V ) ) V ) ) )", "geometry"],
    ["call( G:Math.sign (- (* (- V V ) (- V V ) ) (* (- V V ) (- V V ) ) ) )", "exact-math"],
    ["(% (+ (% V V ) V ) V )", "exact-math"],
  ])("gives the home of %s", (skeleton, area) => {
    expect(formulaHome(skeleton)?.area).toBe(area);
  });
});

describe("KNOWN_FORMULAS", () => {
  it("has a reason and an area of the map of homes for each formula", () => {
    const areas = new Set(HOMES.map((home) => home.area));
    for (const known of KNOWN_FORMULAS) {
      expect(areas.has(known.area), known.area).toBe(true);
      expect(known.reason.length).toBeGreaterThan(0);
      expect(known.pattern.flags).toBe("");
    }
  });
});
