/**
 * The rule of the dimension `debt_marker`: a comment with TODO, FIXME, HACK or XXX that names no issue and no date.
 * The rule reads the text of one comment line, as the table `marker` keeps it. The issue or the date is on the line of
 * the marker, so a reader of one line sees the end of the debt.
 */

/** The marker kinds of the table `marker` that tell of a debt. */
export const DEBT_KINDS = ["todo", "fixme", "hack", "xxx"] as const;

export type DebtKind = (typeof DEBT_KINDS)[number];

const WORD = "(?:TODO|FIXME|HACK|XXX)";

/** The marks before the words of a comment line: a list mark, a star, a heading or a slash. */
const DECORATION = /^[\s/*#>-]+/;

/** A marker at the start of a comment line, with an optional `@` and an optional note in parentheses. */
const AT_START = new RegExp(`^@?${WORD}\\b(?:\\s*\\(([^)]*)\\))?`);

/**
 * A marker after other words of the line needs a colon and a text, as in `@ts-expect-error TODO: find the cause`. Thus
 * prose about markers, as in "a comment such as TODO", is not a debt. A marker in a code span is a quote, so it does not
 * count here.
 */
const AFTER_WORDS = new RegExp(`(?<=[\\s(])${WORD}(?:\\(([^)]*)\\))?:\\s+\\S`);

const CODE_SPAN = /`[^`]*`/g;

/** An issue number (`#12`), or the address of an issue, a pull request, a discussion or a Jira issue. */
const ISSUE = /(?:^|[^\w&])#\d+\b|\/(?:issues|pull|pulls|discussions)\/\d+|\/browse\/[A-Z]+-\d+/;

/** An issue key as `AB-12`. `NOT_A_KEY` has the names of standards with the same form. */
const KEY = /\b([A-Z][A-Z0-9]{0,9})-\d+\b/g;

const NOT_A_KEY: ReadonlySet<string> = new Set(["AES", "CP", "ES", "HTTP", "IEEE", "ISO", "MD", "RFC", "RSA", "SHA", "TLS", "UTF"]);

/**
 * The note of a marker that is only an issue id: `TODO(AB-12)`, `TODO(k73)`, `TODO(area/R12)`. An id with no hyphen
 * has 4 letters or fewer, because a longer word with digits is mostly the login of a person. A version is not an id.
 */
const NOTE_ID = /^(?:[\w.-]+\/)?(?!v\d)(?:[A-Za-z]{1,4}|[A-Za-z]{1,10}-)\d+$/;

/** A day or a month of this century in ISO 8601 form. */
const DATE = /\b20\d\d-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?\b/;

/** One debt of a comment line. */
export interface Debt {
  /** True when the line names an issue or a date. */
  readonly named: boolean;
}

/**
 * This function gives the debt of a comment line, or undefined when the line has no debt. A line that only writes about
 * the words of the markers has no debt.
 */
export function debtOf(line: string): Debt | undefined {
  const text = line.replace(DECORATION, "");
  const match = AT_START.exec(text) ?? AFTER_WORDS.exec(text.replace(CODE_SPAN, "``"));
  if (match === null) return undefined;
  const note = match[1]?.trim() ?? "";
  return { named: NOTE_ID.test(note) || ISSUE.test(text) || DATE.test(text) || [...text.matchAll(KEY)].some((key) => !NOT_A_KEY.has(key[1] ?? "")) };
}
