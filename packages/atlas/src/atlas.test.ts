import { tmpdir } from "node:os";
import { afterAll, describe, expect, it } from "vitest";
import { buildAtlas, homeOf, topicsOf, wordsOf } from "./atlas.ts";
import { atlasMarkdown } from "./report.ts";
import { hasGeneratedHeader, isChosen, isFileChoice, isSource, linguistGenerated, maxBytesOf, packageOf, scanRepo, scanSource, MAX_BYTES, PUBLISHED_MAX_BYTES, type RepoScan } from "./scan.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { parseBuildArgs, takeOption } from "./cli.ts";
import { cloneUrl, listArgs, ownedRepos, ownerMap, ownerOfRemote, ownersOption, repoNames } from "./clone.ts";

const MEAN = `
export function mean(values: readonly number[]): number {
  let sum = 0;
  for (const value of values) sum += value;
  return values.length === 0 ? 0 : sum / values.length;
}`;

/** The same function with other names, other literals and other types: one shape. */
const AVERAGE = `
// a comment
const average = (xs: number[]): number => 0;
export function average2(xs: Array<number>) {
  let total = 1;
  for (const x of xs) total += x;
  return xs.length === 0 ? 1 : total / xs.length;
}`;

/** One operator differs: a different shape. */
const PRODUCT = `
export function product(values: readonly number[]): number {
  let sum = 0;
  for (const value of values) sum *= value;
  return values.length === 0 ? 0 : sum / values.length;
}`;

function repo(name: string, files: Readonly<Record<string, string>>): RepoScan {
  const scans = Object.entries(files).map(([file, text]) => scanSource(file, text));
  const units = scans.flatMap((s) => s.units);
  const imports: Record<string, number> = {};
  for (const s of scans) for (const p of s.imports) imports[p] = (imports[p] ?? 0) + 1;
  return {
    repo: name,
    commit: null,
    owner: name === "beta" ? "other" : "o",
    files: scans.length,
    nodes: units.reduce((sum, u) => (u.parent === null ? sum + u.nodes : sum), 0),
    units,
    exports: scans.flatMap((s) => s.exports),
    imports,
    errors: [],
  };
}

describe("scanSource", () => {
  it("gives one shape to functions that differ only in names, literals and types", () => {
    const a = scanSource("a.ts", MEAN).units.find((u) => u.name === "mean");
    const b = scanSource("b.ts", AVERAGE).units.find((u) => u.name === "average2");
    expect(a?.hash).toBeDefined();
    expect(a?.hash).toBe(b?.hash);
    expect(a?.nodes).toBe(b?.nodes);
  });

  it("gives another shape when an operator differs", () => {
    const a = scanSource("a.ts", MEAN).units[0];
    const c = scanSource("c.ts", PRODUCT).units[0];
    expect(a?.hash).not.toBe(c?.hash);
  });

  it("gives the line of each function, after comments and with multi-byte text", () => {
    const units = scanSource("b.ts", `// é ü 😀\n${AVERAGE}`).units;
    expect(units.map((u) => [u.name, u.line])).toEqual([
      ["average", 4],
      ["average2", 5],
    ]);
  });

  it("names functions by their declaration, variable, property, method or assignment", () => {
    const text = `
const a = () => 1;
const o = { b: () => 2, c() { return 3; } };
class K { d() { return 4; } constructor() {} }
module.exports.e = function () { return 5; };
`;
    expect(scanSource("n.js", text).units.map((u) => u.name)).toEqual(["a", "b", "c", "d", "constructor", "e"]);
  });

  it("keeps the parent of a nested function and marks exports and tests", () => {
    const units = scanSource("src/x.test.ts", "export function outer() { const inner = () => 1; return inner; }").units;
    expect(units.map((u) => [u.name, u.parent, u.exported, u.test])).toEqual([
      ["outer", null, true, true],
      ["inner", "src/x.test.ts:1", false, true],
    ]);
  });

  it("lists exports and the packages that the file imports", () => {
    const scan = scanSource(
      "src/i.ts",
      `import { z } from "zod"; import "./local.ts"; import x from "@scope/pkg/sub"; export * from "fast-check";
export interface I {} export type T = 1; export enum E { A } export const v = 1, w = 2; export class C {}
const later = await import("pino");`,
    );
    expect(scan.imports).toEqual(["@scope/pkg", "fast-check", "pino", "zod"]);
    expect(scan.exports.map((e) => `${e.kind}:${e.name}`)).toEqual(["type:I", "type:T", "enum:E", "variable:v", "variable:w", "class:C"]);
  });

  it("reads JSX and TSX", () => {
    expect(scanSource("v.tsx", "export const V = (p: { a: number }) => <div>{p.a}</div>;").units).toHaveLength(1);
    expect(scanSource("v.jsx", "export const V = (p) => <div>{p.a}</div>;").units).toHaveLength(1);
  });
});

describe("isSource", () => {
  it("reads the sources, and not the build output, the bundles and the generated code", () => {
    expect(isSource("packages/core/src/route.ts")).toBe(true);
    expect(isSource("site/src/Tabs.tsx")).toBe(true);
    expect(isSource("packages/core/dist/index.js")).toBe(false);
    expect(isSource("src/types.d.ts")).toBe(false);
    expect(isSource("scripts/lib/workspace.d.mts")).toBe(false);
    expect(isSource("scripts/lib/old-names.d.cts")).toBe(false);
    expect(isSource("src/router.mts")).toBe(true);
    expect(isSource("public/app.min.js")).toBe(false);
    expect(isSource("packages/ireko/src/core/engine/place.generated.js")).toBe(false);
    expect(isSource("packages/compiler/src/__golden__/module-sheet.js")).toBe(false);
    expect(isSource("src/generated/schema.ts")).toBe(false);
  });
});

describe("hasGeneratedHeader", () => {
  it("finds a mark of generated code in the first comment", () => {
    expect(hasGeneratedHeader("// The bundle of src/select-main.ts. Do not edit: pnpm build:actions writes it.\nimport x from 'y';\n")).toBe(true);
    expect(hasGeneratedHeader("// Code generated by protoc-gen-ts. DO NOT EDIT.\nexport {};\n")).toBe(true);
    expect(hasGeneratedHeader("/**\n * @generated\n */\nexport const a = 1;\n")).toBe(true);
    expect(hasGeneratedHeader("/* eslint-disable */\n/**\n * This file was automatically generated by json-schema-to-typescript.\n */\n")).toBe(true);
    expect(hasGeneratedHeader("#!/usr/bin/env node\n// auto-generated by build.mjs\n")).toBe(true);
    expect(hasGeneratedHeader("﻿\r\n// AUTOGENERATED FILE\r\nexport {};\r\n")).toBe(true);
  });

  it("does not find a mark after the first line of code, or a word that is not a mark", () => {
    expect(hasGeneratedHeader("export const a = 1;\n// Do not edit the list above without a test\n")).toBe(false);
    expect(hasGeneratedHeader("// The ids that the store generated stay in the log\nexport {};\n")).toBe(false);
    expect(hasGeneratedHeader("/* A note */ const a = 1;\n// @generated\n")).toBe(false);
    expect(hasGeneratedHeader(`${"// a line\n".repeat(10)}// @generated\n`)).toBe(false);
    expect(hasGeneratedHeader("")).toBe(false);
  });
});

describe("scanRepo and linguistGenerated", () => {
  const repos = new GitRepos();
  afterAll(() => repos.removeAll());
  const helper = "export function clamp(x: number, lo: number, hi: number) { return Math.min(hi, Math.max(lo, x)); }\n";

  it("scans no source with a generated header or with linguist-generated", () => {
    const root = repos.with({
      "src/clamp.ts": helper,
      "bundle/select.mjs": `// Do not edit: pnpm build:actions writes it.\n${helper}`,
      "gen/clamp.ts": helper,
      ".gitattributes": "gen/** linguist-generated=true\n",
    });
    expect(linguistGenerated(root, ["src/clamp.ts", "gen/clamp.ts", ".gitattributes"])).toEqual(new Set(["gen/clamp.ts"]));
    const scan = scanRepo("r", root);
    expect(scan.files).toBe(1);
    expect(scan.units.map((unit) => unit.file)).toEqual(["src/clamp.ts"]);
  });

  it("starts no git process when no .gitattributes names the attribute", () => {
    const root = repos.with({ "src/clamp.ts": helper, ".gitattributes": "* text=auto\n" });
    expect(linguistGenerated(root, ["src/clamp.ts", ".gitattributes"])).toEqual(new Set());
    // A folder with no git repository gives the same answer, so the function did not start git
    expect(linguistGenerated(tmpdir(), ["src/clamp.ts"])).toEqual(new Set());
  });
});

describe("isChosen", () => {
  it("reads only the sources of a repository for the choice sources", () => {
    for (const file of ["src/route.ts", "dist/index.js", "public/app.min.js", "src/generated/schema.ts", "src/types.d.ts"]) {
      expect(isChosen("sources", file)).toBe(isSource(file));
    }
    expect(maxBytesOf("sources")).toBe(MAX_BYTES);
  });

  it("reads the code that a package installs for the choice published", () => {
    expect(isChosen("published", "dist/index.js")).toBe(true);
    expect(isChosen("published", "build/esm/socket.mjs")).toBe(true);
    expect(isChosen("published", "lib/vendor/parser.cjs")).toBe(true);
    expect(isChosen("published", "dist/client.min.js")).toBe(true);
    expect(isChosen("published", "src/generated/schema.ts")).toBe(true);
    expect(isChosen("published", "out/index.js")).toBe(true);
    expect(isChosen("published", "dist/index.d.ts")).toBe(false);
    expect(isChosen("published", "dist/index.d.mts")).toBe(false);
    expect(isChosen("published", "node_modules/ws/index.js")).toBe(false);
    expect(isChosen("published", "dist/node_modules/ws/index.js")).toBe(false);
    expect(isChosen("published", "package.json")).toBe(false);
    expect(isChosen("published", "dist/index.js.map")).toBe(false);
    expect(maxBytesOf("published")).toBe(PUBLISHED_MAX_BYTES);
  });

  it("knows only the two choices", () => {
    expect(isFileChoice("sources")).toBe(true);
    expect(isFileChoice("published")).toBe(true);
    expect(isFileChoice("all")).toBe(false);
    expect(isFileChoice("")).toBe(false);
  });
});

describe("clone", () => {
  it("lists the public sources that are not archived, and sorts the names", () => {
    expect(listArgs("o")).toEqual(["repo", "list", "o", "--visibility", "public", "--no-archived", "--source", "--limit", "1000", "--json", "name", "--jq", ".[].name"]);
    expect(repoNames("vex\r\npacking\n\n")).toEqual(["packing", "vex"]);
    expect(repoNames("--upload-pack=x\n.git\n..\na b\nmark1russell7.github.io\n_x\n")).toEqual(["_x", "mark1russell7.github.io"]);
  });

  it("reads the owners of a command: --owners gives each owner, and --owner takes one login or a list", () => {
    expect(ownersOption(["--owners", "--into", "x"])).toEqual({ owners: ["mark1russell7", "metrograph-labs"] });
    expect(ownersOption(["--owner", "o"])).toEqual({ owners: ["o"] });
    expect(ownersOption(["--owner", "a, b,a,"])).toEqual({ owners: ["a", "b"] });
    expect(ownersOption(["--into", "x"])).toBeUndefined();
    expect(ownersOption(["--owner", "a", "--owners"])).toEqual({ error: "Give --owner or --owners, not the two." });
    expect(ownersOption(["--owner"])).toEqual({ error: "--owner takes a login, or a list of logins with commas." });
    expect(ownersOption(["--owner", "a,--upload-pack=x"])).toEqual({ error: 'The owner "--upload-pack=x" is not a GitHub name.' });
  });

  it("lists the repositories of each owner by name, and stops on a name that two owners have", async () => {
    const lists: Record<string, string[]> = { a: ["vex", "codeatlas"], b: ["packing"], c: ["CodeAtlas"] };
    const list = (owner: string): string[] => lists[owner] ?? [];
    const repos = await ownedRepos(["a", "b"], list);
    expect(repos).toEqual([
      { owner: "a", name: "codeatlas" },
      { owner: "b", name: "packing" },
      { owner: "a", name: "vex" },
    ]);
    expect(ownerMap(repos).get("packing")).toBe("b");
    expect(cloneUrl({ owner: "metrograph-labs", name: "codeatlas" })).toBe("https://github.com/metrograph-labs/codeatlas.git");
    await expect(ownedRepos(["a", "b", "c"], list)).rejects.toThrow("More than one owner has a repository with the name codeatlas (a/codeatlas, c/CodeAtlas)");
  });

  it("gives the owner of each form of a GitHub remote, and nothing for another host", () => {
    expect(ownerOfRemote("https://github.com/metrograph-labs/codeatlas.git")).toBe("metrograph-labs");
    expect(ownerOfRemote("https://x-access-token:t@github.com/mark1russell7/vex")).toBe("mark1russell7");
    expect(ownerOfRemote("git@github.com:mark1russell7/vex.git\n")).toBe("mark1russell7");
    expect(ownerOfRemote("ssh://git@github.com/metrograph-labs/codeatlas/")).toBe("metrograph-labs");
    expect(ownerOfRemote("https://gitlab.com/mark1russell7/vex.git")).toBeUndefined();
    expect(ownerOfRemote("D:/git/vex")).toBeUndefined();
    expect(ownerOfRemote("https://github.com/-x/vex.git")).toBeUndefined();
  });
});

describe("packageOf", () => {
  it("gives the package of a bare specifier, and nothing for relative and built-in ones", () => {
    expect(["lodash/fp", "@a/b/c", "./x", "node:fs", "#internal"].map(packageOf)).toEqual(["lodash", "@a/b", undefined, undefined, undefined]);
  });
});

describe("buildAtlas", () => {
  const scans = [
    repo("alpha", { "src/stats.ts": MEAN, "src/other.ts": PRODUCT }),
    repo("beta", { "src/avg.ts": AVERAGE }),
    repo("gamma", { "src/mean.ts": MEAN }),
  ];

  it("finds the clone class across repositories, with its duplicated nodes", () => {
    const atlas = buildAtlas(scans, { minNodes: 10 });
    const cls = atlas.classes[0];
    expect(cls?.repos).toEqual(["alpha", "beta", "gamma"]);
    expect(cls?.members.map((m) => m.name)).toEqual(["mean", "average2", "mean"]);
    expect(cls?.duplicatedNodes).toBe((cls?.nodes ?? 0) * 2);
    expect(cls?.topics).toEqual(["statistics"]);
    expect(atlas.totals.crossRepoClasses).toBe(1);
    expect(atlas.sharedNames.map((n) => n.name)).toEqual(["mean"]);
  });

  it("lists the copies that have a home, outside the home and outside tests", () => {
    const median = "export function median(xs: number[]) { return xs[0] ?? 0; }";
    const atlas = buildAtlas([
      repo("alpha", { "src/a.ts": median, "src/a.test.ts": median }),
      repo("beta", { "src/b.ts": median, "src/c.ts": "export const quantile = (xs: number[]) => xs[0];" }),
      repo("rigor", { "packages/statistics/src/median.ts": median }),
    ]);
    expect(atlas.homed.map((row) => row.area)).toEqual(["statistics"]);
    expect(atlas.homed[0]?.home).toEqual(["@mark1russell7/rigor-statistics"]);
    expect(atlas.homed[0]?.repos).toEqual(["alpha", "beta"]);
    expect(atlas.homed[0]?.copies.map((copy) => `${copy.repo}/${copy.file}`)).toEqual(["alpha/src/a.ts", "beta/src/b.ts", "beta/src/c.ts"]);
    expect(homeOf("median", "Rigor")).toBeUndefined();
    expect(homeOf("record", "alpha")).toBeUndefined();
    expect(atlasMarkdown(atlas)).toContain("| Statistics | `@mark1russell7/rigor-statistics` | 3 | alpha (1), beta (2) | `median`, `quantile` |");
  });

  it("flags a clone class that has a home", () => {
    const body = "{ let s = 0; for (const x of xs) s += x * x; return s / (xs.length || 1) + xs.length * 2; }";
    const atlas = buildAtlas([repo("alpha", { "a.ts": `export function variance(xs: number[]) ${body}` }), repo("beta", { "b.ts": `export function spread(xs: number[]) ${body}` })], { minNodes: 5 });
    expect(atlas.classes[0]?.homes).toEqual(["statistics"]);
  });

  it("drops functions under the minimum size", () => {
    expect(buildAtlas(scans, { minNodes: 10_000 }).classes).toEqual([]);
  });

  it("drops a class whose each member is inside a cloned function", () => {
    const nested = `export function wrap(values: number[]) { const inner = (xs: number[]) => { let s = 0; for (const x of xs) s += x; return s * 2 + xs.length; }; return inner(values) + inner(values) * 3; }`;
    const atlas = buildAtlas([repo("a", { "a.ts": nested }), repo("b", { "b.ts": nested })], { minNodes: 5 });
    expect(atlas.classes.map((c) => c.members[0]?.name)).toEqual(["wrap"]);
  });

  it("gives one byte sequence for one input, in any order of the repositories", () => {
    const a = JSON.stringify(buildAtlas(scans, { minNodes: 10 }));
    const b = JSON.stringify(buildAtlas([...scans].reverse(), { minNodes: 10 }));
    expect(a).toBe(b);
  });

  it("writes Markdown with the totals and the cross-repository classes", () => {
    const md = atlasMarkdown(buildAtlas(scans, { minNodes: 10 }));
    expect(md).toContain("3 repositories");
    expect(md).toContain("`alpha/src/stats.ts:2` mean");
    expect(md).toContain("**statistics**");
  });
});

describe("words and topics", () => {
  it("splits camelCase, PascalCase acronyms, snake_case and paths", () => {
    expect(wordsOf("seededRNGFactory/latin_hypercube-x")).toEqual(["seeded", "rng", "factory", "latin", "hypercube", "x"]);
  });

  it("gives each topic of the words", () => {
    expect(topicsOf(["bootstrapInterval", "chaos/inject.ts"])).toEqual(["chaos-load", "statistics"]);
    expect(topicsOf(["meaning"])).toEqual([]);
  });
});

describe("parseBuildArgs", () => {
  it("reads the options and the repositories", () => {
    expect(parseBuildArgs(["--out", "a.json", "--min-nodes", "30", "--repos-dir", "r", "x=../x"], () => ["p", "q"])).toEqual({
      out: "a.json",
      markdown: undefined,
      minNodes: 30,
      repos: [
        { name: "p", path: "r/p".replace("/", process.platform === "win32" ? "\\" : "/") },
        { name: "q", path: "r/q".replace("/", process.platform === "win32" ? "\\" : "/") },
        { name: "x", path: "../x" },
      ],
    });
  });

  it("refuses a bad size, an unknown argument and no repositories", () => {
    expect(parseBuildArgs(["--min-nodes", "0", "a=b"])).toEqual({ error: "--min-nodes takes a whole number of 1 or more." });
    expect(parseBuildArgs(["--nope"])).toEqual({ error: "Unknown argument: --nope" });
    expect(parseBuildArgs([])).toHaveProperty("error");
  });
});

describe("takeOption", () => {
  it("takes an option with its value, and keeps the other arguments in their order", () => {
    expect(takeOption(["--out", "f.jsonl", "--files", "published", "a=b"], "--files", "a choice")).toEqual({ value: "published", rest: ["--out", "f.jsonl", "a=b"] });
    expect(takeOption(["a=b"], "--files", "a choice")).toEqual({ value: undefined, rest: ["a=b"] });
  });

  it("gives an error for an option with no value", () => {
    expect(takeOption(["a=b", "--cache"], "--cache", "a file")).toEqual({ error: "--cache takes a file." });
  });
});
