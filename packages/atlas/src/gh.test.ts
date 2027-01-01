import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { SpanStatusCode, context } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { RETRY_ATTRIBUTES, RETRY_DEFAULTS, RETRY_METRICS, RETRY_SCOPE } from "@procedures/gh/retry";
import type { CommandResult } from "@procedures/shell/command";
import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { publicNames } from "./clone.ts";
import { GH_TRIES, GhError, gh, ghCommand, ghFault, type GhOptions } from "./gh.ts";

const GATEWAY = "HTTP 504: 504 Gateway Timeout (https://api.github.com/graphql)\n";
const NOT_FOUND = "gh: Not Found (HTTP 404)\n";

const ok = (stdout: string): CommandResult => ({ exitCode: 0, stdout, stderr: "", duration: 1, success: true });
const failed = (stderr: string, more: Partial<CommandResult> = {}): CommandResult => ({ exitCode: 1, stdout: "", stderr, duration: 1, success: false, ...more });

/** A call whose tries give `replies` in turn. The last reply repeats. Each wait ends at once, and the test keeps its length. */
function scripted(replies: readonly CommandResult[]) {
  const seen = { starts: 0, lines: [] as string[], waits: [] as number[] };
  const options: GhOptions = {
    run: async () => replies[Math.min(seen.starts++, replies.length - 1)]!,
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

const errorOf = async (call: Promise<string>): Promise<GhError> => {
  const error = await call.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof GhError)) throw new Error("The call did not fail with a GhError.");
  return error;
};

describe("gh", () => {
  it("tries again after a 504, with a longer wait each time, and gives the output", async () => {
    const { options, seen } = scripted([failed(GATEWAY), failed(GATEWAY), ok("a\nb\n")]);
    expect(await gh(["repo", "list", "o"], options)).toBe("a\nb\n");
    expect(seen.starts).toBe(3);
    expect(seen.waits).toEqual([1_000, 2_000]);
    expect(GH_TRIES).toBe(RETRY_DEFAULTS.tries);
    expect(seen.lines).toEqual([
      "gh repo list failed: HTTP 504: 504 Gateway Timeout (https://api.github.com/graphql). Try 1 of 4 failed, so the call starts again.",
      "gh repo list failed: HTTP 504: 504 Gateway Timeout (https://api.github.com/graphql). Try 2 of 4 failed, so the call starts again.",
    ]);
  });

  it("fails on a 404 at once", async () => {
    const { options, seen } = scripted([failed(NOT_FOUND), ok("late")]);
    const error = await errorOf(gh(["api", "repos/o/r"], options));
    expect([error.status, error.transient, error.message]).toEqual([404, false, "gh api failed: gh: Not Found (HTTP 404)"]);
    expect([seen.starts, seen.waits, seen.lines]).toEqual([1, [], []]);
  });

  it("stops after the last try, and keeps the reason of the fault", async () => {
    const { options, seen } = scripted([failed("HTTP 502: Bad Gateway")]);
    const error = await errorOf(gh(["run", "list"], options));
    expect([error.status, error.transient, error.stderr]).toEqual([502, true, "HTTP 502: Bad Gateway"]);
    expect([seen.starts, seen.waits.length, seen.lines.length]).toEqual([GH_TRIES, GH_TRIES - 1, GH_TRIES - 1]);
  });

  it("tries again after its own time limit, and not after an output that is too long", async () => {
    const slow = scripted([failed("", { timedOut: true }), ok("x")]);
    expect(await gh(["api", "x"], { ...slow.options, timeoutMs: 5_000 })).toBe("x");
    expect(slow.seen.lines[0]).toContain("The time-out of 5 s stopped gh api.");
    const long = scripted([failed("", { truncated: { stdout: true, stderr: false } })]);
    expect((await errorOf(gh(["api", "x"], long.options))).message).toContain("longer than the limit");
    expect(long.seen.starts).toBe(1);
  });
});

describe("a write", () => {
  it("gets one try after a 504, because GitHub can have done its work", async () => {
    for (const args of [["issue", "edit", "7", "--body", "b"], ["label", "create", "x", "--force"], ["api", "-X", "DELETE", "repos/o/r/labels/x"]]) {
      const { options, seen } = scripted([failed(GATEWAY), ok("late")]);
      const error = await errorOf(gh(args, options));
      expect([args, error.transient, seen.starts, seen.waits, seen.lines]).toEqual([args, true, 1, [], []]);
    }
  });

  it("is not a query, a list or a download: each of them tries again", async () => {
    for (const args of [["api", "graphql", "-f", "query=query($a: String) { x }", "-f", "a=b"], ["api", "-H", "Accept: x", "repos/o/r"], ["run", "list"], ["run", "download", "1", "-n", "a", "-D", "d"]]) {
      const { options, seen } = scripted([failed(GATEWAY), ok("x")]);
      expect([args, await gh(args, options), seen.starts]).toEqual([args, "x", 2]);
    }
  });
});

describe("ghFault", () => {
  it("reads the forms of the errors of the GitHub CLI", () => {
    for (const text of [GATEWAY, "gh: Server Error (HTTP 500)", "error connecting to api.github.com", "read tcp 1.2.3.4:5: connection reset by peer", "Post \"https://api.github.com/graphql\": net/http: TLS handshake timeout", 'Get "https://api.github.com/x": EOF', "context deadline exceeded", "write: broken pipe", "unexpected status code: 502", "GraphQL: Something went wrong while executing your query."]) {
      expect([text, ghFault(text).transient]).toEqual([text, true]);
    }
    for (const text of [NOT_FOUND, "HTTP 401: Bad credentials", "HTTP 403: API rate limit exceeded", "no valid artifacts found to download", "unknown flag: --x", ""]) {
      expect([text, ghFault(text).transient]).toEqual([text, false]);
    }
  });

  it("decides by the status for each status, with each text around it", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 100, max: 599 }), fc.constantFrom("timeout", "connection reset", "Not Found", ""), (status, words) => {
        expect(ghFault(`gh: ${words} (HTTP ${status})`)).toMatchObject({ status, transient: status >= 500 });
      }),
    );
  });

  it("names a call by its words, so that a path or a login is not in an error", () => {
    expect(ghCommand(["repo", "list", "owner"])).toBe("gh repo list");
    expect(ghCommand(["api", "repos/o/r"])).toBe("gh api");
    expect(ghCommand(["api", "graphql"])).toBe("gh api");
    expect(ghCommand(["--version"])).toBe("gh");
  });
});

describe("the sources of the atlas", () => {
  it("start the GitHub CLI only in this helper", () => {
    const direct = readdirSync(import.meta.dirname)
      .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts") && name !== "gh.ts")
      .filter((name) => /(?:exec|spawn|run)\w*\(\s*"gh"/.test(readFileSync(join(import.meta.dirname, name), "utf8")));
    expect(direct).toEqual([]);
  });
});

describe("the telemetry of a call", () => {
  it("has one name for the reads of all files, so that no path, login or commit is in a metric", async () => {
    const capture = captureTelemetry();
    capture.register();
    try {
      const paths = ["repos/o/r/contents/src/a.ts", "repos/o/r/contents/packages/gh/README.md?ref=main", "/repos/p/q/contents/b.ts"];
      for (const path of paths) await gh(["api", "-H", "Accept: x", path], scripted([ok("x")]).options);
      const names = (await capture.metricPoints()).map((point) => point.attributes[RETRY_ATTRIBUTES.call]);
      expect(new Set(names)).toEqual(new Set(["GET /repos/{owner}/{repo}/contents/{path}"]));
      expect(new Set((await capture.spans()).map((span) => span.name))).toEqual(new Set(names));
    } finally {
      await capture.shutdown();
    }
  });

  it("has one span with the count of its tries, and a metric point for each outcome", async () => {
    const capture = captureTelemetry();
    capture.register();
    // The capture registers no context manager, and the logger reads the span from the active context
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    try {
      await gh(["repo", "list", "o"], scripted([failed(GATEWAY), ok("x")]).options);
      await errorOf(gh(["api", "repos/o/r"], scripted([failed(NOT_FOUND)]).options));
      const spans = await capture.spans();
      // The scope and the names are of the shared retry, so a loop of the atlas in its place fails here
      const { call, outcome, tries, errorType } = RETRY_ATTRIBUTES;
      expect(spans.map((s) => [s.instrumentationScope.name, s.name, s.attributes[tries], s.attributes[errorType], s.status.code])).toEqual([
        [RETRY_SCOPE, "gh repo list", 2, undefined, SpanStatusCode.UNSET],
        [RETRY_SCOPE, "GET /repos/{owner}/{repo}", 1, "client-error", SpanStatusCode.ERROR],
      ]);
      // A try that starts again is a record of the logger in the trace of its call. A final failure is only on the span
      const records = await capture.logRecords();
      expect(records.map((r) => [r.instrumentationScope.name, r.severityText, r.attributes[tries], r.attributes[errorType]])).toEqual([[RETRY_SCOPE, "WARN", 1, "server-error"]]);
      expect(records[0]?.spanContext?.traceId).toBe(spans[0]?.spanContext().traceId);
      const points = await capture.metricPoints();
      const outcomes = (name: string) => points.filter((p) => p.name === name).map((p) => `${p.attributes[call]} ${p.attributes[outcome]}`);
      expect(new Set(outcomes(RETRY_METRICS.tries))).toEqual(new Set(["gh repo list retried", "gh repo list ok", "GET /repos/{owner}/{repo} failed"]));
      expect(new Set(outcomes(RETRY_METRICS.duration))).toEqual(new Set(["gh repo list ok", "GET /repos/{owner}/{repo} failed"]));
    } finally {
      context.disable();
      await capture.shutdown();
    }
  });
});

describe.skipIf(process.platform === "win32")("a real process", () => {
  const path = process.env["PATH"];
  const dirs: string[] = [];
  afterEach(() => {
    process.env["PATH"] = path;
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** This function puts a `gh` before the real one. It fails `faults` times with `stderr`, and then it prints two names. */
  function fakeGh(faults: number, stderr: string): () => number {
    const dir = mkdtempSync(join(tmpdir(), "atlas-gh-"));
    dirs.push(dir);
    const file = join(dir, "gh");
    const count = join(dir, "count");
    writeFileSync(count, "");
    writeFileSync(file, `#!/bin/sh\nprintf x >> '${count}'\nread -r seen < '${count}'\nif [ \${#seen} -le ${faults} ]; then\n  echo '${stderr.trim()}' >&2\n  exit 1\nfi\nprintf 'vex\\ncodeatlas\\n'\n`);
    chmodSync(file, 0o755);
    process.env["PATH"] = `${dir}${delimiter}${path ?? ""}`;
    return () => readFileSync(count, "utf8").length;
  }

  it("lists the repositories of an owner after two 504 replies", async () => {
    const starts = fakeGh(2, GATEWAY);
    expect(await publicNames("owner")).toEqual(["codeatlas", "vex"]);
    expect(starts()).toBe(3);
  }, 20_000);

  it("fails at once on a 404", async () => {
    const starts = fakeGh(9, NOT_FOUND);
    await expect(publicNames("owner")).rejects.toThrow("HTTP 404");
    expect(starts()).toBe(1);
  });
});
