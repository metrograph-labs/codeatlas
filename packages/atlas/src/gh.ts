/**
 * The one way that the atlas starts the GitHub CLI. A call tries again after a fault of GitHub or of the network. A 4xx
 * is an answer, so it fails at once. The tries, the span and the metrics come from `tries.ts`.
 */
import { runCommand, type CommandResult } from "@procedures/shell/command";
import { CALL_BACKOFF, CALL_TRIES, CallError, callWithTries, type CallFault, type TryOptions } from "./tries.ts";

export { ATLAS_SCOPE } from "./tries.ts";

/** The most tries of one call, the first try included. */
export const GH_TRIES: number = CALL_TRIES;

/** The backoff between two tries: 1 s, 2 s and 4 s, each with a random part of up to a half. */
export const GH_BACKOFF: typeof CALL_BACKOFF = CALL_BACKOFF;

/** The time limit of one try. */
export const GH_TIMEOUT_MS: number = 120_000;

/** The time limit of one try that downloads an artifact. */
export const GH_DOWNLOAD_TIMEOUT_MS: number = 600_000;

/** The metric that counts the tries of the GitHub CLI, by the command and the outcome of the try. */
export const GH_TRIES_METRIC: string = "codeatlas.gh.tries";

/** The metric of the duration of a call with all its tries, in seconds. */
export const GH_DURATION_METRIC: string = "codeatlas.gh.duration";

/** A call of the GitHub CLI that failed. */
export class GhError extends CallError {
  constructor(command: string, stderr: string, fault: GhFault) {
    super(command, stderr, fault);
    this.name = "GhError";
  }
}

/** The HTTP status that an error output names, and if a new try can succeed. */
export type GhFault = CallFault;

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

/**
 * This function starts the GitHub CLI and gives its output. After a 5xx, a time-out or a fault of the network it
 * tries again, to `GH_TRIES` tries. It throws a `GhError` after the last try, and at once after each other failure.
 */
export async function gh(args: readonly string[], options: GhOptions = {}): Promise<string> {
  const timeoutMs = options.timeoutMs ?? GH_TIMEOUT_MS;
  const run = options.run ?? start;
  return await callWithTries(
    { executable: "gh", title: "the GitHub CLI", prefix: "codeatlas.gh", fault: ghFault, error: GhError },
    { command: ghCommand(args), timeoutMs, tries: options.tries, start: () => run(args, timeoutMs), clock: options.clock, random: options.random, log: options.log },
  );
}
