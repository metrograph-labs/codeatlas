import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Catalog, codeIndex, queryOf, scanRepoInto } from "@mark1russell7/codeatlas";
import { checkIndex, checkOf, declaredCallsOf, sharedNames, type IndexFunction } from "./index.ts";

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** A repository where many functions have the name `read` or `save`. */
const FILES: Readonly<Record<string, string>> = {
  "package.json": '{"name":"root","private":true}',
  "packages/a/package.json": '{"name":"@x/a","exports":{".":"./src/index.ts"}}',
  "packages/a/src/index.ts": 'export * from "./read.ts";\nexport { Store as Keep } from "./store.ts";',
  "packages/a/src/read.ts": "export function read(text: string) { return text.trim(); }\nread('a');\nconst trim = (x: string) => x;\ntrim('b');",
  "packages/a/src/store.ts": "export class Store {\n  read() { return this.#save(); }\n  #save() { return 1; }\n  save() { return this.read(); }\n}",
  "packages/b/package.json": '{"name":"@x/b"}',
  "packages/b/src/index.ts": 'import { Keep, read } from "@x/a";\nimport { lib } from "outside";\nclass More extends Keep {\n  trim() { return this.read(); }\n}\nnew More().save();\nread("c");\nlib.close();\nexport const close = () => read("d");\nexport const box = { close() { return 1; } };\nbox.close();',
};

function clone(): string {
  const reposDir = mkdtempSync(join(tmpdir(), "declarations-"));
  folders.push(reposDir);
  const root = join(reposDir, "r");
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { stdio: "pipe" });
  git("init", "--quiet");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--quiet", "-m", "one");
  return reposDir;
}

describe("the check of the fan-in", () => {
  it("agrees with the atlas on the shared names, and finds the error of a count by name", async () => {
    const reposDir = clone();
    const catalog = new Catalog(":memory:");
    try {
      scanRepoInto(catalog, "r", join(reposDir, "r"), [], "2026-12-22T00:00:00Z");
      const index = await codeIndex(queryOf(catalog.db));
      const shared = sharedNames(index.functions);
      const values = new Map(shared.map((f) => [`${f.path}:${f.name}`, f.values["fan_in"]]));
      expect(Object.fromEntries(values)).toEqual({
        "packages/a/src/read.ts:read": 3,
        "packages/a/src/read.ts:trim": 1,
        "packages/a/src/store.ts:Store.read": 2,
        "packages/a/src/store.ts:Store.save": 1,
        "packages/a/src/store.ts:Store.save[2]": 1,
        "packages/b/src/index.ts:More.trim": 0,
        "packages/b/src/index.ts:close": 0,
        // The package `outside` has no installed types, so the atlas sees a member of an outside value
        "packages/b/src/index.ts:close[2]": 1,
      });
      const check = (await checkIndex(index, { reposDir, seed: "test", at: "x" })).checks.find((one) => one.dimension === "fan_in");
      // The compiler has no type for lib.close, so the two functions with the name close have no reference value
      expect(check).toMatchObject({ agree: 6, checked: 6, unmatched: 2, misses: [] });

      // The control: the count by name of `dimensions/4` gives 5 to each function with the name read
      const reads = shared.filter((f) => f.simple === "read");
      const references = declaredCallsOf(join(reposDir, "r"), reads.map((f) => ({ ...f, simple: "read" })));
      expect(checkOf("fan_in", "by name", reads.map((f, i) => ({ place: f.path, atlas: 5, reference: references[i] })))).toMatchObject({ agree: 0, checked: 2, counts: false });
    } finally {
      catalog.close();
    }
  });

  it("gives no reference value to a function that the compiler does not find", () => {
    const root = join(clone(), "r");
    expect(declaredCallsOf(root, [{ path: "packages/a/src/read.ts", simple: "read", line: 9, endLine: 9 }, { path: "gone.ts", simple: "read", line: 1, endLine: 1 }])).toEqual([undefined, undefined]);
  });
});

describe("sharedNames", () => {
  it("keeps the names that two functions of one repository share and that a call can write", () => {
    const f = (repo: string, simple: string, line: number): IndexFunction => ({ repo, path: "a.ts", name: simple, simple, line, endLine: line, values: {} });
    const functions = [f("r", "a", 1), f("r", "a", 2), f("s", "a", 1), f("r", "b", 3), f("r", "<anonymous>", 4), f("r", "<anonymous>", 5)];
    expect(sharedNames(functions).map((one) => one.line)).toEqual([1, 2]);
  });
});
