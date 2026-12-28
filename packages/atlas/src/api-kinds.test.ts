import { callerOf } from "@procedures/client";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { afterAll, describe, expect, it } from "vitest";
import { API_DURATION_METRIC, API_NAMES_METRIC, apiDeclarations, apiKindOf, apiKinds, apiKindsMarkdown, ghFiles, kindsOfReport, matchOfReport, shareOf, WRAPS_REPO, wrapOf, type ApiFiles, type ApiHome } from "./api-kinds.ts";
import { GhError, ghFault, type GhCall } from "./gh.ts";
import { queryOf } from "./query.ts";
import { Catalog } from "./store.ts";
import { atlasTools } from "./tools.ts";

/** The API report of a package with an entry `.` and an entry `./extra`. The function `mean` is in the two entries. */
const report = (name: string): string => `# The public API of ${name}
#
# The names of each entry of the exports field, and the declaration of each name, without comments
# and private members. The command \`api-report check\` compares this file with the built .d.ts files.
# To accept a change of the API, start the build, then \`api-report update\`, and review the diff.

## . (build/index.d.ts): names

LIMIT: build/index.d.ts#LIMIT
Stack: build/index.d.ts#Stack
type Options: build/index.d.ts#Options
type Path: @other/read#Path (external)
max: build/index.d.ts#max
mean: build/index.d.ts#mean

## ./extra (build/extra.d.ts): names

mean: build/index.d.ts#mean
walk: build/extra.d.ts#walk

## Declarations

### build/extra.d.ts#walk
export declare function walk(visit: (n: number) => void): void;

### build/index.d.ts#LIMIT
export declare const LIMIT: number;

### build/index.d.ts#Options
interface Options {
  readonly a: number;
}

### build/index.d.ts#Stack
export declare class Stack {
  push(n: number): void;
}

### build/index.d.ts#max
export declare const max: (values: readonly number[]) => number;

### build/index.d.ts#mean
export declare function mean(values: readonly number[]): number;
export declare function mean(values: readonly number[], weights: readonly number[]): number;
`;

const wrap = (name: string, entry: string, reached: string[], exempt: string[] = []): string =>
  `// The manifest of ${name}. Do not edit it.\nimport type { ExportsManifest } from "@procedures/compiler";\n\nexport const manifest: ExportsManifest = ${JSON.stringify(
    { format: "procedures-exports/1", package: name, version: "1.0.0", entry, namespace: ["x"], $defs: {}, procedures: reached.map((n) => ({ name: n, path: ["x", n] })), exempt: exempt.map((n) => ({ name: n, reason: "function-parameter" })) },
    null,
    2,
  )};\n`;

const HOMES: ApiHome[] = [
  { area: "math", title: "Math", repo: "o/math", packages: ["@s/math", "@s/moved"] },
  { area: "io", title: "Input", repo: "o/io", packages: ["@s/io", "@procedures/io"] },
  { area: "later", title: "Later", repo: "o/later", packages: [] },
];

function filesOf(repos: Record<string, Record<string, string>>): ApiFiles & { readonly reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async paths(repo) {
      reads.push(repo);
      const files = repos[repo];
      if (files === undefined) throw new GhError("gh api", "gh: Not Found (HTTP 404)", ghFault("gh: Not Found (HTTP 404)"));
      return Object.keys(files);
    },
    async read(repo, path) {
      const text = repos[repo]?.[path];
      if (text === undefined || text === "fault") throw new Error("HTTP 502\nmore");
      return text;
    },
  };
}

const WRAPS = { "packages/math/src/manifest.ts": wrap("@s/math", ".", ["mean"], ["max"]), "packages/app/src/manifest.ts": "// The app manifest\nexport const manifest = defineApp({});\n", "packages/math/src/index.ts": "" };

describe("the kinds of an API report", () => {
  it("counts a declaration one time, a variable of a function type as a function, and no name of a different package", () => {
    const wraps = [wrapOf(wrap("@s/math", ".", ["mean", "LIMIT"], ["max"]))!, wrapOf(wrap("@s/other", ".", ["Stack"]))!];
    expect(kindsOfReport(report("@s/math"), "@s/math", wraps)).toEqual({
      entries: 2,
      wrapped: true,
      unmatched: [],
      kinds: {
        function: { names: 3, reached: 1, exempt: 1 },
        class: { names: 1, reached: 0, exempt: 0 },
        variable: { names: 1, reached: 1, exempt: 0 },
        interface: { names: 1, reached: 0, exempt: 0 },
      },
    });
  });

  it("matches a wrap only against its own entry", () => {
    const reachedOf = (entry: string, name: string): number | undefined => kindsOfReport(report("@s/math"), "@s/math", [wrapOf(wrap("@s/math", entry, [name]))!]).kinds.function?.reached;
    expect([reachedOf("./extra", "walk"), reachedOf(".", "walk"), reachedOf("./extra", "mean"), reachedOf("./extra", "max")]).toEqual([1, 0, 1, 0]);
  });

  it("gives the first kind of a declaration with two kinds", () => {
    expect(apiKindOf("export declare const Color: { readonly red: 1 };\nexport type Color = 1;")).toBe("variable");
    expect(apiKindOf(undefined)).toBe("other");
  });

  it("reads only a generated manifest", () => {
    expect(wrapOf(WRAPS["packages/app/src/manifest.ts"])).toBeUndefined();
    expect(wrapOf('export const manifest = { "format": "procedures-exports/2" };')).toBeUndefined();
  });
});

describe("the match of each declaration", () => {
  const files = (more: Record<string, Record<string, string>> = {}): ReturnType<typeof filesOf> => filesOf({ [WRAPS_REPO]: WRAPS, "o/math": { "test/api/public-api.txt": report("@s/math") }, ...more });

  it("names the procedure or the reason of each declaration, in the order of the report", async () => {
    const read = await apiDeclarations(files(), "@s/math", HOMES);
    expect(read).toMatchObject({ package: "@s/math", repo: "o/math", path: "test/api/public-api.txt", entries: 2, wrapped: true, unmatched: [] });
    expect(read?.declarations.map((row) => [row.name, row.entry, row.kind, row.procedure, row.leftOut])).toEqual([
      ["LIMIT", ".", "variable", null, null],
      ["Stack", ".", "class", null, null],
      ["Options", ".", "interface", null, null],
      ["max", ".", "function", null, "function-parameter"],
      ["mean", ".", "function", "x.mean", null],
      ["walk", "./extra", "function", null, null],
    ]);
  });

  it("names each export of a wrap that the report does not have, at its entry", () => {
    const match = matchOfReport(report("@s/math"), "@s/math", [wrapOf(wrap("@s/math", ".", ["mean", "walk", "gone"]))!, wrapOf(wrap("@s/math", "./extra", ["walk"]))!]);
    expect(match.unmatched).toEqual([".#gone", ".#walk"]);
    expect(match.declarations.find((row) => row.name === "walk")?.procedure).toBe("x.walk");
  });

  it("gives null with no report, and an error for a repository that did not read or a package of no home", async () => {
    expect(await apiDeclarations(files({ "o/io": {}, "o/math": {}, "o/moved": {} }), "@s/moved", HOMES)).toBeNull();
    await expect(apiDeclarations(files(), "@s/io", HOMES)).rejects.toThrow("o/io did not read");
    await expect(apiDeclarations(files(), "@s/none", HOMES)).rejects.toThrow("@s/none is not a package of a home");
    await expect(apiDeclarations(files(), "@procedures/io", HOMES)).rejects.toThrow("@procedures/io is not a package of a home");
  });

  it("counts the declarations by kind and match in one span, and warns about the reads that failed", async () => {
    const capture = captureTelemetry();
    capture.register();
    try {
      await apiKinds(files({ "o/moved": {} }), "x", HOMES);
      await expect(apiKinds(filesOf({ [WRAPS_REPO]: {} }), "x", HOMES)).rejects.toThrow();
      const spans = (await capture.spans()).filter((span) => span.name === "codeatlas.api.read");
      expect(spans.map((span) => span.attributes["error.type"])).toEqual([undefined, "Error"]);
      expect(spans[0]?.attributes).toMatchObject({ "codeatlas.api.packages": 1, "codeatlas.api.names": 6, "codeatlas.api.unread": 1, "codeatlas.api.unmatched": 0 });
      const points = await capture.metricPoints();
      const matches = points.filter((point) => point.name === API_NAMES_METRIC).map((point) => `${String(point.attributes["codeatlas.api.kind"])} ${String(point.attributes["codeatlas.api.match"])}`);
      expect(matches.sort()).toEqual(["class open", "function left-out", "function open", "function reached", "interface open", "variable open"]);
      expect(points.some((point) => point.name === API_DURATION_METRIC)).toBe(true);
      expect((await capture.logRecords()).some((log) => log.attributes["codeatlas.api.unread"] === 1)).toBe(true);
    } finally {
      await capture.shutdown();
    }
  });
});

describe("atlas.apiKinds and atlas.apiNames", () => {
  const catalog = new Catalog(":memory:");
  afterAll(() => catalog.close());
  const name = "@mark1russell7/packing";
  const repo = "mark1russell7/packing";
  const answers: Record<string, string> = {
    [`repos/${WRAPS_REPO}/git/trees/HEAD?recursive=1`]: '{"truncated":false,"paths":["packages/math/src/manifest.ts"]}',
    [`repos/${WRAPS_REPO}/contents/packages/math/src/manifest.ts`]: wrap(name, ".", ["mean"], ["max"]),
    [`repos/${repo}/git/trees/HEAD?recursive=1`]: '{"truncated":false,"paths":["test/api/public-api.txt"]}',
    [`repos/${repo}/contents/test/api/public-api.txt`]: report(name),
  };
  const github: GhCall = async (args) => answers[args.find((arg) => arg.startsWith("repos/")) ?? ""] ?? Promise.reject(new GhError("gh api", "gh: Not Found (HTTP 404)", ghFault("gh: Not Found (HTTP 404)")));
  const call = callerOf(atlasTools(queryOf(catalog.db), { github }).module);

  it("gives the counts of the homes", async () => {
    const result = await call(["atlas", "apiKinds"], {});
    expect(result).toMatchObject({ totals: { function: { names: 3, reached: 1, exempt: 1 } }, packages: [{ package: name, wrapped: true }] });
  });

  it("gives the declarations of one package by kind and match, up to the limit", async () => {
    const names = async (input: object): Promise<unknown> => call(["atlas", "apiNames"], { package: name, ...input });
    expect(await names({ kind: "function", match: "open" })).toEqual({ package: name, report: `${repo}/test/api/public-api.txt`, wrapped: true, names: [{ name: "walk", entry: "./extra", kind: "function", procedure: null, leftOut: null }], more: 0, unmatched: [] });
    expect(await names({ match: "left-out" })).toMatchObject({ names: [{ name: "max", leftOut: "function-parameter" }] });
    expect(await names({ limit: 2 })).toMatchObject({ names: [{ name: "LIMIT" }, { name: "Stack" }], more: 4 });
  });
});

describe("apiKinds", () => {
  it("sums each area, and finds a package in the repository with its name", async () => {
    const files = filesOf({
      [WRAPS_REPO]: WRAPS,
      "o/math": { "packages/math/test/api/public-api.txt": report("@s/math"), "packages/tool/test/api/public-api.txt": report("@s/tool") },
      "o/moved": { "test/api/public-api.txt": report("@s/moved") },
      "o/io": { "README.md": "" },
    });
    const result = await apiKinds(files, "2026-12-22T00:00:00Z", HOMES);
    expect(files.reads).toEqual([WRAPS_REPO, "o/io", "o/math", "o/moved"]);
    expect(result.packages.map((row) => [row.package, row.area, row.repo, row.wrapped])).toEqual([
      ["@s/math", "math", "o/math", true],
      ["@s/moved", "math", "o/moved", false],
    ]);
    expect([result.homes, result.noReport, result.noRead]).toEqual([3, ["@s/io"], []]);
    expect(result.areas).toEqual([{ area: "math", title: "Math", packages: 2, kinds: result.totals }]);
    expect(result.totals.function).toEqual({ names: 6, reached: 1, exempt: 1 });
    expect(shareOf(result.totals.function)).toBeCloseTo(1 / 6);
    expect(shareOf(undefined)).toBeNull();
    const markdown = apiKindsMarkdown(result);
    expect(markdown).toContain("Home packages with an API report: **2** of 3. Packages with a generated wrap: 1.");
    expect(markdown).toContain("| function | 6 | 1 | 16.7% | 1 |");
    expect(markdown).toContain("| Math | 2 | 6 | 1 | 16.7% |");
    expect(markdown).toContain("With no API report: `@s/io`.");
  });

  it("names a read that failed, and does not tell that its package has no report", async () => {
    const files = filesOf({ [WRAPS_REPO]: WRAPS, "o/math": { "packages/math/test/api/public-api.txt": report("@s/math"), "packages/b/test/api/public-api.txt": "fault" }, "o/moved": {} });
    const result = await apiKinds(files, "x", HOMES);
    expect(result.noRead).toEqual([
      { repo: "o/io", path: null, reason: "gh api failed: gh: Not Found (HTTP 404)" },
      { repo: "o/math", path: "packages/b/test/api/public-api.txt", reason: "HTTP 502" },
    ]);
    expect(result.noReport).toEqual([]);
    expect(apiKindsMarkdown(result)).toContain("- `o/math` `packages/b/test/api/public-api.txt`: HTTP 502");
  });

  it("does not guess a repository for a package when the repository of its home did not read", async () => {
    const files = filesOf({ [WRAPS_REPO]: WRAPS, "o/io": { "test/api/public-api.txt": report("@s/io") } });
    const result = await apiKinds(files, "x", [{ area: "io", title: "Input", repo: "o/lost", packages: ["@s/io"] }]);
    expect(files.reads).toEqual([WRAPS_REPO, "o/lost"]);
    expect([result.packages, result.noReport, result.noRead.map((row) => row.repo)]).toEqual([[], [], ["o/lost"]]);
  });

  it("fails with no wrap, because a share against no wrap is false", async () => {
    await expect(apiKinds(filesOf({ [WRAPS_REPO]: {} }), "x", HOMES)).rejects.toThrow("No manifest of a wrap read");
  });

  it("reads the files through the GitHub API", async () => {
    const calls: string[][] = [];
    const answers = ['{"truncated":false,"paths":["a.txt"]}', "text", '{"truncated":true,"paths":[]}'];
    const gh: GhCall = async (args) => {
      calls.push([...args]);
      return answers.shift() ?? "";
    };
    const files = ghFiles(gh);
    expect(await files.paths("o/r")).toEqual(["a.txt"]);
    expect(await files.read("o/r", "a b/c.txt")).toBe("text");
    await expect(files.paths("o/r")).rejects.toThrow("The tree of o/r is too long");
    expect(calls.map((args) => args.find((arg) => arg.startsWith("repos/")))).toEqual(["repos/o/r/git/trees/HEAD?recursive=1", "repos/o/r/contents/a%20b/c.txt", "repos/o/r/git/trees/HEAD?recursive=1"]);
  });
});
