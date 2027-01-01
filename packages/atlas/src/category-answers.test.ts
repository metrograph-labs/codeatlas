import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { callerOf } from "@procedures/client";
import { afterAll, describe, expect, it } from "vitest";
import { ANSWERS_METRIC, sheetOf, withAnswers, type CategorySheet } from "./category-answers.ts";
import { categoryCheckCommand } from "./category-check-cli.ts";
import { CategoryCheckSchema, categoryFigures, type CategoryCheck, type GivenLabel } from "./category-check.ts";
import { queryOf } from "./query.ts";
import { Catalog } from "./store.ts";
import { atlasTools } from "./tools.ts";

const folder = mkdtempSync(join(tmpdir(), "atlas-answers-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const labelsFolder = new URL("../../../labels/", import.meta.url);
const file = new URL("purpose-check-1.json", labelsFolder);
const live = CategoryCheckSchema.parse(JSON.parse(readFileSync(file, "utf8")));
/** The check of the repository before the first label of a person, so that a later label does not change these tests. */
const check: CategoryCheck = { ...live, items: live.items.map((item) => ({ ...item, person: null })) };
const [first, second] = check.items;
if (first === undefined || second === undefined) throw new Error("The check is empty.");
/** A category of the check that is not `category`. */
const otherThan = (category: string | null): string => Object.keys(check.frame).find((name) => name !== category) ?? "";

describe("sheetOf", () => {
  it("has each function of the check of the repository, and no label of the agent", () => {
    const sheet = sheetOf(check);
    expect(sheet.items.map((item) => item.subject)).toEqual(check.items.map((item) => item.subject));
    expect(sheet.items.every((item) => item.category === null)).toBe(true);
    expect(new Set(sheet.items.flatMap((item) => Object.keys(item)))).toEqual(new Set(["subject", "repo", "commit", "path", "name", "line", "endLine", "category"]));
    expect(sheet.categories).toEqual(Object.keys(check.frame).sort());
  });

  it("is the same for other labels of the agent, and leaves out a function that a person settled", () => {
    const changed: CategoryCheck = { ...check, items: check.items.map((item) => ({ ...item, category: "other", by: "another" })) };
    expect(sheetOf(changed)).toEqual(sheetOf(check));
    expect(sheetOf(withAnswers(check, [{ subject: first.subject, category: "parse" }])).items.map((item) => item.subject)).toEqual(check.items.slice(1).map((item) => item.subject));
  });
});

describe("withAnswers", () => {
  it("fills the field person only, and the figures use it", () => {
    const given = readFileSync(new URL("subset-1.jsonl", labelsFolder), "utf8").trim().split("\n").map((line) => JSON.parse(line) as GivenLabel);
    const label = otherThan(given.find((one) => one.subject === first.subject)?.category ?? null);
    const filled = withAnswers(check, [{ subject: first.subject, category: label }, { subject: second.subject, category: null }]);
    expect(filled).toEqual({ ...check, items: [{ ...first, person: label }, ...check.items.slice(1)] });
    expect(categoryFigures(filled, given).byPerson).toBe(1);
  });

  it("refuses an unknown function, an unknown category and a second answer that differs", () => {
    expect(() => withAnswers(check, [{ subject: "gone", category: "parse" }])).toThrow("gone: the check does not have this function");
    expect(() => withAnswers(check, [{ subject: "gone", category: null }])).toThrow("gone: the check does not have this function");
    expect(() => withAnswers(check, [{ subject: first.subject, category: "prase" }])).toThrow("prase is not a category of the check");
    const filled = withAnswers(check, [{ subject: first.subject, category: "parse" }]);
    expect(withAnswers(filled, [{ subject: first.subject, category: "parse" }])).toEqual(filled);
    expect(() => withAnswers(filled, [{ subject: first.subject, category: "compute" }])).toThrow("a person gave it the category parse before");
    expect(() => withAnswers(check, [{ subject: first.subject, category: "parse" }, { subject: first.subject, category: "compute" }])).toThrow("The check refuses 1 of 2 answers");
  });
});

describe("atlas.categorySheet, atlas.categoryAnswers and the command", () => {
  it("gives the sheet and takes the answers, with a span for each and a count", async () => {
    const catalog = new Catalog(":memory:");
    const call = callerOf(atlasTools(queryOf(catalog.db)).module);
    const capture = captureTelemetry();
    capture.register();
    try {
      const sheet = (await call(["atlas", "categorySheet"], { check })) as CategorySheet;
      const answers = sheet.items.slice(0, 3).map((item, i) => ({ ...item, category: i < 2 ? "parse" : null }));
      const filled = (await call(["atlas", "categoryAnswers"], { check, answers })) as CategoryCheck;
      expect(filled.items.slice(0, 4).map((item) => item.person)).toEqual(["parse", "parse", null, null]);
      await expect(call(["atlas", "categoryAnswers"], { check, answers: [{ subject: "gone", category: "parse" }] })).rejects.toThrow();
      const spans = (await capture.spans()).filter((span) => span.name.startsWith("codeatlas.category"));
      expect(spans.map((span) => [span.name, span.attributes["codeatlas.category.by_person"], span.attributes["error.type"]])).toEqual([
        ["codeatlas.category.sheet", undefined, undefined],
        ["codeatlas.category.answers", 2, undefined],
        ["codeatlas.category.answers", undefined, "Error"],
      ]);
      const points = (await capture.metricPoints()).filter((point) => point.name === ANSWERS_METRIC);
      expect(points.map((point) => point.attributes["codeatlas.category.outcome"]).sort()).toEqual(["answered", "open"]);
    } finally {
      await capture.shutdown();
      catalog.close();
    }
  });

  it("writes the sheet and reads the answers from the command line, and keeps a sheet that is there", async () => {
    const [own, sheet, filled] = [join(folder, "check.json"), join(folder, "sheet.jsonl"), join(folder, "filled.json")];
    writeFileSync(own, JSON.stringify(check));
    expect(await categoryCheckCommand(["--check", own, "--sheet", sheet])).toBe(0);
    const text = readFileSync(sheet, "utf8");
    expect(text).not.toContain("agent");
    const lines = text.trim().split("\n").map((line) => JSON.parse(line) as { subject: string; category: string | null });
    expect(lines.length).toBe(146);
    expect(lines.every((line) => line.category === null)).toBe(true);
    writeFileSync(sheet, lines.map((line, i) => JSON.stringify(i === 0 ? { ...line, category: "parse" } : line)).join("\n"));
    expect(await categoryCheckCommand(["--check", own, "--sheet", sheet])).toBe(1);
    expect(await categoryCheckCommand(["--check", own, "--person", sheet, "--out", filled])).toBe(0);
    expect(CategoryCheckSchema.parse(JSON.parse(readFileSync(filled, "utf8"))).items[0]?.person).toBe("parse");
    // A different file stays, and the check itself takes the answers
    expect(await categoryCheckCommand(["--check", own, "--person", sheet, "--out", filled])).toBe(1);
    expect(await categoryCheckCommand(["--check", own, "--person", sheet, "--out", own])).toBe(0);
    expect(CategoryCheckSchema.parse(JSON.parse(readFileSync(own, "utf8"))).items[0]?.person).toBe("parse");
    expect(await categoryCheckCommand(["--check", own, "--person", sheet])).toBe(2);
    expect(await categoryCheckCommand(["--check", own, "--sheet", sheet, "--person", sheet, "--out", filled])).toBe(2);
  });
});
