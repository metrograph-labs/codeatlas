/**
 * The labels of a person for a check of the categories (CA12 of `docs/ROADMAP.md`). A check has the label of an agent next to
 * each function, so a person who reads the check is not blind. The sheet has the functions only. The person fills the
 * sheet, and the answers go back into the field `person` of the check.
 */
import { metrics } from "@opentelemetry/api";
import * as z from "zod";
import type { CategoryCheck, CheckItem } from "./category-check.ts";
import { ATLAS_SCOPE } from "./gh.ts";
import { spanOf } from "./span.ts";

/** The metric that counts the lines of a filled sheet, by the outcome: answered or open. */
export const ANSWERS_METRIC: string = "codeatlas.category.answers";

/** One function of the sheet. It has no label and no name of a labeler. */
export interface SheetItem extends Pick<CheckItem, "subject" | "repo" | "commit" | "path" | "name" | "line" | "endLine"> {
  /** The category that the person gives. It is null in a new sheet. */
  readonly category: string | null;
}

/** The sheet of a check: the categories of the check, and the functions that no person settled. */
export interface CategorySheet {
  readonly categories: readonly string[];
  readonly items: readonly SheetItem[];
}

/** One line of a filled sheet. A null is a function that the person did not settle. */
export type CheckAnswer = Pick<SheetItem, "subject" | "category">;

/** The schema of a line of a filled sheet. A line has more fields, and the answer does not read them. */
export const CheckAnswerSchema: z.ZodType<CheckAnswer> = z.object({ subject: z.string().min(1).describe("The renamed hash of the function"), category: z.string().min(1).nullable().describe("The category that the person gives, or null for an open function") });

/** The schema of a sheet. */
export const CategorySheetSchema: z.ZodType<CategorySheet> = z.object({
  categories: z.array(z.string()).describe("The categories that an answer can have"),
  items: z.array(z.object({ subject: z.string(), repo: z.string(), commit: z.string().nullable(), path: z.string(), name: z.string(), line: z.number(), endLine: z.number(), category: z.string().nullable().describe("It is null in a new sheet") })),
});

/** The categories of a check come from its task or from its draw, so they do not show the label of one function. */
const categoriesOfCheck = (check: CategoryCheck): string[] => [...new Set([...(check.known ?? []), ...Object.keys(check.frame)])].sort();

/** This function gives the sheet of a check, with no telemetry. It keeps the mixed order of the check. */
export function sheetOf(check: CategoryCheck): CategorySheet {
  const open = check.items.filter((item) => item.person === null);
  return { categories: categoriesOfCheck(check), items: open.map(({ subject, repo, commit, path, name, line, endLine }) => ({ subject, repo, commit, path, name, line, endLine, category: null })) };
}

/** This function gives the cause that refuses an answer, or undefined. */
function refusalOf(item: CheckItem | undefined, category: string, known: readonly string[]): string | undefined {
  if (item === undefined) return "the check does not have this function";
  if (!known.includes(category)) return `${category} is not a category of the check`;
  return item.person === null || item.person === category ? undefined : `a person gave it the category ${item.person} before`;
}

/**
 * This function puts the answers of a person into the field `person` of a check, with no telemetry. It refuses all the
 * answers when one is wrong: an unknown function, an unknown category, or a second answer that differs from the first.
 */
export function withAnswers(check: CategoryCheck, answers: readonly CheckAnswer[]): CategoryCheck {
  const items = new Map(check.items.map((item) => [item.subject, item]));
  const known = categoriesOfCheck(check);
  const refused: string[] = [];
  for (const { subject, category } of answers) {
    if (category === null && items.has(subject)) continue;
    const item = items.get(subject);
    const refusal = refusalOf(item, category ?? "", known);
    if (refusal !== undefined) refused.push(`${subject}: ${refusal}`);
    else if (item !== undefined) items.set(subject, { ...item, person: category });
  }
  if (refused.length > 0) throw new Error(`The check refuses ${refused.length} of ${answers.length} answers: ${refused.join("; ")}.`);
  return { ...check, items: check.items.map((item) => items.get(item.subject) ?? item) };
}

/** This function gives the sheet of a check, in one span. */
export async function categorySheet(check: CategoryCheck): Promise<CategorySheet> {
  return await spanOf("codeatlas.category.sheet", async (span) => {
    const sheet = sheetOf(check);
    span.setAttribute("codeatlas.category.items", sheet.items.length);
    return sheet;
  });
}

/** This function puts the answers of a person into a check, in one span with a count of the answers. */
export async function categoryAnswers(check: CategoryCheck, answers: readonly CheckAnswer[]): Promise<CategoryCheck> {
  return await spanOf("codeatlas.category.answers", async (span) => {
    const filled = withAnswers(check, answers);
    const answered = answers.filter((answer) => answer.category !== null).length;
    const counter = metrics.getMeter(ATLAS_SCOPE).createCounter(ANSWERS_METRIC, { unit: "{answer}", description: "The lines of a filled sheet of a person." });
    for (const [outcome, count] of [["answered", answered], ["open", answers.length - answered]] as const) if (count > 0) counter.add(count, { "codeatlas.category.outcome": outcome });
    span.setAttributes({ "codeatlas.category.answers": answered, "codeatlas.category.by_person": filled.items.filter((item) => item.person !== null).length });
    return filled;
  });
}
