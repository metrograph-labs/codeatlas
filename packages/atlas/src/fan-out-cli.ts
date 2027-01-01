/** The command `fan-out --run` (CA15 of `docs/ROADMAP.md`): the face of the procedure `atlas.fanOutRun`. */
import { fileURLToPath } from "node:url";
import { callerOf } from "@procedures/client";
import { claudeJudge, type FanOutRunResult, type Judge } from "./fan-out-run.ts";
import { notes, printer } from "./print.ts";
import { queryOf } from "./query.ts";
import { readOnlyCatalog } from "./store.ts";
import { atlasTools } from "./tools.ts";

const USAGE = "Usage: codeatlas fan-out --run --db <catalog.sqlite> --repos-dir <folder> --approval <id> --rows <judged.jsonl> [--approvals <approvals.json>]";

const APPROVALS = fileURLToPath(new URL("../../../labels/fan-out-approvals.json", import.meta.url));

/**
 * This command judges the open functions of the catalog `--db` under the approval `--approval`, and writes the result as
 * JSON. Its exit code is 1 when there is no such approval, when a call of the model fails, or when a function stays open.
 */
export async function fanOutRunCommand(argv: readonly string[], judge: Judge = claudeJudge): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const [db, reposDir, approval, rows] = ["--db", "--repos-dir", "--approval", "--rows"].map(option);
  if (db === undefined || [reposDir, approval, rows].includes(undefined)) {
    notes.line(USAGE);
    return 2;
  }
  const catalog = readOnlyCatalog(db);
  try {
    const call = callerOf(atlasTools(queryOf(catalog), { judge }).module);
    const files = { approvals: option("--approvals") ?? APPROVALS, reposDir, approval, rows };
    const result = (await call(["atlas", "fanOutRun"], files)) as FanOutRunResult;
    printer.json(result);
    notes.line(`fan-out: ${result.judged} functions judged in ${result.batches} batches, ${result.missing} with no good answer, ${result.unread} not sent, ${result.spent} of ${result.approved} tokens used, stop: ${result.stop}`);
    return ["fault", "open"].includes(result.stop) ? 1 : 0;
  } catch (error) {
    notes.error(error);
    return 1;
  } finally {
    catalog.close();
  }
}
