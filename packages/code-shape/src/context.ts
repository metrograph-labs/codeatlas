/**
 * The context of a change: the functions that a change touches, the functions that each one uses (callees) and the functions
 * that use it (callers). A reviewer of a diff needs them, because a guard outside the diff can stop a fault that the diff shows.
 *
 * The scan reads the text only. It masks strings, comments and regular expressions, finds the heads of functions with
 * patterns, and matches the brackets. A name that it cannot resolve gets no context. All functions are pure.
 */
import { posix } from "node:path";
import { changedLines } from "./diff.ts";
import { lineAt, lineStarts, maskCode } from "./mask.ts";
import { functionSpans, KEYWORDS, NAME, type Span } from "./spans.ts";

export { changedLines, resolveImport } from "./diff.ts";
export { maskCode } from "./mask.ts";
export { functionSpans, type Span } from "./spans.ts";

/** The share of the size of a request that the context can take. */
export const CONTEXT_SHARE = 0.15;
/** The most callers of each changed function. */
export const MAX_CALLERS = 4;
/** The most callees of each changed function. */
export const MAX_CALLEES = 8;
/** The most lines of one context block. */
export const MAX_SNIPPET_LINES = 60;
/** The most definitions of one callee in the file and its imports. Another callee resolves only when its name has one definition. */
export const MAX_DEFINITIONS = 2;
/** The lines around a call at the top level of a file, which has no enclosing function. */
const TOP_LEVEL_LINES = 4;
/** The fewest characters of a name that the scan follows. */
const MIN_NAME = 3;

/** The extensions of the files that the scan reads. A Vue, Svelte, Astro or MDX file has markup around its code, so it stays out. */
export const CODE_EXT: ReadonlySet<string> = new Set(["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"]);

/** This function tells if the scan reads a file of this path. */
export function isCode(path: string): boolean {
  return CODE_EXT.has(path.slice(path.lastIndexOf(".") + 1).toLowerCase());
}

/**
 * The names of the language and of the platform, and the method names that many types have. The scan cannot tell which
 * definition such a call reaches, so the name gets no callers and resolves to no callee.
 */
const COMMON: ReadonlySet<string> = new Set(
  `push pop shift unshift map filter reduce forEach find findIndex findLast some every includes indexOf slice
  splice concat join split replace replaceAll trim startsWith endsWith match matchAll test exec keys values entries assign freeze
  from of has get set add delete clear then catch finally resolve reject all allSettled race any log warn error info debug toString
  toFixed parseInt parseFloat Number String Boolean Array Object Promise Map Set WeakMap Date JSON stringify parse isArray sort
  reverse fill flat flatMap at padStart padEnd toLowerCase toUpperCase charAt charCodeAt codePointAt fromCharCode max min floor
  ceil round abs random now require setTimeout clearTimeout setInterval clearInterval structuredClone Symbol Error TypeError
  RangeError emit on off once call apply bind expect describe it test assert constructor main run init start stop next
  write read close open send done update create handle render toJSON valueOf encode decode length size format normalize
  value key name type text path`.split(/\s+/),
);

/** A part of a file: a function, or the lines around a call at the top level. Then the name is null. */
export interface Ref {
  readonly path: string;
  readonly name: string | null;
  readonly start: number;
  readonly end: number;
}

/** One changed function. `callees` and `callers` are keys (`path:start-end`) of the map `refs`. */
export interface ChangedFunction extends Ref {
  readonly name: string;
  readonly callees: readonly string[];
  readonly callers: readonly string[];
}

/** The context of the changed functions of one repository. */
export interface CodeContext {
  readonly functions: readonly ChangedFunction[];
  readonly refs: ReadonlyMap<string, Ref>;
  readonly texts: ReadonlyMap<string, string>;
}

/** One file: its path and its text. */
export interface CodeFile {
  readonly path: string;
  readonly text: string;
}

/** The input of `codeContext`. */
export interface ContextInput {
  /** The changed files that the reviewer sees. */
  readonly changed: readonly CodeFile[];
  /** The section of the diff of each changed path. A path with no section has no changed function. */
  readonly diffs: ReadonlyMap<string, string>;
  /** Each code file of the repository after the change, with the changed files. */
  readonly code: readonly CodeFile[];
  /** The path that a relative import names, or null. `resolveImport` gives it from a set of paths. */
  readonly resolve: (fromDir: string, specifier: string) => string | null;
}

/** The pattern of a call of one of the names of `names`: the name, its type arguments and the open parenthesis. */
const callPattern = (names: string): RegExp => new RegExp(`(?<![\\w$])(${names})\\s*(?:<[^<>()\\n]*>)?\\s*\\(`, "g");

/** This function tells if the scan follows a name. */
const follows = (name: string): boolean => name.length >= MIN_NAME && !COMMON.has(name);

/** This function gives the names that a masked text calls, with no keyword, no common name and no name of two characters. */
export function calledNames(mask: string): Set<string> {
  const names = [...mask.matchAll(callPattern(NAME))].map((match) => match[1] ?? "");
  return new Set(names.filter((name) => follows(name) && !KEYWORDS.has(name)));
}

interface ScannedFile extends CodeFile {
  readonly mask: string;
  readonly spans: readonly Span[];
  /** The paths that the relative imports of the file name. */
  readonly imports: ReadonlySet<string>;
}

const RELATIVE_IMPORT = /(?:\bfrom|\bimport|\brequire\s*\(|\bimport\s*\()\s*["'](\.{1,2}\/[^"'\n]+)["']/g;

function scanFile({ path, text }: CodeFile, resolve: ContextInput["resolve"]): ScannedFile {
  const mask = maskCode(text);
  const folder = posix.dirname(path);
  const imports = [...text.matchAll(RELATIVE_IMPORT)].map((match) => resolve(folder === "." ? "" : folder, match[1] ?? ""));
  return { path, text, mask, spans: functionSpans(text, mask), imports: new Set(imports.filter((target) => target !== null)) };
}

const holds = (outer: Span, inner: Span): boolean => outer.start <= inner.start && inner.end <= outer.end;

/** This function gives the innermost function that holds a line. */
function innermost(spans: readonly Span[], line: number): Span | undefined {
  return spans.filter((span) => span.start <= line && line <= span.end).sort((a, b) => a.end - a.start - (b.end - b.start))[0];
}

/** This function gives the functions that the changed lines touch. In a new file, they are the functions outside all others. */
function touched(spans: readonly Span[], lines: ReadonlySet<number> | null): Span[] {
  const hits = lines === null ? spans.filter((span) => !spans.some((other) => other !== span && holds(other, span))) : [...lines].map((line) => innermost(spans, line));
  const byStart = new Map(hits.filter((span) => span !== undefined).map((span) => [span.start, span]));
  return [...byStart.values()].sort((a, b) => a.start - b.start);
}

/** The scanned files of a repository, with the definitions of each name and the parts that a changed function names. */
class Repository {
  readonly files: Map<string, ScannedFile> = new Map<string, ScannedFile>();
  readonly refs: Map<string, Ref> = new Map<string, Ref>();
  readonly #definitions = new Map<string, Ref[]>();

  constructor({ code, changed, resolve }: ContextInput) {
    for (const file of code.filter((one) => isCode(one.path))) {
      const scanned = this.#scan(file, resolve);
      for (const span of scanned.spans) {
        const known = this.#definitions.get(span.name);
        const ref = { path: file.path, ...span };
        if (known === undefined) this.#definitions.set(span.name, [ref]);
        else known.push(ref);
      }
    }
    for (const file of changed.filter((one) => isCode(one.path))) this.#scan(file, resolve);
  }

  #scan(file: CodeFile, resolve: ContextInput["resolve"]): ScannedFile {
    const scanned = this.files.get(file.path) ?? scanFile(file, resolve);
    this.files.set(file.path, scanned);
    return scanned;
  }

  definitionsOf(name: string): readonly Ref[] {
    return this.#definitions.get(name) ?? [];
  }

  /** This method keeps a part and gives its key. */
  keep(ref: Ref): string {
    const key = `${ref.path}:${ref.start}-${ref.end}`;
    if (!this.refs.has(key)) this.refs.set(key, ref);
    return key;
  }

  /** This method gives the keys of the functions that the function `span` of `file` calls. */
  calleesOf(file: ScannedFile, span: Span): string[] {
    const body = file.mask.split("\n").slice(span.start - 1, span.end).join("\n");
    const callees = [...calledNames(body)].filter((name) => name !== span.name).flatMap((name) => {
      const definitions = this.definitionsOf(name).filter((ref) => !(ref.path === file.path && holds(span, { name, start: ref.start, end: ref.end })));
      const near = definitions.filter((ref) => ref.path === file.path || file.imports.has(ref.path));
      if (near.length > 0) return near.slice(0, MAX_DEFINITIONS);
      return definitions.length === 1 ? definitions : [];
    });
    return callees.slice(0, MAX_CALLEES).map((ref) => this.keep(ref));
  }

  /**
   * This method tells if a call in the file `file` can reach the function. The file is the file of the function or imports
   * it, or the name has only one definition in the repository.
   */
  reaches(file: ScannedFile, fn: ChangedFunction): boolean {
    return file.path === fn.path || file.imports.has(fn.path) || this.definitionsOf(fn.name).length <= 1;
  }
}

/** This function gives the part of a file that holds a call: the innermost function, or the lines around the call. */
function placeOfCall(file: ScannedFile, line: number, lines: number): Ref {
  const span = innermost(file.spans, line);
  if (span !== undefined) return { path: file.path, ...span };
  return { path: file.path, name: null, start: Math.max(1, line - TOP_LEVEL_LINES), end: Math.min(lines, line + TOP_LEVEL_LINES) };
}

/** This function gives the calls in a file that the pattern matches. The head of a definition is not a call. */
function callsIn(file: ScannedFile, pattern: RegExp): { readonly name: string; readonly line: number; readonly place: Ref }[] {
  const starts = lineStarts(file.mask);
  return [...file.mask.matchAll(pattern)].flatMap((match) => {
    const name = match[1] ?? "";
    const line = lineAt(starts, match.index);
    return file.spans.some((span) => span.name === name && span.start === line) ? [] : [{ name, line, place: placeOfCall(file, line, starts.length) }];
  });
}

type Draft = ChangedFunction & { readonly callers: string[] };

/** This function adds the callers of each changed function: one pass over each file for the names of all changed functions. */
function addCallers(repository: Repository, functions: readonly Draft[], changed: ReadonlySet<string>): void {
  const wanted = Map.groupBy(functions.filter((fn) => follows(fn.name)), (fn) => fn.name);
  if (wanted.size === 0) return;
  const pattern = callPattern([...wanted.keys()].map((name) => name.replaceAll("$", "\\$")).join("|"));
  // The other files go first, because the reviewer sees the changed files
  const paths = [...repository.files.keys()].sort((a, b) => Number(changed.has(a)) - Number(changed.has(b)) || (a < b ? -1 : 1));
  for (const file of paths.flatMap((path) => repository.files.get(path) ?? [])) {
    for (const { name, line, place } of callsIn(file, pattern)) {
      const own = (fn: Draft): boolean => file.path === fn.path && line >= fn.start && line <= fn.end;
      for (const fn of wanted.get(name) ?? []) {
        if (fn.callers.length >= MAX_CALLERS || own(fn) || !repository.reaches(file, fn)) continue;
        const key = repository.keep(place);
        if (!fn.callers.includes(key)) fn.callers.push(key);
      }
    }
  }
}

/** This function gives the changed functions of a repository, each with the keys of its callees and its callers. */
export function codeContext(input: ContextInput): CodeContext {
  const repository = new Repository(input);
  const functions = input.changed.flatMap(({ path }): Draft[] => {
    const file = repository.files.get(path);
    if (file === undefined) return [];
    return touched(file.spans, changedLines(input.diffs.get(path) ?? "")).map((span) => ({ path, ...span, callees: repository.calleesOf(file, span), callers: [] }));
  });
  addCallers(repository, functions, new Set(input.changed.map((file) => file.path)));
  return { functions, refs: repository.refs, texts: new Map([...repository.files].map(([path, file]) => [path, file.text])) };
}

/** This function gives a fence of backticks that is longer than each run of backticks in the text. */
function fenceFor(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  return "`".repeat(Math.max(3, longest + 1));
}

/** This function renders the lines from `start` to `end` of a text as a numbered block of at most `MAX_SNIPPET_LINES` lines. */
export function renderSlice(path: string, text: string, start: number, end: number): string {
  const all = text.replace(/\n$/, "").split("\n");
  const last = Math.min(end, all.length, start + MAX_SNIPPET_LINES - 1);
  const body = all.slice(start - 1, last).map((line, i) => `${start + i}| ${line}`).join("\n");
  const fence = fenceFor(body);
  const more = Math.min(end, all.length) - last;
  return `${fence}${path}\n${body}\n${more > 0 ? `(${more} more lines of this function are not shown)\n` : ""}${fence}\n`;
}

/** The rendered context of one part of a change. */
export interface RenderedContext {
  readonly text: string;
  /** The estimate of the tokens of the text: one token for each 4 characters. */
  readonly tokens: number;
  /** The changed functions of the part that have a caller or a callee. */
  readonly functions: number;
  readonly blocks: number;
  /** The callers and callees that did not fit in the budget. */
  readonly dropped: number;
}

const estimate = (text: string): number => Math.ceil(text.length / 4);

/** This function puts two lists together, one item of each in turn. */
function inTurn<T>(first: readonly T[], second: readonly T[]): T[] {
  return Array.from({ length: Math.max(first.length, second.length) }, (_, i) => [first.slice(i, i + 1), second.slice(i, i + 1)]).flat(2);
}

/** This function takes the first item of each list, then the second item of each list, and so on, each item one time. */
function rounds(lists: readonly (readonly string[])[]): Set<string> {
  const longest = Math.max(0, ...lists.map((list) => list.length));
  return new Set(Array.from({ length: longest }, (_, round) => lists.flatMap((list) => list.slice(round, round + 1))).flat());
}

const NOTE = `the functions that each changed function calls, and the functions that call it. The scan reads the text only, so a list can miss a call or name another function of the same name. A guard in a caller or a callee can stop the trigger of a finding: check them before you report a finding.`;

/**
 * This function renders the context of the changed functions of the files `paths`, in blocks of at most `budget` tokens.
 *
 * - The reviewer sees the files of `paths`, so a function of such a file gets no block.
 * - The callees and the callers of a function alternate, and the functions take turns. Thus each function gets some context
 *   before one function gets all of it.
 *
 * The text is empty when no changed function of the files has a caller or a callee.
 */
export function renderContext(context: CodeContext, paths: readonly string[], budget: number, commit = ""): RenderedContext {
  const inPart = new Set(paths);
  const functions = context.functions.filter((fn) => inPart.has(fn.path) && fn.callees.length + fn.callers.length > 0);
  if (functions.length === 0 || budget <= 0) return { text: "", tokens: 0, functions: 0, blocks: 0, dropped: 0 };
  const refOf = (key: string): Ref => context.refs.get(key) ?? { path: "", name: null, start: 1, end: 1 };
  const outside = (keys: readonly string[]): string[] => keys.filter((key) => !inPart.has(refOf(key).path));
  const wanted = rounds(functions.map((fn) => inTurn(outside(fn.callees), outside(fn.callers))));
  const shown = new Map<string, string>();
  let room = budget;
  for (const key of wanted) {
    const { path, name, start, end } = refOf(key);
    const block = `${path}, lines ${start} to ${end}, ${name ?? "top level"}:\n${renderSlice(path, context.texts.get(path) ?? "", start, end)}`;
    if (estimate(block) > room) continue;
    room -= estimate(block);
    shown.set(key, block);
  }
  const tag = (key: string): string => {
    const { path, name, start } = refOf(key);
    const place = inPart.has(path) ? ", above" : shown.has(key) ? "" : ", not shown";
    return `${name ?? "top level"} (${path}:${start})${place}`;
  };
  const list = (words: string, keys: readonly string[]): string[] => (keys.length === 0 ? [] : [`${words} ${keys.map(tag).join(", ")}`]);
  const index = functions.map((fn) => `- ${fn.name} (${fn.path}:${fn.start}): ${[...list("calls", fn.callees), ...list("called by", fn.callers)].join("; ")}`);
  const text = `Context outside the changed code${commit === "" ? "" : ` at commit ${commit}`}: ${NOTE}\n\n${index.join("\n")}\n\n${[...shown.values()].join("\n")}`;
  return { text, tokens: estimate(text), functions: functions.length, blocks: shown.size, dropped: wanted.size - shown.size };
}
