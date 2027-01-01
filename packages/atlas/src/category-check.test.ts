import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { wilson } from "@mark1russell7/rigor-statistics";
import { callerOf } from "@procedures/client";
import { afterAll, describe, expect, it } from "vitest";
import { factsOfRepo } from "./blobs.ts";
import { categoryCheckCommand } from "./category-check-cli.ts";
import { CategoryCheckSchema, categoryCheckMarkdown, categoryFigures, CHECK_DURATION_METRIC, CHECK_ITEMS_METRIC, drawCheck, recallOf, type CategoryCheck, type GivenLabel } from "./category-check.ts";
import { queryOf } from "./query.ts";
import { categoriesOf } from "./reference.ts";
import { populationOf, type SampleItem } from "./sample.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { atlasTools } from "./tools.ts";

const labelsFolder = new URL("../../../labels/", import.meta.url);
const repos = new GitRepos();
const folder = mkdtempSync(join(tmpdir(), "atlas-category-"));
afterAll(() => {
  repos.removeAll();
  rmSync(folder, { recursive: true, force: true });
});

const functionOf = (subject: string): SampleItem => ({ subject, repo: "r", commit: "c", path: "a.ts", name: subject, line: 1, endLine: 9, nodes: 50, copies: 1 });
const labelsOf = (category: string, count: number): GivenLabel[] => Array.from({ length: count }, (_, i) => ({ subject: `${category}-${i}`, category }));
const given = [...labelsOf("compute", 200), ...labelsOf("parse", 30), ...labelsOf("other", 4)];
const population = given.map((label) => functionOf(label.subject));

/** The check `drawn` with the second label that `truthOf` gives to each item. */
const labeled = (drawn: CategoryCheck, truthOf: (subject: string) => string): CategoryCheck => ({ ...drawn, items: drawn.items.map((item) => ({ ...item, category: truthOf(item.subject), by: "agent" })) });
const ownCategory = (subject: string): string => subject.split("-")[0] ?? "";

describe("drawCheck", () => {
  it("takes the same number of each category, and all of a small one", () => {
    const drawn = drawCheck(population, given, "s", 12);
    expect(drawn.frame).toEqual({ compute: 200, other: 4, parse: 30 });
    expect(Object.fromEntries([...Map.groupBy(drawn.items, (item) => ownCategory(item.subject))].map(([name, items]) => [name, items.length]))).toEqual({ compute: 12, parse: 12, other: 4 });
  });

  it("gives the same draw for one seed, and a new category does not change the items of the others", () => {
    const drawn = drawCheck(population, given, "s", 12);
    expect(drawCheck([...population].reverse().reverse(), given, "s", 12)).toEqual(drawn);
    const more = labelsOf("validate", 20);
    const wider = drawCheck([...population, ...more.map((label) => functionOf(label.subject))], [...given, ...more], "s", 12);
    const subjects = (check: CategoryCheck): string[] => check.items.map((item) => item.subject).filter((subject) => !subject.startsWith("validate")).sort();
    expect(subjects(wider)).toEqual(subjects(drawn));
  });

  it("shows no label of the labeler, and mixes the categories", () => {
    const drawn = drawCheck(population, given, "s", 12);
    expect(new Set(drawn.items.flatMap((item) => Object.keys(item)))).toEqual(new Set(["subject", "repo", "commit", "path", "name", "line", "endLine", "category", "by", "person"]));
    expect(drawn.items.every((item) => item.category === null && item.by === null && item.person === null)).toBe(true);
    const order = drawn.items.map((item) => ownCategory(item.subject));
    expect(order.filter((name, i) => i > 0 && name !== order[i - 1]).length).toBeGreaterThan(5);
  });
});

describe("categoryFigures", () => {
  it("gives the recall with the weight of each category", () => {
    // 3 of the 12 checked functions of the large category are parse. Each one stands for 200 / 12 functions
    let moved = 0;
    const check = labeled(drawCheck(population, given, "s", 12), (subject) => (subject.startsWith("compute") && moved++ < 3 ? "parse" : ownCategory(subject)));
    const parse = categoryFigures(check, given, 0.85).categories.find((figure) => figure.category === "parse");
    expect(parse).toMatchObject({ frame: 30, checked: 12, right: 12, precision: { value: 1 } });
    expect(parse?.recall.value).toBeCloseTo(30 / (30 + 200 * 0.25), 10);
    // The same pairs with no weight say that the labeler finds much more
    const pairs = check.items.map((item) => ({ given: ownCategory(item.subject), truth: item.category ?? "" }));
    const plain = categoriesOf(pairs).find((row) => row.label === "parse");
    expect((plain?.hits ?? 0) / ((plain?.hits ?? 0) + (plain?.missed ?? 0))).toBeCloseTo(0.8, 10);
  });

  it("holds the true recall in 95 % of the samples on average, and in 88 % at the worst miss rate", () => {
    const chance = (k: number, p: number): number => {
      let ways = 1;
      for (let i = 0; i < k; i++) ways = (ways * (12 - i)) / (i + 1);
      return ways * p ** k * (1 - p) ** (12 - k);
    };
    const hits = 0.92;
    const covers = Array.from({ length: 100 }, (_, i) => {
      const miss = (i + 1) / 200;
      const truth = (20 * hits) / (20 * hits + 280 * miss);
      let covered = 0;
      for (let h = 0; h <= 12; h++)
        for (let m = 0; m <= 12; m++) {
          const { low, high } = recallOf({ weight: 20, hits: h, n: 12 }, [{ weight: 280, hits: m, n: 12 }]);
          if (low - 1e-9 <= truth && truth <= high + 1e-9) covered += chance(h, hits) * chance(m, miss);
        }
      return covered;
    });
    expect(covers.reduce((sum, cover) => sum + cover, 0) / covers.length).toBeGreaterThan(0.945);
    expect(Math.min(...covers)).toBeGreaterThan(0.88);
  });

  it("keeps the doubt of a large category in which the sample has no miss", () => {
    expect(recallOf({ weight: 20, hits: 12, n: 12 }, [{ weight: 280, hits: 0, n: 12 }]).low).toBeLessThan(0.3);
  });

  it("gives an interval that holds its own point and stays from 0 to 1", () => {
    for (let hits = 0; hits <= 12; hits++)
      for (let misses = 0; misses <= 12; misses++) {
        const { value, low, high } = recallOf({ weight: 30, hits, n: 12 }, [{ weight: 200, hits: misses, n: 12 }]);
        expect(low).toBeGreaterThanOrEqual(0);
        expect(high).toBeLessThanOrEqual(1);
        if (value === null) expect([low, high]).toEqual([0, 1]);
        else expect(low <= value + 1e-9 && value <= high + 1e-9).toBe(true);
      }
  });

  it("gives no read for a category with few items, and a state for each other one", () => {
    const drawn = drawCheck(population, given, "s", 40);
    const states = (check: CategoryCheck, target: number) => Object.fromEntries(categoryFigures(check, given, target).categories.map((figure) => [figure.category, figure.state]));
    expect(states(labeled(drawn, ownCategory), 0.85)).toEqual({ compute: "pass", other: "no-read", parse: "pass" });
    expect(states(labeled(drawn, ownCategory), 0.95)).toEqual({ compute: "open", other: "no-read", parse: "open" });
    expect(states(labeled(drawn, (subject) => (subject.startsWith("compute") ? "parse" : ownCategory(subject))), 0.85)).toMatchObject({ compute: "fail" });
    const other = categoryFigures(labeled(drawn, ownCategory), given).categories.find((figure) => figure.category === "other");
    expect([other?.precision.value, other?.recall.value]).toEqual([null, null]);
  });

  it("counts the items with no label", () => {
    const drawn = labeled(drawCheck(population, given, "s", 12), ownCategory);
    const check = { ...drawn, items: drawn.items.map((item, i) => (i === 0 ? { ...item, category: null, by: null } : item)) };
    expect(categoryFigures(check, given)).toMatchObject({ byPerson: 0, open: 1, checked: 27 });
  });

  it("counts only the labels of a person from the first one, and gives no read for a category with few of them", () => {
    const drawn = labeled(drawCheck(population, given, "s", 12), ownCategory);
    const withPerson = (settles: (category: string, before: number) => boolean): CategoryCheck => {
      const counts = new Map<string, number>();
      return {
        ...drawn,
        items: drawn.items.map((item) => {
          const category = ownCategory(item.subject);
          const before = counts.get(category) ?? 0;
          counts.set(category, before + 1);
          return settles(category, before) ? { ...item, person: category } : item;
        }),
      };
    };
    const few = categoryFigures(withPerson((category, before) => category === "compute" && before < 2), given);
    expect(few).toMatchObject({ byPerson: 2, checked: 2, open: 26, right: { value: null } });
    expect(few.categories.find((figure) => figure.category === "compute")).toMatchObject({ checked: 2, state: "no-read", precision: { value: null }, recall: { value: null } });
    // 12 labels of compute give its precision. The other categories have none, and they can hide misses of its recall
    const one = categoryFigures(withPerson((category) => category === "compute"), given);
    expect(one.categories.find((figure) => figure.category === "compute")).toMatchObject({ checked: 12, precision: { value: 1 }, recall: { value: null, low: 0, high: 1 } });
    expect(one.right.value).toBeNull();
    const all = categoryFigures(withPerson(() => true), given);
    expect(all).toMatchObject({ byPerson: 28, checked: 28, open: 0, right: { value: 1 } });
    expect(categoryCheckMarkdown(all)).toContain("A person gave each label that counts.");
  });

  it("refuses the labels of a different draw", () => {
    expect(() => categoryFigures(labeled(drawCheck(population, given, "s", 12), ownCategory), given.slice(0, 5))).toThrow("The check needs the labels of its draw");
    // The labels name each function, but one has a category that the draw does not have
    const drawn = labeled(drawCheck(population, given, "s", 12), ownCategory);
    const changed = given.map((label) => (label.subject === drawn.items[0]?.subject ? { ...label, category: "network-io" } : label));
    expect(() => categoryFigures(drawn, changed)).toThrow("The check needs the labels of its draw");
  });
});

describe("the check of the repository", () => {
  const check = CategoryCheckSchema.parse(JSON.parse(readFileSync(new URL("purpose-check-1.json", labelsFolder), "utf8")));
  const subset = readFileSync(new URL("subset-1.jsonl", labelsFolder), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as GivenLabel);

  it("marks each label as made by an agent, and each category is one of the label set", () => {
    const known = new Set(subset.map((label) => label.category));
    expect(check.items.length).toBe(146);
    for (const item of check.items) {
      expect(item.by).toBe("agent");
      expect(known.has(item.category ?? "")).toBe(true);
    }
  });

  it("has the figures that the documents give", () => {
    const result = categoryFigures(check, subset);
    const right = result.categories.reduce((sum, figure) => sum + figure.right, 0);
    expect({ frame: result.frame, checked: result.checked, byPerson: result.byPerson, right }).toEqual({ frame: 711, checked: 146, byPerson: 0, right: 122 });
    expect(result.right.value).toBeCloseTo(0.84, 2);
    expect(result.categories.filter((figure) => figure.state === "no-read").map((figure) => figure.category)).toEqual(["config-build", "network-io", "other"]);
    const compute = result.categories.find((figure) => figure.category === "compute");
    expect(compute?.precision.low).toBe(wilson(9, 12).low);
  });
});

describe("atlas.categorySample, atlas.categoryCheck and the command", () => {
  const body = (seed: number): string => `export function f${seed}(values: number[]): number {\n  let total = ${seed};\n  for (const v of values) if (v > ${seed}) total += v * ${seed};\n${`  total = Math.max(total, values.length);\n`.repeat(seed + 3)}  return total;\n}\n`;
  const root = repos.with({ "src/a.ts": Array.from({ length: 6 }, (_, i) => body(i)).join("") });
  const file = join(folder, "catalog.sqlite");
  const catalog = new Catalog(file);
  afterAll(() => catalog.close());
  const facts = factsOfRepo("r", root, catalog);
  catalog.putSnapshot("r", "c1", "2026-12-24T00:00:00Z", "test", facts.files, facts.counts);
  const call = callerOf(atlasTools(queryOf(catalog.db)).module);

  it("draws from the catalog and measures the check, with a span, counts, a duration and a log record", async () => {
    const labels = (await populationOf(queryOf(catalog.db))).map((item, i) => ({ subject: item.subject, category: i % 2 === 0 ? "compute" : "parse" }));
    expect(labels.length).toBe(6);
    const capture = captureTelemetry();
    capture.register();
    try {
      const drawn = (await call(["atlas", "categorySample"], { labels: [...labels, { subject: "gone", category: "parse" }], seed: "s", size: 2 })) as CategoryCheck;
      expect(drawn).toMatchObject({ frame: { compute: 3, parse: 3 }, size: 2 });
      const second = { ...drawn, items: drawn.items.map((item) => ({ ...item, category: "compute", by: "agent" })) };
      expect(await call(["atlas", "categoryCheck"], { check: second, labels })).toMatchObject({ frame: 6, checked: 4, target: 0.85, byPerson: 0 });
      await expect(call(["atlas", "categoryCheck"], { check: second, labels: labels.slice(0, 1) })).rejects.toThrow();
      const spans = (await capture.spans()).filter((span) => span.name.startsWith("codeatlas.category"));
      expect(spans.map((span) => [span.name, span.attributes["codeatlas.category.items"], span.attributes["error.type"]])).toEqual([
        ["codeatlas.category.sample", 4, undefined],
        ["codeatlas.category.check", 4, undefined],
        ["codeatlas.category.check", undefined, "Error"],
      ]);
      const points = await capture.metricPoints();
      const outcomes = points.filter((point) => point.name === CHECK_ITEMS_METRIC).map((point) => [point.attributes["codeatlas.category"], point.attributes["codeatlas.category.outcome"]]);
      expect(outcomes).toEqual([["compute", "right"], ["parse", "wrong"]]);
      expect(points.some((point) => point.name === CHECK_DURATION_METRIC)).toBe(true);
      const logs = await capture.logRecords();
      expect(logs.some((log) => log.attributes["codeatlas.category.not_held"] === 1)).toBe(true);
      expect(logs.some((log) => log.attributes["codeatlas.category.no_read"] === 2)).toBe(true);
    } finally {
      await capture.shutdown();
    }
  });

  it("draws and measures from the command line, and does not write over a check", async () => {
    const labels = join(folder, "labels.jsonl");
    const rows = (await populationOf(queryOf(catalog.db))).map((item) => ({ subject: item.subject, category: "compute" }));
    writeFileSync(labels, rows.map((row) => JSON.stringify(row)).join("\n"));
    const [out, result, markdown] = [join(folder, "check.json"), join(folder, "result.json"), join(folder, "result.md")];
    expect(await categoryCheckCommand(["--labels", labels, "--db", file, "--out", out, "--size", "4"])).toBe(0);
    const drawn = CategoryCheckSchema.parse(JSON.parse(readFileSync(out, "utf8")));
    expect(drawn.items.length).toBe(4);
    writeFileSync(out, JSON.stringify(labeled(drawn, () => "compute")));
    expect(await categoryCheckCommand(["--labels", labels, "--db", file, "--out", out])).toBe(1);
    expect(CategoryCheckSchema.parse(JSON.parse(readFileSync(out, "utf8"))).items[0]?.by).toBe("agent");
    expect(await categoryCheckCommand(["--labels", labels, "--check", out, "--out", result, "--markdown", markdown])).toBe(0);
    expect(JSON.parse(readFileSync(result, "utf8"))).toMatchObject({ checked: 4 });
    expect(readFileSync(markdown, "utf8")).toContain("No person checked a label, so each figure is provisional.");
    expect(await categoryCheckCommand(["--labels", labels, "--db", file])).toBe(2);
    expect(await categoryCheckCommand(["--labels", join(folder, "none.jsonl"), "--check", out])).toBe(1);
    expect(existsSync(join(folder, "none.jsonl"))).toBe(false);
  });
});
