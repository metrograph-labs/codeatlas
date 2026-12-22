import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { afterAll, describe, expect, it } from "vitest";
import { NO_TARGET, targetOf } from "./calls.ts";
import { factsOf } from "./facts.ts";
import { FAN_IN_SITES_METRIC, fanInKey, fanInOf, repoFanIn, type FanInFile, type FanInPackage } from "./fan-in.ts";
import { queryOf } from "./query.ts";
import { scanRepoInto } from "./rescan.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";

/** One file of a repository from its text, as the catalog gives it to the search. */
function fileOf(path: string, text: string): FanInFile {
  const facts = factsOf(path, text);
  return { path, symbols: facts.symbols, exports: facts.exports, imports: facts.imports, calls: facts.callSites.map((site) => ({ callee: site.callee, isNew: site.isNew, target: site.target, count: 1 })) };
}

/** The fan-in of a function of a set of texts: a count, or `unknown`. */
function fanIn(texts: Readonly<Record<string, string>>, packages: readonly FanInPackage[] = []): (path: string, name: string) => number | "unknown" {
  const result = repoFanIn(Object.entries(texts).map(([path, text]) => fileOf(path, text)), packages);
  return (path, name) => (result.unknown.has(fanInKey(path, name)) ? "unknown" : (result.calls.get(fanInKey(path, name)) ?? 0));
}

const targetsOf = (text: string): Record<string, string | null> => Object.fromEntries(factsOf("src/a.ts", text).callSites.map((site) => [site.callee, site.target]));

describe("the target of a call", () => {
  it("names the declaration in the file, the import or no declaration", () => {
    const targets = targetsOf('import { mean as m } from "./stats.ts";\nfunction f() {}\nf();\nm();\nMath.max(1);\nexport function g(cb: () => void) { cb(); }');
    expect(targetOf(targets["f"] ?? null)).toEqual({ how: "call", specifier: ".", member: "", name: "f" });
    expect(targetOf(targets["m"] ?? null)).toEqual({ how: "call", specifier: "./stats.ts", member: "", name: "mean" });
    expect(targets["Math.max"]).toBe(NO_TARGET);
    expect(targets["cb"]).toBe(NO_TARGET);
  });

  it("is null for a member of a value with no known type", () => {
    expect(targetsOf("export const f = (x: any) => x.save();")["x.save"]).toBeNull();
  });
});

describe("repoFanIn", () => {
  it("gives two functions with one name their own calls, and a local name hides the import", () => {
    const of = fanIn({
      "src/a.ts": "export function read() {}\nread(); read();",
      "src/b.ts": 'export function read() {}\nimport { read as other } from "./a.ts";\nread(); other();',
      "src/c.ts": 'import { read } from "./b.ts";\nread();\nexport function run() { const read = () => 1; read(); }',
    });
    expect([of("src/a.ts", "read"), of("src/b.ts", "read"), of("src/c.ts", "run.read")]).toEqual([3, 2, 1]);
  });

  it("does not count a method of an outside value for a function with the same name", () => {
    const of = fanIn({ "src/a.ts": "export function trim(text: string) { return text.trim(); }\ntrim('x');" });
    expect(of("src/a.ts", "trim")).toBe(1);
  });

  it("follows the methods of a class: this, an instance, a static member, a private member and the base class", () => {
    const of = fanIn({
      "src/base.ts": "export class Base {\n  constructor() {}\n  save() {}\n}",
      "src/store.ts": [
        'import { Base } from "./base.ts";',
        "export class Store extends Base {",
        "  open() { this.save(); this.#open(); }",
        "  #open() {}",
        "  static open() {}",
        "}",
        "Store.open();",
        "const s = new Store();",
        "s.open(); s.open(); s.save();",
        "export function use(one: Store) { one.save(); }",
      ].join("\n"),
    });
    expect(of("src/base.ts", "Base.save")).toBe(3);
    expect(of("src/base.ts", "Base.constructor")).toBe(1);
    const store = factsOf("src/store.ts", "class Store { open() {} #open() {} static open() {} }").symbols.filter((one) => one.name === "open");
    expect(store.map((one) => [one.qualifiedName, one.slot])).toEqual([["Store.open", "instance"], ["Store.open[2]", "private"], ["Store.open[3]", "static"]]);
    expect([of("src/store.ts", "Store.open"), of("src/store.ts", "Store.open[2]"), of("src/store.ts", "Store.open[3]")]).toEqual([2, 1, 1]);
  });

  it("follows the re-exports, a namespace import, an object and a package of the repository", () => {
    const of = fanIn(
      {
        "packages/a/src/index.ts": 'export * from "./read.ts";\nexport { write as put } from "./write.ts";',
        "packages/a/src/read.ts": "export const read = () => 1;",
        "packages/a/src/write.ts": "export function write() {}\nexport const api = { read() {} };\napi.read();",
        "packages/b/src/index.ts": 'import * as a from "@x/a";\nimport { put, read } from "@x/a";\na.read(); read(); put(); a.put();',
      },
      [{ name: "@x/a", folder: "packages/a" }, { name: "@x/b", folder: "packages/b" }],
    );
    expect(of("packages/a/src/read.ts", "read")).toBe(2);
    expect(of("packages/a/src/write.ts", "write")).toBe(2);
    expect(of("packages/a/src/write.ts", "read")).toBe(1);
  });

  it("gives no declaration to a value or a type that leads back to itself", () => {
    expect(targetsOf("let a = b.next;\nlet b = a.next;\ntype T = T | null;\nexport const f = (t: T) => { a.save(); t.save(); };")).toEqual({ "a.save": null, "t.save": null });
  });

  it("gives no value to a function that a call with no known declaration can reach, and keeps the other values", () => {
    const of = fanIn({
      "src/a.ts": "export class A { save() {} load() {} }\nnew A().load();\nexport function save() {}\nsave();",
      "src/b.ts": "export const run = (x: any) => x.save();",
    });
    expect(of("src/a.ts", "A.save")).toBe("unknown");
    expect(of("src/a.ts", "A.load")).toBe(1);
    // A call of a member does not reach a function that only its name holds
    expect(of("src/a.ts", "save")).toBe(1);
  });

  it("stops at a cycle of re-exports and of base classes", () => {
    const of = fanIn({
      "src/a.ts": 'export * from "./b.ts";\nimport { gone } from "./b.ts";\ngone();\nexport function gone2() {}',
      "src/b.ts": 'export * from "./a.ts";',
      "src/c.ts": "class P extends Q {}\nclass Q extends P { m() {} }\nnew P().x();",
    });
    expect(of("src/a.ts", "gone2")).toBe(0);
    expect(of("src/c.ts", "Q.m")).toBe(0);
  });
});

describe("fanInOf", () => {
  const repos = new GitRepos();
  afterAll(() => repos.removeAll());

  it("reads the packages and the calls of each repository, and counts the call sites with a known declaration", async () => {
    const root = repos.with({
      "package.json": '{"name":"@x/a"}',
      "src/index.ts": "export function read() {}",
      "test/b.test.ts": 'import { read } from "@x/a";\nread();\nexport const f = (x: any) => x.save();',
    });
    const catalog = new Catalog(":memory:");
    const capture = captureTelemetry();
    capture.register();
    try {
      scanRepoInto(catalog, "app", root, [], "2026-12-22T00:00:00Z");
      const app = (await fanInOf(queryOf(catalog.db))).get("app");
      expect(app?.calls.get(fanInKey("src/index.ts", "read"))).toBe(1);
      expect([app?.sites, app?.unknownSites]).toEqual([2, 1]);
      const points = (await capture.metricPoints()).filter((point) => point.name === FAN_IN_SITES_METRIC);
      expect(points.map((point) => point.attributes["codeatlas.fan_in.known"])).toEqual([true, false]);
    } finally {
      await capture.shutdown();
      catalog.close();
    }
  });
});
