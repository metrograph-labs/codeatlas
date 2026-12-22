import { describe, expect, it } from "vitest";
import { pullsOfOwner, pullsOfOwners, type GraphqlCall } from "./pulls.ts";

const node = (number: number, isDraft = false): object => ({ number, createdAt: "2026-12-01T00:00:00Z", isDraft });
const page = (nodes: readonly object[], endCursor: string | null = null, totalCount: number = nodes.length): object => ({ totalCount, pageInfo: { hasNextPage: endCursor !== null, endCursor }, nodes });
const owner = (nodes: readonly object[], endCursor: string | null = null): string =>
  JSON.stringify({ data: { repositoryOwner: { repositories: { pageInfo: { hasNextPage: endCursor !== null, endCursor }, nodes } } } });
const more = (pullRequests: object): string => JSON.stringify({ data: { repository: { pullRequests } } });

describe("pullsOfOwner", () => {
  it("gives the open pull requests of each repository, over all pages", async () => {
    const sent: Readonly<Record<string, string>>[] = [];
    const call: GraphqlCall = async (_query, variables) => {
      sent.push(variables);
      if (variables["name"] === "app") return more(page([node(1)], null, 3));
      if (variables["after"] === "repos-2") return owner([{ name: "empty", pullRequests: page([]) }]);
      return owner([{ name: "app", pullRequests: page([node(3, true), node(2)], "pulls-2", 3) }], "repos-2");
    };
    const pulls = await pullsOfOwner("acme", call);
    expect([...pulls.keys()]).toEqual(["app", "empty"]);
    expect(pulls.get("app")).toEqual([1, 2, 3].map((number) => ({ number, createdAt: "2026-12-01T00:00:00Z", draft: number === 3 })));
    expect(pulls.get("empty")).toEqual([]);
    expect(sent).toEqual([{ login: "acme" }, { login: "acme", name: "app", after: "pulls-2" }, { login: "acme", after: "repos-2" }]);
  });

  it("gives the cause for a repository whose later page fails, and keeps the others", async () => {
    const pulls = await pullsOfOwner("acme", async (_query, variables) => {
      if (variables["name"] === "app") throw new Error("HTTP 502\nmore text");
      return owner([{ name: "app", pullRequests: page([node(1)], "pulls-2", 101) }, { name: "tool", pullRequests: page([node(4)]) }]);
    });
    expect(pulls.get("app")).toBe("HTTP 502");
    expect(pulls.get("tool")).toHaveLength(1);
  });

  it("refuses a page with fewer pull requests than the total count", async () => {
    const pulls = await pullsOfOwner("acme", async () => owner([{ name: "app", pullRequests: page([node(1)], null, 2) }]));
    expect(pulls.get("app")).toBe("The pages have 1 of 2 open pull requests.");
  });

  it("refuses a reply with an error, also when it has data", async () => {
    const reply = JSON.stringify({ ...(JSON.parse(owner([])) as object), errors: [{ message: "Something went wrong" }] });
    await expect(pullsOfOwner("acme", async () => reply)).rejects.toThrow("Something went wrong");
    await expect(pullsOfOwner("acme", async () => JSON.stringify({ data: { repositoryOwner: null } }))).rejects.toThrow("GitHub has no owner acme.");
  });
});

describe("pullsOfOwners", () => {
  it("reads the other owners after the fail of one", async () => {
    const { pulls, failed } = await pullsOfOwners(["down", "acme"], async (_query, variables) => {
      if (variables["login"] === "down") throw new Error("HTTP 500");
      return owner([{ name: "app", pullRequests: page([node(1)]) }]);
    });
    expect([...pulls.keys()]).toEqual(["app"]);
    expect([...failed]).toEqual([["down", "HTTP 500"]]);
  });
});
