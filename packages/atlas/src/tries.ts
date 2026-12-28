/**
 * The one way that the atlas tries a program of others again. GitHub gives a 5xx or a time-out at times, and one such
 * reply must not end a scheduled run. A call tries again after a transient fault, and it fails at once after each other.
 *
 * Each call has one span and each try counts in one metric. With no SDK, the calls of the OpenTelemetry API do nothing.
 */
import { SpanKind, SpanStatusCode, context, metrics, trace } from "@opentelemetry/api";
import { diagnostics } from "@mark1russell7/otel-ts/log";
import type { CommandResult } from "@procedures/shell/command";
import { retry, type Clock } from "@mark1russell7/service";
import { notes } from "./print.ts";

/** The name of the instrumentation scope of the atlas. */
export const ATLAS_SCOPE: string = "@mark1russell7/codeatlas";

const diagnostic = diagnostics(ATLAS_SCOPE);

/** The most tries of one call, the first try included. */
export const CALL_TRIES: number = 4;

/** The backoff between two tries: 1 s, 2 s and 4 s, each with a random part of up to a half. */
export const CALL_BACKOFF = { base: 1_000, factor: 2, cap: 30_000, jitter: { kind: "subtract", fraction: 0.5 } } as const;

/** The HTTP status that an error output names, and if a new try can succeed. */
export interface CallFault {
  readonly status: number | null;
  readonly transient: boolean;
}

/** A call of a program that failed: the first line of its reason, its error output and the HTTP status that it names. */
export class CallError extends Error {
  readonly stderr: string;
  readonly status: number | null;
  /** True when a new try can succeed: a 5xx, a time-out or a fault of the network. */
  readonly transient: boolean;

  constructor(command: string, stderr: string, fault: CallFault) {
    const line = stderr.trim().split(/\r?\n/)[0] ?? "";
    super(`${command} failed: ${line === "" ? "no reason" : line}`);
    this.name = "CallError";
    this.stderr = stderr;
    this.status = fault.status;
    this.transient = fault.transient;
  }
}

/** The options of a call: its tries, and the clock, the random numbers and the lines for a person that the tests give. */
export interface TryOptions {
  /** The most tries of the call. The default is `CALL_TRIES`. A call that makes something has 1, because its fault can come after its work. */
  readonly tries?: number | undefined;
  readonly clock?: Clock | undefined;
  readonly random?: (() => number) | undefined;
  /** This function gets one line for each try that failed and starts again. The default writes it to the standard error. */
  readonly log?: ((line: string) => void) | undefined;
}

/** A program that the atlas starts: its name, the prefix of its telemetry and how to read its error output. */
export interface TriedProgram {
  /** The name of the program file, for example `git`. */
  readonly executable: string;
  /** The program in the words of the metrics, for example "the GitHub CLI". */
  readonly title: string;
  /** The start of each name of its attributes and metrics, for example `codeatlas.gh`. */
  readonly prefix: string;
  /** This function reads the fault of an error output. */
  readonly fault: (stderr: string) => CallFault;
  /** The class of its errors. */
  readonly error: new (command: string, stderr: string, fault: CallFault) => CallError;
}

/** One call of a program. */
export interface TriedCall extends TryOptions {
  /** The words of the command with no path and no login. They are the name of the span and an attribute of the metrics. */
  readonly command: string;
  /** The time limit of one try, in milliseconds. */
  readonly timeoutMs: number;
  /** True when a call that its time limit stopped starts again. The default is true. */
  readonly retryTimeout?: boolean | undefined;
  /** More attributes of the span. The metrics do not get them. */
  readonly attributes?: Readonly<Record<string, string>> | undefined;
  /** This function starts the program one time. */
  readonly start: () => Promise<CommandResult>;
}

/**
 * This function starts a program and gives its output. After a transient fault it tries again, to the most tries of the call.
 * It throws the error of the program after the last try, and at once after each other failure.
 */
export async function callWithTries(program: TriedProgram, call: TriedCall): Promise<string> {
  const { command, timeoutMs } = call;
  const { prefix } = program;
  const log = call.log ?? notes.line;
  const most = call.tries ?? CALL_TRIES;
  const meter = metrics.getMeter(ATLAS_SCOPE);
  const tries = meter.createCounter(`${prefix}.tries`, { unit: "{try}", description: `The tries of the calls of ${program.title}.` });
  const duration = meter.createHistogram(`${prefix}.duration`, { unit: "s", description: `The duration of a call of ${program.title} with all its tries.` });
  const attributes: Readonly<Record<string, string>> = { ...call.attributes, "process.executable.name": program.executable, [`${prefix}.command`]: command };
  const started = performance.now();
  return await trace.getTracer(ATLAS_SCOPE).startActiveSpan(command, { kind: SpanKind.CLIENT, attributes }, async (span) => {
    let count = 0;
    let outcome = "ok";
    const once = async (attempt: number): Promise<string> => {
      count = attempt;
      const result = await call.start();
      if (result.success && result.truncated === undefined) {
        tries.add(1, { [`${prefix}.command`]: command, [`${prefix}.outcome`]: "ok" });
        return result.stdout;
      }
      const reason = result.timedOut === true ? `The time-out of ${timeoutMs / 1000} s stopped ${command}.` : result.truncated === undefined ? result.stderr : `The output of ${command} is longer than the limit.`;
      const fault: CallFault = result.timedOut === true ? { status: null, transient: call.retryTimeout ?? true } : result.truncated === undefined ? program.fault(reason) : { status: null, transient: false };
      const error = new program.error(command, reason, fault);
      tries.add(1, { [`${prefix}.command`]: command, [`${prefix}.outcome`]: error.transient ? "transient" : "failed" });
      if (error.transient && attempt < most) {
        const line = `${error.message}. Try ${attempt} of ${most} failed, so the call starts again.`;
        // The record takes its trace from the active context. An SDK with a context manager gives the link to the span.
        // The line is for the person who reads the output of the command.
        context.with(trace.setSpan(context.active(), span), () => {
          diagnostic.warn(line, { ...attributes, [`${prefix}.try`]: attempt, "error.type": error.status === null ? "transient" : String(error.status) });
        });
        log(line);
      }
      throw error;
    };
    try {
      return await retry(once, {
        ...CALL_BACKOFF,
        tries: most,
        retryable: (error) => error instanceof CallError && error.transient,
        clock: call.clock,
        random: call.random,
      });
    } catch (error) {
      outcome = error instanceof CallError && error.transient ? "transient" : "failed";
      const status = error instanceof CallError ? error.status : null;
      span.setAttribute("error.type", status === null ? outcome : String(status));
      span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally {
      span.setAttribute(`${prefix}.tries`, count);
      span.end();
      duration.record((performance.now() - started) / 1000, { [`${prefix}.command`]: command, [`${prefix}.outcome`]: outcome });
    }
  });
}
