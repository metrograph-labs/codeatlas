/**
 * The kinds of the public API of each home package, and the share that a procedure reaches.
 *
 * The source is the committed API report of each package (`test/api/public-api.txt`), so the read needs no build. A
 * declaration counts one time for its package, also when two entries export it. A name of a different package does not
 * count, because its own package counts it. The report gives a variable with a function type the kind `function`.
 *
 * The match comes from the generated wraps: each has a manifest that names the package, the entry and each export with
 * a procedure. A wrap also tells the exports that cannot be a procedure, each with a reason.
 */
import { apiModel, declarationKinds, REPORT_FILE } from "@mark1russell7/api-report";
import { HOMES } from "@mark1russell7/conventions";
import { GhError, gh as callGh, type GhCall } from "./gh.ts";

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
  /** The exports with a procedure. */
  readonly reached: ReadonlySet<string>;
  /** The exports that cannot be a procedure. */
  readonly exempt: ReadonlySet<string>;
}

/** This function reads the manifest of a wrap. It gives undefined for a file that is not a generated manifest. */
export function wrapOf(source: string): Wrap | undefined {
  if (!source.includes(JSON.stringify(WRAP_FORMAT))) return undefined;
  const at = source.indexOf("= {");
  const end = source.lastIndexOf("}");
  if (at === -1 || end === -1) return undefined;
  const manifest = JSON.parse(source.slice(at + 2, end + 1)) as { format: string; package: string; entry: string; procedures: { name: string }[]; exempt?: { name: string }[] };
  if (manifest.format !== WRAP_FORMAT) return undefined;
  return { package: manifest.package, entry: manifest.entry, reached: new Set(manifest.procedures.map((p) => p.name)), exempt: new Set((manifest.exempt ?? []).map((e) => e.name)) };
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
  readonly noRead: readonly { readonly repo: string; readonly path: string | null; readonly reason: string }[];
}

const packageOfReport = (report: string): string | undefined => /^# The public API of (\S+)/.exec(report)?.[1];

/** This function gives the one kind of a declaration. */
export function apiKindOf(text: string | undefined): ApiKind {
  if (text === undefined) return "other";
  const kinds = declarationKinds(text);
  return API_KINDS.find((kind) => kinds.includes(kind)) ?? "other";
}

/** This function counts the declarations of an API report by kind, against the wraps of its package. */
export function kindsOfReport(report: string, name: string, wraps: readonly Wrap[]): { readonly entries: number; readonly wrapped: boolean; readonly kinds: KindTable } {
  const model = apiModel(report, name);
  const own = wraps.filter((wrap) => wrap.package === name);
  const found = new Map<string, { kind: ApiKind; reached: boolean; exempt: boolean }>();
  for (const entry of model.entries) {
    const of = own.filter((wrap) => wrap.entry === entry.subpath);
    for (const item of entry.names) {
      if (item.kind === "external" || item.kind === "ambient") continue;
      const row = found.get(item.key) ?? { kind: item.kind === "namespace" ? "namespace" : apiKindOf(model.declarations[item.key]?.text), reached: false, exempt: false };
      row.reached ||= of.some((wrap) => wrap.reached.has(item.name));
      row.exempt ||= of.some((wrap) => wrap.exempt.has(item.name));
      found.set(item.key, row);
    }
  }
  const rows = [...found.values()];
  return { entries: model.entries.length, wrapped: own.length > 0, kinds: tableOf((kind) => rows.filter((row) => row.kind === kind).map((row) => ({ names: 1, reached: row.reached ? 1 : 0, exempt: row.exempt && !row.reached ? 1 : 0 }))) };
}

/** This function sums the counts of each kind. A kind with no name is not in the table. */
function tableOf(countsOf: (kind: ApiKind) => readonly KindCounts[]): KindTable {
  const table: Partial<Record<ApiKind, KindCounts>> = {};
  for (const kind of API_KINDS) {
    const counts = countsOf(kind);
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

/**
 * This function reads the API report of each home package and counts its declarations by kind, by area and in total.
 * A package that its home does not have can be in a repository with its own name, so the read looks
 * there next. It does not look there when the repository of the home did not read.
 *
 * The function throws when no wrap reads, because a share against no wrap is false. Each other failed read is in `noRead`.
 */
export async function apiKinds(files: ApiFiles, measuredAt: string, homes: readonly ApiHome[] = HOMES): Promise<ApiKindsReport> {
  const noRead: { repo: string; path: string | null; reason: string }[] = [];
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
  const packages: PackageKinds[] = [];
  const have = new Set<string>();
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
      const row = await read(repo, path, async (): Promise<PackageKinds | undefined> => {
        const report = await files.read(repo, path);
        const name = packageOfReport(report);
        const home = name === undefined ? undefined : wanted.get(name);
        if (name === undefined || home === undefined || have.has(name)) return undefined;
        return { package: name, area: home.area, repo, path, ...kindsOfReport(report, name, wraps) };
      });
      if (row === undefined) continue;
      packages.push(row);
      have.add(row.package);
    }
  };
  const first = new Set([...wanted.values()].flatMap((home) => [home.repo, ...(home.alsoIn ?? [])]));
  for (const repo of [...first].sort()) await readRepo(repo, false);
  const unread = new Set(noRead.filter((row) => row.path === null).map((row) => row.repo));
  const guesses = [...wanted].filter(([name, home]) => !have.has(name) && !unread.has(home.repo)).map(([name, home]) => `${home.repo.split("/")[0]}/${name.split("/").at(-1)}`);
  for (const repo of [...new Set(guesses)].filter((repo) => !first.has(repo)).sort()) await readRepo(repo, true);
  const failed = new Set(noRead.map((row) => row.repo));
  const areas = homes.flatMap((home): AreaKinds[] => {
    const rows = packages.filter((row) => row.area === home.area);
    return rows.length === 0 ? [] : [{ area: home.area, title: home.title, packages: rows.length, kinds: sumTables(rows.map((row) => row.kinds)) }];
  });
  return {
    measuredAt,
    homes: wanted.size,
    totals: sumTables(packages.map((row) => row.kinds)),
    areas,
    packages: packages.sort((a, b) => (a.package < b.package ? -1 : a.package > b.package ? 1 : 0)),
    // A package of a repository with a failed read can have a report, so it is not in this list
    noReport: [...wanted].filter(([name, home]) => !have.has(name) && !failed.has(home.repo)).map(([name]) => name).sort(),
    noRead,
  };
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
  if (report.noReport.length > 0) lines.push("", `With no API report: ${report.noReport.map((name) => `\`${name}\``).join(", ")}.`);
  if (report.noRead.length > 0) lines.push("", "Not read:", "", ...report.noRead.map((row) => `- \`${row.repo}\`${row.path === null ? "" : ` \`${row.path}\``}: ${row.reason}`));
  return `${lines.join("\n")}\n`;
}
