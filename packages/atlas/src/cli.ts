#!/usr/bin/env node
/**
 * The commands:
 *
 * - `codeatlas build [--out atlas.json] [--markdown atlas.md] [--min-nodes 40] [--repos-dir <folder>] [<name>=<path> ...]`
 * - `codeatlas corpus [--out corpus.json] [--markdown corpus.md] [--repos-dir <folder>] [<name>=<path> ...]`
 * - `codeatlas catalog [--out catalog.sqlite] [--markdown catalog.md] [--repos-dir <folder>] [<name>=<path> ...]`
 * - `codeatlas facts [--out facts.jsonl] [--markdown facts.md] [--cache <facts.jsonl>] [--files sources|published] [--repos-dir <folder>] [<name>=<path> ...]`
 * - `codeatlas sample --db <catalog.sqlite> --out <sample.json>`
 * - `codeatlas agreement --sample <sample.json> --a <a.jsonl> --b <b.jsonl> --out <agreement.json>`
 * - `codeatlas reference --sample <sample.json> --rater <name>=<labels.jsonl> ... [--labeler <name>=<labels.jsonl> ...] [--person <name>=<answers.jsonl>] [--db <catalog.sqlite>] --out <reference.json> [--markdown <reference.md>]`
 * - `codeatlas categories --labels <labels.jsonl> --given <field> --truth <field> [--markdown <categories.md>]`
 * - `codeatlas category-check --labels <labels.jsonl> (--db <catalog.sqlite> --out <check.json> | --check <check.json>)`
 * - `codeatlas category-check --check <check.json> (--sheet <sheet.jsonl> | --person <sheet.jsonl> --out <check.json>)`
 * - `codeatlas verdict --sample <sample.json> --a <a.jsonl> --agreement <agreement.json> --answers <answers.jsonl> --out <verdict.json>`
 * - `codeatlas trend --db <catalog.sqlite> [--previous <trend.json>] [--owner <owners> | --owners] --out <trend.json>`
 * - `codeatlas previous-trend (--owner <owners> | --owners) --repo <name> --out <trend.json> [--workflow pages.yml]`
 * - `codeatlas drift --db <catalog.sqlite> [--out drift.json] [--markdown drift.md] [--gate]`
 * - `codeatlas coverage --db <catalog.sqlite> (--owner <owners> | --owners) --dir <folder> [--out coverage.json] [--markdown coverage.md]`
 * - `codeatlas coverage --db <catalog.sqlite> --gate`
 * - `codeatlas api-kinds [--out api-kinds.json] [--markdown api-kinds.md]`
 * - `codeatlas outside-use [--out outside-use.json] [--markdown outside-use.md] [--repos-dir <folder>] [<name>=<path> ...]`
 * - `codeatlas size (--owner <owners> | --owners) [--out size.json] [--markdown size.md]`
 * - `codeatlas pulls --db <catalog.sqlite> (--owner <owners> | --owners)`
 * - `codeatlas tenets --db <catalog.sqlite> [--out tenets.json] [--markdown tenets.md]`
 * - `codeatlas clone (--owner <owners> | --owners) --into <folder>`
 * - `codeatlas issues (--db <catalog.sqlite> | --root <folder>) --repo <owner>/<name> [--limit 1] [--markdown issues.md] [--apply]`
 * - `codeatlas ratchet [--base <ref>] [--head <ref>] [--root <folder>] [--coverage <folder>] [--out ratchet.json] [--markdown ratchet.md] [--warn]`
 * - `codeatlas ratchet-history --root <folder>[,<folder> ...] [--head <ref>] [--changes 40] [--out history.json] [--markdown history.md]`
 * - `codeatlas ratchet-use [--out use.json] [--markdown use.md] [--require] [--patches <folder> --commit <40 hex digits>] [--replace <owner>/<repository>/<path>=<file>]`
 * - `codeatlas prune --db <catalog.sqlite> (--owner <owners> | --owners)`
 * - `codeatlas mcp --db <catalog.sqlite>`
 * - `codeatlas tool <name> [<json input>] --db <catalog.sqlite>`
 *
 * The option `--owner` takes one login or a list of logins with commas. The flag `--owners` gives each owner of `LOGINS`.
 * A repository name that two owners have stops the command, because the catalog keys each repository by its name.
 *
 * The command build scans each repository (each folder of --repos-dir, and each name=path), and writes the
 * atlas as JSON and as Markdown. The command corpus counts the files, lines and bytes of each kind in the same repositories.
 *
 * The command catalog writes the same facts into a SQLite database. Its blobs are the cache of the next run.
 * The command facts writes the Layer 1a facts of each blob as JSON Lines. A cache from an earlier output saves each parse of a known blob.
 *
 * The command sample draws the seeded sample of functions of `SAMPLE_PLAN` from a catalog, for the labels of Layer 2.
 * The command agreement compares two drafts of labels of the sample, and writes the kappa, the confusion and the audit.
 * The command category-check draws the same number of functions of each category. From the second labels, it gives the
 * precision and the recall of each category. Its sheet is blind: a person labels the functions and sees no other label.
 * The command categories reads a file whose lines have two labels, and writes the precision and the recall of each category.
 * The command verdict compares the answers of the person with the audit, and writes the verdict and the labels of the truth.
 *
 * The command trend adds the point of a catalog to the trend file of the last build.
 * With the owners, it removes the rows of each repository that is not public at this time from each point.
 * The command previous-trend writes the trend of the last deploy. It reads the Pages site of each owner, then the
 * Pages artifact of the last deploy. Its exit code is 3 (`FIRST_DEPLOY_EXIT`) when the repository has no deploy.
 *
 * The command queries writes the answers of the query set of a catalog as JSON, for the site.
 * The command coverage reads the coverage artifacts of the CI of each repository into the catalog, and writes the report.
 * With --gate it reads only the catalog, and it fails when a repository with tests has no function report.
 * The command api-kinds counts the public API of each home package by kind, with the share that a procedure reaches.
 * The command outside-use counts the outside services that the code calls and the programs that it starts, with the share
 * that a procedure reaches. The list of repositories must have the checkout of the procedures.
 * The command size counts the repositories of the owners and the bytes of their languages, from the GitHub API.
 * The command pulls reads the open pull requests of each repository into the catalog. The command tenets writes the
 * tenet checks: the units that pass and the units that apply, of each check and each repository.
 * The command drift writes the drift of each repository from the template, and the share of the current repositories.
 * The command ratchet compares the functions of a change with the merge base. Its exit code is 1 for a broken rule, and 2
 * when it has no read. The default base is the commit before the change (`ratchet-base.ts`). With `--warn`, a broken rule gives a warning and the exit code 0.
 * The command ratchet-history starts the ratchet again on the last changes of checkouts. It gives the share of each rule and each limit.
 * The command ratchet-use reads the rulesets and the workflows of the public repositories. It tells which ones cannot merge past the ratchet.
 * The command issues prints the steps that bring the issues of a repository in step with its findings. Only with
 * `--apply` does it write on GitHub. With `--root`, it scans a checkout and needs no catalog.
 * The command mcp serves the tools of agents over a catalog as MCP tools. The command tool calls one of them.
 */
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkpoint } from "@mark1russell7/sqlite";
import { buildAtlas } from "./atlas.ts";
import { cacheOf, factsKey, factsOfRepo, treeOf, type BlobFacts, type FactsLine } from "./blobs.ts";
import {
  driftMarkdown,
  keepListOfRepo,
  pinFreshness,
  pinAge,
  pinLag,
  STAMP_MAIN,
  stampCheckOfRepo,
  stampFreshness,
  TEMPLATE_CLONE,
  TEMPLATE_REPO,
  templateDrift,
  templateVersionsOfRepo,
} from "./templates.ts";
import { queryOf } from "./query.ts";
import { agreementOf, type AgreementFile, type DraftLabel } from "./agreement.ts";
import { verdictOf, type PersonAnswer } from "./verdict.ts";
import { categoryCheckCommand } from "./category-check-cli.ts";
import { categoriesOf, categoryTable, homeFacts, precisionOf, precisionOfRater, raterOfText, referenceMarkdown, referenceOf, type Rater } from "./reference.ts";
import { populationOf, sampleFile, SAMPLE_PLAN, type SampleFile } from "./sample.ts";
import { Catalog, readOnlyCatalog } from "./store.ts";
import { addPoint, filterTrend, trendPoint } from "./trend.ts";
import { querySet } from "./query-set.ts";
import { factsMarkdown, factsSummary, gateVerdict, type GateVerdict } from "./summary.ts";
import { clonePublic, cloneStop, isSafeName, ownedRepos, ownerMap, ownersOption, repoNames, type CloneResult, type OwnedRepo } from "./clone.ts";
import { apiKinds, apiKindsMarkdown, ghFiles, type ApiKindsReport } from "./api-kinds.ts";
import { gh } from "./gh.ts";
import { gatesMarkdown, gateUse } from "./gates.ts";
import { outsideMarkdown, outsideUse, type OutsideReport } from "./outside-use.ts";
import { corpusSizeMarkdown, readCorpusSize, type CorpusSize } from "./size.ts";
import { DEFAULT_IO, FIRST_DEPLOY_EXIT, previousTrend } from "./previous-trend.ts";
import { changedRepos, DELAY_DAYS, delayStats, freshMarkdown, FRESHNESS_HOURS, indexedHeads, remoteHeads, staleRepos, type FreshReport } from "./fresh.ts";
import { coverageGaps, coverageGapsMarkdown, coverageMarkdown, coverageOfRepo, coverageReport, ghArtifacts } from "./coverage.ts";
import { coverageGateCommand } from "./coverage-gate.ts";
import { buildCorpus, corpusMarkdown, corpusOfRepo } from "./corpus.ts";
import { atlasMarkdown } from "./report.ts";
import { mcpCommand, toolCommand } from "./tools-cli.ts";
import { issuesCommand } from "./issues-cli.ts";
import { notes, printer } from "./print.ts";
import { fanOutMarkdown, fanOutPlan, type PaidJudgment } from "./fan-out.ts";
import { fanOutRunCommand } from "./fan-out-cli.ts";
import { ratchet, ratchetAnnotations, ratchetMarkdown, type RatchetReport } from "./ratchet.ts";
import { ratchetHistoryCommand } from "./ratchet-history-cli.ts";
import { ratchetUseCommand } from "./ratchet-use-cli.ts";
import { scanRepoInto } from "./rescan.ts";
import { conventionsBreaks, conventionsMarkdown } from "./conventions.ts";
import { codeIndex, dimensionCatalog, dimensionSummaries, dimensionsMarkdown } from "./dimensions.ts";
import { formulaLeads, formulaLeadsMarkdown } from "./formula-leads.ts";
import { formulaReport, formulasMarkdown, type FormulaVerdict, type OwnerFind } from "./formulas.ts";
import { plannedDuplication, plannedMarkdown } from "./planned.ts";
import { pullsOfOwners } from "./pulls.ts";
import { tenetExport, tenetsMarkdown } from "./tenets.ts";
import { FACTS_VERSION } from "./facts.ts";
import { FILE_CHOICES, headOf, isFileChoice, scanRepo, type RepoScan } from "./scan.ts";

export interface BuildArgs {
  readonly out: string;
  readonly markdown: string | undefined;
  readonly minNodes: number;
  readonly repos: readonly { readonly name: string; readonly path: string }[];
}

export function parseBuildArgs(argv: readonly string[], list: (dir: string) => string[] = subfolders, defaultOut = "atlas.json"): BuildArgs | { readonly error: string } {
  let out = defaultOut;
  let markdown: string | undefined;
  let minNodes = 40;
  const repos: { name: string; path: string }[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    const value = (): string | undefined => argv[++i];
    if (arg === "--out") out = value() ?? out;
    else if (arg === "--markdown") markdown = value();
    else if (arg === "--min-nodes") {
      const n = Number(value());
      if (!Number.isInteger(n) || n < 1) return { error: "--min-nodes takes a whole number of 1 or more." };
      minNodes = n;
    } else if (arg === "--repos-dir") {
      const dir = value();
      if (dir === undefined) return { error: "--repos-dir takes a folder." };
      for (const name of list(dir)) repos.push({ name, path: join(dir, name) });
    } else if (arg.includes("=") && !arg.startsWith("-")) {
      const at = arg.indexOf("=");
      repos.push({ name: arg.slice(0, at), path: arg.slice(at + 1) });
    } else return { error: `Unknown argument: ${arg}` };
  }
  if (repos.length === 0) return { error: "Give one or more repositories: --repos-dir <folder> or <name>=<path>." };
  return { out, markdown, minNodes, repos };
}

function subfolders(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => !name.startsWith(".") && statSync(join(dir, name)).isDirectory())
    .sort();
}

const USAGE = `Usage:
  codeatlas build [--out atlas.json] [--markdown atlas.md] [--min-nodes 40] [--repos-dir <folder>] [<name>=<path> ...]
  codeatlas corpus [--out corpus.json] [--markdown corpus.md] [--repos-dir <folder>] [<name>=<path> ...]
  codeatlas catalog [--out catalog.sqlite] [--markdown catalog.md] [--repos-dir <folder>] [<name>=<path> ...]
  codeatlas sample --db <catalog.sqlite> --out <sample.json>
  codeatlas agreement --sample <sample.json> --a <a.jsonl> --b <b.jsonl> --out <agreement.json>
  codeatlas categories --labels <labels.jsonl> --given <field> --truth <field> [--markdown <categories.md>]
  codeatlas category-check --labels <labels.jsonl> --db <catalog.sqlite> --out <check.json> [--seed <seed>] [--size 12]
  codeatlas category-check --check <check.json> --sheet <sheet.jsonl>
  codeatlas category-check --check <check.json> --person <sheet.jsonl> --out <check.json>
  codeatlas category-check --labels <labels.jsonl> --check <check.json> [--out <result.json>] [--markdown <result.md>]
  codeatlas verdict --sample <sample.json> --a <a.jsonl> --agreement <agreement.json> --answers <answers.jsonl> --out <verdict.json>
  codeatlas reference --sample <sample.json> --rater <name>=<labels.jsonl> ... [--labeler <name>=<labels.jsonl> ...] [--person <name>=<answers.jsonl>] [--db <catalog.sqlite>] --out <reference.json> [--markdown <reference.md>]
  codeatlas trend --db <catalog.sqlite> [--previous <trend.json>] [--owner <owners> | --owners] --out <trend.json>
  codeatlas previous-trend (--owner <owners> | --owners) --repo <name> --out <trend.json> [--workflow pages.yml]
  codeatlas queries --db <catalog.sqlite> --out <queries.json>
  codeatlas facts [--out facts.jsonl] [--markdown facts.md] [--cache <facts.jsonl>] [--files sources|published] [--repos-dir <folder>] [<name>=<path> ...]
  codeatlas drift --db <catalog.sqlite> [--out drift.json] [--markdown drift.md] [--gate]
  codeatlas breaks --db <catalog.sqlite> [--out breaks.json] [--markdown breaks.md]
  codeatlas planned --db <catalog.sqlite> [--out planned.json] [--markdown planned.md] [--min 0.25]
  codeatlas dimensions --db <catalog.sqlite> [--out dimensions.json] [--markdown dimensions.md] [--catalog site-dimensions.json]
  codeatlas formulas --db <catalog.sqlite> --finds <finds.jsonl> [--verdicts <verdicts.jsonl>] [--out formulas.json] [--markdown formulas.md] [--leads leads.md] [--top 30]
  codeatlas fan-out --db <catalog.sqlite> --prompt <version> --model <id> --budget <tokens> [--judged <a.jsonl,b.jsonl>] [--out plan.json] [--markdown plan.md]
  codeatlas fan-out --run --db <catalog.sqlite> --repos-dir <folder> --approval <id> --rows <judged.jsonl> --ledger <ledger.jsonl> [--approvals <approvals.json>] [--homes <homes.json>]
  codeatlas coverage --db <catalog.sqlite> (--owner <owners> | --owners) --dir <folder> [--out coverage.json] [--markdown coverage.md]
  codeatlas coverage --db <catalog.sqlite> --gate
  codeatlas api-kinds [--out api-kinds.json] [--markdown api-kinds.md]
  codeatlas outside-use [--out outside-use.json] [--markdown outside-use.md] [--repos-dir <folder>] [<name>=<path> ...]
  codeatlas size (--owner <owners> | --owners) [--out size.json] [--markdown size.md]
  codeatlas pulls --db <catalog.sqlite> (--owner <owners> | --owners)
  codeatlas tenets --db <catalog.sqlite> [--out tenets.json] [--markdown tenets.md]
  codeatlas clone (--owner <owners> | --owners) --into <folder> [--only <names.txt>]
  codeatlas issues (--db <catalog.sqlite> | --root <folder>) --repo <owner>/<name> [--limit 1] [--markdown issues.md] [--apply]
  codeatlas ratchet [--base <ref>] [--head <ref>] [--root <folder>] [--coverage <folder>] [--out ratchet.json] [--markdown ratchet.md] [--warn]
  codeatlas ratchet-history --root <folder>[,<folder>...] [--head <ref>] [--changes 40] [--out history.json] [--markdown history.md]
  codeatlas ratchet-use [--out use.json] [--markdown use.md] [--require] [--patches <folder> --commit <40 hex digits>] [--replace <owner>/<repository>/<path>=<file>]
  codeatlas prune --db <catalog.sqlite> (--owner <owners> | --owners)
  codeatlas fresh (--owner <owners> | --owners) --db <catalog.sqlite> [--changed <names.txt>] [--out fresh.json] [--markdown fresh.md] [--gate]

  <owners> is one login, or a list of logins with commas. --owners gives each owner of the atlas.
  codeatlas mcp --db <catalog.sqlite> [--write] [--write-issues]
  codeatlas tool <name> [<json input>] --db <catalog.sqlite>`;

/**
 * This function reads the owners of a command. It prints the error or the usage, and gives the exit code 2, when the
 * options name no owner or a wrong one.
 */
function ownersOrExit(argv: readonly string[]): readonly string[] | number {
  const owners = ownersOption(argv);
  if (owners !== undefined && "owners" in owners) return owners.owners;
  notes.line(owners?.error ?? USAGE);
  return 2;
}

/**
 * This function lists the public repositories of each owner. When the list fails, or when two owners have one name,
 * it prints the error and gives undefined.
 */
async function listOwned(owners: readonly string[]): Promise<OwnedRepo[] | undefined> {
  try {
    return await ownedRepos(owners);
  } catch (error) {
    printer.line(`::error::${String(error instanceof Error ? error.message : error).split("\n")[0]}`);
    return undefined;
  }
}

/** A command: it reads its options and gives the exit code. */
type Command = (argv: readonly string[]) => number | Promise<number>;

/** The commands that read their own options, by name. */
const COMMANDS: ReadonlyMap<string, Command> = new Map<string, Command>([
  ["previous-trend", previousTrendCommand],
  ["corpus", corpus],
  ["facts", facts],
  ["catalog", catalog],
  ["sample", sample],
  ["agreement", agreement],
  ["verdict", verdict],
  ["reference", reference],
  ["categories", categories],
  ["category-check", categoryCheckCommand],
  ["trend", trend],
  ["drift", drift],
  ["breaks", breaks],
  ["coverage", coverage],
  ["pulls", pulls],
  ["tenets", tenets],
  ["prune", prune],
  ["size", size],
  ["api-kinds", apiKindsCommand],
  ["outside-use", outsideUseCommand],
  ["planned", planned],
  ["formulas", formulas],
  ["fan-out", (argv) => (argv.includes("--run") ? fanOutRunCommand(argv) : fanOut(argv))],
  ["dimensions", dimensions],
  ["fresh", fresh],
  ["ratchet", ratchetCommand],
  ["ratchet-history", ratchetHistoryCommand],
  ["ratchet-use", ratchetUseCommand],
  ["issues", issuesCommand],
  ["queries", queries],
  ["mcp", mcpCommand],
  ["tool", toolCommand],
  ["clone", cloneCommand],
]);

/** This function clones the public repositories of the owners. A run that cannot scan them ends with 1 and the reason. */
async function cloneCommand(rest: readonly string[]): Promise<number> {
  const owners = ownersOrExit(rest);
  if (typeof owners === "number") return owners;
  const into = rest.includes("--into") ? rest[rest.indexOf("--into") + 1] : undefined;
  if (into === undefined) {
    notes.line(USAGE);
    return 2;
  }
  // With --only, the clone takes the repositories of that file, one name on each line, and the template
  const onlyFile = rest.includes("--only") ? rest[rest.indexOf("--only") + 1] : undefined;
  const only = onlyFile === undefined ? undefined : new Set([TEMPLATE_REPO, ...repoNames(readFileSync(onlyFile, "utf8"))]);
  let result: CloneResult;
  try {
    // The template gets its history, so the drift reads the content of each pin
    result = await clonePublic(owners, into, notes.line, { [TEMPLATE_REPO]: TEMPLATE_CLONE }, only);
  } catch (error) {
    printer.line(`::error::${String(error instanceof Error ? error.message : error).split("\n")[0]}`);
    return 1;
  }
  for (const { name, reason } of result.failed) printer.line(`::warning::${name} did not clone: ${reason}`);
  const stop = cloneStop(result, [TEMPLATE_REPO]);
  if (stop === undefined) return 0;
  printer.line(`::error::${stop}`);
  return 1;
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  const run = COMMANDS.get(command ?? "");
  if (run !== undefined) return run(rest);
  if (command !== "build") {
    notes.line(USAGE);
    return 2;
  }
  const args = parseBuildArgs(rest);
  if ("error" in args) {
    notes.line(args.error);
    return 2;
  }
  const scans: RepoScan[] = [];
  for (const repo of args.repos) {
    const scan = scanRepo(repo.name, repo.path);
    notes.line(`${repo.name}: ${scan.files} files, ${scan.units.length} functions, ${scan.errors.length} parse errors`);
    scans.push(scan);
  }
  const atlas = buildAtlas(scans, { minNodes: args.minNodes });
  writeFileSync(args.out, `${JSON.stringify(atlas, null, 1)}\n`);
  if (args.markdown !== undefined) writeFileSync(args.markdown, atlasMarkdown(atlas));
  const { totals } = atlas;
  notes.line(`atlas: ${totals.classes} clone classes, ${totals.crossRepoClasses} cross-repo, ${totals.duplicatedNodes} duplicated nodes of ${totals.nodes}`);
  return 0;
}

function corpus(argv: readonly string[]): number {
  const args = parseBuildArgs(argv, subfolders, "corpus.json");
  if ("error" in args) {
    notes.line(args.error);
    return 2;
  }
  const repos = args.repos.map((repo) => corpusOfRepo(repo.name, repo.path));
  const result = buildCorpus(repos);
  writeFileSync(args.out, `${JSON.stringify(result, null, 1)}
`);
  if (args.markdown !== undefined) writeFileSync(args.markdown, corpusMarkdown(result));
  const { totals } = result;
  notes.line(`corpus: ${totals.repos} repositories, ${totals.files} files, ${totals.kinds.source?.lines ?? 0} source lines, ${totals.kinds.test?.lines ?? 0} test lines`);
  return 0;
}

/**
 * This function takes one option with its value from the arguments, and gives the value and the other arguments. An
 * option with no value gives an error that tells `what` the option takes.
 */
export function takeOption(argv: readonly string[], name: string, what: string): { readonly value: string | undefined; readonly rest: readonly string[] } | { readonly error: string } {
  const at = argv.indexOf(name);
  if (at === -1) return { value: undefined, rest: argv };
  const value = argv[at + 1];
  if (value === undefined) return { error: `${name} takes ${what}.` };
  return { value, rest: [...argv.slice(0, at), ...argv.slice(at + 2)] };
}

function facts(argv: readonly string[]): number {
  const cacheOption = takeOption(argv, "--cache", "a file");
  if ("error" in cacheOption) {
    notes.line(cacheOption.error);
    return 2;
  }
  const choices = FILE_CHOICES.join(" or ");
  const filesOption = takeOption(cacheOption.rest, "--files", choices);
  if ("error" in filesOption) {
    notes.line(filesOption.error);
    return 2;
  }
  const choice = filesOption.value ?? "sources";
  if (!isFileChoice(choice)) {
    notes.line(`--files takes ${choices}, not ${choice}.`);
    return 2;
  }
  const cachePath = cacheOption.value;
  const args = parseBuildArgs(filesOption.rest, subfolders, "facts.jsonl");
  if ("error" in args) {
    notes.line(args.error);
    return 2;
  }
  const cache: Map<string, BlobFacts> = cachePath === undefined ? new Map() : cacheOf(readFileSync(cachePath, "utf8").split("\n"));
  const known = new Set(cache.keys());
  const started = performance.now();
  const fd = openSync(args.out, "w");
  const write = (line: FactsLine): void => {
    writeSync(fd, `${JSON.stringify(line)}\n`);
  };
  const scans = args.repos.map((repo) => {
    const scan = factsOfRepo(repo.name, repo.path, cache, treeOf(repo.path), choice);
    write({ kind: "repo", repo: repo.name, commit: headOf(repo.path), counts: scan.counts });
    for (const file of scan.files) write({ kind: "file", ...file });
    return scan;
  });
  const ms = performance.now() - started;
  // Only the blobs of this run: a blob of the cache that no repository has now stays out
  const used = new Set(scans.flatMap((scan) => scan.files.map((file) => `${file.blob}:`)));
  for (const [key, value] of [...cache].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (used.has(key.slice(0, key.indexOf(":") + 1))) write({ kind: "blob", key, facts: value });
  }
  closeSync(fd);
  const summary = factsSummary(scans, cache, ms);
  const unread = scans.flatMap((scan) =>
    scan.files.flatMap((file) => {
      const entry = cache.get(factsKey(file.blob, file.path));
      return entry !== undefined && !entry.ok ? [{ repo: file.repo, path: file.path, error: entry.error }] : [];
    }),
  );
  if (args.markdown !== undefined) writeFileSync(args.markdown, factsMarkdown(summary));
  const tooLarge = scans.reduce((total, scan) => total + scan.counts.tooLarge, 0);
  const generated = scans.reduce((total, scan) => total + scan.counts.generated, 0);
  notes.line(`facts: ${summary.repos} repositories, ${summary.files} files (${choice}), ${tooLarge} over the size limit, ${generated} generated, ${summary.parsed} parsed, ${summary.reused} from the cache (${known.size} known), ${summary.errors} errors, ${Math.round(ms)} ms`);
  return report(gateVerdict(summary, unread));
}

/**
 * This function starts `stamp --check` of the template on each repository that pins it, and keeps each result. A
 * repository with no result does not count in the stamp freshness.
 */
function stampChecks(db: Catalog, templateRoot: string, repos: readonly { readonly path: string; readonly snapshot: string }[]): void {
  if (!existsSync(join(templateRoot, STAMP_MAIN))) {
    notes.line(`catalog: the template has no ${STAMP_MAIN}, so the stamp freshness is not known`);
    return;
  }
  const sha = headOf(templateRoot);
  if (sha === null) {
    notes.line("catalog: the template checkout has no commit, so the stamp freshness is not known");
    return;
  }
  const errors: string[] = [];
  for (const repo of repos) {
    const check = stampCheckOfRepo(templateRoot, repo.path, sha);
    if ("error" in check) errors.push(check.error);
    else db.putStampCheck(repo.snapshot, check);
  }
  const first = errors[0] === undefined ? "" : ` (first: ${errors[0]})`;
  notes.line(`catalog: stamp --check on ${repos.length} repositories, ${errors.length} with no result${first}`);
}

function catalog(argv: readonly string[]): number {
  const args = parseBuildArgs(argv, subfolders, "catalog.sqlite");
  if ("error" in args) {
    notes.line(args.error);
    return 2;
  }
  // A database of the last run with another schema starts again from empty
  const db = new Catalog(args.out, { rebuild: true });
  const known = Number((db.db.prepare("SELECT count(*) AS n FROM blob").get() as { n: number }).n);
  const scannedAt = new Date().toISOString();
  const started = performance.now();
  const totals = { parsed: 0, reused: 0, errors: 0, bytesParsed: 0 };
  // The list of the files that the stamp of the template copies. Without the template in the scan, only the pins count
  const templateRoot = args.repos.find((repo) => repo.name === TEMPLATE_REPO)?.path;
  const keep = (templateRoot === undefined ? undefined : keepListOfRepo(templateRoot)) ?? [];
  if (templateRoot !== undefined && keep.length === 0) notes.line("catalog: the stamp of the template has no list KEEP, so the scan compares no files");
  let templateSnapshot: string | undefined;
  const pinning: { readonly path: string; readonly snapshot: string }[] = [];
  const unchecked: string[] = [];
  for (const repo of args.repos) {
    // An empty repository has no commit, so it has nothing to scan. It must not stop the scan of the others
    if (headOf(repo.path) === null) {
      printer.line(`::warning::${repo.name} has no commit, so the scan skips it`);
      continue;
    }
    const { snapshot, records, counts, conventions } = scanRepoInto(db, repo.name, repo.path, keep, scannedAt);
    if (conventions !== null) unchecked.push(`${repo.name}: ${conventions}`);
    if (repo.name === TEMPLATE_REPO) templateSnapshot = snapshot;
    else if (records.pins.length > 0) pinning.push({ path: repo.path, snapshot });
    totals.parsed += counts.parsed;
    totals.reused += counts.reused;
    totals.errors += counts.errors;
    totals.bytesParsed += counts.bytesParsed;
  }
  const firstUnchecked = unchecked[0] === undefined ? "" : ` (first: ${unchecked[0]})`;
  notes.line(`catalog: conventions check on ${args.repos.length} repositories, ${unchecked.length} with no result${firstUnchecked}`);
  // The content of each pin: the files of the template at each ref that a repository pins
  if (templateRoot !== undefined && templateSnapshot !== undefined) {
    const refs = (db.db.prepare("SELECT DISTINCT ref FROM current_template_pin").all() as { ref: string }[]).map((row) => row.ref);
    db.putTemplateVersions(templateSnapshot, templateVersionsOfRepo(templateRoot, refs, keep));
    stampChecks(db, templateRoot, pinning);
  }
  const ms = performance.now() - started;
  // The time of each part after the scan. The scan of a full cache takes about 18 s, but the step took 6 min (run 43824483658)
  const parts: string[] = [];
  const timed = <T>(part: string, f: () => T): T => {
    const start = performance.now();
    const value = f();
    parts.push(`${part} ${Math.round(performance.now() - start)} ms`);
    return value;
  };
  const summary = timed("summary", () => db.summary({ ...totals, ms }, (part, t) => parts.push(`summary ${part} ${Math.round(t)} ms`)));
  const unread = timed("unread", () => db.unread());
  // CI keeps only the file, so the log must be empty
  if (timed("checkpoint", () => checkpoint(db.db, "TRUNCATE").busy)) notes.line("catalog: a different connection had the file, so the file can lack the last commits");
  timed("close", () => db.close());
  notes.line(`catalog: after the scan: ${parts.join(", ")}`);
  if (args.markdown !== undefined) writeFileSync(args.markdown, factsMarkdown(summary));
  notes.line(`catalog: ${summary.repos} repositories, ${summary.files} files, ${summary.parsed} parsed, ${summary.reused} from the cache (${known} blobs known), ${summary.errors} errors, ${Math.round(ms)} ms`);
  return report(gateVerdict(summary, unread));
}

/**
 * This function removes from the catalog `--db` each repository that is not a public source repository of an owner
 * at this time. A repository that becomes private thus leaves the catalog, and the artifacts of the next run do not have it.
 */
async function prune(argv: readonly string[]): Promise<number> {
  const path = argv.includes("--db") ? argv[argv.indexOf("--db") + 1] : undefined;
  const owners = ownersOrExit(argv);
  if (typeof owners === "number") return owners;
  if (path === undefined) {
    notes.line(USAGE);
    return 2;
  }
  const repos = await listOwned(owners);
  if (repos === undefined) return 1;
  const names = repos.map((repo) => repo.name);
  if (names.length === 0) {
    notes.line(`prune: the list of the public repositories of ${owners.join(", ")} is empty, so nothing is removed`);
    return 1;
  }
  // The prune comes before the scan, so a restored database of another schema must not stop it
  const catalog = new Catalog(path, { rebuild: true });
  try {
    const removed = catalog.pruneRepos(names);
    if (checkpoint(catalog.db, "TRUNCATE").busy) notes.line("prune: a different connection had the file, so the file can lack the last commits");
    notes.line(`prune: ${names.length} public repositories, ${removed.length} removed from the catalog`);
    return 0;
  } finally {
    catalog.close();
  }
}

/** This function draws the sample of `SAMPLE_PLAN` from the catalog `--db`, and writes the sample file `--out`. */
async function sample(argv: readonly string[]): Promise<number> {
  const db = argv.includes("--db") ? argv[argv.indexOf("--db") + 1] : undefined;
  const out = argv.includes("--out") ? argv[argv.indexOf("--out") + 1] : undefined;
  if (db === undefined || out === undefined) {
    notes.line(USAGE);
    return 2;
  }
  const catalog = new Catalog(db);
  try {
    const population = await populationOf(queryOf(catalog.db));
    const file = sampleFile(population, SAMPLE_PLAN.seed, SAMPLE_PLAN.tasks, SAMPLE_PLAN.size);
    writeFileSync(out, `${JSON.stringify(file, null, 1)}
`);
    notes.line(`sample: ${file.size} of ${file.population} classes, seed ${file.seed}, ${file.tasks.map((task) => `${task.task} n=${task.n}`).join(", ")}`);
    return 0;
  } finally {
    catalog.close();
  }
}

/** This function compares the drafts `--a` and `--b` of the sample `--sample`, and writes the agreement file `--out`. */
function agreement(argv: readonly string[]): number {
  const arg = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const [samplePath, a, b, out] = [arg("--sample"), arg("--a"), arg("--b"), arg("--out")];
  if (samplePath === undefined || a === undefined || b === undefined || out === undefined) {
    notes.line(USAGE);
    return 2;
  }
  const draft = (path: string): DraftLabel[] =>
    readFileSync(path, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as DraftLabel);
  const file = agreementOf(JSON.parse(readFileSync(samplePath, "utf8")) as SampleFile, draft(a), draft(b));
  writeFileSync(out, `${JSON.stringify(file, null, 1)}\n`);
  const pct = (x: number): string => `${(100 * x).toFixed(1)}%`;
  notes.line(`agreement: other ${pct(file.other.a)} and ${pct(file.other.b)} (limit ${pct(file.other.limit)}, ${file.other.pass ? "pass" : "fail"})`);
  for (const task of file.tasks) {
    const k = task.kappa.kappa === undefined ? "none" : task.kappa.kappa.toFixed(3);
    notes.line(`agreement: ${task.task} n=${task.n} kappa ${k} [${task.interval.low.toFixed(3)}, ${task.interval.high.toFixed(3)}], ${task.disagree.length} disagree, audit ${task.audit.length}`);
  }
  notes.line(`agreement: the person labels ${file.person.length} items`);
  return file.other.pass ? 0 : 1;
}

/**
 * This function compares the answers `--answers` of the person with the audit of `--agreement`, and writes the verdict
 * file `--out`. Its exit code is 1 when a task fails.
 */
function verdict(argv: readonly string[]): number {
  const arg = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const [samplePath, a, agreementPath, answersPath, out] = [arg("--sample"), arg("--a"), arg("--agreement"), arg("--answers"), arg("--out")];
  if (samplePath === undefined || a === undefined || agreementPath === undefined || answersPath === undefined || out === undefined) {
    notes.line(USAGE);
    return 2;
  }
  const lines = <T>(path: string): T[] =>
    readFileSync(path, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as T);
  const sampleFile = JSON.parse(readFileSync(samplePath, "utf8")) as SampleFile;
  const agreementFile = JSON.parse(readFileSync(agreementPath, "utf8")) as AgreementFile;
  const file = verdictOf(sampleFile, lines<DraftLabel>(a), agreementFile, lines<PersonAnswer>(answersPath));
  writeFileSync(out, `${JSON.stringify(file, null, 1)}\n`);
  for (const task of file.tasks) {
    const state = task.pass ? "pass" : "fail";
    notes.line(`verdict: ${task.task} ${task.agree} of ${task.audited}, Wilson [${task.low.toFixed(3)}, ${task.high.toFixed(3)}], target ${task.target}, ${task.missing.length} missing: ${state}`);
  }
  notes.line(`verdict: ${file.sentence.right} of ${file.sentence.checked} sentences right, ${file.truth.length} labels of the truth`);
  return file.tasks.every((task) => task.pass) ? 0 : 1;
}

/**
 * This function writes the provisional reference of the sample `--sample` from the raters `--rater`, and the home
 * facts of the catalog `--db`. The answers `--person` settle an item before a fact. Each `--labeler` gets its precision
 * and its recall for each category. A labeler with the name of a rater gets a reference without its own votes.
 */
async function reference(argv: readonly string[]): Promise<number> {
  const arg = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const all = (name: string): string[] => argv.flatMap((value, i) => (argv[i - 1] === name ? [value] : []));
  const [samplePath, out, markdown, db] = [arg("--sample"), arg("--out"), arg("--markdown"), arg("--db")];
  const named = (spec: string): Rater | undefined => {
    const at = spec.indexOf("=");
    return at <= 0 ? undefined : raterOfText(spec.slice(0, at), readFileSync(spec.slice(at + 1), "utf8"));
  };
  const raters = all("--rater").map(named);
  const labelers = all("--labeler").map(named);
  const persons = all("--person").map(named);
  if (samplePath === undefined || out === undefined || raters.length < 3 || persons.length > 1 || [...raters, ...labelers, ...persons].includes(undefined)) {
    notes.line(USAGE);
    return 2;
  }
  const sample = JSON.parse(readFileSync(samplePath, "utf8")) as SampleFile;
  let facts: Awaited<ReturnType<typeof homeFacts>> = [];
  if (db !== undefined) {
    const catalog = readOnlyCatalog(db);
    try {
      facts = await homeFacts(queryOf(catalog), sample.items);
    } finally {
      catalog.close();
    }
  }
  const known = raters.filter((r) => r !== undefined);
  const file = referenceOf(sample, known, facts, persons[0]);
  // A rater does not vote on its own figure
  const precisions = labelers
    .filter((r) => r !== undefined)
    .map((labeler) => (known.some((r) => r.by === labeler.by) ? precisionOfRater(sample, known, labeler.by, facts, persons[0]) : precisionOf(file, labeler)));
  writeFileSync(out, `${JSON.stringify({ reference: file, facts, precisions }, null, 1)}
`);
  if (markdown !== undefined) writeFileSync(markdown, referenceMarkdown(file, precisions));
  for (const t of file.tasks) notes.line(`reference: ${t.task} ${t.items} items, ${t.person} by a person, ${t.fact} by a fact (${t.factAgree} of ${t.factChecked} confirmed by the raters), ${t.raters} by the raters, ${t.unknown} unknown`);
  for (const p of precisions) {
    for (const t of p.tasks) {
      const value = t.precision === null ? "not known" : t.precision.toFixed(3);
      notes.line(`precision: ${p.by} ${t.task} ${value} [${t.low.toFixed(3)}, ${t.high.toFixed(3)}] ${p.note}, ${t.hits} hits, ${t.misses} misses, ${t.unknown} unknown`);
    }
  }
  return 0;
}

/**
 * This function reads the lines of `--labels`. The field `--given` has the label of a labeler, and the field `--truth`
 * has the label that is right. It writes the precision and the recall of each category as Markdown.
 */
function categories(argv: readonly string[]): number {
  const arg = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const [path, given, truth, markdown] = [arg("--labels"), arg("--given"), arg("--truth"), arg("--markdown")];
  if (path === undefined || given === undefined || truth === undefined) {
    notes.line(USAGE);
    return 2;
  }
  const rows = readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  const pairs = rows.flatMap((row) => (typeof row[given] === "string" && typeof row[truth] === "string" ? [{ given: row[given], truth: row[truth] }] : []));
  // A file with no pair is not a precision of 0: the name of a field is wrong
  if (pairs.length === 0) {
    notes.line(`categories: no line of ${path} has the fields ${given} and ${truth}`);
    return 1;
  }
  const text = `${categoryTable(truth, categoriesOf(pairs)).join("\n")}\n`;
  if (markdown === undefined) printer.line(text);
  else writeFileSync(markdown, text);
  notes.line(`categories: ${pairs.length} items, ${rows.length - pairs.length} lines with no pair`);
  return 0;
}

/**
 * This function adds the point of the catalog `--db` to the trend `--previous`, and writes the trend `--out`. With
 * `--owner` or `--owners`, each point keeps only the rows of the public repositories of the owners.
 */
async function trend(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const db = option("--db");
  const out = option("--out");
  const previous = option("--previous");
  const owners = ownersOption(argv);
  if (db === undefined || out === undefined || (owners !== undefined && "error" in owners)) {
    notes.line(owners !== undefined && "error" in owners ? owners.error : USAGE);
    return 2;
  }
  const repos = owners === undefined ? undefined : await listOwned(owners.owners);
  if (owners !== undefined && repos === undefined) return 1;
  const keep = repos?.map((repo) => repo.name);
  const catalog = new Catalog(db);
  try {
    const point = await trendPoint(queryOf(catalog.db), new Date().toISOString(), FACTS_VERSION);
    const added = addPoint(previous === undefined ? undefined : JSON.parse(readFileSync(previous, "utf8")), point);
    const file = keep === undefined ? added : filterTrend(added, keep);
    if (keep !== undefined) notes.line(`trend: ${file.points.filter((each) => each.filtered === true).length} points have filtered rows`);
    writeFileSync(out, `${JSON.stringify(file)}
`);
    notes.line(`trend: ${file.points.length} points, ${point.repos.length} repositories in the new point`);
    return 0;
  } finally {
    catalog.close();
  }
}


async function queries(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const db = option("--db");
  const out = option("--out");
  if (db === undefined || out === undefined) {
    notes.line(USAGE);
    return 2;
  }
  const catalog = new Catalog(db);
  try {
    const set = await querySet(queryOf(catalog.db), new Date().toISOString(), FACTS_VERSION);
    writeFileSync(out, `${JSON.stringify(set)}\n`);
    notes.line(`queries: ${set.exact.length} exact classes, ${set.complex.length} complex functions, ${set.markers.length} marker counts`);
    return 0;
  } finally {
    catalog.close();
  }
}
/**
 * This function writes the drift from the template of the catalog `--db` as JSON and as Markdown. The report has the use
 * of the gates of the atlas too. With `--gate`, it fails when the p90 of the pin age is over the limit.
 */
async function drift(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const db = option("--db");
  if (db === undefined) {
    notes.line(USAGE);
    return 2;
  }
  const catalog = readOnlyCatalog(db);
  try {
    const q = queryOf(catalog);
    const [freshness, stamp, lag, all, gates] = [await pinFreshness(q), await stampFreshness(q), await pinLag(q), await templateDrift(q), await gateUse(q)];
    const age = await pinAge(q, { at: new Date().toISOString() });
    const out = option("--out");
    const markdown = option("--markdown");
    if (out !== undefined) writeFileSync(out, `${JSON.stringify({ age, pins: freshness, stamp, lag, drift: all, gates })}\n`);
    if (markdown !== undefined) writeFileSync(markdown, `${driftMarkdown(freshness, stamp, lag, age)}\n${gatesMarkdown(gates)}`);
    const line = (current: number, behind: number): string => `${current} of ${current + behind}`;
    const median = lag.median === null ? "not known" : `${lag.median.behind} commits, ${lag.median.days} days`;
    const days = (value: number | null): string => (value === null ? "not known" : `${value} days`);
    notes.line(`drift: pin age p50 ${days(age.p50)}, p90 ${days(age.p90)} (${age.pass ? "pass" : "fail"}), pins ${line(freshness.current.length, freshness.behind.length)} current, copies ${line(stamp.current.length, stamp.behind.length)} current, median pin lag ${median}`);
    if (!argv.includes("--gate") || age.pass) return 0;
    notes.line(`::error::The p90 of the pin age is ${days(age.p90)}, over the limit of ${age.limit} days. Over the line: ${age.over.map((r) => `${r.repo} (${r.days} days)`).join(", ") || "none"}.`);
    return 1;
  } finally {
    catalog.close();
  }
}

/** This function writes the planned pairs of the roadmaps of the catalog `--db` as JSON `--out` and Markdown `--markdown`. */
async function planned(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const db = option("--db");
  const min = Number(option("--min") ?? "0.25");
  if (db === undefined || !Number.isFinite(min)) {
    notes.line(USAGE);
    return 2;
  }
  const catalog = readOnlyCatalog(db);
  try {
    const pairs = await plannedDuplication(queryOf(catalog), { minScore: min });
    const out = option("--out");
    const markdown = option("--markdown");
    if (out !== undefined) writeFileSync(out, `${JSON.stringify({ pairs })}\n`);
    if (markdown !== undefined) writeFileSync(markdown, plannedMarkdown(pairs));
    notes.line(`planned: ${pairs.length} pairs, ${pairs.filter((p) => p.kind === "both open").length} of two open plans`);
    return 0;
  } finally {
    catalog.close();
  }
}

/**
 * This function compares the head of each public repository of the owners with the catalog `--db`. It writes the
 * repositories with a new head to `--changed`. With `--gate`, it fails when a head waits 6 hours or more.
 */
async function fresh(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const owners = ownersOrExit(argv);
  if (typeof owners === "number") return owners;
  const db = option("--db");
  if (db === undefined) {
    notes.line(USAGE);
    return 2;
  }
  const repos = await listOwned(owners);
  if (repos === undefined) return 1;
  const ownerOf = ownerMap(repos);
  const heads = remoteHeads(repos);
  const now = new Date().toISOString();
  const catalog = existsSync(db) ? readOnlyCatalog(db) : undefined;
  try {
    const q = catalog === undefined ? undefined : queryOf(catalog);
    const indexed = q === undefined ? new Map() : await indexedHeads(q);
    // The commit time of a head comes from the API only for the heads that the index does not have
    const timeOf = async (repo: string, sha: string): Promise<string | null> => {
      try {
        const owner = ownerOf.get(repo);
        if (owner === undefined) return null;
        return (await gh(["api", `repos/${owner}/${repo}/commits/${sha}`, "--jq", ".commit.committer.date"])).trim() || null;
      } catch {
        return null;
      }
    };
    const report: FreshReport = {
      at: now,
      repos: repos.length,
      unread: heads.filter((h) => h.head === null).map((h) => h.repo),
      changed: changedRepos(heads, indexed),
      stale: await staleRepos(heads, indexed, now, timeOf),
      delay: q === undefined ? { days: DELAY_DAYS, commits: 0, median: null, p95: null } : await delayStats(q, now),
    };
    const changedFile = option("--changed");
    if (changedFile !== undefined) writeFileSync(changedFile, report.changed.map((name) => `${name}
`).join(""));
    const out = option("--out");
    if (out !== undefined) writeFileSync(out, `${JSON.stringify(report, null, 2)}
`);
    const markdown = freshMarkdown(report);
    const markdownFile = option("--markdown");
    if (markdownFile !== undefined) writeFileSync(markdownFile, markdown);
    const failing = report.stale.filter((s) => s.fails);
    notes.line(`fresh: ${report.repos} repositories, ${report.changed.length} changed, ${failing.length} wait ${FRESHNESS_HOURS} hours or more, ${report.unread.length} not read`);
    if (!argv.includes("--gate")) return 0;
    for (const s of failing) printer.line(`::error::${s.repo} has the head ${s.head.slice(0, 7)} that the index does not have, for ${s.hours === null ? "a time that is not known" : `${Math.round(s.hours)} hours`}.`);
    for (const name of report.unread) printer.line(`::warning::git ls-remote could not read ${name}.`);
    return failing.length > 0 ? 1 : 0;
  } finally {
    catalog?.close();
  }
}

/** This function writes the index of the dimensions of the catalog `--db` as JSON `--out`, and their distributions as Markdown `--markdown`. */
async function dimensions(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const db = option("--db");
  if (db === undefined) {
    notes.line(USAGE);
    return 2;
  }
  const catalog = readOnlyCatalog(db);
  try {
    const index = await codeIndex(queryOf(catalog));
    const summaries = dimensionSummaries(index);
    const out = option("--out");
    const markdown = option("--markdown");
    if (out !== undefined) writeFileSync(out, `${JSON.stringify({ ...index, summaries })}\n`);
    if (markdown !== undefined) writeFileSync(markdown, dimensionsMarkdown(summaries));
    const site = option("--catalog");
    if (site !== undefined) writeFileSync(site, `${JSON.stringify(dimensionCatalog(summaries))}\n`);
    notes.line(`dimensions: ${index.functions.length} functions, ${index.modules.length} modules, ${summaries.filter((s) => s.counts).length} of ${summaries.length} dimensions checked`);
    return 0;
  } finally {
    catalog.close();
  }
}

/** This function gives the rows of a JSON Lines file, or no rows when the file does not exist. */
function jsonLines<T>(path: string | undefined): T[] {
  if (path === undefined || !existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as T);
}

/**
 * This function writes the formula classes of the catalog `--db` as JSON `--out` and Markdown `--markdown`. The recall
 * comes from the owner finds `--finds`, and the precision from the owner verdicts `--verdicts`. The file `--leads` gets
 * the next leads for the owners.
 */
async function formulas(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const db = option("--db");
  const finds = option("--finds");
  const top = Number(option("--top") ?? "30");
  if (db === undefined || finds === undefined || !Number.isInteger(top)) {
    notes.line(USAGE);
    return 2;
  }
  const catalog = readOnlyCatalog(db);
  try {
    const verdicts = jsonLines<FormulaVerdict>(option("--verdicts"));
    const report = await formulaReport(queryOf(catalog), jsonLines<OwnerFind>(finds), verdicts);
    const out = option("--out");
    const markdown = option("--markdown");
    if (out !== undefined) writeFileSync(out, `${JSON.stringify(report)}\n`);
    if (markdown !== undefined) writeFileSync(markdown, formulasMarkdown(report, top));
    const leads = option("--leads");
    if (leads !== undefined) writeFileSync(leads, formulaLeadsMarkdown(formulaLeads(report.version, report.classes, verdicts, top)));
    const recall = report.recall.map((r) => `${r.recalled} of ${r.total} at ${r.floor}`).join(", ");
    notes.line(`formulas: ${report.classes.length} classes, recall ${recall}, copy ${report.precision.copy.decision}, home ${report.precision.home.decision}`);
    return 0;
  } finally {
    catalog.close();
  }
}

/** This function plans the next judgments of Layer 2 under the budget `--budget`. It starts no model. */
async function fanOut(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const [db, prompt, model] = [option("--db"), option("--prompt"), option("--model")];
  const budget = Number(option("--budget") ?? Number.NaN);
  if (db === undefined || prompt === undefined || model === undefined || !Number.isInteger(budget) || budget < 0) {
    notes.line(USAGE);
    return 2;
  }
  const catalog = readOnlyCatalog(db);
  try {
    const judged = (option("--judged") ?? "").split(",").filter((file) => file !== "");
    const plan = await fanOutPlan(queryOf(catalog), judged.flatMap((file) => jsonLines<PaidJudgment>(file)), { prompt, model, budget });
    const [out, markdown] = [option("--out"), option("--markdown")];
    if (out !== undefined) writeFileSync(out, `${JSON.stringify(plan)}\n`);
    if (markdown !== undefined) writeFileSync(markdown, fanOutMarkdown(plan));
    notes.line(`fan-out: ${plan.paid} of ${plan.subjects} functions paid, ${plan.batches.length} batches of about ${plan.tokens} tokens, ${plan.openTokens} tokens for all`);
    return 0;
  } finally {
    catalog.close();
  }
}

/** This function writes the conventions breaks of the catalog `--db` as JSON `--out` and Markdown `--markdown`. */
async function breaks(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const db = option("--db");
  if (db === undefined) {
    notes.line(USAGE);
    return 2;
  }
  const catalog = readOnlyCatalog(db);
  try {
    const result = await conventionsBreaks(queryOf(catalog));
    const out = option("--out");
    const markdown = option("--markdown");
    if (out !== undefined) writeFileSync(out, `${JSON.stringify(result)}\n`);
    if (markdown !== undefined) writeFileSync(markdown, conventionsMarkdown(result));
    const total = result.broken.reduce((sum, r) => sum + r.breaks, 0);
    notes.line(`breaks: ${result.clean.length} of ${result.checked} repositories clean, ${total} breaks of ${result.rules.length} rules`);
    return 0;
  } finally {
    catalog.close();
  }
}

/**
 * This function reads the coverage artifacts of each current snapshot of the catalog `--db` into the catalog. The
 * artifacts of a repository come from its owner. A repository whose artifacts do not download gets a warning, not a failure.
 * With `--gate`, it reads no artifact: it gives the answer of the gate from the catalog.
 */
async function coverage(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const db = option("--db");
  if (argv.includes("--gate") && db !== undefined) return await coverageGateCommand(db);
  const owners = ownersOrExit(argv);
  if (typeof owners === "number") return owners;
  const dir = option("--dir");
  if (db === undefined || dir === undefined) {
    notes.line(USAGE);
    return 2;
  }
  const repos = await listOwned(owners);
  if (repos === undefined) return 1;
  const catalog = new Catalog(db);
  try {
    const source = ghArtifacts(ownerMap(repos));
    const snapshots = catalog.db.prepare('SELECT id, repo, "commit" AS "commit" FROM current_snapshot ORDER BY repo').all() as { id: string; repo: string; commit: string | null }[];
    const pathsOf = catalog.db.prepare("SELECT path FROM file WHERE snapshot = ?");
    for (const s of snapshots) {
      try {
        const paths = new Set((pathsOf.all(s.id) as { path: string }[]).map((row) => row.path));
        const run = await coverageOfRepo(source, s.repo, s.commit, paths, join(dir, s.repo));
        if (run !== undefined) catalog.putCoverage(s.id, run);
        catalog.putCoverageMiss(s.id, undefined);
      } catch (error) {
        catalog.putCoverageMiss(s.id, String(error).split("\n")[0] ?? "");
        printer.line(`::warning::The coverage of ${s.repo} did not read: ${String(error).split("\n")[0]}`);
      }
    }
    const result = await coverageReport(queryOf(catalog.db));
    const gaps = await coverageGaps(queryOf(catalog.db));
    const out = option("--out");
    const markdown = option("--markdown");
    if (out !== undefined) writeFileSync(out, `${JSON.stringify({ ...result, gaps })}\n`);
    if (markdown !== undefined) writeFileSync(markdown, `${coverageMarkdown(result)}\n${coverageGapsMarkdown(gaps)}`);
    notes.line(`coverage: ${result.covered.length} of ${result.repos} repositories have a coverage artifact, ${gaps.length} have no function report`);
    return 0;
  } finally {
    catalog.close();
  }
}

/**
 * This function counts the public API of each home package by kind, from the API reports on GitHub. A read that
 * failed gets a warning, and the report names it. The command fails when no wrap or no API report reads.
 */
async function apiKindsCommand(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  let result: ApiKindsReport;
  try {
    result = await apiKinds(ghFiles(), new Date().toISOString());
  } catch (error) {
    printer.line(`::error::${String(error instanceof Error ? error.message : error).split("\n")[0]}`);
    return 1;
  }
  for (const row of result.noRead) printer.line(`::warning::${row.repo}${row.path === null ? "" : ` ${row.path}`} did not read: ${row.reason}`);
  const out = option("--out");
  const markdown = option("--markdown");
  if (out !== undefined) writeFileSync(out, `${JSON.stringify(result)}\n`);
  if (markdown !== undefined) writeFileSync(markdown, apiKindsMarkdown(result));
  const functions = result.totals.function;
  notes.line(`api-kinds: ${result.packages.length} of ${result.homes} home packages, ${functions?.names ?? 0} functions, ${functions?.reached ?? 0} with a procedure, ${result.noRead.length} not read`);
  return result.packages.length === 0 ? 1 : 0;
}

/**
 * This function counts the outside services and the programs of the checkouts. A file that did not read gets a warning,
 * and the report names it. The command fails with no report when it has no checkout of the procedures.
 */
function outsideUseCommand(argv: readonly string[]): number {
  const args = parseBuildArgs(argv, subfolders, "outside-use.json");
  if ("error" in args) {
    notes.line(args.error);
    return 2;
  }
  let result: OutsideReport;
  try {
    result = outsideUse(args.repos, new Date().toISOString());
  } catch (error) {
    printer.line(`::error::${String(error instanceof Error ? error.message : error).split("\n")[0]}`);
    return 1;
  }
  for (const row of result.noRead) printer.line(`::warning::${row.repo} ${row.path} did not read: ${row.reason}`);
  writeFileSync(args.out, `${JSON.stringify(result)}\n`);
  if (args.markdown !== undefined) writeFileSync(args.markdown, outsideMarkdown(result));
  const { services, programs } = result;
  notes.line(`outside-use: ${services.count} services, ${services.reached} with a procedure, ${programs.count} programs, ${programs.reached} with a procedure, ${result.noRead.length} not read`);
  return 0;
}

/** This function checks the ratchet of a change. A no read is not a pass, also with `--warn`. */
async function ratchetCommand(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  if (argv.includes("--base") && option("--base") === undefined) {
    notes.line(USAGE);
    return 2;
  }
  let result: RatchetReport;
  try {
    result = await ratchet({ root: option("--root") ?? ".", base: option("--base"), head: option("--head"), coverage: option("--coverage") });
  } catch (error) {
    printer.line(`::error::${String(error instanceof Error ? error.message : error).split("\n")[0]}`);
    return 2;
  }
  const warn = argv.includes("--warn") && result.verdict === "fail";
  for (const line of ratchetAnnotations(result)) printer.line(warn ? line.replace(/^::error/, "::warning") : line);
  const out = option("--out");
  const markdown = option("--markdown");
  if (out !== undefined) writeFileSync(out, `${JSON.stringify(result)}\n`);
  if (markdown !== undefined) writeFileSync(markdown, ratchetMarkdown(result));
  notes.line(`ratchet: ${result.verdict}, ${result.functions} functions in ${result.files} changed files since ${result.base.slice(0, 10)}, ${result.added.length} new over a limit`);
  if (result.verdict === "no-read") return 2;
  return result.verdict === "fail" && !warn ? 1 : 0;
}

/**
 * This function reads the open pull requests of each owner into the catalog `--db`. A repository with a failed read gets
 * its cause in place of the rows, and the log has a warning. The exit code is 1 only when no repository reads.
 */
async function pulls(argv: readonly string[]): Promise<number> {
  const db = argv.includes("--db") ? argv[argv.indexOf("--db") + 1] : undefined;
  const owners = ownersOrExit(argv);
  if (typeof owners === "number") return owners;
  if (db === undefined) {
    notes.line(USAGE);
    return 2;
  }
  const at = new Date().toISOString();
  const read = await pullsOfOwners(owners);
  for (const [owner, cause] of read.failed) printer.line(`::warning::The pull requests of ${owner} did not read: ${cause}`);
  const catalog = new Catalog(db);
  try {
    const snapshots = catalog.db.prepare("SELECT s.id AS id, s.repo AS repo, r.owner AS owner FROM current_snapshot s JOIN repo r ON r.name = s.repo ORDER BY s.repo").all() as { id: string; repo: string; owner: string | null }[];
    let open = 0;
    let repos = 0;
    for (const s of snapshots) {
      const list = read.pulls.get(s.repo) ?? read.failed.get(s.owner ?? "") ?? "No owner has this repository in its list of public repositories.";
      catalog.putPulls(s.id, at, list);
      if (typeof list === "string") printer.line(`::warning::The pull requests of ${s.repo} did not read: ${list}`);
      else {
        repos++;
        open += list.length;
      }
    }
    notes.line(`pulls: ${open} open pull requests in ${repos} of ${snapshots.length} repositories`);
    return snapshots.length > 0 && repos === 0 ? 1 : 0;
  } finally {
    catalog.close();
  }
}

/** This function writes the count and the bytes of the repositories of the owners. */
async function size(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const owners = ownersOrExit(argv);
  if (typeof owners === "number") return owners;
  let result: CorpusSize;
  try {
    result = await readCorpusSize(owners, new Date().toISOString());
  } catch (error) {
    printer.line(`::error::${String(error instanceof Error ? error.message : error).split("\n")[0]}`);
    return 1;
  }
  const out = option("--out");
  const markdown = option("--markdown");
  if (out !== undefined) writeFileSync(out, `${JSON.stringify(result)}\n`);
  if (markdown !== undefined) writeFileSync(markdown, corpusSizeMarkdown(result));
  notes.line(`size: ${result.publicActive.repos} public repositories in use, ${result.publicActive.bytes} bytes, ${result.privateActive === null ? "no read of private repositories" : `${result.privateActive.repos} private`}`);
  return 0;
}

/** This function writes the tenet checks of the catalog `--db` as JSON `--out` and as Markdown `--markdown`. */
async function tenets(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const db = option("--db");
  if (db === undefined) {
    notes.line(USAGE);
    return 2;
  }
  const catalog = readOnlyCatalog(db);
  try {
    const result = await tenetExport(queryOf(catalog));
    const out = option("--out");
    const markdown = option("--markdown");
    if (out !== undefined) writeFileSync(out, `${JSON.stringify(result)}\n`);
    if (markdown !== undefined) writeFileSync(markdown, tenetsMarkdown(result));
    notes.line(`tenets: ${result.checks.map((check) => `${check.id} ${check.total.numerator}/${check.total.denominator}, ${check.unread.length} not read`).join("; ")}`);
    return 0;
  } finally {
    catalog.close();
  }
}

/**
 * This function writes the trend of the last deploy to `--out`. It reads the Pages site of each owner, the current
 * owner first, then the Pages artifact of the last deploy of `--workflow`. The exit code is `FIRST_DEPLOY_EXIT` when
 * the repository has no deploy, and 1 on each other miss.
 */
async function previousTrendCommand(argv: readonly string[]): Promise<number> {
  const option = (name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const owners = ownersOrExit(argv);
  if (typeof owners === "number") return owners;
  const repo = option("--repo");
  const out = option("--out");
  const workflow = option("--workflow") ?? "pages.yml";
  if (repo === undefined || out === undefined || !isSafeName(repo)) {
    notes.line(USAGE);
    return 2;
  }
  // In CI the current owner and the repository come from GitHub. Each other run takes the first owner of the list
  const fromEnv = process.env["GITHUB_REPOSITORY_OWNER"];
  const current = fromEnv !== undefined && isSafeName(fromEnv) ? fromEnv : (owners[0] ?? "");
  const repository = process.env["GITHUB_REPOSITORY"] ?? `${current}/${repo}`;
  const dir = mkdtempSync(join(tmpdir(), "atlas-trend-"));
  try {
    const result = await previousTrend({ owners, current, repo, repository, workflow, dir }, DEFAULT_IO);
    if (result.kind === "found") {
      writeFileSync(out, result.text);
      notes.line(`previous-trend: the trend comes from ${result.source}`);
      return 0;
    }
    if (result.kind === "first") {
      notes.line(`previous-trend: ${repository} has no successful run of ${workflow} on main, and no site has a trend: ${result.tried.join(", ")}`);
      return FIRST_DEPLOY_EXIT;
    }
    printer.line(`::error::${result.error}`);
    return 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** This function prints the annotations of the gates, and gives the exit code. */
function report(verdict: GateVerdict): number {
  for (const line of verdict.lines) printer.line(line);
  return verdict.exit;
}

if (import.meta.main) {
  void Promise.resolve(main(process.argv.slice(2))).then((code) => {
    process.exitCode = code;
  });
}
