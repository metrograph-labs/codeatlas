import { seedsFrom } from "@mark1russell7/rigor-generators";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  calledNames, changedLines, codeContext, functionSpans, isCode, maskCode, MAX_CALLEES, MAX_CALLERS, MAX_SNIPPET_LINES,
  renderContext, renderSlice, resolveImport, type CodeContext, type CodeFile,
} from "./context.ts";

const spansOf = (text: string): string[] => functionSpans(text).map((span) => `${span.name}:${span.start}-${span.end}`);
const lines = (...rows: string[]): string => rows.join("\n");
const NEW_FILE = "diff --git a/n.ts b/n.ts\nnew file mode 100644\n";

/** This function gives the context of a set of files, in which the files of `changed` have the diff of the map. */
function contextOf(files: Readonly<Record<string, string>>, changed: Readonly<Record<string, string>>): CodeContext {
  const code = Object.entries(files).map(([path, text]): CodeFile => ({ path, text }));
  return codeContext({ changed: code.filter((file) => file.path in changed), diffs: new Map(Object.entries(changed)), code, resolve: (folder, specifier) => resolveImport(folder, specifier, (path) => path in files) });
}

describe("the time of a scan", () => {
  // A pattern that goes back over the same characters needs minutes for these texts, and then the time limit of the test stops it
  const LONG = 400_000;

  it("is linear in the spaces after the colon of a return type", () => {
    const spaces = " ".repeat(LONG);
    expect(spansOf(`function a():${spaces}x`)).toEqual([]);
    expect(spansOf(`const a = ():${spaces}x`)).toEqual([]);
    expect(spansOf(`function a():${spaces}T { }`)).toEqual(["a:1-1"]);
    expect(spansOf(`const a = ():${spaces}T => 1;`)).toEqual(["a:1-1"]);
  });

  it("is linear in the marks of a specifier", () => {
    expect(resolveImport("src", `./a${"#".repeat(LONG)}\n`, (path) => path === "src/a.ts")).toBe("src/a.ts");
  });
});

describe("maskCode", () => {
  it("blanks strings, comments, regular expressions and templates, and keeps the code of a substitution", () => {
    const text = lines(`const a = "f(x) { }"; // g(y) {`, `/* h(z) {\n } */ const r = /\\(k[/(]\\)/g;`, "const t = `m(${call({ a: 1 })}) {${`n(${deep(2)}`}`;", "const half = total() / 2 / k(3);", "const slash = /[/]wrong(1)/;");
    const mask = maskCode(text);
    expect(mask).toHaveLength(text.length);
    expect(mask.split("\n")).toHaveLength(text.split("\n").length);
    expect(mask).not.toMatch(/[fghmn]\(/);
    expect([...calledNames(mask)]).toEqual(["deep", "total"]);
    expect(mask).toContain("call({ a: 1 })");
    expect(mask).toContain("total() / 2 / k(3)");
  });

  it("reads a text that ends in a token with no end", () => {
    for (const text of ["`a${b", "`a", "/* a", "'a\\", "x = /a", "}`"]) expect(maskCode(text), text).toHaveLength(text.length);
  });
});

describe("functionSpans", () => {
  it("finds declarations, arrow functions, function values and methods with their whole bodies", () => {
    const text = lines(
      "export async function load(path: string): Promise<string> {", // 1
      "  if (!path) { return ''; }",
      "  return read(path);",
      "}",
      "const add = (a: number, b: number): number => a + b;", // 5
      "export const check = async (x) => {",
      "  return x > 0;",
      "};",
      "const once = function (f) { return f; };", // 9
      "class Store {",
      "  private save(doc: Doc): void {", // 11
      "    write(doc);",
      "  }",
      "  static get size() { return 1; }", // 14
      "}",
      "const api = {",
      "  open: (x) => x + 1,", // 17
      "  close(y) {", // 18
      "    return y;",
      "  },",
      "};",
      "const list = <T,>(value: T): T[] => [value];", // 22
      "function* walk<T>(tree: T) { yield tree; }",
      "foo(bar);", // 24: a call, not a function
      "if (ok) {",
      "  run();",
      "}",
      "declare function outside(a: string): void;", // 28: no body
      "const sum = (a + b) * 2;",
    );
    expect(spansOf(text)).toEqual(["load:1-4", "add:5-5", "check:6-8", "once:9-9", "save:11-13", "size:14-14", "open:17-17", "close:18-20", "list:22-22", "walk:23-23"]);
  });

  it("ends the expression body of an arrow function at the end of its statement, also over lines", () => {
    expect(spansOf(lines("const pick = (list) =>", "  list", "    .filter(Boolean)", "    .map(String);", "const next = 1;"))).toEqual(["pick:1-4"]);
    expect(spansOf(lines("const one = (a) => a", "const two = b => ({", "  b,", "})", "go()"))).toEqual(["one:1-1", "two:2-4"]);
  });

  it("finds each generated function at its lines, for all strings, comments and nesting in its body", async () => {
    const names = ["alpha", "beta", "gamma", "delta", "omega", "sigma", "kappa", "theta"];
    const statements: readonly (readonly string[])[] = [['const v = "a { ( function x() {";'], ["// } ) function y() {"], ["if (v) { other(v); }"], ["const re = /[{(]+/g;"], ["const t = `${other(1)} { `;"], ["for (const x of xs) {", "  use(x);", "}"]];
    const forms = { function: (name: string) => `export function ${name}(a, b) {`, arrow: (name: string) => `const ${name} = async (a) => {`, method: (name: string) => `${name}(a) {`, expression: (name: string) => `const ${name} = function (a) {` };
    const one = fc.record({ form: fc.constantFrom(...(Object.keys(forms) as (keyof typeof forms)[])), body: fc.array(fc.constantFrom(...statements), { maxLength: 4 }), blank: fc.boolean() });
    const property = fc.property(fc.shuffledSubarray(names, { minLength: 1 }), fc.array(one, { minLength: names.length, maxLength: names.length }), (chosen, functions) => {
      const rows: string[] = [];
      const want = chosen.map((name, i) => {
        const { form, body, blank } = functions[i] as (typeof functions)[number];
        const method = form === "method";
        if (method) rows.push(`class K${name} {`);
        const start = rows.push(forms[form](name));
        const end = rows.push(...body.flat().map((row) => `  ${row}`), "}");
        if (method) rows.push("}");
        if (blank) rows.push("");
        return `${name}:${start}-${end}`;
      });
      expect(spansOf(rows.join("\n")).filter((span) => names.includes(span.split(":")[0] ?? ""))).toEqual(want);
    });
    for (const seed of seedsFrom(process.env["SEED"], [11, 67, 2026])) await fc.assert(property, { seed, numRuns: 50 });
  });
});

describe("changedLines", () => {
  it("gives the added lines and the place of each removed line, and null for a new file", () => {
    const section = lines("diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -3,4 +3,5 @@", " keep3", "-gone", "+new4", "+new5", " keep6", " keep7", "\\ No newline at end of file", "@@ -20,2 +21,1 @@", " keep21", "-gone22", "");
    expect(changedLines(section)).toEqual(new Set([4, 5, 22]));
    expect(changedLines("@@ -1,2 +0,0 @@\n-a\n-b")).toEqual(new Set([1]));
    expect(changedLines(NEW_FILE)).toBeNull();
    expect(changedLines("")).toEqual(new Set());
  });
});

describe("resolveImport", () => {
  const files = new Set(["src/a.ts", "src/lib/index.ts", "src/data.json", "src/b.js", "c.ts"]);
  const from = (specifier: string): string | null => resolveImport("src", specifier, (path) => files.has(path));

  it("tries the extensions and the index files, and an import of a JavaScript file can name a TypeScript file", () => {
    expect(["./a.ts", "./a", "./a.js", "./lib", "./data", "./b.js", "../c.ts?raw"].map(from)).toEqual(["src/a.ts", "src/a.ts", "src/a.ts", "src/lib/index.ts", "src/data.json", "src/b.js", "c.ts"]);
  });

  it("gives null for a file that is not there or that is outside the repository", () => {
    expect(["./no.ts", "../../c.ts", "../.."].map(from)).toEqual([null, null, null]);
  });
});

describe("calledNames", () => {
  it("leaves out keywords, common names, short names and the names in strings", () => {
    expect([...calledNames(maskCode(`if (x) { guard(x); list.map(f); go(); this.store.save(doc); "fake(1)"; parse<T>(s); typed<A>(b); }`))]).toEqual(["guard", "save", "typed"]);
  });
});

/** A change that trusts its input: the guard is in a caller of another file. */
const REPO = {
  "src/address.ts": lines("import { firstHop } from './hops.ts';", "export function addressOf(req) {", "  const hop = firstHop(req.headers);", "  return hop ?? req.socket;", "}"),
  "src/hops.ts": lines("export function firstHop(headers) {", "  return headers['x-forwarded-for']?.split(',').at(-1);", "}"),
  "src/server.ts": lines("import { addressOf } from './address.ts';", "export function limit(req) {", "  if (!isLoopback(req.socket)) return reject(req);", "  return count(addressOf(req));", "}", "addressOf(boot);"),
  "src/other.ts": "export function firstHop() { return 0; }\n",
};
const DIFF = "diff --git a/src/address.ts b/src/address.ts\n--- a/src/address.ts\n+++ b/src/address.ts\n@@ -3,1 +3,1 @@\n-  const hop = old;\n+  const hop = firstHop(req.headers);\n";

describe("codeContext", () => {
  it("gives the callees, in which an import wins over a namesake, and the callers in other files", () => {
    const context = contextOf(REPO, { "src/address.ts": DIFF });
    expect(context.functions).toEqual([{ path: "src/address.ts", name: "addressOf", start: 2, end: 5, callees: ["src/hops.ts:1-3"], callers: ["src/server.ts:2-5", "src/server.ts:2-6"] }]);
    expect(context.refs.get("src/server.ts:2-5")).toEqual({ path: "src/server.ts", name: "limit", start: 2, end: 5 });
    expect(context.refs.get("src/server.ts:2-6")).toEqual({ path: "src/server.ts", name: null, start: 2, end: 6 });
  });

  it("gives no caller that has its own function of the name, and no callee with many definitions and no import", () => {
    const text = "export function addressOf(req) {\n  return firstHop(req.headers);\n}\n";
    const files = { ...REPO, "src/address.ts": text, "src/elsewhere.ts": "function addressOf(x) { return x; }\nexport function route(req) {\n  return addressOf(req.url);\n}\n", "src/third.ts": "export function firstHop() { return 1; }\n" };
    const [fn] = contextOf(files, { "src/address.ts": NEW_FILE }).functions;
    expect(fn?.callers).toEqual(["src/server.ts:2-5", "src/server.ts:2-6"]);
    expect(fn?.callees).toEqual([]);
  });

  it("takes the functions outside all others of a new file, and stops at the most callers and callees", () => {
    const many = (count: number, row: (i: number) => [string, string]): Record<string, string> => Object.fromEntries(Array.from({ length: count }, (_, i) => row(i)));
    const calls = Array.from({ length: MAX_CALLEES + 2 }, (_, i) => `need${i}();`).join(" ");
    const files = {
      "src/helper.ts": `export function helper(n) {\n  const inner = () => n;\n  ${calls}\n  return inner();\n}\n`,
      ...many(MAX_CALLERS + 3, (i) => [`src/c${i}.ts`, `export function user${i}() { return helper(${i}); }\n`]),
      ...many(MAX_CALLEES + 2, (i) => [`src/n${i}.ts`, `export function need${i}() { return ${i}; }\n`]),
    };
    const { functions } = contextOf(files, { "src/helper.ts": NEW_FILE });
    expect(functions.map((fn) => [fn.name, fn.callers.length, fn.callees.length])).toEqual([["helper", MAX_CALLERS, MAX_CALLEES]]);
  });

  it("does not give a function as its own caller or callee", () => {
    const files = { "a.ts": "export function descend(tree) {\n  return tree.kids.map((kid) => descend(kid));\n}\n" };
    expect(contextOf(files, { "a.ts": NEW_FILE }).functions).toEqual([{ path: "a.ts", name: "descend", start: 1, end: 3, callees: [], callers: [] }]);
  });

  it("puts a caller of an unchanged file before a caller of a changed file", () => {
    const files = { "a.ts": "export function near() {\n  return target(1);\n}\nexport function target(n) {\n  return n;\n}\n", "z.ts": "export function far() {\n  return target(2);\n}\n" };
    expect(contextOf(files, { "a.ts": NEW_FILE }).functions.find((fn) => fn.name === "target")?.callers).toEqual(["z.ts:1-3", "a.ts:1-3"]);
  });
});

describe("renderContext", () => {
  it("shows the guard of the caller and the callee, lists each function, and keeps to the budget", () => {
    const context = contextOf(REPO, { "src/address.ts": DIFF });
    const full = renderContext(context, ["src/address.ts"], 10_000, "c".repeat(40));
    expect(full.text).toMatch(/^Context outside the changed code at commit c{40}: the functions/);
    expect(full.text).toContain("- addressOf (src/address.ts:2): calls firstHop (src/hops.ts:1); called by limit (src/server.ts:2), top level (src/server.ts:2)\n");
    expect(full.text).toContain("3|   if (!isLoopback(req.socket)) return reject(req);");
    expect(full).toMatchObject({ functions: 1, blocks: 3, dropped: 0, tokens: Math.ceil(full.text.length / 4) });
    expect(full.text.indexOf("src/hops.ts, lines")).toBeLessThan(full.text.indexOf("src/server.ts, lines"));
    // The callee goes first, and the list says that the rest is not shown
    const small = renderContext(context, ["src/address.ts"], 40);
    expect(small).toMatchObject({ blocks: 1, dropped: 2 });
    expect(small.text).toContain("```src/hops.ts");
    expect(small.text).toContain("limit (src/server.ts:2), not shown");
  });

  it("gives no block for a function of a file that the reviewer sees, and no text with nothing to show", () => {
    const context = contextOf(REPO, { "src/address.ts": DIFF });
    const both = renderContext(context, ["src/address.ts", "src/server.ts"], 10_000);
    expect(both.text).toContain("limit (src/server.ts:2), above");
    expect(both.blocks).toBe(1);
    expect(renderContext(context, ["src/hops.ts"], 10_000).text).toBe("");
    expect(renderContext(context, ["src/address.ts"], 0).text).toBe("");
  });

  it("never takes more than its budget for blocks, and counts each part that has no place", async () => {
    const property = fc.property(fc.array(fc.integer({ min: 1, max: 80 }), { minLength: 1, maxLength: 6 }), fc.integer({ min: 50, max: 3000 }), (sizes, budget) => {
      const files: Record<string, string> = { "src/main.ts": sizes.map((_, i) => `export function changed${i}() {\n  return dep${i}();\n}`).join("\n") };
      for (const [i, size] of sizes.entries()) {
        files[`src/dep${i}.ts`] = `export function dep${i}() {\n${"  step(1);\n".repeat(size)}}`;
        files[`src/use${i}.ts`] = `export function use${i}() {\n  return changed${i}();\n}`;
      }
      const out = renderContext(contextOf(files, { "src/main.ts": NEW_FILE }), ["src/main.ts"], budget);
      const blocks = out.text.split("\n\n").slice(2).join("\n\n");
      expect(Math.ceil(blocks.length / 4)).toBeLessThanOrEqual(budget + 4);
      expect(out.functions).toBe(sizes.length);
      expect(out.blocks + out.dropped).toBe(2 * sizes.length);
    });
    for (const seed of seedsFrom(process.env["SEED"], [5, 89, 2027])) await fc.assert(property, { seed, numRuns: 30 });
  });
});

describe("renderSlice", () => {
  it("numbers the lines and cuts a long function", () => {
    const block = renderSlice("a.ts", Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join("\n"), 5, 90);
    expect(block.startsWith("```a.ts\n5| line 5\n")).toBe(true);
    expect(block).toContain(`\n${4 + MAX_SNIPPET_LINES}| line ${4 + MAX_SNIPPET_LINES}\n(26 more lines of this function are not shown)\n`);
  });

  it("has a fence that is longer than the backticks of the text", () => {
    expect(renderSlice("a.md", "a\n````\nb", 1, 3)).toMatch(/^`{5}a\.md\n[^]*\n`{5}\n$/);
  });
});

describe("isCode", () => {
  it("knows JavaScript and TypeScript by the extension", () => {
    expect(["a.mts", "b.TSX", "c.vue", "d.md"].map(isCode)).toEqual([true, true, false, false]);
  });
});
