/**
 * The mask of a source text: each string, comment and regular expression becomes spaces. A pattern that looks for code in
 * the mask finds no text that only looks like code. The mask has no parser, and each character keeps its place.
 */

/** This function gives the character at the index `i`, or an empty text after the end. */
export const at = (text: string, i: number): string => text[i] ?? "";

/** After one of these characters, a slash starts a regular expression. */
const BEFORE_REGEXP = "(,=:[!&|?{};+-*%<>~^";
/** After one of these keywords, a slash starts a regular expression. */
const WORD_BEFORE_REGEXP = /\b(?:return|typeof|case|in|of|void|yield|await)$/;

/** This function gives the index of the slash that closes a regular expression on the same line, or -1. */
function regExpEnd(text: string, from: number): number {
  let inClass = false;
  for (let k = from; k < text.length; k++) {
    const c = at(text, k);
    if (c === "\n") return -1;
    if (c === "/" && !inClass) return k;
    if (c === "[") inClass = true;
    if (c === "]") inClass = false;
    if (c === "\\" && at(text, k + 1) !== "\n") k++;
  }
  return -1;
}

/** One pass over a text. Each method that reads a token gives true when the token starts at the current place. */
class Masker {
  readonly #text: string;
  readonly #out: string[];
  /** The brace depth at each open substitution of a template. */
  readonly #templates: number[] = [];
  #at = 0;
  #depth = 0;
  /** The last character of code that is not a space. */
  #last = "";

  constructor(text: string) {
    this.#text = text;
    this.#out = text.split("");
  }

  run(): string {
    while (this.#at < this.#text.length) {
      if (!(this.#comment() || this.#quote() || this.#templateStart() || this.#regExp() || this.#substitutionEnd())) this.#character();
    }
    return this.#out.join("");
  }

  #blank(from: number, to: number): void {
    for (let k = from; k < Math.min(to, this.#out.length); k++) if (this.#out[k] !== "\n") this.#out[k] = " ";
  }

  #comment(): boolean {
    const line = this.#text.startsWith("//", this.#at);
    if (!line && !this.#text.startsWith("/*", this.#at)) return false;
    const close = line ? this.#text.indexOf("\n", this.#at) : this.#text.indexOf("*/", this.#at + 2);
    const end = close < 0 ? this.#text.length : close + (line ? 0 : 2);
    this.#blank(this.#at, end);
    this.#at = end;
    return true;
  }

  #quote(): boolean {
    const quote = at(this.#text, this.#at);
    if (quote !== "'" && quote !== '"') return false;
    let k = this.#at + 1;
    while (k < this.#text.length && at(this.#text, k) !== quote && at(this.#text, k) !== "\n") k += at(this.#text, k) === "\\" ? 2 : 1;
    this.#blank(this.#at + 1, k);
    this.#at = k + 1;
    this.#last = quote;
    return true;
  }

  #templateStart(): boolean {
    if (at(this.#text, this.#at) !== "`") return false;
    this.#templateText();
    return true;
  }

  /** The brace that closes a substitution: the text of the template goes on after it. */
  #substitutionEnd(): boolean {
    if (at(this.#text, this.#at) !== "}" || this.#templates.at(-1) !== this.#depth - 1) return false;
    this.#templates.pop();
    this.#depth--;
    this.#templateText();
    return true;
  }

  /** This method blanks the text of a template from the next character to its end, or to its next substitution. */
  #templateText(): void {
    const start = this.#at + 1;
    let k = start;
    while (k < this.#text.length && at(this.#text, k) !== "`" && !this.#text.startsWith("${", k)) k += at(this.#text, k) === "\\" ? 2 : 1;
    this.#blank(start, k);
    if (at(this.#text, k) === "$") {
      this.#templates.push(this.#depth);
      this.#depth++;
      k++;
    }
    this.#at = k + 1;
    this.#last = "`";
  }

  #regExp(): boolean {
    if (at(this.#text, this.#at) !== "/") return false;
    const before = this.#text.slice(Math.max(0, this.#at - 8), this.#at).trimEnd();
    if (this.#last !== "" && !BEFORE_REGEXP.includes(this.#last) && !WORD_BEFORE_REGEXP.test(before)) return false;
    const end = regExpEnd(this.#text, this.#at + 1);
    if (end < 0) return false;
    this.#blank(this.#at + 1, end);
    this.#at = end + 1;
    this.#last = "/";
    return true;
  }

  #character(): void {
    const c = at(this.#text, this.#at);
    if (c === "{") this.#depth++;
    if (c === "}") this.#depth--;
    if (!/\s/.test(c)) this.#last = c;
    this.#at++;
  }
}

/**
 * This function gives the text with each string, comment and regular expression replaced by spaces. The newlines stay, so a
 * line number in the mask is the line number in the text. The code inside a substitution of a template stays.
 */
export function maskCode(text: string): string {
  return new Masker(text).run();
}

/** This function gives the index of the start of each line of a text. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return starts;
}

/** This function gives the 1-based line of an index, by a binary search in the starts of the lines. */
export function lineAt(starts: readonly number[], index: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((starts[middle] ?? 0) <= index) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}
