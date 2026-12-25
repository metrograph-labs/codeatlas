/**
 * The functions of a JavaScript or TypeScript text, with the lines of each body. The scan finds the heads of functions with
 * patterns in the mask of the text, and it matches the brackets. It has no parser, so it also reads a file that is not complete.
 */
import { at, lineAt, lineStarts, maskCode } from "./mask.ts";

const words = (text: string): ReadonlySet<string> => new Set(text.split(/\s+/).filter(Boolean));

/** The words of the language that can stand before a parenthesis or a brace, and that name no function. */
export const KEYWORDS: ReadonlySet<string> = words(`if for while switch catch function return typeof new delete void await yield import export super this
  with do else try finally case default in of instanceof throw class extends let const var async static get set`);

/** The pattern of a name. */
export const NAME = "[A-Za-z_$][\\w$]*";

/** The longest expression body of an arrow function, in lines. A longer one is a wrong read. */
const MAX_EXPRESSION_LINES = 200;

/** One function of a file, with 1-based lines. */
export interface Span {
  readonly name: string;
  readonly start: number;
  readonly end: number;
}

const PAIRS: Readonly<Record<string, string>> = { "(": ")", "[": "]", "{": "}" };
const CLOSERS: ReadonlySet<string> = new Set(Object.values(PAIRS));

/** This function gives the index of the bracket that closes the one at `open` in the mask, or -1. */
function closeOf(mask: string, open: number): number {
  const stack: string[] = [];
  for (let k = open; k < mask.length; k++) {
    const c = at(mask, k);
    const pair = PAIRS[c];
    if (pair !== undefined) stack.push(pair);
    if (!CLOSERS.has(c)) continue;
    if (stack.pop() !== c) return -1;
    if (stack.length === 0) return k;
  }
  return -1;
}

/** This function tells if the line that starts at `from` continues the expression of a head with the indent `indent`. */
function continues(mask: string, from: number, indent: number): boolean {
  const next = /^([ \t]*)(\S)/m.exec(mask.slice(from));
  return next !== null && (next[1] ?? "").length > indent && /^[.?:&|+\-*/%<>=]/.test(next[2] ?? "");
}

/**
 * This function gives the end of an expression body that starts at `from`. The end is a `;` or a `,` at depth 0, or the
 * character before the closing bracket of an outer list. It is also the end of a line that the next line does not continue.
 */
function expressionEnd(mask: string, from: number, indent: number): number {
  let depth = 0;
  for (let k = from; k < mask.length; k++) {
    const c = at(mask, k);
    if (c in PAIRS) depth++;
    else if (CLOSERS.has(c)) depth--;
    if (depth < 0) return k - 1;
    if (depth > 0) continue;
    if (c === ";" || c === ",") return k;
    if (c === "\n" && !continues(mask, k + 1, indent)) return k - 1;
  }
  return mask.length - 1;
}

/** This function gives the index of the next character that is not white space. */
function afterSpace(mask: string, from: number): number {
  let k = from;
  while (k < mask.length && /\s/.test(at(mask, k))) k++;
  return k;
}

/** This function gives the index after the type parameters at `from`, or `from` with none, or -1 when they have no end. */
function afterGeneric(mask: string, from: number): number {
  if (at(mask, from) !== "<") return from;
  const end = mask.indexOf(">", from);
  return end < 0 ? -1 : afterSpace(mask, end + 1);
}

/** The characters that end the text of a return type. */
const TYPE_END = ";{}=()\n";

/** This function gives the index of the next character that is in `stops`, or the length of the mask. */
function indexOfAny(mask: string, from: number, stops: string): number {
  let k = from;
  while (k < mask.length && !stops.includes(at(mask, k))) k++;
  return k;
}

/**
 * This function gives the index of the brace that starts the body after the parameters, or -1. A return type can come first.
 * An object type on one line can be a part of it, so the last brace that fits is the body.
 */
function bodyBrace(mask: string, from: number): number {
  const first = afterSpace(mask, from);
  if (at(mask, first) !== ":") return at(mask, first) === "{" ? first : -1;
  let brace = -1;
  for (let k = first + 1; ; ) {
    const end = indexOfAny(mask, k, TYPE_END);
    const next = afterSpace(mask, end);
    if (at(mask, next) === "{") brace = next;
    const close = next === end ? indexOfAny(mask, end + 1, "{}\n") : -1;
    if (at(mask, end) !== "{" || at(mask, close) !== "}") return brace;
    k = close + 1;
  }
}

/** This function gives the index after the arrow that follows the parameters and an optional return type, or -1. */
function afterArrow(mask: string, from: number): number {
  const first = afterSpace(mask, from);
  const arrow = at(mask, first) === ":" ? afterSpace(mask, indexOfAny(mask, first, TYPE_END)) : first;
  return mask.startsWith("=>", arrow) ? arrow + 2 : -1;
}

/** This function gives the last character of a function with a block. `from` is the end of its name. It gives -1 with no block. */
function blockEnd(mask: string, from: number): number {
  const open = afterGeneric(mask, afterSpace(mask, from));
  const close = open >= 0 && at(mask, open) === "(" ? closeOf(mask, open) : -1;
  if (close < 0) return -1;
  const brace = bodyBrace(mask, close + 1);
  return brace < 0 ? -1 : closeOf(mask, brace);
}

/** This function gives the start of the body of the arrow function at `from`, or -1 when it is not an arrow function. */
function arrowBody(mask: string, from: number): number {
  const start = afterGeneric(mask, from);
  if (start < 0) return -1;
  const parameters = at(mask, start) === "(" ? closeOf(mask, start) + 1 : start + (/^[\w$]+/.exec(mask.slice(start))?.[0].length ?? 0);
  if (parameters <= start) return -1;
  const arrow = afterArrow(mask, parameters);
  return arrow < 0 ? -1 : afterSpace(mask, arrow);
}

/** This function gives the last character of the arrow function at `from`. `head` is the index of its name. */
function arrowEnd(mask: string, from: number, head: number): number {
  const body = arrowBody(mask, from);
  if (body < 0) return -1;
  if (at(mask, body) === "{") return closeOf(mask, body);
  const line = mask.lastIndexOf("\n", head) + 1;
  const indent = (/^[ \t]*/.exec(mask.slice(line))?.[0] ?? "").length;
  const end = expressionEnd(mask, body, indent);
  return mask.slice(body, end).split("\n").length > MAX_EXPRESSION_LINES ? -1 : end;
}

/** This function gives the last character of a function value: `function` with its optional name, or an arrow function. */
function valueEnd(mask: string, from: number, head: number): number {
  const keyword = /^function\s*(?:\*\s*)?[\w$]*/.exec(mask.slice(from));
  return keyword === null ? arrowEnd(mask, from, head) : blockEnd(mask, from + keyword[0].length);
}

/** The heads of functions. Group 1 is the name. Group 2 is the start of a value, and a head with no group 2 has a block. */
const HEADS: readonly RegExp[] = [
  // function name( and async function* name<T>(
  new RegExp(`\\bfunction\\s*\\*?\\s*(${NAME})\\s*[<(]`, "g"),
  // const name = (…) =>, const name = async x =>, const name = function
  new RegExp(`\\b(?:const|let|var)\\s+(${NAME})\\s*(?::[^=\\n]*)?=\\s*(?:async\\s+)?(function\\b|<[^>\\n]*>\\s*\\(|\\(|${NAME}\\s*=>)`, "g"),
  // name: (…) => and name: function in an object
  new RegExp(`(?:^|[{,])\\s*(${NAME})\\s*:\\s*(?:async\\s+)?(function\\b|\\(|${NAME}\\s*=>)`, "gm"),
  // A method: name(…) { in a class or an object
  new RegExp(`^[ \\t]*(?:(?:public|private|protected|static|async|override|readonly|get|set|\\*)\\s+)*#?(${NAME})\\s*(?:<[^>\\n]*>)?\\s*\\(`, "gm"),
];

/**
 * This function gives the functions of a JavaScript or TypeScript text, in the order of their start lines. A function in a
 * function is in the list too. Give the mask when you have it: `maskCode(text)`.
 */
export function functionSpans(text: string, mask: string = maskCode(text)): Span[] {
  const starts = lineStarts(mask);
  const spans = new Map<string, Span>();
  for (const match of HEADS.flatMap((head) => [...mask.matchAll(head)])) {
    const [whole, name = "", value] = match;
    if (KEYWORDS.has(name)) continue;
    const head = match.index + whole.indexOf(name);
    const end = value === undefined ? blockEnd(mask, head + name.length) : valueEnd(mask, match.index + whole.lastIndexOf(value), head);
    const start = lineAt(starts, head);
    const key = `${start}:${name}`;
    if (end >= 0 && !spans.has(key)) spans.set(key, { name, start, end: lineAt(starts, end) });
  }
  return [...spans.values()].sort((a, b) => a.start - b.start || b.end - a.end);
}
