/**
 * The one way that the atlas starts the GitHub CLI. GitHub gives a 5xx or a time-out at times, and one such reply must
 * not end a scheduled run. Thus a call tries again after a fault of GitHub or of the network. A 4xx is an answer, so it
 * fails at once.
 *
 * Each call has one span and each try counts in one metric. With no SDK, the calls of the OpenTelemetry API do nothing.
 */
import { SeverityNumber, SpanKind, SpanStatusCode, context, logs, metrics, trace, type Attributes } from "@opentelemetry/api";
import { runCommand, type CommandResult } from "@procedures/shell/command";
import { retry, type Clock } from "@mark1russell7/service";
import { notes } from "./print.ts";

/** The name of the instrumentation scope of the atlas. */
export const ATLAS_SCOPE: string = "@mark1russell7/codeatlas";

/** The most tries of one call, the first try included. */
export const GH_TRIES: number = 4;

/** The backoff between two tries: 1 s, 2 s and 4 s, each with a random part of up to a half. */
export const GH_BACKOFF = { base: 1_000, factor: 2, cap: 30_000, jitter: { kind: "subtract", fraction: 0.5 } } as const;

/** The time limit of one try. */
export const GH_TIMEOUT_MS: number = 120_000;

/** The time limit of one try that downloads an artifact. */
export const GH_DOWNLOAD_TIMEOUT_MS: number = 600_000;

/** The metric that counts the tries of the GitHub CLI, by the command and the outcome of the try. */
export const GH_TRIES_METRIC: string = "codeatlas.gh.tries";

/** The metric of the duration of a call with all its tries, in seconds. */
export const GH_DURATION_METRIC: string = "codeatlas.gh.duration";

/** A call of the GitHub CLI that failed: the first line of its reason, its error output and the HTTP status that it names. */
export class GhError extends Error {
  readonly stderr: string;
  readonly status: number | null;
  /** True when a new try can succeed: a 5xx, a time-out or a fault of the network. */
  readonly transient: boolean;

  constructor(command: string, stderr: string, fault: GhFault) {
    const line = stderr.trim().split(/\r?\n/)[0] ?? "";
    super(`${command} failed: ${line === "" ? "no reason" : line}`);
    this.name = "GhError";
    this.stderr = stderr;
    this.status = fault.status;
    this.transient = fault.transient;
  }
}

/** The HTTP status that an error output names, and if a new try can succeed. */
export interface GhFault {
  readonly status: number | null;
  readonly transient: boolean;
}

const STATUS = /\bHTTP (\d{3})\b|\bstatus code:? (\d{3})\b/;

/** The faults of the network in the words of Go, and the time-out of a query on the side of GitHub. */
const NETWORK_FAULT =
  /time(?:d )?-?out\b|deadline exceeded|connection (?:reset|refused|closed)|unexpected EOF|\bEOF$|broken pipe|temporary failure in name resolution|server misbehaving|error connecting to|something went wrong while executing your query/im;

/**
 * This function reads the fault of an error output of the GitHub CLI. The first HTTP status decides: only a 5xx is
 * transient. An error output with no status is transient only when it has the words of a network fault.
 */
export function ghFault(stderr: string): GhFault {
  const match = STATUS.exec(stderr);
  if (match !== null) {
    const status = Number(match[1] ?? match[2]);
    return { status, transient: status >= 500 };
  }
  return { status: null, transient: NETWORK_FAULT.test(stderr) };
}

/** The options of one call. The tests give the clock, the random numbers and the program. */
export interface GhOptions {
  /** The time limit of one try, in milliseconds. */
  readonly timeoutMs?: number | undefined;
  readonly clock?: Clock | undefined;
  readonly random?: (() => number) | undefined;
  /** This function starts the program one time. The default starts `gh` with no shell. */
  readonly run?: ((args: readonly string[], timeoutMs: number) => Promise<CommandResult>) | undefined;
  /** This function gets one line for each try that failed and starts again. The default writes it to the standard error. */
  readonly log?: ((line: string) => void) | undefined;
}

/** A call of the GitHub CLI: the arguments give the output. */
export type GhCall = (args: readonly string[], options?: GhOptions) => Promise<string>;

/** This function gives the command of the arguments: the words before the first option or path, at most two. */
export function ghCommand(args: readonly string[]): string {
  const words: string[] = [];
  for (const arg of args.slice(0, args[0] === "api" ? 1 : 2)) {
    if (!/^[a-z][a-z-]*$/.test(arg)) break;
    words.push(arg);
  }
  return ["gh", ...words].join(" ");
}

const start = (args: readonly string[], timeoutMs: number): Promise<CommandResult> => runCommand("gh", { args, timeout: timeoutMs, maxOutputBytes: 256 * 1024 * 1024 });

/**
 * This function starts the GitHub CLI and gives its output. After a 5xx, a time-out or a fault of the network it
 * tries again, to `GH_TRIES` tries. It throws a `GhError` after the last try, and at once after each other failure.
 */
export async function gh(args: readonly string[], options: GhOptions = {}): Promise<string> {
  const command = ghCommand(args);
  const timeoutMs = options.timeoutMs ?? GH_TIMEOUT_MS;
  const run = options.run ?? start;
  const log = options.log ?? notes.line;
  const meter = metrics.getMeter(ATLAS_SCOPE);
  const tries = meter.createCounter(GH_TRIES_METRIC, { unit: "{try}", description: "The tries of the calls of the GitHub CLI." });
  const duration = meter.createHistogram(GH_DURATION_METRIC, { unit: "s", description: "The duration of a call of the GitHub CLI with all its tries." });
  const attributes: Attributes = { "process.executable.name": "gh", "codeatlas.gh.command": command };
  const started = performance.now();
  return await trace.getTracer(ATLAS_SCOPE).startActiveSpan(command, { kind: SpanKind.CLIENT, attributes }, async (span) => {
    let count = 0;
    let outcome = "ok";
    const once = async (attempt: number): Promise<string> => {
      count = attempt;
      const result = await run(args, timeoutMs);
      if (result.success && result.truncated === undefined) {
        tries.add(1, { "codeatlas.gh.command": command, "codeatlas.gh.outcome": "ok" });
        return result.stdout;
      }
      const reason = result.timedOut === true ? `The time-out of ${timeoutMs / 1000} s stopped ${command}.` : result.truncated === undefined ? result.stderr : `The output of ${command} is longer than the limit.`;
      const fault: GhFault = result.timedOut === true ? { status: null, transient: true } : result.truncated === undefined ? ghFault(reason) : { status: null, transient: false };
      const error = new GhError(command, reason, fault);
      tries.add(1, { "codeatlas.gh.command": command, "codeatlas.gh.outcome": error.transient ? "transient" : "failed" });
      if (error.transient && attempt < GH_TRIES) {
        const line = `${error.message}. Try ${attempt} of ${GH_TRIES} failed, so the call starts again.`;
        // The record carries the trace of the call. The line is for the person who reads the output of the command.
        logs.getLogger(ATLAS_SCOPE).emit({
          eventName: "codeatlas.gh.retry",
          severityNumber: SeverityNumber.WARN,
          severityText: "WARN",
          body: line,
          // The program has no context manager, so the record gets its span here
          context: trace.setSpan(context.active(), span),
          attributes: { ...attributes, "codeatlas.gh.try": attempt, "error.type": error.status === null ? "transient" : String(error.status) },
        });
        log(line);
      }
      throw error;
    };
    try {
      return await retry(once, {
        ...GH_BACKOFF,
        tries: GH_TRIES,
        retryable: (error) => error instanceof GhError && error.transient,
        clock: options.clock,
        random: options.random,
      });
    } catch (error) {
      outcome = error instanceof GhError && error.transient ? "transient" : "failed";
      const status = error instanceof GhError ? error.status : null;
      span.setAttribute("error.type", status === null ? outcome : String(status));
      span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally {
      span.setAttribute("codeatlas.gh.tries", count);
      span.end();
      duration.record((performance.now() - started) / 1000, { "codeatlas.gh.command": command, "codeatlas.gh.outcome": outcome });
    }
  });
}
