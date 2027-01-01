/**
 * The run of the Layer 2 fan-out (CA15 of `docs/ROADMAP.md`): it sends the open batches of the plan to a model, and
 * keeps each answer. It starts only with an approval of a person for the prompt, the model and the tokens.
 *
 * The ledger has a line before each call of the model, with the estimated tokens, and a line after it, with the used
 * tokens. Thus a run that stops in the middle of a call still counts that call, and the next run continues from there.
 */
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { diagnostics } from "@mark1russell7/otel-ts/log";
import { metrics, SpanStatusCode, type Span } from "@opentelemetry/api";
import { runClaudeToEnd } from "@procedures/claude-cli";
import * as z from "zod";
import { judgmentTokens, planFanOut } from "./fan-out.ts";
import { answersOf, PROMPT_VERSION, promptHomes, promptText, type HomeArea, type JudgedLabel, type PromptFunction } from "./fan-out-prompt.ts";
import { ATLAS_SCOPE } from "./gh.ts";
import { jsonLines } from "./json-lines.ts";
import type { CatalogQuery } from "./query.ts";
import { git } from "./ratchet.ts";
import { populationOf, type SampleItem } from "./sample.ts";
import { spanOf } from "./span.ts";

/** The metric that counts the tokens of the judgments, by the model. */
export const FAN_OUT_TOKENS_METRIC: string = "codeatlas.fan_out.tokens";

/** The metric that counts the functions of the run, by the outcome: judged, missing or unread. */
export const FAN_OUT_FUNCTIONS_METRIC: string = "codeatlas.fan_out.functions";

/** The metric of the duration of one call of the model, in seconds. */
export const FAN_OUT_DURATION_METRIC: string = "codeatlas.fan_out.batch.duration";

/** The time limit of one call of the model. */
export const JUDGE_TIMEOUT_MS: number = 30 * 60_000;

/** The most characters of code in one call: approximately 100,000 tokens, so the prompt fits in the window of the model. */
export const PROMPT_CODE_CHARS: number = 300_000;

/** The tokens that the estimate adds for the system prompt of the model program. It is an allowance, not a measurement. */
export const SYSTEM_PROMPT_TOKENS: number = 10_000;

const diagnostic = diagnostics(ATLAS_SCOPE);

/** The approval of a person for a run: a row of `labels/fan-out-approvals.json`. */
export interface FanOutApproval {
  readonly id: string;
  readonly prompt: string;
  readonly model: string;
  /** The tokens that all the runs of this approval can use together. */
  readonly tokens: number;
  /** The file of the ledger, from the folder of the approvals file. Thus each run of the approval has the same ledger. */
  readonly ledger: string;
  /** The person who approved the tokens. */
  readonly by: string;
  /** The day of the approval. */
  readonly at: string;
}

/** The schema of the file of the approvals. An id is there one time. */
export const FanOutApprovalsSchema: z.ZodType<FanOutApproval[]> = z
  .array(z.strictObject({ id: z.string().min(1), prompt: z.string().min(1), model: z.string().min(1), tokens: z.number().int().min(1), ledger: z.string().min(1), by: z.string().min(1), at: z.iso.date() }))
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length, "Two approvals have the same id.");

/** One judgment of the run: a line of the file of the judgments. `category-check` reads it as the label of a labeler. */
export interface JudgedRow extends JudgedLabel {
  readonly repo: string;
  readonly path: string;
  readonly name: string;
  readonly prompt: string;
  readonly model: string;
  /** The id of the approval that paid for the judgment. */
  readonly approval: string;
  readonly at: string;
}

const JudgedRowSchema: z.ZodType<JudgedRow> = z.object({ subject: z.string().min(1), area: z.string(), category: z.string(), sentence: z.string(), repo: z.string(), path: z.string(), name: z.string(), prompt: z.string(), model: z.string(), approval: z.string(), at: z.string() });

/** One line of the ledger. The line `end` of a batch replaces its line `start`. */
export interface LedgerRow {
  readonly approval: string;
  readonly batch: number;
  readonly state: "start" | "end";
  /** The estimated tokens in the line `start`, and the used tokens in the line `end`. */
  readonly tokens: number;
  readonly functions: number;
  readonly lines: number;
  readonly judged: number;
  readonly at: string;
}

const LedgerRowSchema: z.ZodType<LedgerRow> = z.object({ approval: z.string(), batch: z.number().int(), state: z.enum(["start", "end"]), tokens: z.number().min(0), functions: z.number(), lines: z.number(), judged: z.number(), at: z.string() });

/** The answer of a model: its text, the tokens of the call, and the cause when the call failed. */
export interface JudgeAnswer {
  readonly text: string;
  /** The used tokens, or null when the call stopped with no count. The ledger then keeps the estimate. */
  readonly tokens: number | null;
  readonly fault?: string | undefined;
}

/** A call of a model with one prompt. The tests give their own. */
export type Judge = (prompt: string, model: string) => Promise<JudgeAnswer>;

/** The input of a run: the approval, and the files that it reads and writes. */
export interface FanOutRunInput {
  readonly approval: FanOutApproval;
  readonly homes: readonly HomeArea[];
  /** The folder with one clone for each repository, at the commit of the catalog. */
  readonly reposDir: string;
  /** The file of the judgments. It has one prompt version and one model. */
  readonly rows: string;
  /** The file of the ledger. */
  readonly ledger: string;
  /** The functions of one batch. */
  readonly batch?: number | undefined;
}

/**
 * The cause of the end of a run. `done`: no function is open. `open`: the run tried each function, and some are still open.
 * `budget`: the next batch does not fit. `fault`: a call failed.
 */
export type FanOutStop = "done" | "open" | "budget" | "fault";

/** The result of a run. */
export interface FanOutRunResult {
  readonly stop: FanOutStop;
  readonly fault: string | null;
  readonly batches: number;
  readonly judged: number;
  /** The functions that the model got and that have no good answer. They stay open. */
  readonly missing: number;
  /** The functions that the model did not get: no clone gives the code, or the code is over `PROMPT_CODE_CHARS`. */
  readonly unread: number;
  /** The tokens of this run, and the tokens of all the runs of the approval. */
  readonly tokens: number;
  readonly spent: number;
  readonly approved: number;
}

/** This function gives the rows of a file with one JSON value for each line. A file that is not there has no row. */
function rowsOf<T>(path: string, schema: z.ZodType<T>): T[] {
  return existsSync(path) ? jsonLines(path).map((row) => schema.parse(row)) : [];
}

const append = (path: string, rows: readonly object[]): void => appendFileSync(path, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));

/** This function gives the last line of each batch of an approval. */
function batchesOf(ledger: readonly LedgerRow[], approval: string): LedgerRow[] {
  return [...new Map(ledger.filter((row) => row.approval === approval).map((row) => [row.batch, row])).values()];
}

/** This function gives the tokens that an approval used. A call with no end counts with its estimate. */
export function spentOf(ledger: readonly LedgerRow[], approval: string): number {
  return batchesOf(ledger, approval).reduce((sum, row) => sum + row.tokens, 0);
}

/** This function gives the estimated tokens of a call with no code: the text of the prompt, the map of homes and the system prompt. */
export function frameTokens(homes: readonly HomeArea[]): number {
  return Math.ceil(promptText(homes, []).length / 3) + SYSTEM_PROMPT_TOKENS;
}

/**
 * This function gives the estimated tokens of a batch: `frame` and the cost of its lines. It uses the measured cost of a
 * line in this approval when that is higher than the cost in `fan-out.ts`.
 */
export function batchTokens(ledger: readonly LedgerRow[], approval: string, lines: number, frame: number): number {
  const ended = batchesOf(ledger, approval).filter((row) => row.state === "end");
  const [tokens, read] = ended.reduce(([a, b], row) => [a + Math.max(0, row.tokens - frame), b + row.lines], [0, 0]);
  return frame + Math.max(judgmentTokens(lines), read === 0 ? 0 : Math.ceil((lines * tokens) / read));
}

/** This function reads the code of each function from its clone, at the commit of the catalog. A function with no code is not in the answer. */
async function codeOf(items: readonly SampleItem[], reposDir: string): Promise<PromptFunction[]> {
  const files = new Map<string, Promise<string[] | null>>();
  const read = (item: SampleItem): Promise<string[] | null> => {
    const key = `${item.repo}\0${item.path}`;
    const known = files.get(key) ?? git(join(reposDir, item.repo), ["show", `${item.commit}:${item.path}`]).then((text) => text.split("\n"), () => null);
    files.set(key, known);
    return known;
  };
  const found: PromptFunction[] = [];
  for (const item of items) {
    const code = item.commit === null ? undefined : (await read(item))?.slice(item.line - 1, item.endLine).join("\n");
    if (code !== undefined && code.trim() !== "") found.push({ subject: item.subject, repo: item.repo, path: item.path, name: item.name, code });
  }
  return found;
}

/** This function divides the functions of a batch, so the code of each call is not over `PROMPT_CODE_CHARS`. It leaves out a function that is too long alone. */
export function callsOf(functions: readonly PromptFunction[], limit: number = PROMPT_CODE_CHARS): PromptFunction[][] {
  const calls: PromptFunction[][] = [];
  let size = Infinity;
  for (const one of functions) {
    if (one.code.length > limit) continue;
    size += one.code.length;
    if (size > limit) {
      calls.push([]);
      size = one.code.length;
    }
    calls.at(-1)?.push(one);
  }
  return calls;
}

/** This function refuses an approval that the run cannot obey, and a file with the judgments of another prompt or model. */
function checkRun({ approval }: FanOutRunInput, rows: readonly JudgedRow[], ledger: readonly LedgerRow[]): void {
  if (approval.prompt !== PROMPT_VERSION) throw new Error(`The approval ${approval.id} is for the prompt ${approval.prompt}, and this version has the text of ${PROMPT_VERSION}.`);
  const other = rows.find((row) => row.prompt !== approval.prompt || row.model !== approval.model);
  if (other !== undefined) throw new Error(`The file of the judgments has rows of ${other.prompt} and ${other.model}. Give one file for each prompt and model.`);
  const [kept, counted] = [rows.filter((row) => row.approval === approval.id).length, batchesOf(ledger, approval.id).reduce((sum, row) => sum + row.judged, 0)];
  if (kept > counted) throw new Error(`The file of the judgments has ${kept} rows of the approval ${approval.id}, and the ledger counts ${counted}. Put the full ledger back.`);
}

/** One batch with its code, and its place in the ledger. */
interface OpenBatch {
  readonly functions: readonly PromptFunction[];
  readonly lines: number;
  readonly tokens: number;
}

/** This function puts the cause of a failed call on a span. The run does not throw for it, because the ledger keeps the call. */
function markFault(span: Span, fault: string | null): void {
  if (fault === null) return;
  span.setAttribute("error.type", "_OTHER");
  span.setStatus({ code: SpanStatusCode.ERROR, message: fault });
}

/** This function sends one batch to the model, in one span, and writes the ledger and the good answers. */
async function judgeBatch(input: FanOutRunInput, judge: Judge, { functions, lines, tokens }: OpenBatch): Promise<{ readonly judged: number; readonly tokens: number; readonly fault: string | null }> {
  const { approval, homes } = input;
  const meter = metrics.getMeter(ATLAS_SCOPE);
  const duration = meter.createHistogram(FAN_OUT_DURATION_METRIC, { unit: "s", description: "The duration of one call of the model of the fan-out." });
  const used = meter.createCounter(FAN_OUT_TOKENS_METRIC, { unit: "{token}", description: "The tokens of the judgments." });
  return await spanOf("codeatlas.fan_out.batch", async (span) => {
    const line = { approval: approval.id, batch: batchesOf(rowsOf(input.ledger, LedgerRowSchema), approval.id).length + 1, functions: functions.length, lines };
    append(input.ledger, [{ ...line, state: "start", tokens, judged: 0, at: new Date().toISOString() } satisfies LedgerRow]);
    const started = performance.now();
    const answer = await judge(promptText(homes, functions), approval.model).finally(() => duration.record((performance.now() - started) / 1000, { "gen_ai.request.model": approval.model }));
    const at = new Date().toISOString();
    const { labels, refused } = answersOf(answer.fault === undefined ? answer.text : "", homes, functions.map((one) => one.subject));
    const spent = answer.tokens ?? tokens;
    append(input.ledger, [{ ...line, state: "end", tokens: spent, judged: labels.length, at } satisfies LedgerRow]);
    const bySubject = new Map(functions.map((one) => [one.subject, one]));
    append(input.rows, labels.flatMap((label): JudgedRow[] => {
      const one = bySubject.get(label.subject);
      return one === undefined ? [] : [{ ...label, repo: one.repo, path: one.path, name: one.name, prompt: approval.prompt, model: approval.model, approval: approval.id, at }];
    }));
    used.add(spent, { "gen_ai.request.model": approval.model });
    span.setAttributes({ "gen_ai.request.model": approval.model, "codeatlas.fan_out.batch": line.batch, "codeatlas.fan_out.tokens": spent, "codeatlas.fan_out.judged": labels.length, "codeatlas.fan_out.refused": refused });
    const fault = answer.fault ?? (labels.length === 0 ? "The answer has no good label" : null);
    markFault(span, fault);
    return { judged: labels.length, tokens: spent, fault };
  });
}

/**
 * This function holds the ledger while `work` goes on, so two runs cannot use the same tokens. A run that stopped with no
 * end leaves the file `<ledger>.lock`, and a person removes it.
 */
async function withLedger<T>(ledger: string, work: () => Promise<T>): Promise<T> {
  const lock = `${ledger}.lock`;
  try {
    writeFileSync(lock, `${process.pid}\n`, { flag: "wx" });
  } catch (cause) {
    throw new Error(`The file ${lock} is there, or this run cannot write it. Remove it only when no other run uses the ledger.`, { cause });
  }
  try {
    return await work();
  } finally {
    rmSync(lock, { force: true });
  }
}

/** The counts of a run while it goes on. */
interface Counts {
  batches: number;
  judged: number;
  missing: number;
  unread: number;
  tokens: number;
}

/** This function gives the functions of each call, and counts the ones that no call gets. It reads the code of a batch only when the run needs it. */
async function* callsOfAll(batches: readonly (readonly SampleItem[])[], reposDir: string, counts: Counts): AsyncGenerator<PromptFunction[]> {
  for (const batch of batches) {
    const calls = callsOf(await codeOf(batch, reposDir));
    counts.unread += batch.length - calls.flat().length;
    yield* calls;
  }
}

/** This function gives the cause of the end of a run that had no fault and did not fill its budget. */
const endOf = ({ missing, unread }: Counts): FanOutStop => (missing + unread > 0 ? "open" : "done");

/** This function sends the batches one after the other, until the end of the batches, the budget or the first fault. */
async function sendBatches(batches: readonly (readonly SampleItem[])[], input: FanOutRunInput, judge: Judge, counts: Counts): Promise<{ readonly stop: FanOutStop; readonly fault: string | null }> {
  const { approval } = input;
  const frame = frameTokens(input.homes);
  for await (const functions of callsOfAll(batches, input.reposDir, counts)) {
    const lines = functions.reduce((sum, one) => sum + one.code.split("\n").length, 0);
    const ledger = rowsOf(input.ledger, LedgerRowSchema);
    const tokens = batchTokens(ledger, approval.id, lines, frame);
    if (spentOf(ledger, approval.id) + tokens > approval.tokens) return { stop: "budget", fault: null };
    const done = await judgeBatch(input, judge, { functions, lines, tokens });
    counts.batches += 1;
    counts.judged += done.judged;
    counts.missing += functions.length - done.judged;
    counts.tokens += done.tokens;
    if (done.fault !== null) return { stop: "fault", fault: done.fault };
  }
  return { stop: endOf(counts), fault: null };
}

/**
 * This function judges the open functions of `population` under the approval, in one span. It pays only for a function
 * with no judgment of this prompt and model. Each batch checks the budget again, so only the last call can go over its estimate.
 */
export async function runFanOut(population: readonly SampleItem[], input: FanOutRunInput, judge: Judge = claudeJudge): Promise<FanOutRunResult> {
  return await spanOf("codeatlas.fan_out.run", async (span) => {
    const { approval } = input;
    const rows = rowsOf(input.rows, JudgedRowSchema);
    const ledger = rowsOf(input.ledger, LedgerRowSchema);
    checkRun(input, rows, ledger);
    const left = Math.max(0, approval.tokens - spentOf(ledger, approval.id));
    const plan = planFanOut(population, rows, { prompt: approval.prompt, model: approval.model, budget: left, ...(input.batch === undefined ? {} : { batch: input.batch }) });
    const counts: Counts = { batches: 0, judged: 0, missing: 0, unread: 0, tokens: 0 };
    const end = await sendBatches(plan.batches, input, judge, counts);
    const stop = end.stop !== "fault" && plan.batches.flat().length < plan.open ? "budget" : end.stop;
    const counter = metrics.getMeter(ATLAS_SCOPE).createCounter(FAN_OUT_FUNCTIONS_METRIC, { unit: "{function}", description: "The functions of the fan-out run." });
    for (const outcome of ["judged", "missing", "unread"] as const) if (counts[outcome] > 0) counter.add(counts[outcome], { "codeatlas.fan_out.outcome": outcome });
    span.setAttributes({ "codeatlas.fan_out.stop": stop, "codeatlas.fan_out.batches": counts.batches, "codeatlas.fan_out.judged": counts.judged, "codeatlas.fan_out.tokens": counts.tokens });
    if (counts.unread > 0) diagnostic.warn(`The model did not get ${counts.unread} functions: no clone gives the code, or the code is too long.`, { "codeatlas.fan_out.unread": counts.unread });
    if (end.fault !== null) diagnostic.error(`The run stopped at a failed call: ${end.fault}.`, { "codeatlas.fan_out.batches": counts.batches });
    markFault(span, end.fault);
    return { stop, fault: end.fault, ...counts, spent: spentOf(rowsOf(input.ledger, LedgerRowSchema), approval.id), approved: approval.tokens };
  });
}

/** The files of a run, and the id of its approval. */
export interface FanOutRunFiles extends Omit<FanOutRunInput, "approval" | "homes" | "ledger"> {
  /** The file of the approvals, and the id of the approval in it. */
  readonly approvals: string;
  readonly approval: string;
}

/** This function judges the open functions of the catalog, with the population rule of the sample. It throws when the file has no such approval. */
export async function fanOutRun(q: CatalogQuery, files: FanOutRunFiles, judge?: Judge): Promise<FanOutRunResult> {
  const approval = FanOutApprovalsSchema.parse(JSON.parse(readFileSync(files.approvals, "utf8"))).find((row) => row.id === files.approval);
  if (approval === undefined) throw new Error(`The file ${files.approvals} has no approval ${files.approval}. A person approves the tokens before a run.`);
  const ledger = resolve(dirname(files.approvals), approval.ledger);
  const population = await populationOf(q);
  return await withLedger(ledger, () => runFanOut(population, { ...files, approval, ledger, homes: promptHomes() }, judge));
}

/**
 * This judge starts the Claude CLI one time for each batch. The run has no tool, no MCP server and no customization,
 * because the prompt has code of many authors. The tokens are the sum of all the kinds, with the cache.
 */
export const claudeJudge: Judge = async (prompt, model) => {
  const { record } = await runClaudeToEnd({ prompt, model, executableArgs: ["--safe-mode", "--tools", ""], strictMcpConfig: true, noSessionPersistence: true, timeoutMs: JUDGE_TIMEOUT_MS });
  const { input, output, cacheRead, cacheCreation } = record.tokens;
  const fault = record.isError ? (record.errors[0] ?? record.logs.at(-1) ?? record.subtype ?? `exit ${record.exitCode}`) : undefined;
  return { text: record.text ?? "", tokens: record.finished ? input + output + cacheRead + cacheCreation : null, fault };
};
