// The reference of the pin drift: git alone gives the age of the oldest change of the template that a repository does not have.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Catalog, codeIndex, factsOfRepo, queryOf, templateRecordsOfRepo, templateVersionsOfRepo } from "@mark1russell7/codeatlas";
import { random } from "@mark1russell7/rigor-generators";
import { afterAll, describe, expect, it } from "vitest";
import { checkIndex } from "./check.ts";
import { templateScan } from "./cli.ts";
import { pinDriftReader } from "./pins.ts";

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** A folder of clones, with a commit of files at a day of November. */
function clones(): { readonly dir: string; readonly commit: (repo: string, day: number, files: Readonly<Record<string, string>>) => string; readonly git: (repo: string, ...args: string[]) => string; readonly gitAt: (day: number, repo: string, ...args: string[]) => string } {
  const dir = mkdtempSync(join(tmpdir(), "precision-pins-"));
  folders.push(dir);
  const git = (repo: string, ...args: string[]): string => gitAt(0, repo, ...args);
  const gitAt = (day: number, repo: string, ...args: string[]): string =>
    execFileSync("git", ["-C", join(dir, repo), "-c", "user.name=atlas", "-c", "user.email=atlas@example.com", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      env: { ...process.env, GIT_AUTHOR_DATE: isoOfDay(day), GIT_COMMITTER_DATE: isoOfDay(day) },
    });
  const commit = (repo: string, day: number, files: Readonly<Record<string, string>>): string => {
    const root = join(dir, repo);
    mkdirSync(root, { recursive: true });
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    git(repo, "init", "-q", "-b", "main");
    git(repo, "add", "-A");
    gitAt(day, repo, "commit", "-q", "--allow-empty", "-m", isoOfDay(day));
    return git(repo, "rev-parse", "HEAD").trim();
  };
  return { dir, commit, git, gitAt };
}

const isoOfDay = (day: number): string => new Date(Date.UTC(2026, 10, 1) + day * 86_400_000).toISOString();
const CI = ".github/workflows/reusable-ci.yml";
const OTHER = ".github/workflows/reusable-other.yml";
const SETUP = ".github/actions/setup/action.yml";
const caller = (...uses: string[]): string => `jobs:\n  ci:\n    steps:\n${uses.map((use) => `      - uses: ${use}\n`).join("")}`;
const pin = (target: string, ref: string): string => `mark1russell7/template/${target}@${ref} # main`;
const workflow = (...uses: string[]): Record<string, string> => ({ ".github/workflows/ci.yml": caller(...uses) });

describe("pinDriftReader", () => {
  const { dir, commit } = clones();
  const A = commit("template", 0, { [CI]: caller("./.github/actions/setup"), [OTHER]: "jobs: {}\n", [SETUP]: "runs: 1\n" });
  const B = commit("template", 2, { [SETUP]: "runs: 2\n" });
  const C = commit("template", 3, { [SETUP]: "runs: 3\n", [OTHER]: "jobs: { a: {} }\n" });
  const D = commit("template", 4, { [OTHER]: "jobs: {}\n" });
  const read = pinDriftReader(dir, { repo: "template", at: isoOfDay(10.5), commit: D });
  const daysOf = (name: string, files: Record<string, string>): number | undefined => {
    commit(name, 5, files);
    return read.ofRepo(name);
  };

  it("gives the age of the oldest change of a file that the pinned workflow uses", () => {
    expect(daysOf("two-behind", workflow(pin(CI, A)))).toBe(8);
    expect(daysOf("one-behind", workflow(pin(CI, B)))).toBe(7);
  });

  it("gives 0 when each used file is the same, also with an older pin or after a change that went back", () => {
    expect(daysOf("same-files", workflow(pin(CI, C)))).toBe(0);
    expect(daysOf("change-back", workflow(pin(OTHER, A)))).toBe(0);
  });

  it("takes the oldest change of all pins, and reads the pin of an action folder", () => {
    expect(daysOf("two-pins", workflow(pin(OTHER, C), pin(".github/actions/setup", B)))).toBe(7);
  });

  it("gives no value with no pin, with a pin in a comment only, or with a ref that git does not know", () => {
    expect(daysOf("no-pin", workflow("actions/checkout@v7"))).toBeUndefined();
    expect(daysOf("comment", { ".github/workflows/ci.yml": `# uses: ${pin(CI, A)}\n` })).toBeUndefined();
    expect(daysOf("unknown-ref", workflow(pin(CI, "d".repeat(40))))).toBeUndefined();
    expect(read.ofRepo("no-clone")).toBeUndefined();
  });
});

describe("the check of the pin drift", () => {
  it("agrees with the atlas on seeded histories with branches, and shows a value of the atlas that is wrong", async () => {
    const r = random("pin-drift");
    const { dir, commit, git, gitAt } = clones();
    const files = [CI, OTHER, SETUP, ".github/actions/cache/action.yml"];
    const fixtureText = (path: string): string => (path === CI ? caller("./.github/actions/setup") : path === SETUP ? "runs:\n  steps:\n    - uses: ./.github/actions/cache\n" : "");
    const change = (): Record<string, string> => Object.fromEntries(r.sample(files, r.int(1, 2)).map((path) => [path, `${fixtureText(path)}# ${r.int(1, 3)}\n`]));
    const refs = [commit("template", 0, Object.fromEntries(files.map((path) => [path, fixtureText(path)])))];
    for (let day = 1; day <= 12; day++) {
      const side = r.chance(0.3);
      if (side) git("template", "switch", "-q", "-c", `side-${day}`);
      refs.push(commit("template", day, change()));
      if (!side) continue;
      git("template", "switch", "-q", "main");
      refs.push(commit("template", day + 0.5, { "README.md": `${day}\n` }));
      gitAt(day + 0.7, "template", "merge", "-q", "--no-ff", "--no-edit", `side-${day}`);
    }
    const head = git("template", "rev-parse", "HEAD").trim();
    const names = Array.from({ length: 20 }, (_, index) => `repo-${index}`);
    for (const name of names) commit(name, 13, workflow(...Array.from({ length: r.int(1, 3) }, () => pin(r.pick([CI, OTHER, ".github/actions/setup"]), r.pick(refs)))));

    const db = join(dir, "catalog.sqlite");
    const at = isoOfDay(20.25);
    const catalog = new Catalog(db);
    const put = (name: string): string => {
      const facts = factsOfRepo(name, join(dir, name), catalog);
      return catalog.putSnapshot(name, git(name, "rev-parse", "HEAD").trim(), at, "test", facts.files, facts.counts);
    };
    const template = put("template");
    for (const name of names) catalog.putTemplateRecords(put(name), templateRecordsOfRepo(join(dir, name), []));
    catalog.putTemplateVersions(template, templateVersionsOfRepo(join(dir, "template"), refs, []));
    const index = await codeIndex(queryOf(catalog.db));
    catalog.close();

    const scan = templateScan(db);
    expect(scan).toEqual({ repo: "template", at, commit: head });
    const options = { reposDir: dir, seed: "s", size: 40, at, ...(scan === undefined ? {} : { template: scan }) };
    const check = (await checkIndex(index, options)).checks.find((one) => one.dimension === "pin_drift");
    expect(check).toMatchObject({ agree: 60, checked: 60, unmatched: 0, misses: [] });
    expect(new Set(index.repos.map((row) => row.values["pin_drift"])).size).toBeGreaterThan(4);

    const wrong = { ...index, repos: index.repos.map((row, i) => (i === 0 ? { ...row, values: { pin_drift: (row.values["pin_drift"] ?? 0) + 1 } } : row)) };
    const found = (await checkIndex(wrong, options)).checks.find((one) => one.dimension === "pin_drift");
    expect(found).toMatchObject({ agree: 59, checked: 60 });
    expect(found?.misses.map((miss) => miss.place)).toEqual([index.repos[0]?.repo]);
  });

  it("has no check of the pin drift with no scan of the template", async () => {
    expect((await checkIndex({ functions: [], modules: [], repos: [{ repo: "a", values: { pin_drift: 1 } }] }, { reposDir: ".", seed: "s", at: "" })).checks.map((one) => one.dimension)).not.toContain("pin_drift");
  });
});
