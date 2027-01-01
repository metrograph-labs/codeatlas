/**
 * The check of the categories of a labeler (CA12 of `docs/ROADMAP.md`). It is a seeded sample with the same number of
 * functions for each category. Each function has a second label, and the two labels give the precision and the recall.
 *
 * A sample of all the functions has few items of a small category. This sample takes the same number of each category, so a
 * small category has a figure too. One item of a large category then stands for more functions than one item of a small
 * category. Thus the recall uses the size of each category (`recallOf`).
 *
 * An agent can give the second label. A person settles an item when they fill the field `person`. From the first label of a
 * person, only the labels of the person count. Thus a category with too few of them has no read.
 */
import { diagnostics } from "@mark1russell7/otel-ts/log";
import { random } from "@mark1russell7/rigor-generators";
import { wilson } from "@mark1russell7/rigor-statistics";
import { metrics } from "@opentelemetry/api";
import * as z from "zod";
import { ATLAS_SCOPE } from "./gh.ts";
import type { CatalogQuery } from "./query.ts";
import { populationOf, SAMPLE_PLAN, type SampleItem } from "./sample.ts";
import { spanOf } from "./span.ts";

/** The version of the rules of the draw and of the check. */
export const CHECK_VERSION: string = "category-check/1";

/** The seed and the size of the check of the task `purpose`. The size is the most items of one category. */
export const CHECK_PLAN: { readonly seed: string; readonly size: number } = { seed: "codeatlas/purpose-check/1", size: 12 };

/** The fewest items that give a figure. With fewer, the category has no read. */
export const CHECK_MIN_ITEMS: number = 10;

/** The precision that a category needs: the target of the task `purpose` of the sample. */
export const CHECK_TARGET: number = SAMPLE_PLAN.tasks.find((task) => task.task === "purpose")?.target ?? 0.85;

/** The metric that counts the checked items, by the category of the labeler and the outcome. */
export const CHECK_ITEMS_METRIC: string = "codeatlas.category.check.items";

/** The metric of the duration of a check, in seconds. */
export const CHECK_DURATION_METRIC: string = "codeatlas.category.check.duration";

const diagnostic = diagnostics(ATLAS_SCOPE);

/** The label of a labeler for one function: the renamed hash and the category. */
export interface GivenLabel {
  readonly subject: string;
  readonly category: string;
}

/** One function of the check. The file does not show the label of the labeler, so the second label is blind to it. */
export interface CheckItem extends Pick<SampleItem, "subject" | "repo" | "commit" | "path" | "name" | "line" | "endLine"> {
  /** The second label, or null before somebody labels the function. */
  readonly category: string | null;
  /** The source of the second label, for example `agent`. */
  readonly by: string | null;
  /** The label of a person. When the check has one, the labels of an agent do not count. */
  readonly person: string | null;
}

/** The file of a check: the draw, the size of each category at the draw, and the items in a mixed order. */
export interface CategoryCheck {
  readonly version: string;
  readonly seed: string;
  readonly size: number;
  /** The number of the functions of each category of the labeler that the draw can take. */
  readonly frame: Readonly<Record<string, number>>;
  /** The precision that each category needs. With no value, it is `CHECK_TARGET`. */
  readonly target?: number | undefined;
  /** The categories that a person can give. With no value, they are the categories of the frame. */
  readonly known?: readonly string[] | undefined;
  readonly items: readonly CheckItem[];
}

/** The parts of a check that are different for a task with its own categories, for example the home. */
export type CheckTask = Pick<CategoryCheck, "target" | "known">;

/** The schema of a label of a labeler. A line of a labels file can have more fields, and the check does not read them. */
export const GivenLabelSchema: z.ZodType<GivenLabel> = z.object({ subject: z.string().min(1).describe("The renamed hash of the function"), category: z.string().min(1) });

/** The schema of the file of a check. */
export const CategoryCheckSchema: z.ZodType<CategoryCheck> = z.object({
  version: z.literal(CHECK_VERSION),
  seed: z.string(),
  size: z.number().int().min(1),
  frame: z.record(z.string(), z.number().int().min(1)),
  target: z.number().min(0).max(1).optional().describe("The precision that each category needs"),
  known: z.array(z.string().min(1)).optional().describe("The categories that a person can give, when the frame does not have all of them"),
  items: z.array(
    z.object({
      subject: z.string(),
      repo: z.string(),
      commit: z.string().nullable(),
      path: z.string(),
      name: z.string(),
      line: z.number(),
      endLine: z.number(),
      category: z.string().nullable().describe("The second label. It is null before somebody labels the function"),
      by: z.string().nullable().describe("The source of the second label, for example agent"),
      person: z.string().nullable().describe("The label of a person. When the check has one, the labels of an agent do not count"),
    }),
  ),
});

/** A share with its interval at 95 %. The share is null when there is no read. */
export interface CheckShare {
  readonly value: number | null;
  readonly low: number;
  readonly high: number;
}

/** `pass`: the lower end is at the target or above it. `fail`: the upper end is under it. `open`: more items are necessary. */
export type CheckState = "pass" | "fail" | "open" | "no-read";

/** The figures of one category. */
export interface CategoryFigure {
  readonly category: string;
  readonly frame: number;
  readonly checked: number;
  readonly right: number;
  readonly precision: CheckShare;
  readonly recall: CheckShare;
  readonly state: CheckState;
}

/** The result of a check. */
export interface CategoryCheckResult {
  readonly version: string;
  readonly target: number;
  readonly frame: number;
  readonly checked: number;
  /** The items that a person settles. With 0, each figure is provisional. Else no label of an agent counts. */
  readonly byPerson: number;
  /** The items with no label that counts. */
  readonly open: number;
  /** The share of all the functions of the frame with the right category. */
  readonly right: CheckShare;
  readonly categories: readonly CategoryFigure[];
}

/** This function draws at most `size` functions of each category, and mixes the order, so the order does not show the category. */
export function drawCheck(population: readonly SampleItem[], given: readonly GivenLabel[], seed: string = CHECK_PLAN.seed, size: number = CHECK_PLAN.size, task: CheckTask = {}): CategoryCheck {
  const categoryOf = new Map(given.map((label) => [label.subject, label.category]));
  const strata = Map.groupBy(population.filter((item) => categoryOf.has(item.subject)), (item) => categoryOf.get(item.subject) ?? "");
  const names = [...strata.keys()].sort();
  const root = random(seed);
  const drawn = names.flatMap((name) => {
    const stratum = strata.get(name) ?? [];
    return root.fork(name).sample(stratum, Math.min(size, stratum.length));
  });
  const items = root.fork("order").sample(drawn.sort((a, b) => (a.subject < b.subject ? -1 : 1)), drawn.length);
  return {
    version: CHECK_VERSION,
    seed,
    size,
    frame: Object.fromEntries(names.map((name) => [name, strata.get(name)?.length ?? 0])),
    ...task,
    items: items.map(({ subject, repo, commit, path, name, line, endLine }) => ({ subject, repo, commit, path, name, line, endLine, category: null, by: null, person: null })),
  };
}

/** One part of a weighted sum: `hits` of `n` items of a category with `weight` functions. */
interface Part {
  readonly weight: number;
  readonly hits: number;
  readonly n: number;
}

/**
 * This function gives a weighted sum of shares with its interval. The interval joins the Wilson interval of each part by
 * the squares of the distances (MOVER). Thus a part with 0 hits still adds its doubt. A bootstrap adds none for that part.
 */
function sumOf(parts: readonly Part[]): { readonly value: number; readonly low: number; readonly high: number } {
  let [value, below, above] = [0, 0, 0];
  for (const { weight, hits, n } of parts) {
    const share = hits / n;
    const { low, high } = wilson(hits, n);
    value += weight * share;
    below += (weight * (share - low)) ** 2;
    above += (weight * (high - share)) ** 2;
  }
  return { value, low: value - Math.sqrt(below), high: value + Math.sqrt(above) };
}

/** This function gives the point from 0 to 1 at which the falling function `f` goes through 0. */
function rootOf(f: (x: number) => number): number {
  let [low, high] = [0, 1];
  for (let step = 0; step < 50; step++) {
    const middle = (low + high) / 2;
    if (f(middle) > 0) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/**
 * This function gives the recall of a category: the share of its functions that the labeler finds. `found` is the part of
 * the category itself, and `missed` has a part for each other category. Each part has the weight of its category.
 *
 * With 12 items for each category, the interval holds the true recall in 95 % of the samples on average. The worst case is
 * 88.6 %, at a miss rate of 1 %. That dip comes from the Wilson interval of a small share.
 */
export function recallOf(found: Part | undefined, missed: readonly Part[]): CheckShare {
  const a = sumOf(found === undefined ? [] : [found]);
  const b = sumOf(missed);
  const total = a.value + b.value;
  // The limit r solves (1 - r) * a - r * b = 0, with the interval of that difference
  const at = (r: number): number => (1 - r) * a.value - r * b.value;
  const low = rootOf((r) => at(r) - Math.hypot((1 - r) * (a.value - a.low), r * (b.high - b.value)));
  const high = rootOf((r) => at(r) + Math.hypot((1 - r) * (a.high - a.value), r * (b.value - b.low)));
  return { value: total === 0 ? null : a.value / total, low: a.low <= 0 ? 0 : low, high: b.low <= 0 ? 1 : high };
}

const NO_READ: CheckShare = { value: null, low: 0, high: 1 };

const stateOf = (checked: number, precision: CheckShare, target: number): CheckState =>
  checked < CHECK_MIN_ITEMS ? "no-read" : precision.low >= target ? "pass" : precision.high < target ? "fail" : "open";

/** This function gives the figures of a check, with no telemetry. An item with no label does not count, and a drawn item with no label of the labeler is an error. */
export function categoryFigures(check: CategoryCheck, given: readonly GivenLabel[], target: number = check.target ?? CHECK_TARGET): CategoryCheckResult {
  const categoryOf = new Map(given.map((label) => [label.subject, label.category]));
  const byPerson = check.items.filter((item) => item.person !== null).length;
  const pairs = check.items.flatMap((item) => {
    const label = categoryOf.get(item.subject);
    if (label === undefined || check.frame[label] === undefined) throw new Error(`The labels have no category of the draw for ${item.repo}/${item.path}#${item.name}. The check needs the labels of its draw.`);
    const truth = byPerson > 0 ? item.person : item.category;
    return truth === null ? [] : [{ given: label, truth }];
  });
  const partOf = (stratum: string, truth: string): Part | undefined => {
    const own = pairs.filter((pair) => pair.given === stratum);
    return own.length === 0 ? undefined : { weight: check.frame[stratum] ?? 0, hits: own.filter((pair) => pair.truth === truth).length, n: own.length };
  };
  const strata = Object.keys(check.frame).sort();
  const names = [...new Set([...strata, ...pairs.map((pair) => pair.truth)])].sort();
  const partsOf = (truth: string, of: readonly string[]): Part[] => of.flatMap((stratum) => partOf(stratum, truth) ?? []);
  // A category with no label at all can hide misses, so a recall and a share over all the functions have no read then
  const blind = strata.some((stratum) => partOf(stratum, stratum) === undefined);
  const categories = names.map((category): CategoryFigure => {
    const own = partOf(category, category);
    const [right, checked] = [own?.hits ?? 0, own?.n ?? 0];
    const precision = { value: checked < CHECK_MIN_ITEMS ? null : right / checked, ...rangeOf(right, checked) };
    const recall = blind ? NO_READ : recallOf(own, partsOf(category, strata.filter((stratum) => stratum !== category)));
    return { category, frame: check.frame[category] ?? 0, checked, right, precision, recall: checked < CHECK_MIN_ITEMS ? { ...recall, value: null } : recall, state: stateOf(checked, precision, target) };
  });
  const frame = strata.reduce((sum, stratum) => sum + (check.frame[stratum] ?? 0), 0);
  const all = sumOf(strata.flatMap((stratum) => partOf(stratum, stratum) ?? []).map((part) => ({ ...part, weight: part.weight / frame })));
  return {
    version: check.version,
    target,
    frame,
    checked: pairs.length,
    byPerson,
    open: check.items.length - pairs.length,
    right: pairs.length < CHECK_MIN_ITEMS || blind ? NO_READ : all,
    categories,
  };
}

const rangeOf = (hits: number, n: number): { readonly low: number; readonly high: number } => {
  const { low, high } = wilson(hits, n);
  return { low, high };
};

/** This function draws a check from the current snapshots of the catalog `q`, in one span. */
export async function categorySample(q: CatalogQuery, given: readonly GivenLabel[], seed?: string, size?: number, task?: CheckTask): Promise<CategoryCheck> {
  return await spanOf("codeatlas.category.sample", async (span) => {
    const check = drawCheck(await populationOf(q), given, seed, size, task);
    const held = Object.values(check.frame).reduce((sum, count) => sum + count, 0);
    span.setAttributes({ "codeatlas.category.items": check.items.length, "codeatlas.category.labels": given.length, "codeatlas.category.frame": held });
    if (held < given.length) diagnostic.warn(`The catalog does not hold ${given.length - held} of ${given.length} labeled functions, so the draw leaves them out.`, { "codeatlas.category.not_held": given.length - held });
    return check;
  });
}

/** This function gives the figures of a check, in one span with a count for each item and a duration. */
export async function categoryCheck(check: CategoryCheck, given: readonly GivenLabel[], target?: number): Promise<CategoryCheckResult> {
  const meter = metrics.getMeter(ATLAS_SCOPE);
  const items = meter.createCounter(CHECK_ITEMS_METRIC, { unit: "{item}", description: "The checked items of the categories." });
  const duration = meter.createHistogram(CHECK_DURATION_METRIC, { unit: "s", description: "The duration of a check of the categories." });
  const started = performance.now();
  try {
    return await spanOf("codeatlas.category.check", async (span) => {
      const result = categoryFigures(check, given, target);
      for (const { category, checked, right } of result.categories) {
        if (right > 0) items.add(right, { "codeatlas.category": category, "codeatlas.category.outcome": "right" });
        if (checked > right) items.add(checked - right, { "codeatlas.category": category, "codeatlas.category.outcome": "wrong" });
      }
      const noRead = result.categories.filter((figure) => figure.state === "no-read").map((figure) => figure.category);
      span.setAttributes({ "codeatlas.category.items": result.checked, "codeatlas.category.by_person": result.byPerson, "codeatlas.category.no_read": noRead.length });
      if (noRead.length > 0) diagnostic.warn(`These categories have fewer than ${CHECK_MIN_ITEMS} checked items, so they have no read: ${noRead.join(", ")}.`, { "codeatlas.category.no_read": noRead.length });
      return result;
    });
  } finally {
    duration.record((performance.now() - started) / 1000);
  }
}

/** This function writes the figures as Markdown, with the source of the second labels. */
export function categoryCheckMarkdown(result: CategoryCheckResult): string {
  const text = ({ value, low, high }: CheckShare): string => (value === null ? "no read" : `${value.toFixed(2)} [${low.toFixed(2)}, ${high.toFixed(2)}]`);
  const source = result.byPerson === 0 ? "No person checked a label, so each figure is provisional." : "A person gave each label that counts.";
  return [
    `The check has ${result.checked} items of ${result.frame} functions. ${source} The share with the right category is ${text(result.right)}.`,
    "",
    `| Category | Functions | Checked | Precision | Recall | Target ${result.target.toFixed(2)} |`,
    "| --- | ---: | ---: | --- | --- | --- |",
    ...result.categories.map((figure) => `| \`${figure.category}\` | ${figure.frame} | ${figure.checked} | ${text(figure.precision)} | ${text(figure.recall)} | ${figure.state} |`),
    "",
  ].join("\n");
}
