import { execFileSync } from "node:child_process";
import { chmodSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { SpanStatusCode } from "@opentelemetry/api";
import { callerOf } from "@procedures/client";
import { afterAll, describe, expect, it } from "vitest";
import { changeContext, CONTEXT_DURATION_METRIC, CONTEXT_PARTS_METRIC, type ChangeContext } from "./change-context.ts";
import { queryOf } from "./query.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { atlasTools } from "./tools.ts";

const repos = new GitRepos();
afterAll(() => repos.removeAll());

const headOf = (root: string): string => execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

const FILES = {
  "src/address.ts": "import { firstHop } from './hops.ts';\nexport function addressOf(req) {\n  const hop = req.old;\n  return hop;\n}\nexport function untouched() {\n  return 1;\n}\n",
  "src/hops.ts": "export function firstHop(headers) {\n  return headers.via;\n}\n",
  "src/server.ts": "import { addressOf } from './address.js';\nexport function limit(req) {\n  if (!isLoopback(req)) return reject(req);\n  return count(addressOf(req));\n}\n",
  "src/server.test.ts": "import { addressOf } from './address.ts';\nexport function checks() {\n  return addressOf(1);\n}\n",
};

/** This function makes a repository with a change of one function, and gives its folder and the first commit. */
function change(extra: Readonly<Record<string, string>> = {}): { root: string; base: string } {
  const root = repos.with(FILES);
  const base = headOf(root);
  repos.commit(root, { "src/address.ts": FILES["src/address.ts"].replace("req.old", "firstHop(req.headers)"), ...extra });
  return { root, base };
}

describe("changeContext", () => {
  it("gives the guard in the caller and the code of the callee, and no function that did not change", async () => {
    const { root, base } = change();
    const context = await changeContext({ root, base });
    expect(context).toMatchObject({ base, head: headOf(root), files: 1, changed: 1, functions: 1, blocks: 2, dropped: 0 });
    expect(context.text).toContain("- addressOf (src/address.ts:2): calls firstHop (src/hops.ts:1); called by limit (src/server.ts:2)\n");
    expect(context.text).toContain("3|   if (!isLoopback(req)) return reject(req);");
    expect(context.text).toContain("2|   return headers.via;");
    expect(context.text).not.toMatch(/untouched|checks/);
  });

  it("reads the two commits, not the worktree", async () => {
    const { root, base } = change();
    const before = await changeContext({ root, base });
    writeFileSync(join(root, "src/server.ts"), "broken {");
    rmSync(join(root, "src/hops.ts"));
    expect(await changeContext({ root, base })).toEqual(before);
    // The change of an earlier commit, with a later commit on top
    repos.commit(root, { "src/address.ts": "" });
    expect(await changeContext({ root, base, head: before.head })).toEqual(before);
  });

  it("reads a new file, and leaves out a removed file, a change of the mode only and a file that is no code", async () => {
    const { root } = change();
    const base = headOf(root);
    chmodSync(join(root, "src/hops.ts"), 0o755);
    execFileSync("git", ["-C", root, "config", "core.fileMode", "true"]);
    repos.commit(root, { "src/server.ts": null, "src/new file.ts": "export function fresh() {\n  return addressOf(1);\n}\n", "notes.md": "addressOf(2)\n" });
    const context = await changeContext({ root, base });
    expect(context).toMatchObject({ files: 1, changed: 1, blocks: 1 });
    expect(context.text).toContain("- fresh (src/new file.ts:1): calls addressOf (src/address.ts:2)");
  });

  it("reads a file that was a link before the change", async () => {
    const root = repos.with(FILES);
    symlinkSync("hops.ts", join(root, "src/link.ts"));
    repos.commit(root, {});
    const base = headOf(root);
    rmSync(join(root, "src/link.ts"));
    repos.commit(root, { "src/link.ts": "export function linked() {\n  return firstHop(1);\n}\n" });
    expect(await changeContext({ root, base })).toMatchObject({ files: 1, changed: 1, blocks: 1 });
  });

  it("gives an empty text for a change with no code", async () => {
    const root = repos.with(FILES);
    const base = headOf(root);
    repos.commit(root, { "notes.md": "text\n" });
    expect(await changeContext({ root, base })).toMatchObject({ files: 0, changed: 0, functions: 0, blocks: 0, text: "" });
  });

  it("is the procedure atlas.changeContext, with a budget", async () => {
    const { root, base } = change();
    const catalog = new Catalog(":memory:");
    try {
      const call = callerOf(atlasTools(queryOf(catalog.db)).module);
      expect(await call<ChangeContext>(["atlas", "changeContext"], { path: root, base })).toEqual(await changeContext({ root, base }));
      const small = await call<ChangeContext>(["atlas", "changeContext"], { path: root, base, budget: 40 });
      expect(small).toMatchObject({ blocks: 1, dropped: 1 });
      expect(small.text).toContain("limit (src/server.ts:2), not shown");
    } finally {
      catalog.close();
    }
  });
});

describe("the telemetry of changeContext", () => {
  it("has one span and its metrics, an error in both, and a log record for a context that is not complete", async () => {
    const capture = captureTelemetry();
    capture.register();
    try {
      const { root, base } = change();
      await changeContext({ root, base });
      expect(await capture.logRecords()).toEqual([]);
      await changeContext({ root, base, budget: 40 });
      await expect(changeContext({ root, base: "no-such-branch" })).rejects.toThrow(/git rev-parse failed/);
      const spans = (await capture.spans()).filter((span) => span.name === "codeatlas.context");
      expect(spans.map((span) => span.attributes)).toMatchObject([
        { "codeatlas.context.files": 1, "codeatlas.context.changed": 1, "codeatlas.context.blocks": 2, "codeatlas.context.dropped": 0 },
        { "codeatlas.context.blocks": 1, "codeatlas.context.dropped": 1 },
        { "error.type": "Error" },
      ]);
      expect(spans.map((span) => span.status.code)).toEqual([SpanStatusCode.UNSET, SpanStatusCode.UNSET, SpanStatusCode.ERROR]);
      const points = await capture.metricPoints();
      expect(points.filter((point) => point.name === CONTEXT_PARTS_METRIC).map((point) => point.attributes["codeatlas.context.part"])).toEqual(["shown", "dropped"]);
      expect(points.filter((point) => point.name === CONTEXT_DURATION_METRIC).map((point) => point.attributes)).toEqual([{ "codeatlas.context.result": "ok" }, { "codeatlas.context.result": "error" }]);
      expect((await capture.logRecords()).map((log) => log.attributes["codeatlas.context.dropped"])).toEqual([1]);
    } finally {
      await capture.shutdown();
    }
  });
});
