/**
 * The second kind of finding (CA22 of `docs/ROADMAP.md`): one function that a repository holds more than one time, with
 * the same code. Only the exact level of the clone hashes counts, so the copies are equal and not only alike.
 */
import type { Finding, FindingSpot } from "./finding.ts";
import type { CatalogQuery } from "./query.ts";
import { CLASS_MIN_NODES } from "./summary.ts";

/** The kind of the finding, which is also the first part of its key. */
export const COPIED_KIND: string = "copied-function";

/**
 * A callback with no name of its own, for example `rows.map()[4]`. Its name has a number that each edit around it can
 * change, so an issue cannot have a stable key for it.
 */
const UNNAMED = /\)(?:\[\d+\])?$/;

/** The most places of one function with no finding. */
export const COPIED_LIMIT: number = 1;

interface Copied {
  readonly nodes: number;
  readonly spots: readonly (FindingSpot & { readonly name: string })[];
}

const inside = (inner: FindingSpot, outer: FindingSpot): boolean =>
  inner.path === outer.path && outer.line <= inner.line && inner.endLine <= outer.endLine;

/** This function tells that each place of a class is in a place of a larger class, so the larger class is the finding. */
const isPartOf = (part: Copied, whole: Copied): boolean => whole.nodes > part.nodes && part.spots.every((spot) => whole.spots.some((outer) => inside(spot, outer)));

/**
 * This function gives the functions of the repository `repo` that are there more than one time with the same code, the
 * most duplicated nodes first. Tests, generated files, callbacks with no name and functions under `CLASS_MIN_NODES` nodes
 * do not count. The key has the first place, in the order of path and line.
 */
export async function copiedFindings(q: CatalogQuery, repo: string): Promise<Finding[]> {
  const rows = await q
    .selectFrom("current_file as f")
    .innerJoin("symbol as s", "s.blob", "f.blob")
    .where("f.repo", "=", repo)
    .where("f.test", "=", 0)
    .where("s.kind", "in", ["function", "method"])
    .where("s.nodes", ">=", CLASS_MIN_NODES)
    .where("s.hash_exact", "is not", null)
    .select(["f.path as path", "s.qualified_name as name", "s.line as line", "s.end_line as endLine", "s.nodes as nodes", "s.hash_exact as hash"])
    .orderBy("path")
    .orderBy("line")
    .orderBy("name")
    .execute();
  const classes = [...Map.groupBy(rows.filter((row) => !UNNAMED.test(row.name)), (row) => row.hash).values()]
    .filter((members) => members.length > COPIED_LIMIT)
    .map((members): Copied => ({ nodes: members[0]?.nodes ?? 0, spots: members.map(({ path, name, line, endLine }) => ({ path, name, line, endLine })) }));
  return classes
    .filter((part) => !classes.some((whole) => isPartOf(part, whole)))
    .sort((a, b) => b.nodes * (b.spots.length - 1) - a.nodes * (a.spots.length - 1))
    .flatMap(({ spots }): Finding[] => {
      const [first] = spots;
      if (first === undefined) return [];
      const { path, name, line, endLine } = first;
      return [{ key: `${COPIED_KIND}:${path}#${name}`, kind: COPIED_KIND, title: `The function ${name} is in this repository more than one time`, path, line, endLine, value: spots.length, limit: COPIED_LIMIT, places: spots.map((spot) => ({ path: spot.path, line: spot.line, endLine: spot.endLine })) }];
    });
}
