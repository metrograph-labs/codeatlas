import { HOMES } from "@mark1russell7/conventions";
import * as fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { factsOfRepo } from "./blobs.ts";
import { manifestsOfRepo } from "./manifests.ts";
import { queryOf } from "./query.ts";
import { homeFacts, labelsOfLine, moveOf, packageCallsOf, TEST_SUPPORT, categoriesOf, categoryTable, OTHER_RATERS_NOTE, PERSON_NOTE, precisionOf, precisionOfRater, raterOfText, REFERENCE_NOTE, referenceMarkdown, referenceOf, type Rater } from "./reference.ts";
import type { SampleFile, SampleItem } from "./sample.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";

const item = (subject: string, repo = "app", path = "src/a.ts"): SampleItem => ({ subject, repo, commit: null, path, name: subject, line: 1, endLine: 3, nodes: 50, copies: 1 });
const sample: SampleFile = {
  version: "sample/1",
  seed: "test",
  rule: "test",
  tasks: [
    { task: "home", target: 0.9, expected: 0.97, n: 4, audit: 0 },
    { task: "purpose", target: 0.85, expected: 0.97, n: 2, audit: 0 },
  ],
  audit: 0,
  population: 4,
  size: 4,
  items: ["s1", "s2", "s3", "s4"].map((s) => item(s)),
};
const rater = (by: string, homes: readonly (string | undefined)[], purposes: readonly string[] = []): Rater => ({
  by,
  labels: [
    ...homes.flatMap((label, i) => (label === undefined ? [] : [{ subject: `s${i + 1}`, task: "home", label }])),
    ...purposes.map((label, i) => ({ subject: `s${i + 1}`, task: "purpose", label })),
  ],
});

describe("labelsOfLine and raterOfText", () => {
  it("reads a draft line and an answer line", () => {
    expect(labelsOfLine({ subject: "s1", area: "statistics", category: "compute", sentence: "x" })).toEqual([
      { subject: "s1", task: "home", label: "statistics" },
      { subject: "s1", task: "purpose", label: "compute" },
    ]);
    expect(raterOfText("c", '{"subject":"s2","home":"none"}\n\n').labels).toEqual([{ subject: "s2", task: "home", label: "none" }]);
  });
});

describe("referenceOf", () => {
  // s1: 3 of 3 agree. s2: 2 of 3. s3: 1-1-1, unknown. s4: two raters that differ and one with no label, unknown.
  const raters = [
    rater("a", ["statistics", "bench", "random", "cli"], ["compute", "parse"]),
    rater("b", ["statistics", "bench", "bench", "system-io"], ["compute", "file-io"]),
    rater("c", ["statistics", "random", "none", undefined], ["compute"]),
  ];

  it("takes the strict majority of the raters, and gives unknown with no majority", () => {
    const reference = referenceOf(sample, raters);
    expect(reference.note).toBe(REFERENCE_NOTE);
    expect(reference.labels.filter((l) => l.task === "home").map((l) => [l.label, l.by, l.votes, l.raters])).toEqual([
      ["statistics", "raters", 3, 3],
      ["bench", "raters", 2, 3],
      [null, "unknown", 1, 3],
      [null, "unknown", 1, 2],
    ]);
    // The purpose of s2: two raters that differ, and no third label
    expect(reference.tasks).toEqual([
      { task: "home", items: 4, person: 0, fact: 0, raters: 2, unknown: 2, factChecked: 0, factAgree: 0 },
      { task: "purpose", items: 2, person: 0, fact: 0, raters: 1, unknown: 1, factChecked: 0, factAgree: 0 },
    ]);
  });

  it("puts a fact before the raters, and counts the facts that the majority confirms", () => {
    const reference = referenceOf(sample, raters, [
      { subject: "s1", task: "home", label: "statistics", fact: "copy" },
      { subject: "s3", task: "home", label: "random", fact: "copy" },
    ]);
    expect(reference.labels.slice(0, 3).map((l) => [l.label, l.by])).toEqual([
      ["statistics", "fact"],
      ["bench", "raters"],
      ["random", "fact"],
    ]);
    expect(reference.tasks[0]).toMatchObject({ fact: 2, raters: 1, unknown: 1, factChecked: 1, factAgree: 1 });
  });
});

describe("precisionOf", () => {
  it("counts hits and misses against the reference, with no count for an unknown item, and a Wilson interval", () => {
    const reference = referenceOf(sample, [rater("a", ["statistics", "bench"]), rater("b", ["statistics", "bench"])], [{ subject: "s3", task: "home", label: "cli", fact: "copy" }]);
    const result = precisionOf(reference, rater("pilot", ["statistics", "random", "cli", "none"]));
    const home = result.tasks[0]!;
    expect(home).toMatchObject({ task: "home", note: REFERENCE_NOTE, hits: 2, misses: 1, unknown: 1, missing: 0, precision: 2 / 3 });
    expect(home.low).toBeGreaterThan(0);
    expect(home.high).toBeLessThan(1);
    expect(home.settled).toEqual({ person: 0, fact: 1 / 3, raters: 2 / 3 });
    // The reference has `bench` for s2, and the labeler does not find it
    expect(home.labels.map((l) => [l.label, l.hits, l.misses, l.missed])).toEqual([
      ["bench", 0, 0, 1],
      ["cli", 1, 0, 0],
      ["random", 0, 1, 0],
      ["statistics", 1, 0, 0],
    ]);
    expect(result.tasks[1]).toMatchObject({ task: "purpose", hits: 0, misses: 0, missing: 2, precision: null });
    const markdown = referenceMarkdown(reference, [result]);
    expect(markdown).toContain(`Each figure is ${REFERENCE_NOTE}, with the Wilson 95 % interval.`);
    expect(markdown).toContain("| home | 66.7% |");
    expect(markdown).toContain("| purpose | not known |");
    expect(markdown).toContain("| `bench` | no item | 0 of 1: 0.00 [");
  });

  it("puts a label of a person before a fact and before the raters", () => {
    const raters = [rater("a", ["statistics", "bench"]), rater("b", ["statistics", "bench"]), rater("c", ["statistics", "bench"])];
    const facts = [{ subject: "s1", task: "home", label: "statistics", fact: "copy" }];
    const reference = referenceOf(sample, raters, facts, rater("person", ["none"]));
    expect(reference.note).toBe(PERSON_NOTE);
    expect(reference.labels.slice(0, 2).map((l) => [l.label, l.by, l.votes])).toEqual([["none", "person", 0], ["bench", "raters", 3]]);
    // The fact and the majority still agree with each other
    expect(reference.tasks[0]).toMatchObject({ person: 1, fact: 0, raters: 1, factChecked: 1, factAgree: 1 });
    const home = precisionOf(reference, rater("pilot", ["statistics", "bench"])).tasks[0]!;
    expect([home.precision, home.settled, home.note]).toEqual([0.5, { person: 0.5, fact: 0, raters: 0.5 }, PERSON_NOTE]);
    expect(referenceMarkdown(reference, [])).toContain("A label of a person settles an item first. A fact of Layer 1 settles a label next.");
  });

  it("does not count the votes of a rater in the figure of that rater", () => {
    // Rater c is alone on s1. On s2, c makes the majority with a
    const raters = [rater("a", ["statistics", "bench"]), rater("b", ["statistics", "random"]), rater("c", ["none", "bench"])];
    expect(precisionOf(referenceOf(sample, raters), raters[2]!).tasks[0]).toMatchObject({ hits: 1, misses: 1, unknown: 0 });
    const alone = precisionOfRater(sample, raters, "c");
    expect(alone.tasks[0]).toMatchObject({ hits: 0, misses: 1, unknown: 1, note: OTHER_RATERS_NOTE });
    expect(() => precisionOfRater(sample, raters, "d")).toThrow("No rater has the name d");
  });
});

describe("categoriesOf", () => {
  const pair = fc.record({ given: fc.constantFrom("a", "b", "c", "none"), truth: fc.constantFrom("a", "b", "c", "none") });

  it("counts each item one time as given and one time as true", async () => {
    await fc.assert(
      fc.property(fc.array(pair, { maxLength: 40 }), (pairs) => {
        const rows = categoriesOf(pairs);
        const total = (of: (row: (typeof rows)[number]) => number): number => rows.reduce((sum, row) => sum + of(row), 0);
        expect(total((r) => r.hits + r.misses)).toBe(pairs.length);
        expect(total((r) => r.hits + r.missed)).toBe(pairs.length);
        for (const row of rows) {
          expect(row.low).toBeLessThanOrEqual(row.high);
          expect(row.recallLow).toBeLessThanOrEqual(row.recallHigh);
          expect([row.hits + row.misses, row.hits + row.missed]).toEqual([pairs.filter((p) => p.given === row.label).length, pairs.filter((p) => p.truth === row.label).length]);
        }
      }),
    );
  });

  it("gives the precision of a category as the recall of the exchanged labels", async () => {
    await fc.assert(
      fc.property(fc.array(pair, { maxLength: 40 }), (pairs) => {
        const other = new Map(categoriesOf(pairs.map((p) => ({ given: p.truth, truth: p.given }))).map((row) => [row.label, row]));
        for (const row of categoriesOf(pairs)) expect([row.low, row.high, row.misses]).toEqual([other.get(row.label)?.recallLow, other.get(row.label)?.recallHigh, other.get(row.label)?.missed]);
      }),
    );
  });

  it("writes no share for a category with no item", () => {
    expect(categoryTable("home", categoriesOf([{ given: "a", truth: "b" }])).slice(2).map((line) => line.replace(/\[.*?\]/g, "[]"))).toEqual(["| `a` | 0 of 1: 0.00 [] | no item |", "| `b` | no item | 0 of 1: 0.00 [] |"]);
  });
});

describe("moveOf", () => {
  it("gives a pull request, a gap list, a block by the dependency rules or no move", () => {
    const general = { repo: "ste-lint", app: false };
    expect(moveOf(general, "random")).toBe("pr");
    // The area of a planned home comes from the map, so the test still holds when that home ships.
    const planned = HOMES.find((home) => home.state === "planned" && !home.repo.endsWith(`/${general.repo}`));
    expect(planned, "the map of homes has a planned home").toBeDefined();
    expect(moveOf(general, planned?.area ?? "")).toBe("planned");
    expect(moveOf(general, "system-io")).toBe("blocked by the rule");
    expect(moveOf({ repo: "shop-app", app: true }, "system-io")).toBe("pr");
    expect(moveOf({ repo: "client", app: false }, "system-io")).toBe("none");
    expect(moveOf(general, "prose")).toBe("none");
    expect(moveOf(general, "none")).toBe("none");
    // A home package in another repository of the area is in its home
    expect(moveOf({ repo: "page-lifecycle-tracker", app: false, name: "page-lifecycle-tracker" }, "browser-monitoring")).toBe("none");
    expect(moveOf({ repo: "page-lifecycle-tracker", app: false }, "browser-monitoring")).toBe("pr");
  });
});

describe("moveOf and the rows of the map", () => {
  it("gives no move for a package of a home in a repository that is not the home repository", () => {
    // The fixtures: two home packages of browser-monitoring, each in its own repository, not in the home repository
    const row = HOMES.find((home) => home.area === "browser-monitoring")!;
    for (const [repo, name] of [["lag", "@mark1russell7/lag"], ["page-lifecycle-tracker", "page-lifecycle-tracker"]] as const) {
      expect(row.packages).toContain(name);
      expect(row.repo.endsWith(`/${repo}`)).toBe(false);
      expect(moveOf({ repo, app: false, name }, row.area)).toBe("none");
    }
  });

  it("gives no move for each package of each row of the map, from any repository", () => {
    for (const home of HOMES) {
      for (const name of home.packages) expect(moveOf({ repo: "another-repo", app: false, name }, home.area), `${home.area} ${name}`).toBe("none");
    }
  });
});

describe("moveOf and the verdicts of the owners", () => {
  // The fixtures: 6 moves of the first run that their owners judged wrong. The body of each calls a function of the
  // home for the general part. The rest of each function is local policy.
  const callsTheHome = [
    { repo: "client", name: "fitOf", area: "statistics", calls: ["@mark1russell7/rigor-statistics"] },
    { repo: "systems", name: "spreadOf", area: "statistics", calls: ["@mark1russell7/rigor-statistics"] },
    { repo: "systems", name: "baselineOf", area: "statistics", calls: ["@mark1russell7/rigor-statistics"] },
    { repo: "layout-contract", name: "spearman", area: "statistics", calls: ["@mark1russell7/rigor-statistics"] },
    { repo: "layout-contract", name: "bootstrap", area: "statistics", calls: ["@mark1russell7/rigor-statistics"] },
    { repo: "typeset", name: "fingerprint", area: "random", calls: ["@mark1russell7/rigor-generators"] },
  ] as const;
  // The fixtures: 6 functions of highways in a file that imports the home. The owner found that each is a full copy,
  // because its body calls no function of the home.
  const fullCopies = ["countOverlaps", "utf8", "inflate", "crossingPoint", "polylineLength", "regionBounds"];

  it("gives no pull request for code whose body calls the home", () => {
    for (const m of callsTheHome) {
      expect(moveOf({ repo: m.repo, app: false }, m.area), m.name).toBe("pr");
      expect(moveOf({ repo: m.repo, app: false, calls: [...m.calls, "node:fs"] }, m.area), m.name).toBe("uses the home");
    }
  });

  it("gives a pull request when the body calls only other packages", () => {
    for (const name of fullCopies) expect(moveOf({ repo: "highways", app: false, calls: [] }, "geometry"), name).toBe("pr");
    expect(moveOf({ repo: "lag", app: false, calls: ["node:fs", "@mark1russell7/conventions"] }, "statistics")).toBe("pr");
  });
});


describe("homeFacts", () => {
  it("finds the files of test support, and no other file", () => {
    const support = ["packages/lag/src/vitals/test-fakes.ts", "src/testing/git-repo.ts", "src/fakes/clock.ts", "src/mock.ts", "src/http.stub.mts"];
    const code = ["src/fake-news.ts", "src/stubborn.ts", "src/mockup/view.tsx", "src/vitals/fakes-of-time.ts"];
    expect(support.filter((p) => TEST_SUPPORT.test(p))).toEqual(support);
    expect(code.filter((p) => TEST_SUPPORT.test(p))).toEqual([]);
  });

  const repos = new GitRepos();
  afterAll(() => repos.removeAll());

  it("gives the area of a home package that exports a copy at another place", async () => {
    const catalog = new Catalog(":memory:");
    const body = "export function spread(values: number[]): number {\n  let low = values[0] ?? 0;\n  let high = low;\n  for (const v of values) {\n    if (v < low) low = v;\n    if (v > high) high = v;\n  }\n  return high - low;\n}\n";
    const put = (name: string, files: Readonly<Record<string, string>>): void => {
      const root = repos.with(files);
      const scan = factsOfRepo(name, root, catalog);
      const snapshot = catalog.putSnapshot(name, "c0", "2026-11-08T00:00:00Z", "test", scan.files, scan.counts);
      catalog.putManifests(snapshot, manifestsOfRepo(root));
    };
    put("rigor", { "packages/statistics/package.json": '{"name":"@mark1russell7/rigor-statistics"}', "packages/statistics/src/spread.ts": body });
    put("app", { "package.json": '{"name":"app"}', "src/a.ts": body.replace("spread", "range") });
    const q = queryOf(catalog.db);
    const subject = (await q.selectFrom("current_file as f").innerJoin("symbol as s", "s.blob", "f.blob").select("s.hash_renamed as h").where("f.repo", "=", "app").executeTakeFirstOrThrow()).h!;
    const facts = await homeFacts(q, [item(subject, "app", "src/a.ts")]);
    expect(facts).toEqual([{ subject, task: "home", label: "statistics", fact: "an exported copy in @mark1russell7/rigor-statistics (rigor/packages/statistics/src/spread.ts:1)", move: "pr" }]);
    // The copy in the home package itself is its own place, so the home function gets no fact from itself
    expect(await homeFacts(q, [item(subject, "rigor", "packages/statistics/src/spread.ts")])).toEqual([]);
    catalog.close();
  });

  it("gives the move uses the home when the body of the item calls the home, and not for an import alone", async () => {
    const catalog = new Catalog(":memory:");
    // The same shape at two places: the home has a local `sorted`, and the app imports `sorted` from the home
    const body = "export function spread(values: number[]): number {\n  const s = sorted(values);\n  let low = s[0] ?? 0;\n  let high = low;\n  for (const v of s) {\n    if (v > high) high = v;\n  }\n  return high - low;\n}\n";
    const local = "function sorted(values: number[]): number[] {\n  return [...values].sort((a, b) => a - b);\n}\n";
    const put = (name: string, files: Readonly<Record<string, string>>): void => {
      const root = repos.with(files);
      const scan = factsOfRepo(name, root, catalog);
      const snapshot = catalog.putSnapshot(name, "c0", "2026-11-08T00:00:00Z", "test", scan.files, scan.counts);
      catalog.putManifests(snapshot, manifestsOfRepo(root));
    };
    put("rigor", { "packages/statistics/package.json": '{"name":"@mark1russell7/rigor-statistics"}', "packages/statistics/src/spread.ts": local + body });
    put("app", {
      "package.json": '{"name":"app"}',
      "src/a.ts": `import { sorted } from "@mark1russell7/rigor-statistics";\n${body.replace("spread", "range")}`,
      "src/b.ts": `import { median } from "@mark1russell7/rigor-statistics";\nexport const m = median;\n${local}${body.replace("spread", "width")}`,
    });
    const q = queryOf(catalog.db);
    const subjectOf = async (name: string): Promise<string> =>
      (await q.selectFrom("current_file as f").innerJoin("symbol as s", "s.blob", "f.blob").select("s.hash_renamed as h").where("f.repo", "=", "app").where("s.name", "=", name).executeTakeFirstOrThrow()).h!;
    const range = await subjectOf("range");
    const width = await subjectOf("width");
    expect(range).toBe(width);
    expect(await packageCallsOf(q, [{ repo: "app", path: "src/a.ts", name: "range" }, { repo: "app", path: "src/b.ts", name: "width" }])).toEqual(
      new Map([["app/src/a.ts#range", ["@mark1russell7/rigor-statistics"]]]),
    );
    expect((await homeFacts(q, [{ ...item(range, "app", "src/a.ts"), name: "range" }])).map((f) => f.move)).toEqual(["uses the home"]);
    expect((await homeFacts(q, [{ ...item(width, "app", "src/b.ts"), name: "width" }])).map((f) => f.move)).toEqual(["pr"]);
    catalog.close();
  });

});
