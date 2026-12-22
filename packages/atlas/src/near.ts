/**
 * The near copies of the catalog: functions that differ by some statements, for example by an added guard or a
 * removed log line (type-3 clones). The clone hashes miss them, because one edit changes each hash of the function.
 *
 * Each function is the list of its statements (`statementHashes`). The likeness of two functions is the size of their
 * longest common subsequence, in syntax nodes, divided by the size of the larger function. It is 1 for the same
 * list and 0 for no common statement.
 *
 * The search is exact: it gives each pair with the likeness or more. It does not compare each pair. Two functions
 * with a likeness of `t` must share one of their rarest statements (the prefix filter of set-similarity joins), so
 * only functions with such a common statement are compared.
 */
import type { CatalogQuery } from "./query.ts";
import type { FunctionPlace } from "./queries.ts";
import type { StatementHash } from "./hashes.ts";
import { CLASS_MIN_NODES } from "./summary.ts";

/** The fewest statements of a function for a near copy, its head included. With fewer, one edit is a large part. */
export const NEAR_MIN_STATEMENTS = 4;

/** The smallest likeness of a near copy, when the caller gives none. */
export const NEAR_MIN_LIKENESS = 0.7;

/** This function gives the text of the column `symbol.statements`, or null for a function that is too small. */
export function statementText(statements: readonly StatementHash[], nodes: number): string | null {
  if (nodes < CLASS_MIN_NODES || statements.length < NEAR_MIN_STATEMENTS) return null;
  return statements.map((s) => `${s.hash}:${s.nodes}`).join(" ");
}

/** This function reads the text of the column `symbol.statements`. */
export function statementsOf(text: string): StatementHash[] {
  return text.split(" ").map((item) => {
    const colon = item.indexOf(":");
    return { hash: item.slice(0, colon), nodes: Number(item.slice(colon + 1)) };
  });
}

const sizeOf = (statements: readonly StatementHash[]): number => statements.reduce((sum, s) => sum + s.nodes, 0);

/** What two lists of statements have in common. */
export interface Likeness {
  /** The common nodes divided by the nodes of the larger list, from 0 to 1. */
  readonly likeness: number;
  /** The nodes of the longest common subsequence. */
  readonly commonNodes: number;
  /** The statements of the first list that the second does not have, by count. */
  readonly onlyFirst: number;
  /** The statements of the second list that the first does not have, by count. */
  readonly onlySecond: number;
}

/** This function compares two lists of statements by their longest common subsequence, weighted by nodes. */
export function likenessOf(first: readonly StatementHash[], second: readonly StatementHash[]): Likeness {
  // Each cell has the nodes and the count of the best common subsequence of the two starts
  let nodes = new Array<number>(second.length + 1).fill(0);
  let count = new Array<number>(second.length + 1).fill(0);
  for (const a of first) {
    const nextNodes = [0];
    const nextCount = [0];
    second.forEach((b, j) => {
      const up = nodes[j + 1] ?? 0;
      const left = nextNodes[j] ?? 0;
      const match = a.hash === b.hash ? (nodes[j] ?? 0) + a.nodes : -1;
      if (match >= up && match >= left) {
        nextNodes.push(match);
        nextCount.push((count[j] ?? 0) + 1);
      } else {
        nextNodes.push(Math.max(up, left));
        nextCount.push((up >= left ? count[j + 1] : nextCount[j]) ?? 0);
      }
    });
    nodes = nextNodes;
    count = nextCount;
  }
  const commonNodes = nodes[second.length] ?? 0;
  const common = count[second.length] ?? 0;
  const larger = Math.max(sizeOf(first), sizeOf(second));
  return { likeness: larger === 0 ? 0 : commonNodes / larger, commonNodes, onlyFirst: first.length - common, onlySecond: second.length - common };
}

/** One pair of lists by their places in the input, the smaller index first. */
export interface NearPair extends Likeness {
  readonly first: number;
  readonly second: number;
}

/** The slack of the comparisons with floating-point sizes. A larger candidate set is safe, a smaller one is not. */
const SLACK = 1e-9;

/** This function gives each pair of lists with a likeness of `min` or more, in index order. `min` is above 0. */
export function nearPairs(lists: readonly (readonly StatementHash[])[], min: number): NearPair[] {
  if (!(min > 0 && min <= 1)) throw new Error(`The likeness must be above 0 and at most 1, not ${min}.`);
  const uses = new Map<string, number>();
  for (const list of lists) for (const hash of new Set(list.map((s) => s.hash))) uses.set(hash, (uses.get(hash) ?? 0) + 1);
  // One order for each list: the rarest statement first, then the hash
  const rarest = (a: StatementHash, b: StatementHash): number => (uses.get(a.hash) ?? 0) - (uses.get(b.hash) ?? 0) || (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0);
  const sizes = lists.map(sizeOf);
  const index = new Map<string, number[]>();
  const pairs: NearPair[] = [];
  lists.forEach((list, second) => {
    const size = sizes[second] ?? 0;
    const candidates = new Set<number>();
    let left = size;
    const own = new Set<string>();
    for (const statement of [...list].sort(rarest)) {
      // The rest of the list is too small for the likeness, so a pair shares a statement before this point
      if (left < min * size - SLACK) break;
      left -= statement.nodes;
      if (own.has(statement.hash)) continue;
      own.add(statement.hash);
      const known = index.get(statement.hash);
      if (known === undefined) index.set(statement.hash, [second]);
      else {
        for (const first of known) candidates.add(first);
        known.push(second);
      }
    }
    for (const first of [...candidates].sort((a, b) => a - b)) {
      const other = sizes[first] ?? 0;
      if (Math.min(size, other) < min * Math.max(size, other) - SLACK) continue;
      const likeness = likenessOf(lists[first] ?? [], list);
      if (likeness.likeness >= min) pairs.push({ first, second, ...likeness });
    }
  });
  return pairs.sort((a, b) => a.first - b.first || a.second - b.second);
}

/** The options of the queries of near copies. */
export interface NearOptions {
  /** The smallest likeness, above 0 and at most 1. The default is `NEAR_MIN_LIKENESS`. */
  readonly minLikeness?: number | undefined;
  /** The most answers. The default is 100. */
  readonly limit?: number | undefined;
}

/** One function that is a near copy of another one. */
export interface NearCopy extends FunctionPlace, Omit<Likeness, "onlyFirst" | "onlySecond"> {
  /** The statements of this function that the other one does not have. */
  readonly added: number;
  /** The statements of the other function that this one does not have. */
  readonly removed: number;
}

/** Two groups of functions that are near copies. The functions of one group have the same statements. */
export interface NearGroupPair extends Likeness {
  readonly firstPlaces: readonly FunctionPlace[];
  readonly secondPlaces: readonly FunctionPlace[];
}

interface Row extends FunctionPlace {
  readonly endLine: number;
  readonly shape: string | null;
  readonly statements: string;
}

/** This function gives the functions outside tests that have a list of statements, in the order of their places. */
async function rowsOf(q: CatalogQuery): Promise<Row[]> {
  const rows = await q
    .selectFrom("current_file as f")
    .innerJoin("symbol as s", "s.blob", "f.blob")
    .where("f.test", "=", 0)
    .where("s.statements", "is not", null)
    .select(["f.repo as repo", "f.path as path", "s.qualified_name as name", "s.line as line", "s.end_line as endLine", "s.hash_shape as shape", "s.statements as statements"])
    .orderBy("repo")
    .orderBy("path")
    .orderBy("line")
    .orderBy("name")
    .execute();
  return rows.map((row) => ({ ...row, statements: row.statements ?? "" }));
}

type Span = Pick<Row, "repo" | "path" | "line" | "endLine">;

/** This function tells if the lines of `outer` hold the lines of `inner`. */
function holds(outer: Span, inner: Span): boolean {
  return outer.repo === inner.repo && outer.path === inner.path && outer.line <= inner.line && outer.endLine >= inner.endLine;
}

/** This function tells if one of the two functions holds the other. Their common statements are then one text. */
function nested(a: Span, b: Span): boolean {
  return holds(a, b) || holds(b, a);
}

const placeOf = ({ repo, path, name, line }: FunctionPlace): FunctionPlace => ({ repo, path, name, line });

/**
 * This function gives the near copies of one function, the most alike first. A function with the same shape is a copy
 * of the level `shape`, so it is not here. An empty list also tells that the function is too small or unknown.
 */
export async function nearCopiesOf(q: CatalogQuery, place: Omit<FunctionPlace, "line">, options: NearOptions = {}): Promise<NearCopy[]> {
  const min = options.minLikeness ?? NEAR_MIN_LIKENESS;
  const rows = await rowsOf(q);
  const subject = await q
    .selectFrom("current_file as f")
    .innerJoin("symbol as s", "s.blob", "f.blob")
    .where("f.repo", "=", place.repo)
    .where("f.path", "=", place.path)
    .where("s.qualified_name", "=", place.name)
    .select(["s.statements as statements", "s.hash_shape as shape", "s.line as line", "s.end_line as endLine"])
    .executeTakeFirst();
  if (subject === undefined || subject.statements === null) return [];
  const own = statementsOf(subject.statements);
  const hashes = new Set(own.map((s) => s.hash));
  const found: NearCopy[] = [];
  for (const row of rows) {
    if (row.shape === subject.shape || nested(row, { ...subject, repo: place.repo, path: place.path })) continue;
    const other = statementsOf(row.statements);
    if (!other.some((s) => hashes.has(s.hash))) continue;
    const { likeness, commonNodes, onlyFirst, onlySecond } = likenessOf(own, other);
    if (likeness >= min) found.push({ ...placeOf(row), likeness, commonNodes, added: onlySecond, removed: onlyFirst });
  }
  // The sort is stable, so equal copies stay in the order of their places
  return found.sort((a, b) => b.likeness - a.likeness || b.commonNodes - a.commonNodes).slice(0, options.limit ?? 100);
}

/**
 * This function gives the pairs of near copies of all repositories, the most common nodes first. Functions with the
 * same shape count as one group, so a clone class with many copies gives one pair and not many. A pair of inner
 * functions does not count when the functions that hold them are a pair too.
 */
export async function nearClones(q: CatalogQuery, options: NearOptions = {}): Promise<NearGroupPair[]> {
  const groups = new Map<string, Row[]>();
  for (const row of await rowsOf(q)) {
    const key = row.shape ?? row.statements;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [row]);
    else group.push(row);
  }
  const all = [...groups.values()];
  const pairs = nearPairs(all.map((group) => statementsOf(group[0]?.statements ?? "")), options.minLikeness ?? NEAR_MIN_LIKENESS);
  const own = pairs.filter(({ first, second }) => !(all[first] ?? []).some((a) => (all[second] ?? []).some((b) => nested(a, b))));
  // The pairs by their two files, in both orders, because an inner pair can have its files the other way
  const ends = own.map(({ first, second, commonNodes }) => ({ a: all[first]?.[0] as Row, b: all[second]?.[0] as Row, commonNodes }));
  const files = (a: Row, b: Row): string => JSON.stringify([a.repo, a.path, b.repo, b.path]);
  const byFiles = new Map<string, { readonly a: Row; readonly b: Row; readonly commonNodes: number }[]>();
  for (const { a, b, commonNodes } of ends) {
    for (const end of [{ a, b, commonNodes }, { a: b, b: a, commonNodes }]) {
      const key = files(end.a, end.b);
      const known = byFiles.get(key);
      if (known === undefined) byFiles.set(key, [end]);
      else known.push(end);
    }
  }
  // The outer pair has more common nodes. Without this rule, two nested pairs on the same lines remove each other
  const inner = (pair: (typeof ends)[number]): boolean =>
    (byFiles.get(files(pair.a, pair.b)) ?? []).some((other) => other.commonNodes > pair.commonNodes && holds(other.a, pair.a) && holds(other.b, pair.b));
  return own
    .filter((_, i) => !inner(ends[i] as (typeof ends)[number]))
    .sort((a, b) => b.commonNodes - a.commonNodes || b.likeness - a.likeness || a.first - b.first || a.second - b.second)
    .slice(0, options.limit ?? 100)
    .map(({ first, second, ...likeness }) => ({ ...likeness, firstPlaces: (all[first] ?? []).map(placeOf), secondPlaces: (all[second] ?? []).map(placeOf) }));
}
