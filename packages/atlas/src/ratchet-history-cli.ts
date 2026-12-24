/** The command `ratchet-history` (CA18 of `docs/ROADMAP.md`): the face of the procedure `atlas.ratchetHistory` on the command line. */
import { writeFileSync } from "node:fs";
import { notes, printer } from "./print.ts";
import { HISTORY_CHANGES, ratchetHistory, ratchetHistoryMarkdown } from "./ratchet-history.ts";

const USAGE = `Usage: codeatlas ratchet-history --root <folder>[,<folder>...] [--head <ref>] [--changes ${HISTORY_CHANGES}] [--out history.json] [--markdown history.md]`;

/** This function replays the ratchet and writes the record as JSON. The exit code is 1 when a checkout gives no history. */
export async function ratchetHistoryCommand(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const roots = (option("--root") ?? "").split(",").filter((root) => root !== "");
  const changes = Number(option("--changes") ?? HISTORY_CHANGES);
  if (roots.length === 0 || !Number.isInteger(changes) || changes < 1) {
    notes.line(USAGE);
    return 2;
  }
  try {
    const history = await ratchetHistory({ roots, head: option("--head"), changes });
    const [out, markdown] = [option("--out"), option("--markdown")];
    if (markdown !== undefined) writeFileSync(markdown, ratchetHistoryMarkdown(history));
    if (out === undefined) printer.json(history);
    else writeFileSync(out, `${JSON.stringify(history, null, 1)}\n`);
    notes.line(`ratchet-history: ${history.total.broken} of ${history.total.compared} compared changes refused, ${history.noRead.length} with no read`);
    return 0;
  } catch (error) {
    printer.line(`::error::${String(error instanceof Error ? error.message : error).split("\n")[0]}`);
    return 1;
  }
}
