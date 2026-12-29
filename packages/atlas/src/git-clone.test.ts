import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { SpanStatusCode, context } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import type { CommandResult } from "@procedures/shell/command";
import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { clonePublic, cloneStop } from "./clone.ts";
import { GIT_DURATION_METRIC, GIT_TRIES_METRIC, GitError, gitClone, gitFault, type GitCloneOptions } from "./git-clone.ts";
import { CALL_TRIES } from "./tries.ts";

const UNAVAILABLE = "fatal: unable to access 'https://github.com/o/a.git/': The requested URL returned error: 503\n";
const NOT_FOUND = "remote: Repository not found.\nfatal: repository 'https://github.com/o/a.git/' not found\n";
const NO_PASSWORD = "fatal: could not read Username for 'https://github.com': terminal prompts disabled\n";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-clone-"));
  dirs.push(dir);
  return dir;
};

const result = (stderr: string): CommandResult => ({ exitCode: stderr === "" ? 0 : 128, stdout: "", stderr, duration: 1, success: stderr === "" });

/** A git whose clones give the faults `replies` in turn. An empty reply is a success. Each clone makes a part of the folder. */
function scripted(...replies: readonly string[]) {
  const seen = { calls: [] as (readonly string[])[], before: [] as boolean[], waits: [] as number[], lines: [] as string[] };
  const options: GitCloneOptions = {
    run: async (args) => {
      const target = args.at(-1)!;
      seen.before.push(existsSync(target));
      mkdirSync(target, { recursive: true });
      return result(replies[Math.min(seen.calls.push(args), replies.length) - 1]!);
    },
    clock: {
      now: () => 0,
      after: (ms, run) => {
        seen.waits.push(ms);
        queueMicrotask(run);
        return () => {};
      },
    },
    random: () => 0,
    log: (line) => seen.lines.push(line),
  };
  return { options, seen };
}

const errorOf = async (call: Promise<unknown>): Promise<unknown> =>
  await call.then(
    () => undefined,
    (reason: unknown) => reason,
  );

describe("gitClone", () => {
  it("tries again after a 503 with no old folder, and ends the options before the URL", async () => {
    const target = join(folder(), "a");
    const { options, seen } = scripted(UNAVAILABLE, UNAVAILABLE, "");
    await gitClone("https://github.com/o/a.git", target, ["--filter=blob:none"], options);
    expect(seen.calls).toEqual(Array.from({ length: 3 }, () => ["clone", "--quiet", "--filter=blob:none", "--", "https://github.com/o/a.git", target]));
    expect(seen.before).toEqual([false, false, false]);
    expect(seen.waits).toEqual([1_000, 2_000]);
    expect(seen.lines[0]).toContain("returned error: 503. Try 1 of 4 failed, so the call starts again.");
    expect(existsSync(target)).toBe(true);
  });

  it("fails at once for a repository that does not exist, and leaves no folder", async () => {
    const target = join(folder(), "a");
    const { options, seen } = scripted(NOT_FOUND);
    const error = await errorOf(gitClone("https://github.com/o/a.git", target, [], options));
    expect(error).toBeInstanceOf(GitError);
    expect(error).toMatchObject({ transient: false, message: "git clone failed: remote: Repository not found." });
    expect([seen.calls.length, existsSync(target)]).toEqual([1, false]);
  });

  it("stops after the last try", async () => {
    const { options, seen } = scripted(UNAVAILABLE);
    expect(await errorOf(gitClone("u", join(folder(), "a"), [], options))).toMatchObject({ status: 503, transient: true });
    expect(seen.calls).toHaveLength(CALL_TRIES);
  });

  it("does not start a slow clone again after the time limit, and leaves no folder", async () => {
    const target = join(folder(), "a");
    let starts = 0;
    const run = async (): Promise<CommandResult> => {
      starts += 1;
      mkdirSync(target);
      return { ...result("stopped"), timedOut: true };
    };
    expect(await errorOf(gitClone("u", target, [], { ...scripted("").options, run }))).toMatchObject({ transient: false, message: "git clone failed: The time-out of 900 s stopped git clone." });
    expect([starts, existsSync(target)]).toEqual([1, false]);
  });

  it("refuses a folder that exists, and keeps it", async () => {
    const target = folder();
    const { options, seen } = scripted(NOT_FOUND);
    expect(await errorOf(gitClone("u", target, [], options))).toMatchObject({ message: expect.stringContaining("exists") });
    expect([seen.calls.length, existsSync(target)]).toEqual([0, true]);
  });

  it("has one span with the URL and the count of its tries, and no URL in a metric", async () => {
    const capture = captureTelemetry();
    capture.register();
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    try {
      await gitClone("https://github.com/o/a.git", join(folder(), "a"), [], scripted(UNAVAILABLE, "").options);
      await errorOf(gitClone("https://github.com/o/b.git", join(folder(), "b"), [], scripted(NOT_FOUND).options));
      const spans = await capture.spans();
      expect(spans.map((s) => [s.name, s.attributes["vcs.repository.url.full"], s.attributes["codeatlas.git.tries"], s.attributes["error.type"], s.status.code])).toEqual([
        ["git clone", "https://github.com/o/a.git", 2, undefined, SpanStatusCode.UNSET],
        ["git clone", "https://github.com/o/b.git", 1, "failed", SpanStatusCode.ERROR],
      ]);
      const records = await capture.logRecords();
      expect(records.map((r) => [r.severityText, r.attributes["codeatlas.git.try"], r.attributes["error.type"], r.spanContext?.traceId])).toEqual([["WARN", 1, "503", spans[0]?.spanContext().traceId]]);
      const points = (await capture.metricPoints()).filter((p) => p.name === GIT_TRIES_METRIC || p.name === GIT_DURATION_METRIC);
      expect(new Set(points.map((p) => `${p.name} ${p.attributes["codeatlas.git.outcome"]}`))).toEqual(
        new Set([`${GIT_TRIES_METRIC} transient`, `${GIT_TRIES_METRIC} ok`, `${GIT_TRIES_METRIC} failed`, `${GIT_DURATION_METRIC} ok`, `${GIT_DURATION_METRIC} failed`]),
      );
      expect(JSON.stringify(points.map((p) => p.attributes))).not.toContain("github.com");
    } finally {
      context.disable();
      await capture.shutdown();
    }
  });
});

describe("gitFault", () => {
  it("reads the forms of the errors of git", () => {
    for (const text of [
      UNAVAILABLE,
      "error: RPC failed; HTTP 502 curl 22 The requested URL returned error: 502",
      "error: RPC failed; curl 92 HTTP/2 stream 5 was not closed cleanly: CANCEL (err 8)",
      "fatal: unable to access 'https://github.com/o/a.git/': Could not resolve host: github.com",
      "fatal: unable to access 'https://github.com/o/a.git/': Failed to connect to github.com port 443 after 130 ms: Couldn't connect to server",
      "fatal: unable to access 'https://github.com/o/a.git/': Recv failure: Connection reset by peer",
      "fatal: unable to access 'https://github.com/o/a.git/': Operation too slow. Less than 1 bytes/sec transferred the last 120 seconds",
      "fatal: early EOF",
      "fatal: the remote end hung up unexpectedly",
    ]) {
      expect([text, gitFault(text).transient]).toEqual([text, true]);
    }
    for (const text of [NOT_FOUND, NO_PASSWORD, "fatal: destination path 'a' already exists and is not an empty directory.", ""]) {
      expect([text, gitFault(text).transient]).toEqual([text, false]);
    }
  });

  it("decides by the status for each status, with each text around it", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 100, max: 599 }), fc.constantFrom("Connection reset by peer", "early EOF", ""), (status, words) => {
        expect(gitFault(`fatal: unable to access 'x': The requested URL returned error: ${status} ${words}`)).toEqual({ status, transient: status >= 500 || status === 429 });
      }),
    );
  });
});

describe("clonePublic", () => {
  it("goes on after a repository that does not clone, and keeps its reason", async () => {
    const into = folder();
    const { options } = scripted("", NOT_FOUND, "");
    const lines: string[] = [];
    const out = await clonePublic(["o"], into, (line) => lines.push(line), {}, undefined, { list: () => ["a", "b", "c"], git: options });
    expect(out).toEqual({ cloned: ["a", "c"], failed: [{ name: "b", reason: "git clone failed: remote: Repository not found." }] });
    expect(lines).toEqual(["3 public repositories of o", "b did not clone: git clone failed: remote: Repository not found."]);
  });
});

describe("cloneStop", () => {
  const lost = (name: string) => ({ name, reason: "git clone failed: no reason" });

  it("stops a run with no repository or without one that the scan needs, and no other", () => {
    expect(cloneStop({ cloned: ["a", "template"], failed: [lost("b")] }, ["template"])).toBeUndefined();
    expect(cloneStop({ cloned: [], failed: [] }, ["template"])).toBeUndefined();
    expect(cloneStop({ cloned: ["a"], failed: [lost("b"), lost("template")] }, ["template"])).toBe("The scan needs template, and it did not clone: git clone failed: no reason");
    expect(cloneStop({ cloned: [], failed: [lost("a"), lost("b")] }, ["template"])).toBe("None of the 2 repositories cloned. The first reason: git clone failed: no reason");
  });
});

describe.skipIf(process.platform === "win32")("the command clone", () => {
  /** This function starts the command with a `gh` that lists `a` and `template`, and a `git` that fails for `lost`. */
  function clone(lost: string): { readonly status: number | null; readonly stdout: string; readonly into: string; readonly prompt: string } {
    const bin = folder();
    const into = join(folder(), "repos");
    const prompt = join(bin, "prompt");
    const program = (name: string, text: string): void => {
      writeFileSync(join(bin, name), `#!/bin/sh\n${text}\n`);
      chmodSync(join(bin, name), 0o755);
    };
    program("gh", "printf 'a\\ntemplate\\n'");
    program("git", `printf %s "$GIT_TERMINAL_PROMPT $GIT_HTTP_LOW_SPEED_TIME" > '${prompt}'\nfor target; do :; done\ncase "$target" in\n  */${lost}) echo 'remote: Repository not found.' >&2; exit 128 ;;\nesac\nmkdir -p "$target"`);
    const run = spawnSync(process.execPath, [join(import.meta.dirname, "cli.ts"), "clone", "--owner", "o", "--into", into], { encoding: "utf8", env: { ...process.env, PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}` } });
    return { status: run.status, stdout: run.stdout, into, prompt: readFileSync(prompt, "utf8") };
  }

  it("ends with 0 and a warning for one repository, asks for no password and stops a lost connection", { timeout: 20_000 }, () => {
    const out = clone("a");
    expect([out.status, out.stdout, out.prompt]).toEqual([0, "::warning::a did not clone: git clone failed: remote: Repository not found.\n", "0 120"]);
    expect(existsSync(join(out.into, "template"))).toBe(true);
  });

  it("ends with 1 and the reason when the template did not clone", { timeout: 20_000 }, () => {
    const out = clone("template");
    expect(out.status).toBe(1);
    expect(out.stdout).toContain("::error::The scan needs template, and it did not clone: git clone failed: remote: Repository not found.");
  });
});
