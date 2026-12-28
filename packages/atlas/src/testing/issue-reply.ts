/** A helper of the tests: the reply of the GraphQL API to the read of the issues. */

/** One issue, with its labels as objects. */
export interface IssueRow {
  readonly number: number;
  readonly state: string;
  readonly title: string;
  readonly body: string;
  readonly labels: readonly { readonly name: string }[];
}

/** This function gives one page of the issues as the value of the field `repository`. A cursor tells that a page comes after it. */
export function issuePage(rows: readonly IssueRow[], endCursor: string | null = null, totalCount: number = rows.length): object {
  const nodes = rows.map(({ labels, ...row }) => ({ ...row, url: `https://github.com/o/r/issues/${row.number}`, labels: { nodes: labels } }));
  return { hasIssuesEnabled: true, issues: { totalCount, pageInfo: { hasNextPage: endCursor !== null, endCursor }, nodes } };
}

/** This function gives the reply as the output of `gh api graphql`. */
export const issueReply = (rows: readonly IssueRow[], endCursor: string | null = null, totalCount: number = rows.length): string => JSON.stringify({ data: { repository: issuePage(rows, endCursor, totalCount) } });
