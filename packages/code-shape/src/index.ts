/**
 * The light shape of a function: the sequence of its tokens, with each name and each literal value replaced by its
 * kind. Two functions with one shape differ only in their names, their literal values or their types (a type-2 clone).
 * The package uses only the built-in modules of Node.js and has no parser. Thus a check in each CI can use it.
 */
import { createHash } from "node:crypto";
import * as nodeModule from "node:module";

/**
 * True when this Node.js has `stripTypeScriptTypes` of `node:module` (Node.js 22.13 and later). Without it, the package
 * loads and reads JavaScript, but a read with `typescript` throws. A caller that runs on an older Node.js reads this first.
 */
export const TYPESCRIPT_READ: boolean = typeof nodeModule.stripTypeScriptTypes === "function";

/** The options of a read. */
export interface ShapeOptions {
  /** When true, the read removes the TypeScript types first, with `stripTypeScriptTypes` of `node:module`. */
  readonly typescript?: boolean;
}

/** A top-level function of a source: its name, the line of its name, and the shape tokens of its parameters and body. */
export interface FunctionShape {
  readonly name: string;
  readonly line: number;
  readonly tokens: readonly string[];
}

/** The token count under which a function has no shape for a match. A smaller body is too trivial to be a copy. */
export const MIN_SHAPE_TOKENS = 16;

/** A token with its line and with the flag of a line break before it. */
interface Token {
  readonly shape: string;
  /** The text of a name. The other tokens keep an empty text. */
  readonly text: string;
  readonly line: number;
  readonly newline: boolean;
}

const KEYWORDS: ReadonlySet<string> = new Set([
  "async", "await", "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete", "do",
  "else", "export", "extends", "finally", "for", "function", "if", "import", "in", "instanceof", "let", "new", "null",
  "of", "return", "super", "switch", "this", "throw", "try", "typeof", "var", "void", "while", "with", "yield",
]);

/** The keywords after which a slash starts a regular expression. */
const REGEX_AFTER: ReadonlySet<string> = new Set([
  "return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield",
  "await", "export", "default", "extends",
]);

/** The punctuators, the longest first, so that one scan finds the longest match. */
const PUNCTUATORS: readonly string[] = [
  ">>>=", "...", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=",
  "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=",
  "**", "<<", ">>",
  "{", "}", "(", ")", "[", "]", ";", ",", "<", ">", "+", "-", "*", "/", "%", "&", "|", "^", "!", "~", "?", ":", "=",
  ".", "@", "#",
];

const isIdStart = (char: string): boolean => /[\p{ID_Start}$_]/u.test(char);
const isIdPart = (char: string): boolean => /[\p{ID_Continue}$‌‍]/u.test(char);

/** This function tells if a slash after the token `previous` starts a regular expression. */
function regexAllowed(previous: string | undefined): boolean {
  if (previous === undefined) return true;
  if (REGEX_AFTER.has(previous)) return true;
  // A backtick here is the end of a template literal: its start goes with its text
  if ([")", "]", "}", "`", "++", "--"].includes(previous)) return false;
  if (previous.startsWith("$") || KEYWORDS.has(previous)) return false;
  return true;
}

/** This function gives the tokens of a JavaScript source, with their lines. */
function scan(source: string): Token[] {
  const tokens: Token[] = [];
  // Each entry is "template" for a substitution of a template literal, or "brace" for a brace
  const braces: ("template" | "brace")[] = [];
  let at = 0;
  let line = 1;
  let newline = false;
  const push = (shape: string, startLine: number, text = ""): void => {
    tokens.push({ shape, text, line: startLine, newline });
    newline = false;
  };
  const advance = (to: number): void => {
    for (let index = at; index < to; index++) if (source[index] === "\n") line++;
    at = to;
  };
  /** This function reads the rest of a template literal from `at`, up to its end or to a substitution. */
  const templateRest = (): void => {
    let index = at;
    while (index < source.length) {
      const char = source[index];
      if (char === "\\") index += 2;
      else if (char === "`") {
        advance(index + 1);
        push("`", line);
        return;
      } else if (char === "$" && source[index + 1] === "{") {
        advance(index + 2);
        push("${", line);
        braces.push("template");
        return;
      } else index++;
    }
    advance(source.length);
  };
  while (at < source.length) {
    const char = source[at] as string;
    const start = line;
    if (char === "\n") {
      advance(at + 1);
      newline = true;
      continue;
    }
    if (/\s/u.test(char)) {
      advance(at + 1);
      continue;
    }
    if (char === "/" && source[at + 1] === "/") {
      const end = source.indexOf("\n", at);
      advance(end === -1 ? source.length : end);
      continue;
    }
    if (char === "/" && source[at + 1] === "*") {
      const end = source.indexOf("*/", at + 2);
      advance(end === -1 ? source.length : end + 2);
      continue;
    }
    if (char === "'" || char === '"') {
      let index = at + 1;
      while (index < source.length && source[index] !== char && source[index] !== "\n") index += source[index] === "\\" ? 2 : 1;
      advance(Math.min(index + 1, source.length));
      push("$str", start);
      continue;
    }
    if (char === "`") {
      // A template literal: the shape keeps its backticks and its substitutions, not its text
      advance(at + 1);
      push("`", start);
      templateRest();
      continue;
    }
    if (char === "}" && braces[braces.length - 1] === "template") {
      braces.pop();
      advance(at + 1);
      push("}", start);
      templateRest();
      continue;
    }
    if (/[0-9]/.test(char) || (char === "." && /[0-9]/.test(source[at + 1] ?? ""))) {
      const match = /^(?:0[xX][0-9a-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:[0-9][0-9_]*)?\.?[0-9_]*(?:[eE][+-]?[0-9_]+)?)n?/.exec(source.slice(at)) as RegExpExecArray;
      const text = match[0].length > 0 ? match[0] : char;
      advance(at + text.length);
      push(text.endsWith("n") ? "$big" : "$num", start);
      continue;
    }
    if (isIdStart(char) || char === "\\") {
      let index = at + 1;
      while (index < source.length && (isIdPart(source[index] as string) || source[index] === "\\")) index++;
      const word = source.slice(at, index);
      advance(index);
      const previous = tokens[tokens.length - 1]?.shape;
      // A name after a dot is a property, also when it is a keyword: `map.delete`
      if (previous === "." || previous === "?." || previous === "#") push("$id", start, word);
      else if (word === "true" || word === "false") push("$bool", start);
      else if (KEYWORDS.has(word)) push(word, start);
      else push("$id", start, word);
      continue;
    }
    if (char === "/" && regexAllowed(tokens[tokens.length - 1]?.shape)) {
      let index = at + 1;
      let inClass = false;
      while (index < source.length && source[index] !== "\n") {
        const next = source[index];
        if (next === "\\") index++;
        else if (next === "[") inClass = true;
        else if (next === "]") inClass = false;
        else if (next === "/" && !inClass) break;
        index++;
      }
      index++;
      while (index < source.length && isIdPart(source[index] as string)) index++;
      advance(Math.min(index, source.length));
      push("$re", start);
      continue;
    }
    const punctuator = PUNCTUATORS.find((candidate) => source.startsWith(candidate, at)) ?? char;
    if (punctuator === "{" || punctuator === "${") braces.push("brace");
    else if (punctuator === "}") braces.pop();
    advance(at + punctuator.length);
    push(punctuator, start);
  }
  return tokens;
}

/** This function gives the source as JavaScript: with `typescript`, it removes the types and keeps each line. */
function javascriptOf(source: string, options: ShapeOptions | undefined): string {
  if (options?.typescript !== true) return source;
  if (!TYPESCRIPT_READ) throw new Error(`code-shape: a read with typescript needs Node.js 22.13 or later (stripTypeScriptTypes of node:module), and this is Node.js ${process.versions.node}`);
  return nodeModule.stripTypeScriptTypes(source, { mode: "strip" });
}

/**
 * This function gives the shape tokens of a source. A name becomes `$id`, a string `$str`, a number `$num`, a big
 * integer `$big`, a regular expression `$re` and a boolean `$bool`. A template literal keeps its backticks and its
 * substitutions. The keywords, the punctuators and the operators stay. Comments and white space go.
 */
export function shapeTokens(source: string, options?: ShapeOptions): string[] {
  return scan(javascriptOf(source, options)).map((token) => token.shape);
}

/** This function gives the SHA-256 hash, in hex, of the tokens joined by a space. */
export function shapeHash(tokens: readonly string[]): string {
  return createHash("sha256").update(tokens.join(" ")).digest("hex");
}

/**
 * This function tells if `needle` is a contiguous run of `haystack`. A needle with fewer than `MIN_SHAPE_TOKENS` tokens
 * gives false, because a short run is in most code. Thus a body that inlines the body of a home function is found.
 */
export function containsShape(haystack: readonly string[], needle: readonly string[]): boolean {
  if (needle.length < MIN_SHAPE_TOKENS) return false;
  for (let start = 0; start + needle.length <= haystack.length; start++) {
    let index = 0;
    while (index < needle.length && haystack[start + index] === needle[index]) index++;
    if (index === needle.length) return true;
  }
  return false;
}

/**
 * The key of a shape: its count of tokens and a rolling hash of its tokens. A key is approximately 20 bytes, so an index of keys
 * is much smaller than an index of tokens. Two shapes with one key are the same shape, with a chance of a false match
 * of approximately 1 in 2^52 for each comparison.
 */
export interface ShapeKey {
  readonly length: number;
  readonly hash: string;
}

/** The two prime moduli of the rolling hash. Each is under 2^26, so each product of two residues is exact in a number. */
const KEY_PRIMES: readonly [number, number] = [67108859, 67108837];

/** The bases of the rolling hash, one for each modulus. */
const KEY_BASES: readonly [number, number] = [40503, 65599];

/** This function gives the value of a token for the rolling hash: the 32-bit FNV-1a hash of its text. */
function tokenValue(token: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < token.length; index++) {
    hash ^= token.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** This function gives `base` to the power `exponent`, modulo `prime`. */
function powerOf(base: number, exponent: number, prime: number): number {
  let result = 1;
  for (let index = 0; index < exponent; index++) result = (result * base) % prime;
  return result;
}

/** This function gives the text of the two residues of a hash, in base 36. */
function keyText(first: number, second: number): string {
  return (first * 2 ** 26 + second).toString(36);
}

/**
 * This function gives the key of a shape: its count of tokens and the rolling hash of all its tokens. `windowHashes`
 * gives the same hash for each run of the same tokens in a bigger shape.
 */
export function shapeKey(tokens: readonly string[]): ShapeKey {
  const [firstPrime, secondPrime] = KEY_PRIMES;
  const [firstBase, secondBase] = KEY_BASES;
  let first = 0;
  let second = 0;
  for (const token of tokens) {
    const value = tokenValue(token);
    first = (first * firstBase + (value % firstPrime)) % firstPrime;
    second = (second * secondBase + (value % secondPrime)) % secondPrime;
  }
  return { length: tokens.length, hash: keyText(first, second) };
}

/**
 * This function gives the hash of each contiguous run of `length` tokens of `haystack`, in the order of the start of
 * the run. The hash of a run is the `hash` of the `shapeKey` of its tokens. A run longer than the haystack gives no hash.
 * The time is linear in the count of the tokens, not in the count multiplied by `length`.
 */
export function windowHashes(haystack: readonly string[], length: number): string[] {
  if (!Number.isInteger(length) || length < 1 || length > haystack.length) return [];
  const [firstPrime, secondPrime] = KEY_PRIMES;
  const [firstBase, secondBase] = KEY_BASES;
  const firstTop = powerOf(firstBase, length - 1, firstPrime);
  const secondTop = powerOf(secondBase, length - 1, secondPrime);
  const values = haystack.map(tokenValue);
  const hashes: string[] = [];
  let first = 0;
  let second = 0;
  for (let index = 0; index < values.length; index++) {
    const value = values[index] as number;
    if (index >= length) {
      const old = values[index - length] as number;
      first = (first - ((old % firstPrime) * firstTop) % firstPrime + firstPrime) % firstPrime;
      second = (second - ((old % secondPrime) * secondTop) % secondPrime + secondPrime) % secondPrime;
    }
    first = (first * firstBase + (value % firstPrime)) % firstPrime;
    second = (second * secondBase + (value % secondPrime)) % secondPrime;
    if (index >= length - 1) hashes.push(keyText(first, second));
  }
  return hashes;
}

/**
 * This function tells if a run of `haystack` has the key `key`: the hash form of `containsShape`. Thus an index needs
 * only the key of a body, not its tokens. A key under `MIN_SHAPE_TOKENS` tokens gives false, as in `containsShape`.
 */
export function containsShapeKey(haystack: readonly string[], key: ShapeKey): boolean {
  if (key.length < MIN_SHAPE_TOKENS) return false;
  return windowHashes(haystack, key.length).includes(key.hash);
}

const OPEN: ReadonlySet<string> = new Set(["(", "[", "{", "${"]);
const CLOSE: ReadonlySet<string> = new Set([")", "]", "}"]);

/** The tokens after which a line break does not end an expression. */
const CONTINUES_AFTER: ReadonlySet<string> = new Set([
  "=>", "?", ":", ",", ".", "?.", "=", "+", "-", "*", "/", "%", "**", "&&", "||", "??", "&", "|", "^", "<", ">", "<=",
  ">=", "==", "!=", "===", "!==", "<<", ">>", ">>>", "!", "~", "typeof", "void", "delete", "await", "new", "in",
  "instanceof", "return",
]);

/** The tokens before which a line break does not end an expression. */
const CONTINUES_BEFORE: ReadonlySet<string> = new Set([
  "?", ":", ".", "?.", "+", "*", "/", "%", "**", "&&", "||", "??", "&", "|", "^", "<", ">", "<=", ">=", "==", "!=",
  "===", "!==", "<<", ">>", ">>>", "in", "instanceof", ")", "]", "}",
]);

/** This function gives the index after the group that opens at `start`. */
function groupEnd(tokens: readonly Token[], start: number): number {
  let depth = 0;
  for (let index = start; index < tokens.length; index++) {
    const shape = (tokens[index] as Token).shape;
    if (OPEN.has(shape)) depth++;
    else if (CLOSE.has(shape)) {
      depth--;
      if (depth === 0) return index + 1;
    }
  }
  return tokens.length;
}

/**
 * This function gives the index after the expression that starts at `start`. The expression ends at a `,` or a `;` at
 * its depth, or at a close of an outer group. It also ends at a line break that cannot continue it.
 */
function expressionEnd(tokens: readonly Token[], start: number): number {
  let depth = 0;
  for (let index = start; index < tokens.length; index++) {
    const token = tokens[index] as Token;
    if (depth === 0 && index > start) {
      if (token.shape === "," || token.shape === ";" || CLOSE.has(token.shape)) return index;
      const previous = (tokens[index - 1] as Token).shape;
      if (token.newline && !CONTINUES_AFTER.has(previous) && !CONTINUES_BEFORE.has(token.shape)) return index;
    }
    if (OPEN.has(token.shape)) depth++;
    else if (CLOSE.has(token.shape)) {
      if (depth === 0) return index;
      depth--;
    }
  }
  return tokens.length;
}

/** The tokens after which a group in parentheses is a call, a condition or a list of parameters, not an expression. */
const NOT_GROUPING_AFTER: ReadonlySet<string> = new Set([
  "$id", ")", "]", "`", "if", "while", "for", "switch", "catch", "with", "function", "super", "import", "?.",
]);

/**
 * This function removes the differences of style from the tokens of a function: each `;` and each trailing comma.
 * It also removes the parentheses around one token, as `(value)`, that hold no call and no condition.
 */
function normalize(tokens: readonly string[]): string[] {
  const out: string[] = [];
  // The first parenthesis opens the parameters, which keep their parentheses
  const params = tokens.indexOf("(");
  for (let index = 0; index < tokens.length; index++) {
    const shape = tokens[index] as string;
    if (shape === ";") continue;
    if (shape === "," && CLOSE.has(tokens[index + 1] ?? "")) continue;
    if (shape === "(" && index !== params && tokens[index + 2] === ")" && tokens[index + 3] !== "=>") {
      const inner = tokens[index + 1] as string;
      const before = out[out.length - 1];
      if (inner.startsWith("$") && before !== undefined && !NOT_GROUPING_AFTER.has(before) && !before.startsWith("$")) {
        out.push(inner);
        index += 2;
        continue;
      }
    }
    out.push(shape);
  }
  return out;
}

/**
 * This function reads a function or an arrow function at `start`. It gives the shape tokens of the parameters and the
 * body, and the index after the function, or undefined when no function starts there. An arrow function with an
 * expression body gets the tokens of a block with one `return`, so that `(v) => v * 2` and
 * `function (v) { return v * 2; }` have one shape.
 */
function functionAt(tokens: readonly Token[], start: number): { readonly shape: string[]; readonly end: number } | undefined {
  let index = start;
  const prefix: string[] = [];
  if (tokens[index]?.shape === "async" && !(tokens[index + 1]?.newline ?? true)) {
    prefix.push("async");
    index++;
  }
  const head = tokens[index]?.shape;
  if (head === "function") {
    index++;
    if (tokens[index]?.shape === "*") {
      prefix.push("*");
      index++;
    }
    if (tokens[index]?.shape === "$id") index++;
    if (tokens[index]?.shape !== "(") return undefined;
    const paramsEnd = groupEnd(tokens, index);
    if (tokens[paramsEnd]?.shape !== "{") return undefined;
    const end = groupEnd(tokens, paramsEnd);
    return { shape: [...prefix, ...tokens.slice(index, end).map((token) => token.shape)], end };
  }
  let params: string[];
  let arrow: number;
  if (head === "$id" && tokens[index + 1]?.shape === "=>") {
    params = ["(", "$id", ")"];
    arrow = index + 1;
  } else if (head === "(") {
    arrow = groupEnd(tokens, index);
    if (tokens[arrow]?.shape !== "=>") return undefined;
    params = tokens.slice(index, arrow).map((token) => token.shape);
  } else return undefined;
  const bodyStart = arrow + 1;
  if (tokens[bodyStart]?.shape === "{") {
    const end = groupEnd(tokens, bodyStart);
    return { shape: [...prefix, ...params, ...tokens.slice(bodyStart, end).map((token) => token.shape)], end };
  }
  const end = expressionEnd(tokens, bodyStart);
  const body = tokens.slice(bodyStart, end).map((token) => token.shape);
  return { shape: [...prefix, ...params, "{", "return", ...body, "}"], end };
}

/**
 * This function gives each top-level function of a source. These are the function declarations, and each `const`,
 * `let` or `var` of a function expression or an arrow function. An `export` before it does not change the result. The tokens are
 * those of the parameters and the body, not the name. They have no differences of style (`normalize`).
 */
export function functionsOf(source: string, options?: ShapeOptions): FunctionShape[] {
  const javascript = javascriptOf(source, options);
  const tokens = scan(javascript);
  const found: FunctionShape[] = [];
  let depth = 0;
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index] as Token;
    if (depth === 0) {
      if (token.shape === "function" || (token.shape === "async" && tokens[index + 1]?.shape === "function")) {
        const nameIndex = token.shape === "async" ? index + 2 : index + 1;
        const named = tokens[nameIndex]?.shape === "*" ? nameIndex + 1 : nameIndex;
        const read = functionAt(tokens, index);
        if (read !== undefined) {
          const nameToken = tokens[named] as Token;
          const isNamed = nameToken.shape === "$id";
          const before = tokens[index - 1]?.shape;
          found.push({
            name: isNamed ? nameToken.text : before === "default" ? "default" : "",
            line: isNamed ? nameToken.line : token.line,
            tokens: normalize(read.shape),
          });
          index = read.end;
          continue;
        }
      }
      if ((token.shape === "const" || token.shape === "let" || token.shape === "var") && tokens[index + 1]?.shape === "$id") {
        index = declarators(tokens, index + 1, found);
        continue;
      }
    }
    if (OPEN.has(token.shape)) depth++;
    else if (CLOSE.has(token.shape)) depth = Math.max(0, depth - 1);
    index++;
  }
  return found.filter((entry) => entry.name !== "");
}

/** This function reads the declarators of a `const`, `let` or `var` from `start`, and gives the index after them. */
function declarators(tokens: readonly Token[], start: number, found: FunctionShape[]): number {
  let index = start;
  while (tokens[index]?.shape === "$id" && tokens[index + 1]?.shape === "=") {
    const nameToken = tokens[index] as Token;
    const read = functionAt(tokens, index + 2);
    if (read !== undefined && (read.end >= tokens.length || [",", ";"].includes((tokens[read.end] as Token).shape) || (tokens[read.end] as Token).newline)) {
      found.push({ name: nameToken.text, line: nameToken.line, tokens: normalize(read.shape) });
      index = read.end;
    } else index = expressionEnd(tokens, index + 2);
    if (tokens[index]?.shape !== ",") return index;
    index++;
  }
  return index;
}

/**
 * This function gives the body of the tokens of a function: the tokens in the braces after the parameters, with no first
 * `return`. An arrow function with an expression body has a block with one `return` in its tokens (`functionsOf`), so its
 * body is the expression. It gives the tokens as they are when they have no parameters and braces.
 */
export function bodyTokens(tokens: readonly string[]): readonly string[] {
  const open = tokens.indexOf("(");
  if (open < 0) return tokens;
  let depth = 0;
  let close = -1;
  for (let index = open; index < tokens.length; index++) {
    if (tokens[index] === "(") depth++;
    else if (tokens[index] === ")" && --depth === 0) {
      close = index;
      break;
    }
  }
  if (close < 0 || tokens[close + 1] !== "{" || tokens[tokens.length - 1] !== "}") return tokens;
  const body = tokens.slice(close + 2, -1);
  return body[0] === "return" ? body.slice(1) : body;
}
