/**
 * The plan of the Layer 2 fan-out (CA15 of `docs/ROADMAP.md`): the functions whose judgment is not paid yet, in batches
 * under a budget of tokens. The plan starts no model. A person approves the budget before a run.
 *
 * The key of a judgment is the hash of the code, the prompt version and the model. Thus a new scan pays only for a
 * function whose code changed, and a new prompt version pays for each function again.
 */
import type { CatalogQuery } from "./query.ts";
import { populationOf, type SampleItem } from "./sample.ts";

/** The prompt version of the judgments of the pilot and of the first run. Their rows do not name it. */
export const FIRST_PROMPT_VERSION: string = "purpose-home/1";

/** The measured cost of a judgment run: the 1,290,881 tokens and the 25,076 lines of the first run in `labels/README.md`. */
export const JUDGMENT_COST: { readonly tokens: number; readonly lines: number } = { tokens: 1_290_881, lines: 25_076 };

/** The functions of one batch: one call of the model. The first run had batches of 100. */
export const FAN_OUT_BATCH: number = 100;

/** One paid judgment: a row of a labels file. Other fields of the row do not count for the plan. */
export interface PaidJudgment {
  readonly subject: string;
  /** With no value, it is `FIRST_PROMPT_VERSION`. */
  readonly prompt?: string | undefined;
  /** With no value, the judgment counts for each model, because the first files do not name their model. */
  readonly model?: string | undefined;
}

/** The options of `fanOutPlan`. */
export interface FanOutOptions {
  readonly prompt: string;
  readonly model: string;
  /** The approved tokens. The batches of the plan stay under it. */
  readonly budget: number;
  readonly batch?: number;
}

/** The plan of the next run. */
export interface FanOutPlan {
  readonly prompt: string;
  readonly model: string;
  readonly budget: number;
  /** The different functions of the population, and the ones with a paid judgment. */
  readonly subjects: number;
  readonly paid: number;
  /** The functions with no judgment, their lines and the estimated tokens of all of them. */
  readonly open: number;
  readonly openLines: number;
  readonly openTokens: number;
  /** The batches that the budget pays, and their estimated tokens. */
  readonly tokens: number;
  readonly batches: readonly (readonly SampleItem[])[];
}

/** This function gives the estimated tokens of the judgment of `lines` lines, from `JUDGMENT_COST`. */
export function judgmentTokens(lines: number): number {
  return Math.ceil((lines * JUDGMENT_COST.tokens) / JUDGMENT_COST.lines);
}

const linesOf = (item: SampleItem): number => item.endLine - item.line + 1;

const linesOfAll = (items: readonly SampleItem[]): number => items.reduce((sum, item) => sum + linesOf(item), 0);

/** The function with the most copies comes first, because one judgment serves each copy. Then the shorter one comes first. */
const byWorth = (a: SampleItem, b: SampleItem): number => b.copies - a.copies || linesOf(a) - linesOf(b) || (a.subject < b.subject ? -1 : 1);

/** This function plans the next run over `population`. It stops at the first function that does not fit in the budget. */
export function planFanOut(population: readonly SampleItem[], judgments: readonly PaidJudgment[], options: FanOutOptions): FanOutPlan {
  const { prompt, model, budget, batch = FAN_OUT_BATCH } = options;
  if (!Number.isInteger(budget) || budget < 0) throw new RangeError(`The budget is a count of tokens, not ${budget}.`);
  if (!Number.isInteger(batch) || batch < 1) throw new RangeError(`The batch is a count of functions, not ${batch}.`);
  const paid = new Set(judgments.filter((row) => (row.prompt ?? FIRST_PROMPT_VERSION) === prompt && (row.model ?? model) === model).map((row) => row.subject));
  const open = population.filter((item) => !paid.has(item.subject)).toSorted(byWorth);
  let lines = 0;
  const stop = open.findIndex((item) => judgmentTokens((lines += linesOf(item))) > budget);
  const chosen = stop < 0 ? open : open.slice(0, stop);
  const batches = Array.from({ length: Math.ceil(chosen.length / batch) }, (_, index) => chosen.slice(index * batch, (index + 1) * batch));
  const openLines = linesOfAll(open);
  return { prompt, model, budget, subjects: population.length, paid: population.length - open.length, open: open.length, openLines, openTokens: judgmentTokens(openLines), tokens: judgmentTokens(linesOfAll(chosen)), batches };
}

/** This function plans the next run over the exported functions of the catalog, with the population rule of the sample. */
export async function fanOutPlan(q: CatalogQuery, judgments: readonly PaidJudgment[], options: FanOutOptions): Promise<FanOutPlan> {
  return planFanOut(await populationOf(q), judgments, options);
}

/** This function writes the plan as Markdown. */
export function fanOutMarkdown(plan: FanOutPlan): string {
  const chosen = plan.batches.flat().length;
  return [
    "## The plan of the Layer 2 fan-out",
    "",
    `The plan starts no model. It is for the prompt \`${plan.prompt}\` and the model \`${plan.model}\`.`,
    "",
    "| | Functions | Estimated tokens |",
    "| --- | --- | --- |",
    `| With a paid judgment | ${plan.paid} of ${plan.subjects} | 0 |`,
    `| With no judgment | ${plan.open} | ${plan.openTokens} |`,
    `| In the budget of ${plan.budget} | ${chosen} in ${plan.batches.length} batches | ${plan.tokens} |`,
    "",
  ].join("\n");
}
