/**
 * The home of a formula class (CA15 of `docs/ROADMAP.md`). In the first round, the words of the paths and the function
 * names gave the home, and it was right for 7 of 24 copies. Thus a table of known formulas gives the home.
 *
 * A formula that is not in the table has no home. A lead with no home is better than a lead with a wrong home. A member
 * in the source of a home package is not a sign of the home. That rule was wrong for 3 of 4 copies of the first round.
 */
import { HOMES } from "@mark1russell7/conventions";

/** The home of a class, and the reason from the table of known formulas. */
export interface FormulaHome {
  readonly area: string;
  readonly packages: readonly string[];
  readonly reason: string;
}

/** A known formula, as a pattern of its skeleton, with the area of its home in the map of homes. */
export interface KnownFormula {
  readonly pattern: RegExp;
  readonly area: string;
  readonly reason: string;
}

const DIFFERENCE = String.raw`\(- V V \)`;
const PRODUCT = String.raw`\(\* ${DIFFERENCE} ${DIFFERENCE} \)`;

/** The known formulas. The first pattern that matches gives the home, so the special forms come first. */
export const KNOWN_FORMULAS: readonly KnownFormula[] = [
  { pattern: /G:Math\.imul/, area: "random", reason: "A step of a hash or of a seeded generator, as in mulberry32." },
  { pattern: /N:4294967296 \)$/, area: "random", reason: "The last step of a 32-bit generator: an integer to a fraction." },
  { pattern: /^\(\+ V call\( G:Math\.floor \(\* call\( V \) \(\+ \(- V V \) N:1 \) \) \) \)$/, area: "random", reason: "A random integer in a range with both ends." },
  { pattern: /G:Math\.sqrt.*G:Math\.log .*G:Math\.(?:cos|sin)\b/, area: "random", reason: "A Gaussian draw of the method of Box and Muller." },
  { pattern: /\(=== \(% V N:2 \) N:[01] \).*\(\/ \(\+ V V \) N:2 \)/, area: "statistics", reason: "The median of a sorted list." },
  { pattern: /^\(\/ call\( G:Math\.round \(\* V N:(10+) \) \) N:\1 \)$/, area: "plain-text", reason: "A number with a fixed count of decimals." },
  { pattern: /^\(\/ call\( G:Math\.round \(\* \(\/ V V \) N:(10+) \) \) N:\1 \)$/, area: "plain-text", reason: "A ratio with a fixed count of decimals." },
  { pattern: /^call\( V \(\/ call\( G:Math\.round \(\* V N:(10+) \) \) N:\1 \) \)$/, area: "plain-text", reason: "A number with a fixed count of decimals, as a text." },
  { pattern: /^call\( G:Math\.min \(- V N:1 \) call\( G:Math\.floor \(\* V V \) \) \)$/, area: "statistics", reason: "The index of a quantile in a sorted list." },
  { pattern: /^\(\+ V \(\*\* \(- V V \) N:2 \) \)$/, area: "statistics", reason: "A step of the sum of squared deviations, as in a standard deviation." },
  { pattern: /call\( G:Math\.sqrt \(\+ \(\/ \(\* V \(- N:1 V \) \) V \) \(\/ V \(\* \(\* N:4 V \) V \) \) \) \)/, area: "statistics", reason: "The half width of a Wilson interval." },
  { pattern: /\(<< \(- V N:1980 \) N:9 \)/, area: "files", reason: "A date of a ZIP entry, in the DOS format." },
  { pattern: /call\( G:Math\.ceil \(\/ V N:512 \) \) N:512 \)/, area: "files", reason: "The size of a tar entry, in blocks of 512 bytes." },
  { pattern: /^\(\*\* N:10 call\( G:Math\.floor call\( G:Math\.log10 V \) \) \)$/, area: "repo-structure", reason: "The step of a chart axis." },
  { pattern: /^\(\+ V \(\* \(\/ \(- V V \) \(- V V \) \) \(- V V \) \) \)$/, area: "repo-structure", reason: "The place of a value on a chart axis." },
  { pattern: /^\(\* \(\/ \(- V V \) \(- V V \) \) \(- V V \) \)$/, area: "repo-structure", reason: "The distance of a value from the start of a chart axis." },
  { pattern: /^\(% \(\+ \(\+ V V \) V \) V \)$/, area: "repo-structure", reason: "The next index of a list that goes round, as in a roving focus." },
  { pattern: /^\(\/ \(\+ \(\+ \(\* \(- V V \) V \) \(\* V V \) \) \(\* V V \) \) N:1000000 \)$/, area: "repo-structure", reason: "The cost of a model call, from its tokens and the price of a million tokens." },
  { pattern: /^call\( G:Math\.exp \(\+ call\( G:Math\.log V \) \(\* V \(- call\( G:Math\.log V \) call\( G:Math\.log V \) \) \) \) \)$/, area: "strategy-space", reason: "A value of a parameter with a logarithmic range." },
  { pattern: /\(\*\* call\( G:Math\.sin \(\/ V N:2 \) \) N:2 \).*G:Math\.cos\b/, area: "geography", reason: "The haversine of the distance on a sphere." },
  { pattern: /G:Math\.(?:asin|atan2).*G:Math\.(?:cos|sin)\b/, area: "geography", reason: "A distance or a bearing on a sphere." },
  { pattern: /G:Math\.hypot/, area: "geometry", reason: "The distance of two points, or the length of a vector." },
  { pattern: /G:Math\.sqrt \(\+ \(\* (V|\(- V V \)) \1 \) \(\* \1 \1 \) \)/, area: "geometry", reason: "The length of a vector, with no `Math.hypot`." },
  { pattern: new RegExp(String.raw`^\(/ \(\+ ${PRODUCT} ${PRODUCT} \) `), area: "geometry", reason: "The projection of a point on a segment." },
  { pattern: /^\(- call\( G:Math\.min \(\+ V V \) \(\+ V V \) \) call\( G:Math\.max V V \) \)$/, area: "geometry", reason: "The overlap of two boxes on one axis." },
  { pattern: /^call\( G:Math\.max N:0 call\( G:Math\.min N:1 \(\/ \(\+ \(\* \(- V V \) V \) \(\* \(- V V \) V \) \) V \) \) \)$/, area: "geometry", reason: "The place of the nearest point on a segment, from 0 to 1." },
  { pattern: new RegExp(String.raw`^call\( G:Math\.sign \(- ${PRODUCT} ${PRODUCT} \) \)$`), area: "exact-math", reason: "The sign of the orientation of three points." },
  { pattern: /^\(% \(\+ \(% V V \) V \) V \)$/, area: "exact-math", reason: "The remainder with the sign of the divisor, as in modular arithmetic." },
  { pattern: new RegExp(String.raw`^\(- ${PRODUCT} ${PRODUCT} \)$`), area: "exact-math", reason: "The orientation of three points. A robust predicate gives the correct sign." },
];

/** This function gives the home of a class from its skeleton, or null for a formula that is not in the table. */
export function formulaHome(skeleton: string): FormulaHome | null {
  const known = KNOWN_FORMULAS.find((one) => one.pattern.test(skeleton));
  const home = HOMES.find((one) => one.area === known?.area);
  if (known === undefined || home === undefined) return null;
  return { area: home.area, packages: home.packages.length === 0 ? [home.repo] : [...home.packages], reason: known.reason };
}
