/**
 * The clone of one repository of GitHub. A fault of GitHub or of the network gives a new try, as for the GitHub CLI.
 * A clone that stops can leave a part of the folder, so the call removes the folder after each failure.
 */
import { existsSync, rmSync } from "node:fs";
import { runCommand, type CommandResult } from "@procedures/shell/command";
import { CallError, callWithTries, type CallFault, type TryOptions } from "./tries.ts";

/**
 * The time limit of a clone, for the case that git itself does not end. A clone that is slow and goes on must not start
 * again from zero, so this limit gives no new try. `CLONE_STALL_S` finds a lost connection before it.
 */
export const CLONE_TIMEOUT_MS: number = 900_000;

/** The seconds with no data after which git stops a transfer. That is a fault of the network, so the clone starts again. */
export const CLONE_STALL_S: number = 120;

/** The metric that counts the tries of a clone, by the outcome of the try. */
export const GIT_TRIES_METRIC: string = "codeatlas.git.tries";

/** The metric of the duration of a clone with all its tries, in seconds. */
export const GIT_DURATION_METRIC: string = "codeatlas.git.duration";

/** A call of git that failed. */
export class GitError extends CallError {
  constructor(command: string, stderr: string, fault: CallFault) {
    super(command, stderr, fault);
    this.name = "GitError";
  }
}

const STATUS = /\b(?:returned error|HTTP(?: code)?):? (\d{3})\b/;

/** The faults of the network in the words of git, of curl and of the TLS library. */
const NETWORK_FAULT =
  /could not resolve host|couldn't connect to server|failed to connect to|connection (?:reset|refused|closed|timed out)|time(?:d )?-?out\b|early EOF|unexpected disconnect|the remote end hung up|RPC failed|empty reply from server|unexpected EOF|gnutls_handshake|SSL_(?:connect|read)|TLS connect error|operation too slow/i;

/**
 * This function reads the fault of an error output of git. The first HTTP status decides: a 5xx and a 429 are transient.
 * An error output with no status is transient only when it has the words of a network fault.
 */
export function gitFault(stderr: string): CallFault {
  const match = STATUS.exec(stderr);
  if (match === null) return { status: null, transient: NETWORK_FAULT.test(stderr) };
  const status = Number(match[1]);
  return { status, transient: status >= 500 || status === 429 };
}

/** The options of one clone. */
export interface GitCloneOptions extends TryOptions {
  /** This function starts git one time. The default starts `git` with no shell and no question for a password. */
  readonly run?: ((args: readonly string[], timeoutMs: number) => Promise<CommandResult>) | undefined;
}

// The words of a fault are English only with the locale C
const start = (args: readonly string[], timeoutMs: number): Promise<CommandResult> => runCommand("git", { args, timeout: timeoutMs, env: { GIT_TERMINAL_PROMPT: "0", GIT_HTTP_LOW_SPEED_LIMIT: "1", GIT_HTTP_LOW_SPEED_TIME: String(CLONE_STALL_S), LC_ALL: "C" } });

/**
 * This function clones `url` into the new folder `target`, with the arguments `args`. It throws a `GitError` with the
 * reason of git, and it then leaves no folder. It refuses a `target` that exists, because a failure removes the folder.
 */
export async function gitClone(url: string, target: string, args: readonly string[], options: GitCloneOptions = {}): Promise<void> {
  if (existsSync(target)) throw new Error(`The folder ${target} exists, so git does not clone into it.`);
  const run = options.run ?? start;
  await callWithTries(
    { executable: "git", title: "git", prefix: "codeatlas.git", fault: gitFault, error: GitError },
    {
      command: "git clone",
      timeoutMs: CLONE_TIMEOUT_MS,
      retryTimeout: false,
      attributes: { "vcs.repository.url.full": url },
      start: async () => {
        // "--" ends the options: git reads the URL and the folder only as arguments
        const result = await run(["clone", "--quiet", ...args, "--", url, target], CLONE_TIMEOUT_MS);
        if (!result.success) rmSync(target, { recursive: true, force: true });
        return result;
      },
      clock: options.clock,
      random: options.random,
      log: options.log,
    },
  );
}
