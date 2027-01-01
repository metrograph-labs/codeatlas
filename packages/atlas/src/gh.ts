/**
 * The one way that the atlas starts the GitHub CLI. A read tries again after a fault of GitHub or of the network. A 4xx
 * is an answer, so it fails at once. A write gets one try, because its fault can come after its work.
 *
 * The tries, the waits, the span and the metrics are `retryRead` of `@procedures/gh`. This module adds the error of the
 * atlas, the words of some more network faults and the lines for a person.
 */
import { commandFault, type ReadFaultKind } from "@procedures/gh/read-fault";
import { canPass, isReadCall, RETRY_DEFAULTS, retryRead } from "@procedures/gh/retry";
import { runCommand, type CommandResult } from "@procedures/shell/command";
import { notes } from "./print.ts";
import { CallError, type CallFault, type TryOptions } from "./tries.ts";

export { ATLAS_SCOPE } from "./tries.ts";

/** The most tries of one call, the first try included. */
export const GH_TRIES: number = RETRY_DEFAULTS.tries;

/** The time limit of one try. */
export const GH_TIMEOUT_MS: number = 120_000;

/** The time limit of one try that downloads an artifact. */
export const GH_DOWNLOAD_TIMEOUT_MS: number = 600_000;

/** The HTTP status that an error output names, the kind of the fault and if a new try can succeed. */
export interface GhFault extends CallFault {
  readonly kind: ReadFaultKind;
}

/** A call of the GitHub CLI that failed. */
export class GhError extends CallError {
  /** The kind of the fault, in the words of `@procedures/gh/read-fault`. */
  readonly kind: ReadFaultKind;

  constructor(command: string, stderr: string, fault: GhFault) {
    super(command, stderr, fault);
    this.name = "GhError";
    this.kind = fault.kind;
  }
}

const STATUS = /\bHTTP (\d{3})\b|\bstatus code:? (\d{3})\b/;

/** The words of a fault that `commandFault` does not know: faults of the network in the words of Go, and a query that GitHub stopped. */
const MORE_WORDS: readonly (readonly [ReadFaultKind, RegExp])[] = [
  ["timeout", /time(?:d )?-?out\b|deadline exceeded/i],
  ["no-link", /connection (?:reset|refused|closed)|\bEOF$|broken pipe|temporary failure in name resolution|server misbehaving/im],
  ["server-error", /something went wrong while executing your query/i],
];

/** This function gives the kind of a fault. `commandFault` decides first, then the status, then the words of `MORE_WORDS`. */
function kindOf(stderr: string, status: number | null): ReadFaultKind {
  const kind = commandFault({ code: 1, stdout: "", stderr })?.kind ?? "failed";
  if (kind !== "failed") return kind;
  if (status !== null) return status >= 500 ? "server-error" : status >= 400 ? "client-error" : kind;
  return MORE_WORDS.find(([, words]) => words.test(stderr))?.[0] ?? kind;
}

/**
 * This function reads the fault of an error output of the GitHub CLI. With an HTTP status, only a 5xx is transient.
 * A rate limit is not transient. An error output with no status is transient only when it has the words of a network fault.
 */
export function ghFault(stderr: string): GhFault {
  const match = STATUS.exec(stderr);
  const status = match === null ? null : Number(match[1] ?? match[2]);
  const kind = kindOf(stderr, status);
  return { status, kind, transient: canPass({ kind, text: stderr }) };
}

/** The options of one call. The tests give the clock, the random numbers and the program. */
export interface GhOptions extends TryOptions {
  /** The time limit of one try, in milliseconds. */
  readonly timeoutMs?: number | undefined;
  /** This function starts the program one time. The default starts `gh` with no shell. */
  readonly run?: ((args: readonly string[], timeoutMs: number) => Promise<CommandResult>) | undefined;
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

/** This function gives the error of a try that failed. */
function errorOf(command: string, result: CommandResult, timeoutMs: number): GhError {
  if (result.timedOut === true) return new GhError(command, `The time-out of ${timeoutMs / 1000} s stopped ${command}.`, { status: null, kind: "timeout", transient: true });
  if (result.truncated !== undefined) return new GhError(command, `The output of ${command} is longer than the limit.`, { status: null, kind: "failed", transient: false });
  return new GhError(command, result.stderr, ghFault(result.stderr));
}

/** This function tells if a second try does no harm: for a read, and for the download of an artifact, which `isReadCall` does not know. */
const isRepeatable = (args: readonly string[]): boolean => isReadCall(args) || (args[0] === "run" && args[1] === "download");

/** This function gives the arguments that name a call in the telemetry. The template of `retryRead` keeps the path of a file, so that path goes out here. */
const namedArgs = (args: readonly string[]): string[] => args.map((arg) => arg.replace(/^(\/?repos\/[^/]+\/[^/]+\/contents\/).+$/, "$1{path}"));

/**
 * This function starts the GitHub CLI and gives its output. After a 5xx, a time-out or a fault of the network, a read
 * tries again, to `GH_TRIES` tries. It throws a `GhError` after the last try, and at once after each other failure.
 */
export async function gh(args: readonly string[], options: GhOptions = {}): Promise<string> {
  const timeoutMs = options.timeoutMs ?? GH_TIMEOUT_MS;
  const run = options.run ?? start;
  const log = options.log ?? notes.line;
  const command = ghCommand(args);
  const repeatable = isRepeatable(args);
  const tries = options.tries ?? GH_TRIES;
  const read = async (attempt: number): Promise<string> => {
    const result = await run(args, timeoutMs);
    if (result.success && result.truncated === undefined) return result.stdout;
    const error = errorOf(command, result, timeoutMs);
    // The record of `retryRead` has no text of the program. This line is for the person who reads the output of the command
    if (error.transient && repeatable && attempt < tries) log(`${error.message}. Try ${attempt} of ${tries} failed, so the call starts again.`);
    throw error;
  };
  return await retryRead(namedArgs(args), read, {
    policy: { ...RETRY_DEFAULTS, tries },
    repeatable,
    faultOf: (error) => (error instanceof GhError ? { kind: error.kind, text: error.message } : null),
    clock: options.clock,
    random: options.random,
  });
}
