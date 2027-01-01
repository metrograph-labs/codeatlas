import { callerOf } from "@procedures/client";
import { afterAll, describe, expect, it } from "vitest";
import { DIMENSIONS } from "./dimensions.ts";
import { queryOf } from "./query.ts";
import { scanRepoInto } from "./rescan.ts";
import { Catalog } from "./store.ts";
import { debtMarkers, TENET_CHECKS, tenetExport, tenetsMarkdown, type TenetCheckId, type TenetExport } from "./tenets.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { atlasTools } from "./tools.ts";

const repos = new GitRepos();
afterAll(() => repos.removeAll());

const SCANNED = "2026-12-20T00:00:00.000Z";
const READ = "2026-12-22T00:00:00.000Z";
const DEBTS = `// TODO: find the cause
export const a = 1;
// FIXME(#12): the order is wrong
export const b = 2;
// TODO HACK: one line with two kinds
export const c = 3;
`;

/** This function gives a catalog with the repositories `app`, `tool` and `notes`, and the id of each snapshot. */
function catalogOf(): { catalog: Catalog; ids: Map<string, string> } {
  const catalog = new Catalog(":memory:");
  const ids = new Map<string, string>();
  for (const [name, files] of Object.entries({
    app: { "src/a.ts": DEBTS, "src/a.test.ts": "// TODO: a test does not count\nexport const t = 1;\n" },
    tool: { "src/b.ts": "export const b = 1;\n" },
    notes: { "README.md": "# Notes\n" },
  })) {
    const { snapshot } = scanRepoInto(catalog, name, repos.with(files), [], SCANNED);
    ids.set(name, snapshot);
    // The coverage did read, and it found no report
    catalog.putCoverageMiss(snapshot, undefined);
  }
  return { catalog, ids };
}

const checkOf = (result: TenetExport, id: TenetCheckId): TenetExport["checks"][number] => {
  const check = result.checks.find((c) => c.id === id);
  if (check === undefined) throw new Error(`No check ${id}`);
  return check;
};

describe("TENET_CHECKS", () => {
  it("agrees with the field tenets of the dimensions", () => {
    const ofChecks = TENET_CHECKS.map((check) => [check.dimension, check.tenets]);
    const ofDimensions = DIMENSIONS.flatMap((d) => (d.tenets === undefined ? [] : [[d.id, d.tenets]]));
    const byName = (a: readonly unknown[], b: readonly unknown[]): number => String(a[0]).localeCompare(String(b[0]));
    expect(ofChecks.sort(byName)).toEqual(ofDimensions.sort(byName));
  });
});

describe("tenetExport", () => {
  it("counts the debt markers outside the tests, and a line with two kinds one time", async () => {
    const { catalog } = catalogOf();
    try {
      const q = queryOf(catalog.db);
      expect((await debtMarkers(q)).map((d) => [d.repo, d.path, d.line, d.named])).toEqual([["app", "src/a.ts", 1, false], ["app", "src/a.ts", 3, true], ["app", "src/a.ts", 5, false]]);
      const check = checkOf(await tenetExport(q), "debt-marker");
      // A repository with no marker has no row: it has no unit
      expect(check.repos).toEqual([{ repo: "app", owner: null, numerator: 1, denominator: 3 }]);
      expect(check.total).toMatchObject({ numerator: 1, denominator: 3 });
      expect(check.at).toBe(SCANNED);
    } finally {
      catalog.close();
    }
  });

  it("passes a pull request of exactly 7 days, and counts a draft", async () => {
    const { catalog, ids } = catalogOf();
    try {
      catalog.putPulls(ids.get("app") ?? "", READ, [
        { number: 1, createdAt: "2026-12-15T00:00:00Z", draft: false },
        { number: 2, createdAt: "2026-12-14T23:59:59Z", draft: true },
        { number: 3, createdAt: "2026-12-21T00:00:00Z", draft: true },
      ]);
      catalog.putPulls(ids.get("tool") ?? "", READ, []);
      const check = checkOf(await tenetExport(queryOf(catalog.db)), "pr-age");
      expect(check.repos).toEqual([{ repo: "app", owner: null, numerator: 2, denominator: 3 }]);
      expect(check.at).toBe(READ);
      expect(check.unread).toEqual([{ repo: "notes", owner: null, cause: "The catalog has no read of the pull requests." }]);
    } finally {
      catalog.close();
    }
  });

  it("gives a failed read as unread, and a later read clears it", async () => {
    const { catalog, ids } = catalogOf();
    try {
      const q = queryOf(catalog.db);
      const tool = ids.get("tool") ?? "";
      catalog.putPulls(tool, READ, [{ number: 1, createdAt: "2026-12-21T00:00:00Z", draft: false }]);
      // The old rows go too, so an old read does not look like a new one
      catalog.putPulls(tool, READ, "HTTP 502 | bad gateway");
      catalog.putCoverageMiss(tool, "HTTP 500");
      const failed = await tenetExport(q);
      expect(checkOf(failed, "pr-age").repos).toEqual([]);
      expect(checkOf(failed, "pr-age").total).toEqual({ numerator: 0, denominator: 0, low: null, high: null });
      expect(checkOf(failed, "pr-age").unread).toContainEqual({ repo: "tool", owner: null, cause: "HTTP 502 | bad gateway" });
      // `notes` has no code, so it does not apply. `tool` did not read, so it is not a fail
      expect(checkOf(failed, "ci-coverage").repos).toEqual([{ repo: "app", owner: null, numerator: 0, denominator: 1 }]);
      expect(checkOf(failed, "ci-coverage").unread).toEqual([{ repo: "tool", owner: null, cause: "HTTP 500" }]);
      const markdown = tenetsMarkdown(failed);
      expect(markdown).toContain("| `pr-age` | `tool` | HTTP 502 \\| bad gateway |");
      expect(markdown).toContain("| `pr-age` | 8 | 0 | 0 open pull requests | no unit |");

      catalog.putPulls(tool, READ, []);
      catalog.putCoverageMiss(tool, undefined);
      const read = await tenetExport(q);
      expect(checkOf(read, "pr-age").unread.map((row) => row.repo)).toEqual(["app", "notes"]);
      expect(checkOf(read, "ci-coverage").unread).toEqual([]);
      expect(checkOf(read, "ci-coverage").total).toMatchObject({ numerator: 0, denominator: 2 });
    } finally {
      catalog.close();
    }
  });

  it("gives the checks as the procedure atlas.tenets, for all repositories or one", async () => {
    const { catalog } = catalogOf();
    try {
      const q = queryOf(catalog.db);
      const call = callerOf(atlasTools(q).module);
      expect(await call(["atlas", "tenets"], {})).toEqual(await tenetExport(q));
      const one = await call<TenetExport>(["atlas", "tenets"], { repo: "tool" });
      expect(checkOf(one, "debt-marker").repos).toEqual([]);
      expect(checkOf(one, "ci-coverage").repos.map((row) => row.repo)).toEqual(["tool"]);
    } finally {
      catalog.close();
    }
  });
});
