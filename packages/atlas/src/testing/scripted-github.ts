/**
 * A helper of the tests: the real GitHub CLI against a scripted server of `@mark1russell7/rigor-testkit/http`. Each run
 * has its own server, with one route for each kind of request. After the run, the class does the recorded changes on
 * the issues that it keeps. Thus the next run finds them.
 *
 * No request can go to GitHub: the host is `github.localhost`, the login is not real, and each request goes to a door
 * on this computer. The GraphQL API has one address, so the door adds the name of the query to the path.
 */
import type { ScriptedRequest, ScriptedRoute, startScriptedServer } from "@mark1russell7/rigor-testkit/http";
import { mkdirSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { runStep, type StepResult } from "./action-step.ts";
import type { FalseIssue } from "./false-github.ts";
import { issuePage } from "./issue-reply.ts";

/** The part of a GraphQL request that the helper reads. */
interface GraphqlRequest {
  readonly query: string;
  readonly variables?: { readonly number?: number; readonly input?: ChangeInput };
}

/** The input of a change: the text of an issue, or the id of the issue. */
interface ChangeInput {
  readonly id?: string;
  readonly issueId?: string;
  readonly title?: string;
  readonly body?: string;
  readonly labelIds?: readonly string[];
}

/** The most new issues of one run in the tests. */
const NEW_ISSUES = 5;

/** This function gives the path of a request at the scripted server: the change, or the name of the query and its number. */
function pathOf(target: string, body: string): string {
  const { pathname } = new URL(target, "http://api.github.localhost");
  if (pathname !== "/graphql") return pathname;
  const { query, variables = {} } = JSON.parse(body) as GraphqlRequest;
  const change = /^\s*mutation\b[^{]*\{\s*(\w+)/.exec(query)?.[1];
  const name = change ?? /^\s*query\s+(\w+)/.exec(query)?.[1] ?? "unnamed";
  return `/graphql/${name}${variables.number === undefined ? "" : `/${variables.number}`}`;
}

/** This function starts the door in front of the scripted server `url`. The address of a request comes from `paths`, so a request cannot choose it. */
async function startDoor(url: string, paths: readonly string[]): Promise<Server> {
  const forward = async (request: IncomingMessage): Promise<Response> => {
    const body = await text(request);
    const asked = pathOf(request.url ?? "/", body);
    const path = paths.find((one) => one === asked);
    if (path === undefined) return new Response(JSON.stringify({ message: `No route for ${asked}` }), { status: 404 });
    return await fetch(`${url}${path}`, { method: request.method ?? "GET", body });
  };
  const door = createServer((request, response) => {
    void forward(request).then(
      async (reply) => response.writeHead(reply.status, { "content-type": "application/json" }).end(await reply.text()),
      (error: unknown) => response.writeHead(400).end(String(error)),
    );
  });
  await new Promise<void>((resolve) => door.listen(0, "127.0.0.1", resolve));
  return door;
}

/** This function gives the routes of one run. A request with no route gets the status 404, so the step fails. */
function routesOf(issues: readonly FalseIssue[]): ScriptedRoute[] {
  const route = (name: string, ...data: readonly object[]): ScriptedRoute => ({ method: "POST", path: `/graphql/${name}`, replies: data.map((one) => ({ body: JSON.stringify({ data: one }) })) });
  const url = (number: number): string => `https://github.com/o/r/issues/${number}`;
  const changed = { issue: { id: "changed" } };
  return [
    { method: "POST", path: "/repos/o/r/labels", replies: [{ status: 201, body: "{}" }] },
    route("AtlasIssues", { repository: issuePage(issues) }),
    route("IssueRepositoryInfo", { repository: { id: "R", databaseId: 1, name: "r", owner: { login: "o" }, hasIssuesEnabled: true, viewerPermission: "WRITE" } }),
    route("RepositoryLabelList", { repository: { labels: { nodes: [{ id: "atlas", name: "atlas" }], pageInfo: { hasNextPage: false, endCursor: null } } } }),
    ...issues.map(({ number, title, body, state }) => route(`IssueByNumber/${number}`, { repository: { hasIssuesEnabled: true, issue: { __typename: "Issue", id: String(number), number, title, body, state, url: url(number) } } })),
    route("createIssue", ...Array.from({ length: NEW_ISSUES }, (_, i) => ({ createIssue: { issue: { id: String(issues.length + i + 1), url: url(issues.length + i + 1) } } }))),
    route("updateIssue", { updateIssue: { __typename: "UpdateIssuePayload" } }),
    route("addComment", { addComment: { commentEdge: { node: { url: url(1) } } } }),
    route("closeIssue", { closeIssue: changed }),
    route("reopenIssue", { reopenIssue: changed }),
  ];
}

/** The changes of an issue, by the name of the change. */
const CHANGES: Readonly<Record<string, (issue: FalseIssue, input: ChangeInput) => void>> = {
  updateIssue: (issue, { title = issue.title, body = issue.body }) => void Object.assign(issue, { title, body }),
  closeIssue: (issue) => void (issue.state = "CLOSED"),
  reopenIssue: (issue) => void (issue.state = "OPEN"),
};

/** This class is a GitHub with the issues of the repository `o/r`. */
export class ScriptedGitHub {
  readonly issues: FalseIssue[] = [];
  readonly #bin: string;
  readonly #start: typeof startScriptedServer;

  /** The test gives the start of the scripted server, because this folder is not a test for the check of the imports. */
  constructor(bin: string, start: typeof startScriptedServer) {
    this.#bin = bin;
    this.#start = start;
  }

  /** This method starts a step of an action, does its changes on the issues, and gives the result and the names of the changes. */
  async run(script: string, env: Readonly<Record<string, string>>): Promise<{ step: StepResult; changes: string[] }> {
    const config = join(this.#bin, "gh-config");
    mkdirSync(config, { recursive: true });
    const routes = routesOf(this.issues);
    const server = await this.#start({ routes });
    const door = await startDoor(server.url, routes.map((route) => route.path));
    try {
      const url = `http://127.0.0.1:${(door.address() as AddressInfo).port}`;
      const login = { GH_HOST: "github.localhost", GH_TOKEN: "x", GH_ENTERPRISE_TOKEN: "x", GH_CONFIG_DIR: config, GH_NO_UPDATE_NOTIFIER: "1", GH_TELEMETRY: "false" };
      const step = await runStep(script, this.#bin, { ...login, HTTP_PROXY: url, HTTPS_PROXY: url, http_proxy: url, https_proxy: url, NO_PROXY: "", no_proxy: "", ...env });
      return { step, changes: server.requests.flatMap((request) => this.#change(request)) };
    } finally {
      door.closeAllConnections();
      door.close();
      await server.close();
    }
  }

  /** This method does the change of one request on the issues, and gives its name. A read gives an empty list. */
  #change({ target, body }: ScriptedRequest): string[] {
    const name = target.slice("/graphql/".length);
    if (name === "createIssue") {
      const { title = "", body: textOfIssue = "", labelIds = [] } = this.#input(body);
      this.issues.push({ number: this.issues.length + 1, state: "OPEN", title, body: textOfIssue, labels: labelIds.map((label) => ({ name: label })) });
      return [name];
    }
    const change = CHANGES[name];
    if (change === undefined) return [];
    const input = this.#input(body);
    const issue = this.issues.find((one) => String(one.number) === (input.id ?? input.issueId));
    if (issue === undefined) throw new Error(`The change ${name} has no issue.`);
    change(issue, input);
    return [name];
  }

  #input(body: string): ChangeInput {
    return (JSON.parse(body) as GraphqlRequest).variables?.input ?? {};
  }
}
