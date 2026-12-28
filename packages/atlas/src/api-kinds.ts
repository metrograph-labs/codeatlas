/**
 * The kinds of the public API of each home package, and the share that a procedure reaches.
 *
 * The source is the committed API report of each package (`test/api/public-api.txt`), so the read needs no build. A
 * declaration counts one time for its package, also when two entries export it. A name of a different package does not
 * count, because its own package counts it. The report gives a variable with a function type the kind `function`.
 *
 * The match comes from the generated wraps: each has a manifest that names the package, the entry and each export with
 * a procedure. A wrap also tells the exports that cannot be a procedure, each with a reason.
 *
 * `apiDeclarations` gives the match of each declaration of one package. `apiKinds` gives the counts of all packages.
 */
import { apiModel, declarationKinds, REPORT_FILE } from "@mark1russell7/api-report";
import { HOMES } from "@mark1russell7/conventions";
import { diagnostics } from "@mark1russell7/otel-ts/log";
import { metrics } from "@opentelemetry/api";
import { ATLAS_SCOPE, GhError, gh as callGh, type GhCall } from "./gh.ts";
import { spanOf } from "./span.ts";

const diagnostic = diagnostics(ATLAS_SCOPE);

/** The metric that counts the declarations of the reads, by kind and by match. */
export const API_NAMES_METRIC: string = "codeatlas.api.names";

/** The metric of the duration of a read of the API kinds, in seconds. */
export const API_DURATION_METRIC: string = "codeatlas.api.duration";

/** The kinds of a declaration. A declaration with two kinds takes the first of this list. */
export const API_KINDS = ["function", "class", "enum", "variable", "interface", "type", "namespace", "alias", "other"] as const;

export type ApiKind = (typeof API_KINDS)[number];

/** The repository of the generated wraps, as `owner/name`. */
export const WRAPS_REPO: string = "mark1russell7/client";

/** The path of the manifest of a wrap. */
const WRAP_MANIFEST = /^packages\/[^/]+\/src\/manifest\.ts$/;

/** The format of a generated manifest. A manifest of a different format is not a wrap of a package. */
export const WRAP_FORMAT: string = "procedures-exports/1";

/** The access to the files of a repository. The default uses the GitHub API. The tests give a fake. */
export interface ApiFiles {
  /** This method gives the path of each file of the default branch. */
  paths(repo: string): Promise<readonly string[]>;
  read(repo: string, path: string): Promise<string>;
}

/** This function gives the files of a repository through the GitHub API. */
export function ghFiles(gh: GhCall = callGh): ApiFiles {
  return {
    async paths(repo) {
      const tree = JSON.parse(await gh(["api", `repos/${repo}/git/trees/HEAD?recursive=1`, "--jq", "{truncated, paths: [.tree[] | select(.type == \"blob\") | .path]}"])) as { truncated: boolean; paths: string[] };
      if (tree.truncated) throw new Error(`The tree of ${repo} is too long for one reply.`);
      return tree.paths;
    },
    read: (repo, path) => gh(["api", "-H", "Accept: application/vnd.github.raw+json", `repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`]),
  };
}

/** The part of the manifest of a wrap that the match reads. */
export interface Wrap {
  readonly package: string;
  /** The entry of the package: `.` or `./graph`. */
  readonly entry: string;
  /** The exports with a procedure, each with the path of the procedure, for example `collections.sortBy`. */
  readonly reached: ReadonlyMap<string, string>;
  /** The exports that cannot be a procedure, each with its reason. */
  readonly exempt: ReadonlyMap<string, string>;
}

/** This function reads the manifest of a wrap. It gives undefined for a file that is not a generated manifest. */
export function wrapOf(source: string): Wrap | undefined {
  if (!source.includes(JSON.stringify(WRAP_FORMAT))) return undefined;
  const at = source.indexOf("= {");
  const end = source.lastIndexOf("}");
  if (at === -1 || end === -1) return undefined;
  const manifest = JSON.parse(source.slice(at + 2, end + 1)) as { format: string; package: string; entry: string; procedures: { name: string; path: string[] }[]; exempt?: { name: string; reason: string }[] };
  if (manifest.format !== WRAP_FORMAT) return undefined;
  return { package: manifest.package, entry: manifest.entry, reached: new Map(manifest.procedures.map((p) => [p.name, p.path.join(".")])), exempt: new Map((manifest.exempt ?? []).map((e) => [e.name, e.reason])) };
}

/** One declaration of a public API, with its match. */
export interface ApiDeclaration {
  readonly name: string;
  /** The first entry that exports the declaration: `.` or `./graph`. */
  readonly entry: string;
  readonly kind: ApiKind;
  /** The path of the procedure that reaches the declaration. It is null with no procedure. */
  readonly procedure: string | null;
  /** The reason of the wrap to leave the declaration out. It is null when a procedure reaches it, or when no wrap names it. */
  readonly leftOut: string | null;
}

/** The counts of one kind. */
export interface KindCounts {
  readonly names: number;
  /** The names with a procedure. */
  readonly reached: number;
  /** The names that a wrap leaves out with a reason. */
  readonly exempt: number;
}

export type KindTable = Readonly<Partial<Record<ApiKind, KindCounts>>>;

/** The public API of one package. */
export interface PackageKinds {
  readonly package: string;
  readonly area: string;
  readonly repo: string;
  readonly path: string;
  readonly entries: number;
  /** True when a generated wrap has the package. */
  readonly wrapped: boolean;
  readonly kinds: KindTable;
  /** The names of a wrap that the API report does not have, as `entry#name`. The wrap is then older or newer than the report. */
  readonly unmatched: readonly string[];
}

/** The public API of one area: the sum of its packages. */
export interface AreaKinds {
  readonly area: string;
  readonly title: string;
  readonly packages: number;
  readonly kinds: KindTable;
}

/** The result of the read. */
export interface ApiKindsReport {
  readonly measuredAt: string;
  /** The home packages of the map. The packages of `@procedures` are procedures, so they are not in the count. */
  readonly homes: number;
  readonly totals: KindTable;
  readonly areas: readonly AreaKinds[];
  readonly packages: readonly PackageKinds[];
  /** The home packages with no API report in their repository. */
  readonly noReport: readonly string[];
  /** Each read that failed. A package of such a repository is in no count. */
  readonly noRead: readonly FailedRead[];
}

const packageOfReport = (report: string): string | undefined => /^# The public API of (\S+)/.exec(report)?.[1];

/** This function gives the one kind of a declaration. */
export function apiKindOf(text: string | undefined): ApiKind {
  if (text === undefined) return "other";
  const kinds = declarationKinds(text);
  return API_KINDS.find((kind) => kinds.includes(kind)) ?? "other";
}

/** The match of an API report against the wraps of its package. */
export interface ApiMatch {
  readonly entries: number;
  readonly wrapped: boolean;
  readonly declarations: readonly ApiDeclaration[];
  readonly unmatched: readonly string[];
}

/** This function matches each declaration of an API report to the wraps of its package. */
export function matchOfReport(report: string, name: string, wraps: readonly Wrap[]): ApiMatch {
  const model = apiModel(report, name);
  const own = wraps.filter((wrap) => wrap.package === name);
  const found = new Map<string, ApiDeclaration>();
  const seen = new Set<string>();
  for (const entry of model.entries) {
    const of = own.filter((wrap) => wrap.entry === entry.subpath);
    const pathOf = (item: string, map: "reached" | "exempt"): string | null => of.map((wrap) => wrap[map].get(item)).find((value) => value !== undefined) ?? null;
    for (const item of entry.names) {
      seen.add(`${entry.subpath}#${item.name}`);
      if (item.kind === "external" || item.kind === "ambient") continue;
      const row = found.get(item.key) ?? { name: item.name, entry: entry.subpath, kind: item.kind === "namespace" ? "namespace" : apiKindOf(model.declarations[item.key]?.text), procedure: null, leftOut: null };
      const procedure = row.procedure ?? pathOf(item.name, "reached");
      found.set(item.key, { ...row, procedure, leftOut: procedure === null ? (row.leftOut ?? pathOf(item.name, "exempt")) : null });
    }
  }
  const unmatched = own.flatMap((wrap) => [...wrap.reached.keys()].map((item) => `${wrap.entry}#${item}`)).filter((key) => !seen.has(key));
  return { entries: model.entries.length, wrapped: own.length > 0, declarations: [...found.values()], unmatched: unmatched.sort() };
}

/** This function counts the declarations of an API report by kind, against the wraps of its package. */
export function kindsOfReport(report: string, name: string, wraps: readonly Wrap[]): Pick<PackageKinds, "entries" | "wrapped" | "kinds" | "unmatched"> {
  return countsOf(matchOfReport(report, name, wraps));
}

function countsOf({ entries, wrapped, declarations, unmatched }: ApiMatch): Pick<PackageKinds, "entries" | "wrapped" | "kinds" | "unmatched"> {
  const kinds = tableOf((kind) => declarations.filter((row) => row.kind === kind).map((row) => ({ names: 1, reached: row.procedure === null ? 0 : 1, exempt: row.leftOut === null ? 0 : 1 })));
  return { entries, wrapped, kinds, unmatched };
}

/** This function sums the counts of each kind. A kind with no name is not in the table. */
function tableOf(countsFor: (kind: ApiKind) => readonly KindCounts[]): KindTable {
  const table: Partial<Record<ApiKind, KindCounts>> = {};
  for (const kind of API_KINDS) {
    const counts = countsFor(kind);
    const names = counts.reduce((total, c) => total + c.names, 0);
    if (names > 0) table[kind] = { names, reached: counts.reduce((total, c) => total + c.reached, 0), exempt: counts.reduce((total, c) => total + c.exempt, 0) };
  }
  return table;
}

const sumTables = (tables: readonly KindTable[]): KindTable => tableOf((kind) => tables.flatMap((table) => table[kind] ?? []));

/** The parts of a home that the read uses. */
export interface ApiHome {
  readonly area: string;
  readonly title: string;
  readonly repo: string;
  /** The other repositories that hold code of the home. */
  readonly alsoIn?: readonly string[] | undefined;
  readonly packages: readonly string[];
}

const reasonOf = (error: unknown): string => String(error instanceof Error ? error.message : error).split("\n")[0] ?? "";

/** A read that failed. The path is null when the list of the files of the repository did not read. */
export interface FailedRead {
  readonly repo: string;
  readonly path: string | null;
  readonly reason: string;
}

interface HomeRead {
  readonly packages: readonly { readonly package: string; readonly area: string; readonly repo: string; readonly path: string; readonly match: ApiMatch }[];
  readonly homes: number;
  readonly noReport: readonly string[];
  readonly noRead: readonly FailedRead[];
}

/**
 * This function reads the API report of each package of `homes`, and matches it to the wraps. A package that its home does
 * not have can be in a repository with its own name, so the read looks there next. It does not look there when the
 * repository of the home did not read.
 *
 * The function throws when no wrap reads, because a share against no wrap is false. Each other failed read is in `noRead`.
 */
async function readHomes(files: ApiFiles, homes: readonly ApiHome[]): Promise<HomeRead> {
  const noRead: FailedRead[] = [];
  const read = async <T>(repo: string, path: string | null, run: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await run();
    } catch (error) {
      noRead.push({ repo, path, reason: reasonOf(error) });
      return undefined;
    }
  };
  const wraps: Wrap[] = [];
  for (const path of (await files.paths(WRAPS_REPO)).filter((p) => WRAP_MANIFEST.test(p))) {
    const wrap = await read(WRAPS_REPO, path, async () => wrapOf(await files.read(WRAPS_REPO, path)));
    if (wrap !== undefined) wraps.push(wrap);
  }
  if (wraps.length === 0) throw new Error(`No manifest of a wrap read in ${WRAPS_REPO}.`);

  const wanted = new Map<string, ApiHome>();
  for (const home of homes) for (const name of home.packages) if (!name.startsWith("@procedures/")) wanted.set(name, home);
  const packages = new Map<string, HomeRead["packages"][number]>();
  const readRepo = async (repo: string, guess: boolean): Promise<void> => {
    const paths = await read(repo, null, async () => {
      try {
        return await files.paths(repo);
      } catch (error) {
        // A repository with the name of the package does not have to exist
        if (guess && error instanceof GhError && error.status === 404) return [];
        throw error;
      }
    });
    for (const path of (paths ?? []).filter((p) => p === REPORT_FILE || p.endsWith(`/${REPORT_FILE}`))) {
      await read(repo, path, async () => {
        const report = await files.read(repo, path);
        const name = packageOfReport(report);
        const home = name === undefined ? undefined : wanted.get(name);
        if (name === undefined || home === undefined || packages.has(name)) return;
        packages.set(name, { package: name, area: home.area, repo, path, match: matchOfReport(report, name, wraps) });
      });
    }
  };
  const first = new Set([...wanted.values()].flatMap((home) => [home.repo, ...(home.alsoIn ?? [])]));
  for (const repo of [...first].sort()) await readRepo(repo, false);
  const unread = new Set(noRead.filter((row) => row.path === null).map((row) => row.repo));
  const guesses = [...wanted].filter(([name, home]) => !packages.has(name) && !unread.has(home.repo)).map(([name, home]) => `${home.repo.split("/")[0]}/${name.split("/").at(-1)}`);
  for (const repo of [...new Set(guesses)].filter((repo) => !first.has(repo)).sort()) await readRepo(repo, true);
  const failed = new Set(noRead.map((row) => row.repo));
  return {
    packages: [...packages.values()].sort((a, b) => (a.package < b.package ? -1 : a.package > b.package ? 1 : 0)),
    homes: wanted.size,
    // A package of a repository with a failed read can have a report, so it is not in this list
    noReport: [...wanted].filter(([name, home]) => !packages.has(name) && !failed.has(home.repo)).map(([name]) => name).sort(),
    noRead,
  };
}

/** This function reads `homes` in one span, with a count of the declarations, a duration, and a warning for the failed reads. */
async function readInSpan(files: ApiFiles, homes: readonly ApiHome[]): Promise<HomeRead> {
  const meter = metrics.getMeter(ATLAS_SCOPE);
  const names = meter.createCounter(API_NAMES_METRIC, { unit: "{name}", description: "The declarations of the public API of the home packages." });
  const duration = meter.createHistogram(API_DURATION_METRIC, { unit: "s", description: "The duration of a read of the API kinds." });
  const started = performance.now();
  try {
    return await spanOf("codeatlas.api.read", async (span) => {
      const result = await readHomes(files, homes);
      const rows = result.packages.flatMap((row) => row.match.declarations);
      for (const [key, group] of Map.groupBy(rows, (row) => `${row.kind} ${row.procedure !== null ? "reached" : row.leftOut !== null ? "left-out" : "open"}`)) {
        const [kind = "", match = ""] = key.split(" ");
        names.add(group.length, { "codeatlas.api.kind": kind, "codeatlas.api.match": match });
      }
      const unmatched = result.packages.filter((row) => row.match.unmatched.length > 0).map((row) => row.package);
      span.setAttributes({ "codeatlas.api.packages": result.packages.length, "codeatlas.api.names": rows.length, "codeatlas.api.unread": result.noRead.length, "codeatlas.api.unmatched": unmatched.length });
      if (result.noRead.length > 0) diagnostic.warn(`${result.noRead.length} files or repositories did not read, so their packages are in no count: ${[...new Set(result.noRead.map((row) => row.repo))].join(", ")}.`, { "codeatlas.api.unread": result.noRead.length });
      if (unmatched.length > 0) diagnostic.warn(`These packages have a wrap with a name that the API report does not have: ${unmatched.join(", ")}.`, { "codeatlas.api.unmatched": unmatched.length });
      return result;
    });
  } finally {
    duration.record((performance.now() - started) / 1000);
  }
}

/** This function counts the public API of each home package by kind, by area and in total. It throws when no wrap reads. */
export async function apiKinds(files: ApiFiles, measuredAt: string, homes: readonly ApiHome[] = HOMES): Promise<ApiKindsReport> {
  const read = await readInSpan(files, homes);
  const packages = read.packages.map(({ match, ...place }): PackageKinds => ({ ...place, ...countsOf(match) }));
  const areas = homes.flatMap((home): AreaKinds[] => {
    const rows = packages.filter((row) => row.area === home.area);
    return rows.length === 0 ? [] : [{ area: home.area, title: home.title, packages: rows.length, kinds: sumTables(rows.map((row) => row.kinds)) }];
  });
  return { measuredAt, homes: read.homes, totals: sumTables(packages.map((row) => row.kinds)), areas, packages, noReport: read.noReport, noRead: read.noRead };
}

/** The public API of one package, with the match of each declaration. */
export interface PackageDeclarations extends ApiMatch {
  readonly package: string;
  readonly repo: string;
  readonly path: string;
}

/**
 * This function matches each declaration of one home package to the procedure that reaches it. It gives null for a home
 * package with no API report. It throws for a package that is in no home, and when the repository did not read.
 */
export async function apiDeclarations(files: ApiFiles, name: string, homes: readonly ApiHome[] = HOMES): Promise<PackageDeclarations | null> {
  const home = homes.find((row) => row.packages.includes(name));
  if (home === undefined || name.startsWith("@procedures/")) throw new Error(`${name} is not a package of a home with an API report.`);
  const read = await readInSpan(files, [{ ...home, packages: [name] }]);
  const row = read.packages[0];
  if (row !== undefined) return { package: row.package, repo: row.repo, path: row.path, ...row.match };
  const failed = read.noRead.find((one) => one.repo !== WRAPS_REPO);
  if (failed !== undefined) throw new Error(`${failed.repo} did not read: ${failed.reason}`);
  return null;
}

/** This function gives the share of the names with a procedure, from 0 to 1, or null with no name. */
export function shareOf(counts: KindCounts | undefined): number | null {
  return counts === undefined || counts.names === 0 ? null : counts.reached / counts.names;
}

const percent = (counts: KindCounts | undefined): string => {
  const share = shareOf(counts);
  return share === null ? "" : `${(share * 100).toFixed(1)}%`;
};

/** This function writes the report as Markdown. */
export function apiKindsMarkdown(report: ApiKindsReport): string {
  const lines = [
    "## The public API of the home packages",
    "",
    `Home packages with an API report: **${report.packages.length}** of ${report.homes}. Packages with a generated wrap: ${report.packages.filter((row) => row.wrapped).length}.`,
    "",
    "| Kind | Names | With a procedure | Share | Left out with a reason |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...API_KINDS.flatMap((kind) => {
      const counts = report.totals[kind];
      return counts === undefined ? [] : [`| ${kind} | ${counts.names} | ${counts.reached} | ${percent(counts)} | ${counts.exempt} |`];
    }),
    "",
    "| Area | Packages | Functions | With a procedure | Share |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...report.areas.map((row) => `| ${row.title} | ${row.packages} | ${row.kinds.function?.names ?? 0} | ${row.kinds.function?.reached ?? 0} | ${percent(row.kinds.function)} |`),
  ];
  const unmatched = report.packages.filter((row) => row.unmatched.length > 0);
  if (unmatched.length > 0) lines.push("", `Wraps with a name that the API report does not have: ${unmatched.map((row) => `\`${row.package}\` (${row.unmatched.length})`).join(", ")}.`);
  if (report.noReport.length > 0) lines.push("", `With no API report: ${report.noReport.map((name) => `\`${name}\``).join(", ")}.`);
  if (report.noRead.length > 0) lines.push("", "Not read:", "", ...report.noRead.map((row) => `- \`${row.repo}\`${row.path === null ? "" : ` \`${row.path}\``}: ${row.reason}`));
  return `${lines.join("\n")}\n`;
}
