/**
 * A helper of the tests: it starts one step of an action of this repository, as GitHub starts it. Thus a test reads the
 * script of `action.yml` and not a copy of it.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { delimiter, join } from "node:path";
import { text } from "node:stream/consumers";

/** The root of this repository. */
const ROOT = join(import.meta.dirname, "../../../..");

/** The result of a step: its exit code, its output, and the two files that GitHub reads after it. */
export interface StepResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly output: string;
  readonly summary: string;
}

/** This function gives the environment of the tests with the programs of the folder `bin` before all others. */
export const withPrograms = (bin: string, more: Readonly<Record<string, string>> = {}): Record<string, string | undefined> => ({ ...process.env, PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`, ...more });

/** This function gives the script of a step of an action, by the name of the step. */
export function scriptOf(action: string, step: string): string {
  const text = readFileSync(join(ROOT, ".github/actions", action, "action.yml"), "utf8");
  const block = text.slice(text.indexOf(`name: ${step}`)).split("      run: |\n")[1] ?? "";
  const lines = block.split("\n");
  const end = lines.findIndex((line) => line !== "" && !line.startsWith("        "));
  return lines.slice(0, end < 0 ? undefined : end).map((line) => line.slice(8)).join("\n");
}

/** The start of one step: the arguments of its shell, its environment, and the read of the two files after it. */
interface StepStart {
  readonly args: string[];
  readonly env: Record<string, string | undefined>;
  readonly files: () => Pick<StepResult, "output" | "summary">;
}

/** This function gives the start of a step for `shell: bash`: the shell stops at the first error. The files of the step are in `bin`/temp, and each start has new ones. */
function stepStart(script: string, bin: string, env: Readonly<Record<string, string>>): StepStart {
  const temp = join(bin, "temp");
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(temp, { recursive: true });
  const files = { GITHUB_OUTPUT: join(temp, "output"), GITHUB_STEP_SUMMARY: join(temp, "summary") };
  const read = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "");
  return {
    args: ["--noprofile", "--norc", "-eo", "pipefail", "-c", script],
    env: withPrograms(bin, { ATLAS: ROOT, RUNNER_TEMP: temp, ...files, ...env }),
    files: () => ({ output: read(files.GITHUB_OUTPUT), summary: read(files.GITHUB_STEP_SUMMARY) }),
  };
}

/** This function starts a script as GitHub starts it, and waits for its end. */
export function startStep(script: string, bin: string, env: Readonly<Record<string, string>>): StepResult {
  const start = stepStart(script, bin, env);
  const result = spawnSync("bash", start.args, { encoding: "utf8", env: start.env });
  return { status: result.status, stdout: result.stdout, ...start.files() };
}

/** This function does the same and does not block the test, so a server of the test can answer the step. The field `stdout` has the error output too. */
export async function runStep(script: string, bin: string, env: Readonly<Record<string, string>>): Promise<StepResult> {
  const start = stepStart(script, bin, env);
  const child = spawn("bash", start.args, { env: start.env, stdio: ["ignore", "pipe", "pipe"] });
  const ended = new Promise<number | null>((resolve, reject) => child.once("error", reject).once("close", resolve));
  const [status, stdout, stderr] = await Promise.all([ended, text(child.stdout), text(child.stderr)]);
  return { status, stdout: stdout + stderr, ...start.files() };
}
