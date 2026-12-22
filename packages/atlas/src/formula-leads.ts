/**
 * The next round of formula leads for the owners (CA15 of `docs/ROADMAP.md`). Only a verdict on a lead with a home tests
 * the claim of the home. Thus a round has only the classes with a home and with no verdict. The known formulas were made
 * from the verdicts of the first round, so those classes cannot test the table again.
 */
import { CLAIM_MIN_JUDGED, type FormulaClass, type FormulaVerdict } from "./formulas.ts";

/** The places that the list shows for each lead. */
const PLACES = 8;
/** The function names that the list shows for each lead. */
const NAMES = 6;

/** The next leads for the owners, and the counts around them. */
export interface FormulaLeads {
  /** The version of the leads. Each verdict gives it, so that the home precision counts it. */
  readonly version: string;
  readonly leads: readonly FormulaClass[];
  /** The classes with a home and with no verdict. */
  readonly open: number;
  /** The classes with no home in the table. They do not test the claim of the home. */
  readonly noHome: number;
}

/** This function gives the first `count` classes with a home and with no verdict, in the order of the classes. */
export function formulaLeads(version: string, classes: readonly FormulaClass[], verdicts: readonly Pick<FormulaVerdict, "hash">[], count: number): FormulaLeads {
  const judged = new Set(verdicts.map((verdict) => verdict.hash));
  const open = classes.filter((one) => one.home !== null && !judged.has(one.hash));
  return { version, leads: open.slice(0, count), open: open.length, noHome: classes.filter((one) => one.home === null).length };
}

const cell = (text: string): string => text.replaceAll("|", "\\|");

/** This function writes one lead: the skeleton, the reason of the home and the first places. */
function leadLines(lead: FormulaClass): string[] {
  const names = [...new Set(lead.members.flatMap((member) => (member.fn === null ? [] : [member.fn])))].slice(0, NAMES);
  const more = lead.members.length - PLACES;
  return [
    `### \`${lead.hash}\``,
    "",
    `- Skeleton: \`${lead.skeleton}\``,
    `- The reason of the home: ${lead.home?.reason ?? "none"}`,
    `- ${lead.members.length} members in ${lead.repos.length} repositories: ${lead.repos.join(", ")}`,
    ...(names.length === 0 ? [] : [`- Function names: ${names.map((name) => `\`${name}\``).join(", ")}`]),
    "",
    "| Repository | Place | Function |",
    "| --- | --- | --- |",
    ...lead.members.slice(0, PLACES).map((m) => `| ${m.repo} | \`${cell(m.path)}:${m.line}\` | ${m.fn === null ? "none" : `\`${cell(m.fn)}\``} |`),
    ...(more > 0 ? [`| | ${more} more in \`formulas.json\` | |`] : []),
    "",
  ];
}

/** This function writes the leads as Markdown for the owners, with a section for each home. */
export function formulaLeadsMarkdown({ version, leads, open, noHome }: FormulaLeads): string {
  const areas = [...new Set(leads.map((lead) => lead.home?.area ?? ""))].sort();
  return [
    "# The formula leads for the owners (CA15)",
    "",
    `The list has ${leads.length} of the ${open} classes with a home and with no verdict. ${noHome} other classes have no home, so they are not in the list.`,
    `The gate of the home reads ${CLAIM_MIN_JUDGED} verdicts on real copies of the version \`${version}\`.`,
    "",
    "- The home comes from the table of known formulas (`formula-homes.ts`). It can be wrong.",
    "- The owner of the home reads each lead and gives a verdict: `right`, `partial-home`, `partial-members` or `wrong`.",
    "- `right`: the members are copies of one formula, and the formula has its place in the home.",
    "- `partial-home`: the members are copies, but they belong in a different home.",
    "- `partial-members`: only some members are copies.",
    "- `wrong`: the members only share a shape.",
    `- Each verdict goes into \`formulas-1.jsonl\` with the hash, the verdict, the reason, the day and \`"version": "${version}"\`.`,
    "",
    ...areas.flatMap((area) => {
      const own = leads.filter((lead) => (lead.home?.area ?? "") === area);
      return [`## ${area}: ${(own[0]?.home?.packages ?? []).map((name) => `\`${name}\``).join(", ")}`, "", ...own.flatMap(leadLines)];
    }),
  ].join("\n");
}
