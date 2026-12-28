/**
 * The open pull requests of the public repositories, from the GraphQL API of GitHub. One call gives the pull requests of
 * each repository of an owner. A repository with more than one page gets one more call for each page.
 * The reader does not use the search API: a search with a token of CI can leave out repositories with no error.
 */
import { gh, type GhCall } from "./gh.ts";

/** The items of one page of the GraphQL API. */
export const PULL_PAGE = 100;

/** One open pull request. A draft is open too. */
export interface OpenPull {
  readonly number: number;
  /** The time of its creation, in ISO 8601 form. */
  readonly createdAt: string;
  readonly draft: boolean;
}

/** This function type sends one GraphQL query with text variables, and gives the JSON of the reply as text. */
export type GraphqlCall = (query: string, variables: Readonly<Record<string, string>>) => Promise<string>;

/** This function gives the call of GraphQL queries over a call of the GitHub CLI. */
export const graphqlOf = (call: GhCall): GraphqlCall => (query, variables) =>
  call(["api", "graphql", "-f", `query=${query}`, ...Object.entries(variables).flatMap(([name, value]) => ["-f", `${name}=${value}`])]);

/** This function sends a GraphQL query through the GitHub CLI, with the retries and the telemetry of `gh`. */
export const ghGraphql: GraphqlCall = graphqlOf(gh);

const PULLS = `totalCount pageInfo { hasNextPage endCursor } nodes { number createdAt isDraft }`;

/** The query of the public source repositories of an owner that are not archived, each with its first open pull requests. */
const OWNER_QUERY = `query($login: String!, $after: String) {
  repositoryOwner(login: $login) {
    repositories(first: ${PULL_PAGE}, after: $after, privacy: PUBLIC, isArchived: false, isFork: false, ownerAffiliations: OWNER) {
      pageInfo { hasNextPage endCursor }
      nodes { name pullRequests(states: OPEN, first: ${PULL_PAGE}) { ${PULLS} } }
    }
  }
}`;

/** The query of one more page of the open pull requests of a repository. */
const REPO_QUERY = `query($login: String!, $name: String!, $after: String) {
  repository(owner: $login, name: $name) { pullRequests(states: OPEN, first: ${PULL_PAGE}, after: $after) { ${PULLS} } }
}`;

interface Page<T> {
  readonly pageInfo: { readonly hasNextPage: boolean; readonly endCursor: string | null };
  readonly nodes: readonly T[];
}

interface PullPage extends Page<{ readonly number: number; readonly createdAt: string; readonly isDraft: boolean }> {
  readonly totalCount: number;
}

interface Reply {
  readonly data?: {
    readonly repositoryOwner?: { readonly repositories: Page<{ readonly name: string; readonly pullRequests: PullPage }> } | null;
    readonly repository?: { readonly pullRequests: PullPage } | null;
  } | null;
  readonly errors?: readonly { readonly message: string }[];
}

/** The open pull requests of each repository, by its name. A text in place of a list is the cause of a failed read. */
export type PullsByRepo = ReadonlyMap<string, readonly OpenPull[] | string>;

const messageOf = (error: unknown): string => String(error instanceof Error ? error.message : error).split("\n")[0] ?? "";

async function send(call: GraphqlCall, query: string, variables: Readonly<Record<string, string>>): Promise<NonNullable<Reply["data"]>> {
  const reply = JSON.parse(await call(query, variables)) as Reply;
  // A reply with errors can have a part of the data. A part is not a read
  if (reply.errors !== undefined && reply.errors.length > 0) throw new Error(reply.errors.map((error) => error.message).join(" "));
  if (reply.data == null) throw new Error("The reply has no data.");
  return reply.data;
}

/** This function gives all open pull requests of one repository, from its first page. */
async function allPulls(call: GraphqlCall, login: string, name: string, first: PullPage): Promise<OpenPull[]> {
  const byNumber = new Map<number, OpenPull>();
  let page = first;
  for (;;) {
    for (const node of page.nodes) byNumber.set(node.number, { number: node.number, createdAt: node.createdAt, draft: node.isDraft });
    if (!page.pageInfo.hasNextPage) break;
    if (page.pageInfo.endCursor === null) throw new Error("A page has no cursor of the next page.");
    const next = (await send(call, REPO_QUERY, { login, name, after: page.pageInfo.endCursor })).repository?.pullRequests;
    if (next === undefined) throw new Error("The reply has no repository.");
    page = next;
  }
  if (byNumber.size < page.totalCount) throw new Error(`The pages have ${byNumber.size} of ${page.totalCount} open pull requests.`);
  return [...byNumber.values()].sort((a, b) => a.number - b.number);
}

/**
 * This function gives the open pull requests of each public source repository of the owner `login`. A repository whose
 * later pages do not read has the cause of the error. When the list of repositories does not read, the function throws.
 */
export async function pullsOfOwner(login: string, call: GraphqlCall = ghGraphql): Promise<PullsByRepo> {
  const pulls = new Map<string, readonly OpenPull[] | string>();
  let after: string | null = null;
  do {
    const repositories: Page<{ readonly name: string; readonly pullRequests: PullPage }> | undefined = (await send(call, OWNER_QUERY, { login, ...(after === null ? {} : { after }) })).repositoryOwner?.repositories;
    if (repositories === undefined) throw new Error(`GitHub has no owner ${login}.`);
    for (const node of repositories.nodes) {
      try {
        pulls.set(node.name, await allPulls(call, login, node.name, node.pullRequests));
      } catch (error) {
        pulls.set(node.name, messageOf(error));
      }
    }
    if (repositories.pageInfo.hasNextPage && repositories.pageInfo.endCursor === null) throw new Error("A page has no cursor of the next page.");
    after = repositories.pageInfo.hasNextPage ? repositories.pageInfo.endCursor : null;
  } while (after !== null);
  return pulls;
}

/** The result of the read of all owners. */
export interface PullsRead {
  readonly pulls: PullsByRepo;
  /** The cause of each owner whose list did not read. */
  readonly failed: ReadonlyMap<string, string>;
}

/** This function reads the open pull requests of each owner. The fail of one owner does not stop the read of the others. */
export async function pullsOfOwners(logins: readonly string[], call: GraphqlCall = ghGraphql): Promise<PullsRead> {
  const pulls = new Map<string, readonly OpenPull[] | string>();
  const failed = new Map<string, string>();
  for (const login of logins) {
    try {
      for (const [name, list] of await pullsOfOwner(login, call)) pulls.set(name, list);
    } catch (error) {
      failed.set(login, messageOf(error));
    }
  }
  return { pulls, failed };
}
