/**
 * The scan of one repository: each function with its shape, each export, and each package that the
 * sources import. The scan reads the files that git keeps, so build output and node_modules stay out.
 */
import { execFileSync } from "node:child_process";
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseSync } from "@swc/core";
import { ownerOfCheckout } from "./clone.ts";
import { isNode, shapeOf, type AstNode } from "./shape.ts";

/** One function of a repository. */
export interface Unit {
  readonly name: string;
  readonly file: string;
  readonly line: number;
  readonly nodes: number;
  readonly hash: string;
  readonly exported: boolean;
  readonly test: boolean;
  /** The key (file:line) of the function that holds this one, or null at the top. */
  readonly parent: string | null;
}

/** One exported declaration of a source file (not of a test file, and not a re-export). */
export interface Export {
  readonly name: string;
  readonly kind: "function" | "class" | "variable" | "type" | "enum";
  readonly file: string;
}

/** The scan of one source file. */
export interface FileScan {
  readonly units: readonly Unit[];
  readonly exports: readonly Export[];
  readonly imports: readonly string[];
}

/** The scan of one repository. */
export interface RepoScan {
  readonly repo: string;
  /** The commit that the scan read, or null outside git. */
  readonly commit: string | null;
  /** The owner on GitHub, from the remote `origin` of the checkout, or null when the remote is not on GitHub. */
  readonly owner: string | null;
  readonly files: number;
  readonly nodes: number;
  readonly units: readonly Unit[];
  readonly exports: readonly Export[];
  /** Each package that a source imports, with the count of files that import it. */
  readonly imports: Readonly<Record<string, number>>;
  /** The files that swc could not parse, with the first line of the error. */
  readonly errors: readonly { readonly file: string; readonly error: string }[];
}

/** A JavaScript or TypeScript file. */
export const SOURCE: RegExp = /\.(?:[cm]?[jt]s|[jt]sx)$/;

/** A declaration file (`.d.ts`, `.d.mts`, `.d.cts`) has types and no bodies of functions, so the scan skips it. */
export const DECLARATION: RegExp = /\.d\.[cm]?ts$/;

/** A path in a folder of build output, installed packages or vendored code. */
export const SKIP: RegExp = /(?:^|\/)(?:node_modules|build|dist|coverage|vendor|\.next|out)\//;
/** Generated code: one generator writes all its copies, so they are one source, not duplication (the first atlas, 10-29). */
export const GENERATED: RegExp = /(?:^|\/)(?:__golden__|__snapshots__|generated)\/|\.generated\.[cm]?[jt]sx?$/;
/** A test file, or a file of a test folder. */
export const TEST: RegExp = /(?:^|\/)(?:test|tests|__tests__|e2e|fixtures?)\/|\.(?:test|spec|bench)\.[cm]?[jt]sx?$/;
/** A larger file is a bundle or generated output. */
export const MAX_BYTES: number = 400_000;

/** This function tells if the scan reads a file of the repository. */
export function isSource(file: string): boolean {
  return SOURCE.test(file) && !DECLARATION.test(file) && !SKIP.test(file) && !GENERATED.test(file) && !/\.min\.[cm]?js$/.test(file);
}

/**
 * A mark of generated code in the first comment of a file: `@generated`, "do not edit", "auto-generated" or "this file
 * was generated". A bundle of the template starts with "Do not edit: pnpm build:actions writes it" (canon, 2026-12-03).
 */
export const GENERATED_HEADER: RegExp =
  /@generated\b|\bdo not edit\b|\bauto-?generated\b|\bautomatically generated\b|\b(?:this|the) (?:file|code|bundle|module) (?:is|was) (?:auto-?|automatically )?generated\b/i;

/** The first bytes of a file that the check of the header reads. */
export const HEADER_BYTES: number = 2048;

/** The most lines at the start of a file that the check of the header reads. */
const HEADER_LINES = 10;

/** The start of a comment line: JavaScript, a shell or HTML. */
const COMMENT_START = /^(?:\/\/|\/\*|\*|#|<!--)/;

/**
 * This function tells if the first comment of a text marks generated code. It reads the comment lines and the blank
 * lines at the start, up to `HEADER_LINES` lines, after a shebang line. A mark after the first line of code is not a header.
 */
export function hasGeneratedHeader(text: string): boolean {
  const lines = text.slice(0, HEADER_BYTES).split(/\r?\n/, HEADER_LINES);
  let inBlock = false;
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (line === "" || (index === 0 && line.startsWith("#!"))) continue;
    if (!inBlock && !COMMENT_START.test(line)) return false;
    if (GENERATED_HEADER.test(line)) return true;
    if (!inBlock && line.startsWith("/*")) {
      const end = line.indexOf("*/", 2);
      // Code after the end of the comment is the first line of code
      if (end >= 0 && line.slice(end + 2).trim() !== "") return false;
      inBlock = end < 0;
    } else if (inBlock && line.includes("*/")) inBlock = false;
  }
  return false;
}

/** This function gives the first `HEADER_BYTES` bytes of a file as text, for `hasGeneratedHeader`. */
export function headerOf(path: string): string {
  const buffer = Buffer.alloc(HEADER_BYTES);
  const fd = openSync(path, "r");
  try {
    return buffer.subarray(0, readSync(fd, buffer, 0, HEADER_BYTES, 0)).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/** A `.gitattributes` file in any folder. */
const ATTRIBUTES = /(?:^|\/)\.gitattributes$/;

/**
 * This function gives the paths of `candidates` that `.gitattributes` marks `linguist-generated`, from `git check-attr`.
 * GitHub folds the diff of such a file and leaves it out of the language counts. `files` are all the files of the
 * repository. The function starts git only when one of their `.gitattributes` files names the attribute.
 */
export function linguistGenerated(root: string, files: readonly string[], candidates: readonly string[] = files): Set<string> {
  const marked = new Set<string>();
  const named = files.some((file) => ATTRIBUTES.test(file) && textOrEmpty(join(root, file)).includes("linguist-generated"));
  if (!named || candidates.length === 0) return marked;
  const out = execFileSync("git", ["-C", root, "check-attr", "-z", "--stdin", "linguist-generated"], { input: candidates.join("\0"), encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  // Each answer is <path> NUL <attribute> NUL <value> NUL
  const fields = out.split("\0");
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const value = fields[i + 2];
    if (value === "set" || value === "true") marked.add(fields[i] ?? "");
  }
  return marked;
}

/** This function gives the text of a file, or an empty text when git keeps no file there (a deleted file of the worktree). */
function textOrEmpty(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/**
 * The files that a scan reads. `sources` is the source of a repository (`isSource`, up to `MAX_BYTES`).
 * `published` is the code of a package as npm installs it: its build folders, its generated and minified files, and
 * its bundles up to `PUBLISHED_MAX_BYTES`. Its users run this code, so its facts are the facts of the package.
 */
export const FILE_CHOICES = ["sources", "published"] as const;
export type FileChoice = (typeof FILE_CHOICES)[number];

/** This function tells if a text is a file choice. */
export function isFileChoice(value: string): value is FileChoice {
  return (FILE_CHOICES as readonly string[]).includes(value);
}

/** A published file over this size is data in the form of code, for example a WebAssembly module in base64. */
export const PUBLISHED_MAX_BYTES: number = 10_000_000;

/** A path in a folder of installed packages. */
const INSTALLED = /(?:^|\/)node_modules\//;

/** This function tells if a file is a source of the choice. It does not examine the size. */
export function isChosen(choice: FileChoice, file: string): boolean {
  if (choice === "sources") return isSource(file);
  return SOURCE.test(file) && !DECLARATION.test(file) && !INSTALLED.test(file);
}

/** This function gives the largest file that a scan of the choice reads, in bytes. */
export function maxBytesOf(choice: FileChoice): number {
  return choice === "sources" ? MAX_BYTES : PUBLISHED_MAX_BYTES;
}

/** The files of a repository that git keeps, with forward slashes. */
export function gitFiles(root: string): string[] {
  const out = execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return out.split("\0").filter((file) => file !== "");
}

/** The commit of HEAD in `root`, or null when `root` is not a git checkout. */
export function headOf(root: string): string | null {
  try {
    return execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/** This function gives the commit time of `HEAD` of the checkout at `root` as ISO 8601, or null outside a repository. */
export function commitTimeOf(root: string): string | null {
  try {
    return execFileSync("git", ["-C", root, "show", "-s", "--format=%cI", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch {
    return null;
  }
}

/** The byte offset of each line start, so that a swc position (a byte offset) gives a line. */
export function lineStarts(bytes: Buffer): number[] {
  const starts = [0];
  for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) starts.push(i + 1);
  return starts;
}

/** The line (from 1) of a byte offset, from the line starts of `lineStarts`. */
export function lineOf(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] ?? 0) <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function spanStart(node: AstNode): number {
  const span = node["span"] as { readonly start?: number } | undefined;
  return span?.start ?? 0;
}

function identName(node: unknown): string | undefined {
  if (!isNode(node)) return undefined;
  if (node.type === "Identifier" || node.type === "PrivateName") return String(node["value"]);
  if (node.type === "StringLiteral") return String(node["value"]);
  return undefined;
}

const FUNCTIONS: ReadonlySet<string> = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ClassMethod",
  "PrivateMethod",
  "Constructor",
  "MethodProperty",
  "GetterProperty",
  "SetterProperty",
]);

/**
 * This function scans one source text. `file` is the path in the repository. It decides the syntax
 * (TypeScript, JSX) and if the file is a test.
 */
export function scanSource(file: string, text: string): FileScan {
  const tsx = /\.tsx$/.test(file);
  const typescript = /\.[cm]?tsx?$/.test(file);
  const module = parseSync(text, typescript ? { syntax: "typescript", tsx, decorators: true } : { syntax: "ecmascript", jsx: true });
  const bytes = Buffer.from(text, "utf8");
  const starts = lineStarts(bytes);
  // swc gives byte positions from 1 for each parse; a different base gives lines out of the file
  const base = 1;
  const test = TEST.test(file);
  const units: Unit[] = [];
  const exports: Export[] = [];
  const imports = new Set<string>();
  const exportedNodes = new Set<unknown>();

  for (const item of module.body as unknown as readonly AstNode[]) {
    if (item.type === "ImportDeclaration" || item.type === "ExportAllDeclaration" || item.type === "ExportNamedDeclaration") {
      const source = item["source"] as { readonly value?: string } | null | undefined;
      if (source?.value !== undefined) addImport(imports, source.value);
    }
    if (item.type === "ExportDeclaration" || item.type === "ExportDefaultDeclaration") {
      const declaration = (item["declaration"] ?? item["decl"]) as AstNode | undefined;
      if (declaration === undefined) continue;
      exportedNodes.add(declaration);
      if (test) continue;
      for (const entry of exportsOf(declaration, file, item.type === "ExportDefaultDeclaration")) exports.push(entry);
    }
  }

  const visit = (node: unknown, hint: string, exported: boolean, parent: string | null): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item, hint, exported, parent);
      return;
    }
    if (!isNode(node)) {
      if (typeof node === "object" && node !== null) for (const value of Object.values(node)) visit(value, hint, exported, parent);
      return;
    }
    const isExported = exported || exportedNodes.has(node);
    if (node.type === "CallExpression" && isNode(node["callee"]) && node["callee"].type === "Import") {
      const first = (node["arguments"] as readonly { readonly expression?: AstNode }[] | undefined)?.[0]?.expression;
      if (first?.type === "StringLiteral") addImport(imports, String(first["value"]));
    }
    let inner = parent;
    if (FUNCTIONS.has(node.type)) {
      const name = identName(node["identifier"]) ?? identName(node["key"]) ?? (node.type === "Constructor" ? "constructor" : hint);
      const fn = (node["function"] as AstNode | undefined) ?? node;
      const shape = shapeOf([fn["params"], fn["body"]]);
      const line = lineOf(starts, spanStart(node) - base);
      units.push({ name, file, line, nodes: shape.nodes, hash: shape.hash, exported: isExported, test, parent });
      inner = `${file}:${line}`;
    }
    for (const [field, value] of Object.entries(node)) {
      if (field === "span" || field === "ctxt" || typeof value !== "object" || value === null) continue;
      let next = hint;
      if (node.type === "VariableDeclarator" && field === "init") next = identName(node["id"]) ?? hint;
      else if ((node.type === "KeyValueProperty" || node.type === "ClassProperty") && field === "value") next = identName(node["key"]) ?? hint;
      else if (node.type === "AssignmentExpression" && field === "right") next = memberName(node["left"]) ?? hint;
      visit(value, next, isExported && !FUNCTIONS.has(node.type), inner);
    }
  };
  visit(module.body, "<anonymous>", false, null);
  return { units, exports, imports: [...imports].sort() };
}

function memberName(node: unknown): string | undefined {
  if (!isNode(node)) return undefined;
  if (node.type === "MemberExpression") return identName(node["property"]);
  return identName(node);
}

/** The package name of an import specifier, or nothing for a relative or a built-in import. */
export function packageOf(specifier: string): string | undefined {
  if (specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("node:") || specifier.startsWith("#")) return undefined;
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

function addImport(imports: Set<string>, specifier: string): void {
  const name = packageOf(specifier);
  if (name !== undefined && name !== "") imports.add(name);
}

function exportsOf(declaration: AstNode, file: string, isDefault: boolean): Export[] {
  const named = (kind: Export["kind"], node: unknown): Export[] => {
    const name = identName(node) ?? (isDefault ? "default" : undefined);
    return name === undefined ? [] : [{ name, kind, file }];
  };
  switch (declaration.type) {
    case "FunctionDeclaration":
    case "FunctionExpression":
      return named("function", declaration["identifier"]);
    case "ClassDeclaration":
    case "ClassExpression":
      return named("class", declaration["identifier"]);
    case "TsInterfaceDeclaration":
    case "TsTypeAliasDeclaration":
      return named("type", declaration["id"]);
    case "TsEnumDeclaration":
      return named("enum", declaration["id"]);
    case "VariableDeclaration":
      return ((declaration["declarations"] as readonly AstNode[] | undefined) ?? []).flatMap((d) => named("variable", d["id"]));
    default:
      return [];
  }
}

/** This function scans each source file that git keeps in `root`. */
export function scanRepo(repo: string, root: string, files: readonly string[] = gitFiles(root)): RepoScan {
  const units: Unit[] = [];
  const exports: Export[] = [];
  const imports: Record<string, number> = {};
  const errors: { file: string; error: string }[] = [];
  let count = 0;
  const sources = files.filter(isSource);
  const marked = linguistGenerated(root, files, sources);
  for (const file of sources) {
    if (marked.has(file)) continue;
    const path = join(root, file);
    let size: number;
    try {
      size = statSync(path).size;
    } catch {
      continue;
    }
    if (size > MAX_BYTES) continue;
    try {
      const text = readFileSync(path, "utf8");
      // A generator writes the file, so its code is not a copy of a source
      if (hasGeneratedHeader(text)) continue;
      const scan = scanSource(file, text);
      count++;
      units.push(...scan.units);
      exports.push(...scan.exports);
      for (const name of scan.imports) imports[name] = (imports[name] ?? 0) + 1;
    } catch (error) {
      errors.push({ file, error: String(error instanceof Error ? error.message : error).split("\n")[0] ?? "" });
    }
  }
  // The nodes of the top functions: a nested function is a part of the function that holds it
  const nodes = units.reduce((sum, unit) => (unit.parent === null ? sum + unit.nodes : sum), 0);
  return { repo, commit: headOf(root), owner: ownerOfCheckout(root), files: count, nodes, units, exports, imports, errors };
}
