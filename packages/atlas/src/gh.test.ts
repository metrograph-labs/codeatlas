import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { SpanStatusCode, context } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import type { CommandResult } from "@procedures/shell/command";
import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { publicNames } from "./clone.ts";
import { GH_DURATION_METRIC, GH_TRIES, GH_TRIES_METRIC, GhError, gh, ghCommand, ghFault, type GhOptions } from "./gh.ts";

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

describe("ghFault", () => {
  it("reads the forms of the errors of the GitHub CLI", () => {
    for (const text of [GATEWAY, "gh: Server Error (HTTP 500)", "error connecting to api.github.com", "read tcp 1.2.3.4:5: connection reset by peer", "Post \"https://api.github.com/graphql\": net/http: TLS handshake timeout", 'Get "https://api.github.com/x": EOF', "context deadline exceeded"]) {
      expect([text, ghFault(text).transient]).toEqual([text, true]);
    }
    for (const text of [NOT_FOUND, "HTTP 401: Bad credentials", "HTTP 403: API rate limit exceeded", "no valid artifacts found to download", "unknown flag: --x", ""]) {
      expect([text, ghFault(text).transient]).toEqual([text, false]);
    }
  });

  it("decides by the status for each status, with each text around it", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 100, max: 599 }), fc.constantFrom("timeout", "connection reset", "Not Found", ""), (status, words) => {
        expect(ghFault(`gh: ${words} (HTTP ${status})`)).toEqual({ status, transient: status >= 500 });
      }),
    );
  });

  it("names a call by its words, so that a path or a login is not in a metric", () => {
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
  it("has one span with the count of its tries, and a metric point for each outcome", async () => {
    const capture = captureTelemetry();
    capture.register();
    // The capture registers no context manager, and the logger reads the span from the active context
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    try {
      await gh(["repo", "list", "o"], scripted([failed(GATEWAY), ok("x")]).options);
      await errorOf(gh(["api", "x"], scripted([failed(NOT_FOUND)]).options));
      const spans = await capture.spans();
      expect(spans.map((s) => [s.name, s.attributes["codeatlas.gh.tries"], s.attributes["error.type"], s.status.code])).toEqual([
        ["gh repo list", 2, undefined, SpanStatusCode.UNSET],
        ["gh api", 1, "404", SpanStatusCode.ERROR],
      ]);
      // A try that starts again is a record of the logger in the trace of its call. A final failure is only on the span
      const records = await capture.logRecords();
      expect(records.map((r) => [r.instrumentationScope.name, r.severityText, r.attributes["codeatlas.gh.command"], r.attributes["codeatlas.gh.try"], r.attributes["error.type"]])).toEqual([["@mark1russell7/codeatlas", "WARN", "gh repo list", 1, "504"]]);
      expect(records[0]?.spanContext?.traceId).toBe(spans[0]?.spanContext().traceId);
      const points = await capture.metricPoints();
      const outcomes = (name: string) => points.filter((p) => p.name === name).map((p) => `${p.attributes["codeatlas.gh.command"]} ${p.attributes["codeatlas.gh.outcome"]}`);
      expect(new Set(outcomes(GH_TRIES_METRIC))).toEqual(new Set(["gh repo list transient", "gh repo list ok", "gh api failed"]));
      expect(new Set(outcomes(GH_DURATION_METRIC))).toEqual(new Set(["gh repo list ok", "gh api failed"]));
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
