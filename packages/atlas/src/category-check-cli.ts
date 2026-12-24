/** The command `category-check` (CA12 of `docs/ROADMAP.md`): the face of the procedures `atlas.categorySample` and `atlas.categoryCheck`. */
import { readFileSync, writeFileSync } from "node:fs";
import * as z from "zod";
import { categoryCheck, categoryCheckMarkdown, categorySample, CategoryCheckSchema, CHECK_PLAN, GivenLabelSchema, type GivenLabel } from "./category-check.ts";
import { notes, printer } from "./print.ts";
import { queryOf } from "./query.ts";
import { Catalog } from "./store.ts";

const USAGE = `Usage: codeatlas category-check --labels <labels.jsonl> --db <catalog.sqlite> --out <check.json> [--seed ${CHECK_PLAN.seed}] [--size ${CHECK_PLAN.size}]
       codeatlas category-check --labels <labels.jsonl> --check <check.json> [--out result.json] [--markdown result.md]`;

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
  const result = await categoryCheck(CategoryCheckSchema.parse(JSON.parse(readFileSync(path, "utf8"))), given);
  if (markdown !== undefined) writeFileSync(markdown, categoryCheckMarkdown(result));
  if (out === undefined) printer.json(result);
  else writeFileSync(out, `${JSON.stringify(result, null, 1)}\n`);
  notes.line(`category-check: ${result.checked} items, ${result.byPerson} by a person, ${result.open} with no label`);
}

/** With `--db`, this command draws a check and writes its file. With `--check`, it gives the figures of the check. */
export async function categoryCheckCommand(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const [labels, db, check, out] = ["--labels", "--db", "--check", "--out"].map(option);
  const size = Number(option("--size") ?? CHECK_PLAN.size);
  const task = db !== undefined && check === undefined && out !== undefined ? "draw" : db === undefined && check !== undefined ? "measure" : undefined;
  if (labels === undefined || task === undefined || !Number.isInteger(size) || size < 1) {
    notes.line(USAGE);
    return 2;
  }
  try {
    const lines = readFileSync(labels, "utf8").split("\n").filter((line) => line.trim() !== "");
    const given = z.array(GivenLabelSchema).parse(lines.map((line): unknown => JSON.parse(line)));
    if (task === "draw") await draw(db ?? "", given, out ?? "", option("--seed") ?? CHECK_PLAN.seed, size);
    else await measure(check ?? "", given, out, option("--markdown"));
    return 0;
  } catch (error) {
    printer.line(`::error::${String(error instanceof Error ? error.message : error).split("\n")[0]}`);
    return 1;
  }
}
