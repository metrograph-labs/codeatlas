/**
 * The outside services that the code calls and the programs that it starts, with the share that a procedure reaches.
 *
 * The source is the checkout of each repository, so the read makes no call. It reads the sources that are not tests.
 *
 * - A **service** is a host of an `https:` address in a file that makes HTTP calls. The address starts a string, so a link
 *   in a message does not count. `SERVICES` joins the hosts of one service, and `PAGE_HOSTS` has the hosts of links.
 * - A **program** is the first argument of a call that starts a process, as a string or as a constant of the file.
 *   A call with a program in a variable is in `unnamed`, because the read cannot tell its name.
 *
 * A procedure reaches a service when a source of a `@procedures` package names a host of it. It reaches a program when such
 * a package starts processes and names the program: as an argument, a constant, a default value or a field.
 */
import { SpanStatusCode, metrics, trace } from "@opentelemetry/api";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { WRAPS_REPO } from "./api-kinds.ts";
import { treeOf, type TreeEntry } from "./blobs.ts";
import { ATLAS_SCOPE } from "./gh.ts";
import { outsideOfSource, type FileUse } from "./outside-source.ts";
import { LOGINS } from "./owners.ts";
import { hasGeneratedHeader, isSource, MAX_BYTES, TEST } from "./scan.ts";

/** The metric of the duration of one read, in seconds, by its outcome. */
export const OUTSIDE_DURATION_METRIC: string = "codeatlas.outside_use.duration";

/** The name of the repository of the procedures, with no owner. */
const PROCEDURES_HOME = WRAPS_REPO.split("/")[1];

/** The hosts of each service with more than one host. A host in no entry is a service with the name of the host. */
export const SERVICES: Readonly<Record<string, readonly string[]>> = {
  "GitHub API": ["api.github.com", "raw.githubusercontent.com", "uploads.github.com"],
  "npm registry": ["registry.npmjs.org", "api.npmjs.org"],
  OpenStreetMap: ["nominatim.openstreetmap.org", "overpass-api.de", "tile.openstreetmap.org"],
  jsDelivr: ["cdn.jsdelivr.net", "data.jsdelivr.com"],
  "deps.dev": ["deps.dev", "api.deps.dev"],
  Zenodo: ["zenodo.org", "sandbox.zenodo.org"],
  "Internet Archive": ["archive.org", "web.archive.org"],
  "Common Crawl": ["data.commoncrawl.org", "index.commoncrawl.org"],
  FEMA: ["www.fema.gov", "apps.fema.gov"],
  "National Weather Service": ["api.weather.gov", "www.weather.gov"],
};

/** The end of the hosts of a service that has a host for each account or product. */
export const SERVICE_SUFFIXES: Readonly<Record<string, string>> = { "Amazon Web Services": ".amazonaws.com", "Google APIs": ".googleapis.com" };

/** The hosts that the code only writes in a page, a document or a name of a schema. No code calls them. */
export const PAGE_HOSTS: ReadonlySet<string> = new Set(["github.com", "www.npmjs.com", "npmjs.com", "www.w3.org", "schema.org", "json-schema.org", "json.schemastore.org", "opentelemetry.io", "developer.mozilla.org", "creativecommons.org", "spdx.org", "opensource.org", "html.spec.whatwg.org", "learn.microsoft.com", "crawlee.dev"]);

/** This function tells if a host has only pages: a host of links, a host of documents or a site of the owners. */
export function isPageHost(host: string): boolean {
  return PAGE_HOSTS.has(host) || host.startsWith("docs.") || LOGINS.some((login) => host === `${login}.github.io`);
}

/** One repository to read: its name on GitHub with no owner, and its checkout. */
export interface OutsideRepo {
  readonly name: string;
  readonly path: string;
}

/** One service or one program, with its users. */
export interface OutsideRow {
  readonly name: string;
  /** The hosts of a service. A program has none. */
  readonly hosts?: readonly string[];
  readonly repos: readonly string[];
  readonly files: number;
  /** The `@procedures` packages that reach it. */
  readonly procedures: readonly string[];
}

/** The count of one kind, with the count that a procedure reaches. */
export interface OutsideCount {
  readonly count: number;
  readonly reached: number;
}

/** One file that did not parse or read. */
export interface UnreadFile {
  readonly repo: string;
  readonly path: string;
  readonly reason: string;
}

/** The result of the read. */
export interface OutsideReport {
  readonly measuredAt: string;
  readonly repos: number;
  /** The files that the read parsed. */
  readonly files: number;
  readonly services: OutsideCount & { readonly rows: readonly OutsideRow[] };
  readonly programs: OutsideCount & { readonly rows: readonly OutsideRow[]; /** The calls with a program in a variable. */ readonly unnamed: number };
  /** The files that did not parse or read. The uses of such a file are in no count. */
  readonly noRead: readonly UnreadFile[];
}

/** This function gives the service of a host. A host in no table is a service with the name of the host. */
export function serviceOf(host: string): string {
  return Object.entries(SERVICES).find(([, hosts]) => hosts.includes(host))?.[0] ?? Object.entries(SERVICE_SUFFIXES).find(([, end]) => host.endsWith(end))?.[0] ?? host;
}

/**
 * This function gives the name of the package that holds a file of the procedures. It gives undefined outside `@procedures`
 * and for a private package, for example the site of the documents, because no other code can call it.
 */
function procedurePackages(root: string, paths: readonly string[]): (file: string) => string | undefined {
  const names = new Map<string, string>();
  for (const path of paths) {
    const folder = /^(packages\/[^/]+)\/package\.json$/.exec(path)?.[1];
    if (folder === undefined) continue;
    const { name, private: hidden } = JSON.parse(readFileSync(join(root, path), "utf8")) as { readonly name?: string; readonly private?: boolean };
    if (name?.startsWith("@procedures/") === true && hidden !== true) names.set(folder, name);
  }
  return (file) => names.get(file.split("/").slice(0, 2).join("/"));
}

/** The uses of the names of one kind, and the packages that reach each name. */
class Tally {
  readonly #uses = new Map<string, { readonly repos: Set<string>; readonly hosts: Set<string>; files: number }>();
  readonly #reached = new Map<string, Set<string>>();

  /** This method adds one file of a repository to the uses of a name. */
  use(name: string, repo: string, hosts: readonly string[] = []): void {
    const row = this.#uses.get(name) ?? { repos: new Set<string>(), hosts: new Set<string>(), files: 0 };
    row.repos.add(repo);
    row.files++;
    for (const host of hosts) row.hosts.add(host);
    this.#uses.set(name, row);
  }

  /** This method tells that a package reaches a name. */
  reach(name: string, by: string): void {
    this.#reached.set(name, (this.#reached.get(name) ?? new Set<string>()).add(by));
  }

  /** This method gives the count and the rows, with the name of the most repositories first. */
  result(): OutsideCount & { readonly rows: readonly OutsideRow[] } {
    const rows = [...this.#uses]
      .map(([name, row]): OutsideRow => ({ name, ...(row.hosts.size > 0 ? { hosts: [...row.hosts].sort() } : {}), repos: [...row.repos].sort(), files: row.files, procedures: [...(this.#reached.get(name) ?? [])].sort() }))
      .sort((a, b) => b.repos.length - a.repos.length || b.files - a.files || (a.name < b.name ? -1 : 1));
    return { count: rows.length, reached: rows.filter((row) => row.procedures.length > 0).length, rows };
  }
}

/** One source file that parsed, with its outside use. */
interface ReadFile {
  readonly path: string;
  readonly use: FileUse;
}

/** This function reads one source file. It gives null for generated code, and the reason when the file does not read. */
function readFile(root: string, path: string): ReadFile | { readonly reason: string } | null {
  try {
    const text = readFileSync(join(root, path), "utf8");
    return hasGeneratedHeader(text) ? null : { path, use: outsideOfSource(path, text) };
  } catch (error) {
    return { reason: String(error instanceof Error ? error.message : error).split("\n")[0] ?? "" };
  }
}

/** This function gives the hosts of each service that a file calls. A file that makes no call has none. */
function servicesOf(use: FileUse): Map<string, string[]> {
  return use.http ? Map.groupBy(use.hosts.filter((host) => !isPageHost(host)), serviceOf) : new Map();
}

/** This function adds what the packages of the procedures reach. A package reaches a program only when it starts processes. */
function addReach(files: readonly ReadFile[], packageOfFile: (file: string) => string | undefined, services: Tally, programs: Tally): void {
  const owned = files.flatMap(({ path, use }) => {
    const owner = packageOfFile(path);
    return owner === undefined ? [] : [{ owner, use }];
  });
  const starts = new Set(owned.filter(({ use }) => use.process).map(({ owner }) => owner));
  for (const { owner, use } of owned) {
    for (const host of use.hosts) services.reach(serviceOf(host), owner);
    if (starts.has(owner)) for (const program of [...use.programs, ...use.named]) programs.reach(program, owner);
  }
}

/** This function reads the sources of one repository that are not tests. It adds each file that did not read to `noRead`. */
function readFiles(repo: OutsideRepo, tree: readonly TreeEntry[], noRead: UnreadFile[]): ReadFile[] {
  const files: ReadFile[] = [];
  for (const { path } of tree.filter((entry) => isSource(entry.path) && !TEST.test(entry.path) && entry.bytes <= MAX_BYTES)) {
    const file = readFile(repo.path, path);
    if (file !== null && "reason" in file) noRead.push({ repo: repo.name, path, reason: file.reason });
    else if (file !== null) files.push(file);
  }
  return files;
}

function readOutside(repos: readonly OutsideRepo[], measuredAt: string): OutsideReport {
  const noRead: UnreadFile[] = [];
  const services = new Tally();
  const programs = new Tally();
  let parsed = 0;
  let unnamed = 0;
  for (const repo of repos) {
    const tree = treeOf(repo.path);
    const files = readFiles(repo, tree, noRead);
    parsed += files.length;
    for (const { use } of files) {
      unnamed += use.unnamed;
      for (const [service, hosts] of servicesOf(use)) services.use(service, repo.name, hosts);
      for (const program of use.programs) programs.use(program, repo.name);
    }
    if (repo.name === PROCEDURES_HOME) addReach(files, procedurePackages(repo.path, tree.map((entry) => entry.path)), services, programs);
  }
  return { measuredAt, repos: repos.length, files: parsed, services: services.result(), programs: { ...programs.result(), unnamed }, noRead };
}

/**
 * This function reads the outside services and the programs of each checkout, with the share that a procedure reaches.
 * It has one span, and its duration is a metric. It throws when the checkout of the procedures is not in `repos`,
 * and when no file reads, because a share of nothing is no share.
 */
export function outsideUse(repos: readonly OutsideRepo[], measuredAt: string): OutsideReport {
  const started = performance.now();
  return trace.getTracer(ATLAS_SCOPE).startActiveSpan("codeatlas.outside-use", (span) => {
    let outcome = "failed";
    try {
      if (!repos.some((repo) => repo.name === PROCEDURES_HOME)) throw new Error(`The checkout of ${WRAPS_REPO} is not in the list, so no share is true.`);
      const report = readOutside(repos, measuredAt);
      if (report.files === 0) throw new Error("No source file read.");
      outcome = report.noRead.length === 0 ? "read" : "partial";
      span.setAttributes({
        "codeatlas.outside_use.files": report.files,
        "codeatlas.outside_use.services": report.services.count,
        "codeatlas.outside_use.programs": report.programs.count,
        "codeatlas.outside_use.no_read": report.noRead.length,
      });
      return report;
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally {
      const attributes = { "codeatlas.outside_use.outcome": outcome };
      span.setAttributes(attributes);
      span.end();
      metrics.getMeter(ATLAS_SCOPE).createHistogram(OUTSIDE_DURATION_METRIC, { unit: "s", description: "The duration of one read of the outside services and programs." }).record((performance.now() - started) / 1000, attributes);
    }
  });
}

/** This function writes the report as Markdown. */
export function outsideMarkdown(report: OutsideReport): string {
  const percent = ({ count, reached }: OutsideCount): string => (count === 0 ? "" : `${((100 * reached) / count).toFixed(1)}%`);
  const table = (rows: readonly OutsideRow[]): string[] => rows.map((row) => `| \`${row.name}\` | ${row.repos.length} | ${row.files} | ${row.procedures.map((name) => `\`${name}\``).join(", ")} |`);
  const lines = [
    "## The outside services and the programs of the code",
    "",
    `The read parsed ${report.files} source files of ${report.repos} repositories.`,
    "",
    "| Kind | Count | With a procedure | Share |",
    "| --- | ---: | ---: | ---: |",
    `| Outside services | ${report.services.count} | ${report.services.reached} | ${percent(report.services)} |`,
    `| Programs | ${report.programs.count} | ${report.programs.reached} | ${percent(report.programs)} |`,
    "",
    `Calls with a program in a variable, in no count: ${report.programs.unnamed}.`,
    "",
    "| Service | Repositories | Files | Procedures |",
    "| --- | ---: | ---: | --- |",
    ...table(report.services.rows),
    "",
    "| Program | Repositories | Files | Procedures |",
    "| --- | ---: | ---: | --- |",
    ...table(report.programs.rows),
  ];
  if (report.noRead.length > 0) lines.push("", "Not read:", "", ...report.noRead.map((row) => `- \`${row.repo}\` \`${row.path}\`: ${row.reason}`));
  return `${lines.join("\n")}\n`;
}
