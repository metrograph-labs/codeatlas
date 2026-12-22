/**
 * The size of the repositories of the owners: the count and the bytes of the public repositories in use, the private
 * repositories in use, the archived repositories and the forks. The bytes come from the languages that GitHub counts.
 *
 * A token sees only its own repositories. The token of a workflow sees no private repository, and GitHub does not
 * tell that it hides one. Thus a read with no private repository gives null for the private part, and not zero.
 */
import { gh as callGh, type GhCall } from "./gh.ts";
import { isSafeName } from "./clone.ts";

/** The query of one page of the repositories of an owner, with the bytes of each language. */
export const SIZE_QUERY: string =
  "query($owner: String!, $endCursor: String) { repositoryOwner(login: $owner) { repositories(first: 100, after: $endCursor, ownerAffiliations: OWNER) { pageInfo { hasNextPage endCursor } nodes { name isPrivate isArchived isFork languages(first: 100) { totalSize edges { size node { name } } } } } } }";

/** The arguments of `gh api graphql` that give each repository of `owner`, one on each line. */
export function sizeArgs(owner: string): string[] {
  if (!isSafeName(owner)) throw new Error(`The owner "${owner}" is not a GitHub name.`);
  return ["api", "graphql", "--paginate", "-f", `query=${SIZE_QUERY}`, "-f", `owner=${owner}`, "--jq", ".data.repositoryOwner.repositories.nodes[]"];
}

/** The size of one repository. */
export interface RepoSize {
  readonly private: boolean;
  readonly archived: boolean;
  readonly fork: boolean;
  readonly bytes: number;
  /** The bytes of TypeScript and JavaScript. */
  readonly tsjsBytes: number;
}

interface RepoNode {
  readonly isPrivate: boolean;
  readonly isArchived: boolean;
  readonly isFork: boolean;
  /** Null for an empty repository. */
  readonly languages: { readonly totalSize: number; readonly edges: readonly { readonly size: number; readonly node: { readonly name: string } }[] } | null;
}

/** This function reads the output of `sizeArgs`. */
export function sizesOf(output: string): RepoSize[] {
  return output
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as RepoNode)
    .map((node) => ({
      private: node.isPrivate,
      archived: node.isArchived,
      fork: node.isFork,
      bytes: node.languages?.totalSize ?? 0,
      tsjsBytes: (node.languages?.edges ?? []).filter((edge) => edge.node.name === "TypeScript" || edge.node.name === "JavaScript").reduce((total, edge) => total + edge.size, 0),
    }));
}

/** The count and the bytes of one group of repositories. */
export interface GroupSize {
  readonly repos: number;
  readonly bytes: number;
  readonly tsjsBytes: number;
}

/** The size of the corpus. */
export interface CorpusSize {
  readonly measuredAt: string;
  readonly source: string;
  /**
   * The repositories that the token sees. With `public`, the archived repositories and the forks are only the public
   * ones, and `privateActive` is null.
   */
  readonly scope: "public" | "all";
  readonly publicActive: GroupSize;
  readonly privateActive: GroupSize | null;
  readonly archived: GroupSize;
  readonly forks: GroupSize;
}

/** This function puts each repository into one group: archived first, then fork, then private or public. */
export function corpusSize(repos: readonly RepoSize[], measuredAt: string): CorpusSize {
  const group = (rows: readonly RepoSize[]): GroupSize => ({
    repos: rows.length,
    bytes: rows.reduce((total, row) => total + row.bytes, 0),
    tsjsBytes: rows.reduce((total, row) => total + row.tsjsBytes, 0),
  });
  const active = repos.filter((repo) => !repo.archived && !repo.fork);
  const all = repos.some((repo) => repo.private);
  return {
    measuredAt,
    source: "GitHub GraphQL API, the languages of each owned repository (bytes)",
    scope: all ? "all" : "public",
    publicActive: group(active.filter((repo) => !repo.private)),
    privateActive: all ? group(active.filter((repo) => repo.private)) : null,
    archived: group(repos.filter((repo) => repo.archived)),
    forks: group(repos.filter((repo) => repo.fork && !repo.archived)),
  };
}

/** This function reads the size of the repositories of each owner. It throws when an owner has no repository. */
export async function readCorpusSize(owners: readonly string[], measuredAt: string, gh: GhCall = callGh): Promise<CorpusSize> {
  const repos: RepoSize[] = [];
  for (const owner of owners) {
    const read = sizesOf(await gh(sizeArgs(owner)));
    if (read.length === 0) throw new Error(`GitHub gave no repository of ${owner}.`);
    repos.push(...read);
  }
  return corpusSize(repos, measuredAt);
}

const megabytes = (bytes: number): string => (bytes / 1e6).toFixed(1);

/** This function writes the size as Markdown. */
export function corpusSizeMarkdown(size: CorpusSize): string {
  const row = (title: string, group: GroupSize | null): string => (group === null ? `| ${title} | no read | no read | no read |` : `| ${title} | ${group.repos} | ${megabytes(group.bytes)} | ${megabytes(group.tsjsBytes)} |`);
  return `${[
    "## The size of the repositories",
    "",
    `Measured at ${size.measuredAt}. ${size.scope === "all" ? "The token sees private repositories." : "The token sees no private repository, so each row is of public repositories."}`,
    "",
    "| Group | Repositories | MB | MB of TypeScript and JavaScript |",
    "| --- | ---: | ---: | ---: |",
    row("Public, in use", size.publicActive),
    row("Private, in use", size.privateActive),
    row("Archived", size.archived),
    row("Forks", size.forks),
  ].join("\n")}\n`;
}
