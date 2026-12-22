/**
 * The hotspot rule of the ratchet (CA27 of `docs/ROADMAP.md`): a function that was a hotspot before the change does not
 * get more complex. The hotspot is the cognitive complexity times the churn times one minus the coverage, all of them
 * before the change. The rule needs the coverage report of the base. A function with no record in it has no value.
 */
import type { CoverageFunction } from "./coverage.ts";
import type { RatchetFunction } from "./ratchet-function.ts";

/**
 * The limit of the hotspot: the limit of the cognitive complexity (15) times 4 commits of the last 90 days, with no
 * test. On 2026-12-22, 34 of the 23,317 functions with a value had 60 or more.
 */
export const HOTSPOT_LIMIT: number = 60;

/** A function that was over the limit of the hotspot before the change, and that is more complex after it. */
export interface HotspotRow {
  readonly path: string;
  readonly name: string;
  readonly line: number;
  /** The hotspot before the change. */
  readonly hotspot: number;
  /** The cognitive complexity before and after the change. */
  readonly before: number;
  readonly after: number;
}

/** The reading of the hotspot rule. */
export interface HotspotReading {
  readonly limit: number;
  /** The earlier functions of the changed files, after the change. */
  readonly functions: number;
  /** The functions of them with a record in the coverage report. The rule has no value for the others. */
  readonly valued: number;
  /** The hotspots that are more complex than before. Each row breaks the rule. */
  readonly grown: readonly HotspotRow[];
}

/** The facts of the base that the rule reads. */
export interface HotspotFacts {
  /** The commits of the churn window for each path before the change. A path with no commit is not in the map. */
  readonly churn: ReadonlyMap<string, number>;
  /** The functions of the coverage report of the base. */
  readonly coverage: readonly CoverageFunction[];
}

/** This function gives the reading of the rule from the pairs of `earlierForms`: each function with its earlier form. */
export function hotspotReading(pairs: ReadonlyMap<RatchetFunction, RatchetFunction>, facts: HotspotFacts, limit: number = HOTSPOT_LIMIT): HotspotReading {
  const hits = new Map<string, number>();
  for (const { path, line, hits: count } of facts.coverage) hits.set(`${path}:${line}`, Math.max(count, hits.get(`${path}:${line}`) ?? 0));
  let valued = 0;
  const grown: HotspotRow[] = [];
  for (const [fn, old] of pairs) {
    const count = hits.get(`${old.path}:${old.line}`);
    if (count === undefined) continue;
    valued++;
    const before = old.values.cognitive;
    const hotspot = count > 0 ? 0 : before * (facts.churn.get(old.path) ?? 0);
    if (hotspot > limit && fn.values.cognitive > before) grown.push({ path: fn.path, name: fn.name, line: fn.line, hotspot, before, after: fn.values.cognitive });
  }
  return { limit, functions: pairs.size, valued, grown };
}

/** This function writes the reading as Markdown lines. With no coverage report, the text tells that the rule did not run. */
export function hotspotLines(reading: HotspotReading | null): string[] {
  if (reading === null) return ["The hotspot rule did not run: the check got no coverage report of the base.", ""];
  const lines = [`The hotspot rule had a value for ${reading.valued} of the ${reading.functions} earlier functions. A function with a hotspot over ${reading.limit} does not get more complex.`, ""];
  if (reading.grown.length === 0) return lines;
  const rows = reading.grown.map((row) => `| \`${row.path}:${row.line}\` \`${row.name}\` | ${row.hotspot} | ${row.before} | ${row.after} |`);
  return [...lines, "| Hotspot | Value before | Cognitive complexity before | After |", "| --- | --- | --- | --- |", ...rows, ""];
}

/** This function gives an error annotation of GitHub Actions for each hotspot that is more complex. */
export function hotspotAnnotations(reading: HotspotReading | null): string[] {
  return (reading?.grown ?? []).map(
    (row) => `::error file=${row.path},line=${row.line}::${row.name} is a hotspot of ${row.hotspot}: complex, often changed and with no test. Its cognitive complexity went from ${row.before} to ${row.after}. Make it simpler, or test it first.`,
  );
}
