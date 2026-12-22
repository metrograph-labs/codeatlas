#!/usr/bin/env node
/**
 * The command `codeatlas-precision`. It reads the index of the command `dimensions` and the clones of the scan. It
 * writes the precision of each dimension that has an independent tool. With `--coverage` it checks the coverage only.
 * This check runs the tests of a sample of packages again. Thus each clone needs its installed packages and its build.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { notes, printer, TEMPLATE_REPO } from "@mark1russell7/codeatlas";
import { openDatabase } from "@mark1russell7/sqlite";
import { parseArgs } from "node:util";
import { checkIndex, PRECISION_VERSION, precisionMarkdown, SAMPLE_SIZE, type CodeIndexFile, type PrecisionReport } from "./check.ts";
import type { TemplateScan } from "./pins.ts";
import { checkCoverage, RERUN_PACKAGES } from "./rerun.ts";

const USAGE = `codeatlas-precision --index <dimensions.json> --repos-dir <folder> [--db <catalog.sqlite>] [--out precision.json] [--markdown precision.md] [--size ${SAMPLE_SIZE}] [--seed ${PRECISION_VERSION}] [--coverage [--packages ${RERUN_PACKAGES}] [--repos a,b]]`;

/** This function reads the end of the churn window of each repository from the table `churn_run` of the catalog. */
export function churnWindows(db: string): Map<string, { until: string; days: number }> {
  const sqlite = openDatabase(db, { readOnly: true });
  try {
    const rows = sqlite.prepare('SELECT DISTINCT f.repo AS repo, r."until" AS "until", r.days AS days FROM current_file f JOIN churn_run r ON r.snapshot = f.snapshot').all() as { repo: string; until: string; days: number }[];
    return new Map(rows.map((row) => [row.repo, { until: row.until, days: Number(row.days) }]));
  } finally {
    sqlite.close();
  }
}

/** This function reads the time and the commit of the scan of the template from the catalog, or `undefined` when it has none. */
export function templateScan(db: string): TemplateScan | undefined {
  const sqlite = openDatabase(db, { readOnly: true });
  try {
    const row = sqlite.prepare('SELECT "commit" AS "commit", scanned_at AS at FROM current_snapshot WHERE repo = ?').get(TEMPLATE_REPO) as { commit: string; at: string } | undefined;
    return row === undefined ? undefined : { repo: TEMPLATE_REPO, at: row.at, commit: row.commit };
  } finally {
    sqlite.close();
  }
}

/** This function keeps the rows of the repositories of `repos`, a list with commas. No list keeps each row. */
function onlyRepos(index: CodeIndexFile, repos: string | undefined): CodeIndexFile {
  if (repos === undefined) return index;
  const kept = new Set(repos.split(","));
  return { functions: index.functions.filter((f) => kept.has(f.repo)), modules: index.modules.filter((m) => kept.has(m.repo)), repos: (index.repos ?? []).filter((r) => kept.has(r.repo)) };
}

/** This function starts the command with the arguments `argv`, and gives the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      index: { type: "string" },
      "repos-dir": { type: "string" },
      db: { type: "string" },
      out: { type: "string" },
      markdown: { type: "string" },
      size: { type: "string" },
      seed: { type: "string" },
      coverage: { type: "boolean" },
      packages: { type: "string" },
      repos: { type: "string" },
    },
  });
  if (values.index === undefined || values["repos-dir"] === undefined) {
    notes.line(USAGE);
    return 2;
  }
  const index = onlyRepos(JSON.parse(readFileSync(values.index, "utf8")) as CodeIndexFile, values.repos);
  const common = {
    reposDir: values["repos-dir"],
    seed: values.seed ?? PRECISION_VERSION,
    size: values.size === undefined ? SAMPLE_SIZE : Number(values.size),
    at: new Date().toISOString(),
  };
  const template = values.db === undefined ? undefined : templateScan(values.db);
  const report: PrecisionReport =
    values.coverage === true
      ? await checkCoverage(index, { ...common, packages: values.packages === undefined ? RERUN_PACKAGES : Number(values.packages), log: notes.line })
      : await checkIndex(index, { ...common, ...(values.db === undefined ? {} : { churnUntil: churnWindows(values.db) }), ...(template === undefined ? {} : { template }) });
  if (values.out !== undefined) writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);
  const markdown = precisionMarkdown(report);
  if (values.markdown !== undefined) writeFileSync(values.markdown, markdown);
  else printer.line(markdown.trimEnd());
  const summary = report.checks.map((c) => `${c.dimension} ${c.agree}/${c.checked}`).join(", ");
  notes.line(`precision: ${report.checks.filter((c) => c.counts).length} of ${report.checks.length} dimensions pass the gate (${summary})`);
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
