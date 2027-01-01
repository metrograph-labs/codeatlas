/** The command `category-check` (CA12 of `docs/ROADMAP.md`): the face of the procedures `atlas.categorySample`, `atlas.categorySheet`, `atlas.categoryAnswers` and `atlas.categoryCheck`. */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import * as z from "zod";
import { categoryAnswers, categorySheet, CheckAnswerSchema } from "./category-answers.ts";
import { categoryCheck, categoryCheckMarkdown, categorySample, CategoryCheckSchema, CHECK_PLAN, GivenLabelSchema, type CategoryCheck, type GivenLabel } from "./category-check.ts";
import { notes, printer } from "./print.ts";
import { queryOf } from "./query.ts";
import { Catalog } from "./store.ts";

const USAGE = `Usage: codeatlas category-check --labels <labels.jsonl> --db <catalog.sqlite> --out <check.json> [--seed ${CHECK_PLAN.seed}] [--size ${CHECK_PLAN.size}]
       codeatlas category-check --check <check.json> --sheet <sheet.jsonl>
       codeatlas category-check --check <check.json> --person <sheet.jsonl> --out <check.json>
       codeatlas category-check --labels <labels.jsonl> --check <check.json> [--out result.json] [--markdown result.md]
       --field area reads the home of each label in place of its category`;

const checkAt = (path: string): CategoryCheck => CategoryCheckSchema.parse(JSON.parse(readFileSync(path, "utf8")));

/** This function gives the value of each line of a file with one JSON value for each line. */
const linesOf = (path: string): unknown[] => readFileSync(path, "utf8").split("\n").filter((line) => line.trim() !== "").map((line): unknown => JSON.parse(line));

/** This function gives the labels of a file. With the field `area`, the home of the function is its category, so the check gives the figures of each home. */
function givenOf(path: string, field: string): GivenLabel[] {
  const rows = z.array(z.looseObject({})).parse(linesOf(path));
  return z.array(GivenLabelSchema).parse(field === "category" ? rows : rows.map((row) => ({ subject: row["subject"], category: row[field] })));
}

/** This function writes the blind sheet of the check `path`. It does not write over a file, because a sheet can hold answers. */
async function writeSheet(path: string, out: string): Promise<void> {
  const { categories, items } = await categorySheet(checkAt(path));
  writeFileSync(out, items.map((item) => `${JSON.stringify(item)}\n`).join(""), { flag: "wx" });
  notes.line(`category-check: ${items.length} functions for a person. Put one of these in the field category: ${categories.join(", ")}`);
}

/** This function puts the filled sheet `answers` into the check `path`. Only the check itself can be replaced. */
async function takeAnswers(path: string, answers: string, out: string): Promise<void> {
  const filled = await categoryAnswers(checkAt(path), z.array(CheckAnswerSchema).parse(linesOf(answers)));
  writeFileSync(out, `${JSON.stringify(filled, null, 1)}\n`, { flag: resolve(out) === resolve(path) ? "w" : "wx" });
  notes.line(`category-check: a person settles ${filled.items.filter((item) => item.person !== null).length} of ${filled.items.length} functions`);
}

/** This function draws a check. It does not write over a file, because a check can hold the labels of a person. */
async function draw(db: string, given: readonly GivenLabel[], out: string, seed: string, size: number): Promise<void> {
  const catalog = new Catalog(db);
  try {
    const drawn = await categorySample(queryOf(catalog.db), given, seed, size);
    writeFileSync(out, `${JSON.stringify(drawn, null, 1)}\n`, { flag: "wx" });
    notes.line(`category-check: ${drawn.items.length} functions drawn, seed ${drawn.seed}`);
  } finally {
    catalog.close();
  }
}

/** This function gives the figures of the check `path`. */
async function measure(path: string, given: readonly GivenLabel[], out: string | undefined, markdown: string | undefined): Promise<void> {
  const result = await categoryCheck(checkAt(path), given);
  if (markdown !== undefined) writeFileSync(markdown, categoryCheckMarkdown(result));
  if (out === undefined) printer.json(result);
  else writeFileSync(out, `${JSON.stringify(result, null, 1)}\n`);
  notes.line(`category-check: ${result.checked} items, ${result.byPerson} by a person, ${result.open} with no label`);
}

/** This function does `work` and gives the exit code. An error of the work is one line, with the code 1. */
async function exitOf(work: Promise<void>): Promise<number> {
  try {
    await work;
    return 0;
  } catch (error) {
    printer.line(`::error::${String(error instanceof Error ? error.message : error).split("\n")[0]}`);
    return 1;
  }
}

/** This function starts the sheet or the answers of a person, or gives undefined when the options are not complete. */
function personTask(check: string | undefined, sheet: string | undefined, person: string | undefined, out: string | undefined): Promise<void> | undefined {
  if (check === undefined) return undefined;
  if (sheet !== undefined) return person === undefined && out === undefined ? writeSheet(check, sheet) : undefined;
  return person === undefined || out === undefined ? undefined : takeAnswers(check, person, out);
}

/**
 * With `--db`, this command draws a check and writes its file. With `--sheet` and `--person`, a person labels the check.
 * With `--labels` and `--check`, it gives the figures of the check.
 */
export async function categoryCheckCommand(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const [labels, db, check, out] = ["--labels", "--db", "--check", "--out"].map(option);
  const [sheet, person] = ["--sheet", "--person"].map(option);
  if (sheet !== undefined || person !== undefined) {
    const work = labels === undefined && db === undefined ? personTask(check, sheet, person, out) : undefined;
    if (work !== undefined) return await exitOf(work);
    notes.line(USAGE);
    return 2;
  }
  const size = Number(option("--size") ?? CHECK_PLAN.size);
  const task = db !== undefined && check === undefined && out !== undefined ? "draw" : db === undefined && check !== undefined ? "measure" : undefined;
  const field = option("--field") ?? "category";
  if (labels === undefined || task === undefined || !Number.isInteger(size) || size < 1 || !["category", "area"].includes(field)) {
    notes.line(USAGE);
    return 2;
  }
  const given = (): GivenLabel[] => givenOf(labels, field);
  return await exitOf(
    task === "draw" ? (async () => draw(db ?? "", given(), out ?? "", option("--seed") ?? CHECK_PLAN.seed, size))() : (async () => measure(check ?? "", given(), out, option("--markdown")))(),
  );
}
