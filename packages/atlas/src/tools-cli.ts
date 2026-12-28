/**
 * The commands of the tools of agents (CA16). The command mcp serves the tools over MCP on the standard input and
 * output. The command tool calls one tool and writes its answer as JSON.
 */
import { readFileSync } from "node:fs";
import { callerOf } from "@procedures/client";
import { createMcpHost } from "@procedures/mcp-server";
import { notes, printer } from "./print.ts";
import { queryOf } from "./query.ts";
import { Catalog, readOnlyCatalog } from "./store.ts";
import { atlasTools } from "./tools.ts";

const VERSION = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;

/** The instructions of the MCP server. The MCP client gives them to the model. */
export const MCP_INSTRUCTIONS: string =
  "The tools answer questions of the codeatlas catalog of the public repositories. Ask them before you read code again. " +
  "Before you write a helper, call atlas.find with its name: it gives the copies of each function and the home of its name. " +
  "atlas.copies gives the copies of one function, atlas.near gives the functions that differ from it by some statements, atlas.homes gives the functions outside their homes, and atlas.importers gives the users of a package. " +
  "atlas.tenets gives the counts of the quality checks of each repository, as the open debt markers and the age of the open pull requests. " +
  "Before you review a diff, call atlas.changeContext with the path of the checkout: it gives the callers and the callees of each changed function. " +
  "With --write, atlas.rescan scans one repository again from a local clone after a change, so the answers are current. " +
  "With --write-issues, atlas.issueSync writes the findings of one repository as GitHub issues.";

const flag = (argv: readonly string[], name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);

/**
 * This function serves the tools over the catalog `--db` as MCP tools on the standard input and output, until the
 * input ends. With `--write`, the host can write the catalog, and it serves `atlas.rescan` too. With `--write-issues`,
 * it serves `atlas.issueSync`, which writes on GitHub.
 */
export async function mcpCommand(argv: readonly string[]): Promise<number> {
  const db = flag(argv, "--db");
  if (db === undefined) {
    notes.line("Usage: codeatlas mcp --db <catalog.sqlite> [--write] [--write-issues]");
    return 2;
  }
  const write = argv.includes("--write");
  const writeIssues = argv.includes("--write-issues");
  const writable = write ? new Catalog(db) : undefined;
  const catalog = writable?.db ?? readOnlyCatalog(db);
  try {
    const tools = atlasTools(queryOf(catalog), { writable, writeIssues });
    const host = createMcpHost({
      modules: [tools.module],
      surface: { namespaces: ["atlas"] },
      readOnly: !write && !writeIssues,
      name: "codeatlas",
      version: VERSION,
      instructions: MCP_INSTRUCTIONS,
      json: "compact",
    });
    await host.start();
    notes.line(`codeatlas mcp: ${host.tools().length} tools over stdio, catalog ${db}`);
    await host.closed;
    return 0;
  } finally {
    if (writable === undefined) catalog.close();
    else writable.close();
  }
}

/**
 * This function calls the tool `<name>` (for example `find` or `atlas.find`) with the JSON input `<input>` over the
 * catalog `--db`, and writes the answer as JSON. Its exit code is 1 when the tool refuses the input.
 */
export async function toolCommand(argv: readonly string[]): Promise<number> {
  const db = flag(argv, "--db");
  const positional = argv.filter((arg, i) => arg !== "--db" && argv[i - 1] !== "--db");
  const [name, text = "{}"] = positional;
  if (db === undefined || name === undefined) {
    notes.line("Usage: codeatlas tool <name> [<json input>] --db <catalog.sqlite>");
    return 2;
  }
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    notes.line(`The input is not JSON: ${text}`);
    return 2;
  }
  const catalog = readOnlyCatalog(db);
  try {
    const call = callerOf(atlasTools(queryOf(catalog)).module);
    const path = name.startsWith("atlas.") ? name.split(".") : ["atlas", name];
    printer.json(await call(path, input));
    return 0;
  } catch (error) {
    notes.error(error);
    return 1;
  } finally {
    catalog.close();
  }
}
