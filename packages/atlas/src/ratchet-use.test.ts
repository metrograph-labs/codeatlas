import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { callerOf } from "@procedures/client";
import { afterAll, describe, expect, it, vi } from "vitest";
import { gateStepsOf } from "./gates.ts";
import { LOGINS } from "./owners.ts";
import type { GraphqlCall } from "./pulls.ts";
import { queryOf } from "./query.ts";
import { ratchetPatch } from "./ratchet-patch.ts";
import { ratchetUseCommand } from "./ratchet-use-cli.ts";
import { gatesOfOwners, RATCHET_USE_DURATION_METRIC, RATCHET_USE_METRIC, ratchetUse, ratchetUseMarkdown, ratchetUseOf, ratchetUserOf, requiredChecks, withReplacement, withShared, type RepoGates } from "./ratchet-use.ts";
import { Catalog } from "./store.ts";
import { GitRepos } from "./testing/git-repo.ts";
import { atlasTools } from "./tools.ts";

const repos = new GitRepos();
const folder = mkdtempSync(join(tmpdir(), "atlas-use-"));
afterAll(() => {
  repos.removeAll();
  rmSync(folder, { recursive: true });
});

const COMMIT = "c".repeat(40);
const STEP = `- uses: metrograph-labs/codeatlas/.github/actions/ratchet@${COMMIT}`;

interface Shape {
  readonly on?: string;
  readonly job?: string;
  readonly step?: string;
  readonly summary?: string;
  readonly needs?: string;
  readonly read?: string;
  readonly name?: string;
}

/** The text of a workflow with a job `ratchet` and a summary job. Each field of the shape changes one part. */
const ci = ({ on = "pull_request", job = "", step = STEP, summary = "    if: ${{ !cancelled() }}\n", needs = "[ci, ratchet]", read = "${{ toJSON(needs) }}", name = "CI OK" }: Shape = {}): string => `name: CI
on:
  ${on}:
jobs:
  ci:
    uses: mark1russell7/template/.github/workflows/reusable-ci.yml@${COMMIT} # main
  ratchet:
    runs-on: ubuntu-latest
${job}    steps:
      ${step}

  # The summary of the jobs
  ci-ok:
    name: ${name}
${summary}    needs: ${needs}
    runs-on: ubuntu-latest
    steps:
      - uses: mark1russell7/template/.github/actions/gate-summary@${COMMIT} # main
        with:
          needs: ${read}
`;

const facts = (text: string, more: Partial<RepoGates> = {}): RepoGates => ({ owner: "acme", repo: "app", packages: ["app"], required: ["CI OK"], lint: "", workflows: [{ path: ".github/workflows/ci.yml", text }], ...more });
const stateOf = (text: string, more?: Partial<RepoGates>): string => ratchetUserOf(facts(text, more)).state;

describe("ratchetUserOf", () => {
  it("counts a job that a required summary needs, and a job that is the required check", () => {
    expect(ratchetUserOf(facts(ci()))).toMatchObject({ state: "required", jobs: [{ job: "ratchet", check: "CI OK" }] });
    expect(ratchetUserOf(facts(ci({ needs: "[ci]" }), { required: ["ratchet"] }))).toMatchObject({ state: "required", jobs: [{ check: "ratchet" }] });
    expect(stateOf(ci({ name: "${{ github.event.pull_request.draft && 'Wait' || 'CI OK' }}" }))).toBe("required");
  });

  it.each([
    ["the check is not required", ci(), { required: ["Security OK"] }],
    ["the summary does not need the job", ci({ needs: "[ci]" }), {}],
    ["GitHub skips the summary after a fail, and a skipped check passes", ci({ summary: "" }), {}],
    ["a condition can skip the summary", ci({ summary: "    if: ${{ !cancelled() && needs.ci.outputs.code == 'true' }}\n" }), {}],
    ["the summary does not read the results", ci({ read: "none" }).replace("needs: none", "text: none"), {}],
  ])("gives enforced when %s", (_name, text, more) => {
    expect(stateOf(text, more)).toBe("enforced");
  });

  it.each([
    ["the mode is warn", ci({ step: `${STEP}\n        with:\n          mode: warn` })],
    ["the mode is an expression", ci({ step: `${STEP}\n        with:\n          mode: \${{ vars.MODE }}` })],
    ["the step continues after a fail", ci({ step: `${STEP}\n        continue-on-error: true` })],
    ["the job continues after a fail", ci({ job: "    continue-on-error: true\n" })],
    ["a condition can skip the job", ci({ job: "    if: vars.RATCHET == 'on'\n" })],
    ["the workflow does not start for a pull request", ci({ on: "push" })],
  ])("gives shown when %s", (_name, text) => {
    expect(stateOf(text)).toBe("shown");
  });

  it("gives none with no job, and counts the local action and the script lint only in the atlas", () => {
    const local = ci({ step: "- uses: ./.github/actions/ratchet" });
    const none = ci({ step: "- run: pnpm test" });
    const lint = "node packages/atlas/src/cli.ts ratchet";
    expect([stateOf(none), stateOf(local), stateOf(none, { lint })]).toEqual(["none", "none", "none"]);
    expect([stateOf(local, { repo: "codeatlas" }), stateOf(none, { repo: "codeatlas", lint }), stateOf(none, { repo: "codeatlas", lint: `${lint} --warn` })]).toEqual(["required", "required", "none"]);
  });

  it("does not count a step that continues after a fail as enforced in the catalog", () => {
    const enforced = (text: string): (boolean | undefined)[] => gateStepsOf("ci.yml", text).map((step) => step.enforced);
    expect([enforced(ci()), enforced(ci({ step: `${STEP}\n        continue-on-error: true` })), enforced(ci({ job: "    continue-on-error: true\n" }))]).toEqual([[true], [false], [false]]);
  });
});

const ruleset = (context: string, more: object = {}): Parameters<typeof requiredChecks>[0][number] => ({
  name: context,
  enforcement: "ACTIVE",
  target: "BRANCH",
  conditions: { refName: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
  rules: { nodes: [{ parameters: { requiredStatusChecks: [{ context }] } }, { parameters: null }] },
  ...more,
});

describe("requiredChecks", () => {
  it("reads only the active rulesets that hold the default branch", () => {
    const refName = (include: string[], exclude: string[] = []): object => ({ conditions: { refName: { include, exclude } } });
    const rows = [ruleset("B"), ruleset("A", refName(["refs/heads/ma*"])), ruleset("off", { enforcement: "DISABLED" }), ruleset("tag", { target: "TAG" }), ruleset("other", refName(["refs/heads/dev"])), ruleset("out", refName(["~ALL"], ["refs/heads/main"]))];
    expect(requiredChecks(rows, "main")).toEqual(["A", "B"]);
  });
});

const node = (name: string, text: string | null, more: object = {}): object => ({
  name,
  defaultBranchRef: { name: "main" },
  rulesets: { totalCount: 1, nodes: [ruleset("CI OK")] },
  manifest: { text: JSON.stringify({ name, scripts: { lint: "x" } }), isTruncated: false },
  packages: { entries: [{ name: "core", type: "tree" }, { name: "README.md", type: "blob" }] },
  workflows: { entries: [{ name: "ci.yml", type: "blob", object: { text, isTruncated: text === null } }] },
  ...more,
});
const reply = (nodes: readonly object[], endCursor: string | null = null): string => JSON.stringify({ data: { repositoryOwner: { repositories: { pageInfo: { hasNextPage: endCursor !== null, endCursor }, nodes } } } });
const NONE = ci({ step: "- run: pnpm test" }).replace(/ {2}ratchet:[\s\S]*?\n\n/, "").replace("[ci, ratchet]", "[ci]");

/** A shared CI with no ratchet, and one that runs it in a job of its own. The caller gives the mode as the input `ratchet`. */
const SHARED = "on:\n  workflow_call:\njobs:\n  checks:\n    steps:\n      - run: pnpm test\n";
const SHARED_RATCHET = `on:
  workflow_call:
    inputs:
      ratchet:
        type: string
        default: fail
jobs:
  checks:
    steps:
      - run: pnpm test
  ratchet:
    if: github.event_name == 'pull_request'
    steps:
      ${STEP}
        with:
          mode: \${{ inputs.ratchet }}
`;
const fileReply = (text: string | null): string => JSON.stringify({ data: { repository: { object: text === null ? null : { text, isTruncated: false } } } });
/** This function adds the read of a shared workflow to a scripted reply of the repositories. */
const served = (repositories: GraphqlCall, text: string | null = SHARED): GraphqlCall => async (query, variables) => (variables["file"] === undefined ? await repositories(query, variables) : fileReply(text));

/** The scripted owners: a page with a cursor, a repository with no full read, one with no package, and an owner that fails. */
const github: GraphqlCall = served(async (_query, { login, after }) => {
  if (login === "broken") throw new Error("HTTP 502\nmore");
  if (after === undefined) return reply([node("app", ci()), node("cut", null)], "next");
  return reply([node("tool", NONE), node("docs", NONE, { manifest: null, packages: null }), node("open", NONE, { rulesets: { totalCount: 0, nodes: [] } }), node("bad", "jobs: [")]);
});

describe("ratchetUse", () => {
  it("counts the repositories with a gated package and the ones that require the ratchet, and names each one with no read", async () => {
    const { report } = await ratchetUse(["acme", "broken"], github);
    expect(report).toMatchObject({ repositories: 5, gated: 2, requiring: 1, ungated: ["acme/open"] });
    expect(report.users.map((user) => [user.repo, user.packages, user.state])).toEqual([["app", 2, "required"], ["tool", 2, "none"]]);
    expect(report.unread).toEqual([{ name: "acme/cut", cause: "GitHub gave no full text of ci.yml" }, { name: "broken", cause: "HTTP 502" }, { name: "acme/bad", cause: "The workflow does not parse: .github/workflows/ci.yml" }]);
    const markdown = ratchetUseMarkdown(report);
    expect(markdown).toContain("2 of 5 public repositories hold a gated package. 1 of them run the ratchet in a required check.");
    expect(markdown).toContain("| `acme/app` | 2 | CI OK | required | `.github/workflows/ci.yml` ratchet |");
    expect(markdown).toContain("- Not gated: `acme/open`.");
  });

  it("refuses a part of a read: an error next to data, a missing cursor, and rulesets that GitHub left out", async () => {
    const cause = async (text: string): Promise<string | undefined> => (await gatesOfOwners(["acme"], async () => text)).unread[0]?.cause;
    expect(await cause(JSON.stringify({ ...JSON.parse(reply([])), errors: [{ message: "a part" }] }))).toBe("a part");
    expect(await cause(reply([]).replace('"hasNextPage":false', '"hasNextPage":true'))).toContain("no cursor");
    expect(await cause(JSON.stringify({ data: { repositoryOwner: null } }))).toContain("no owner");
    expect(await cause(reply([node("app", ci(), { rulesets: { totalCount: 60, nodes: [] } })]))).toBe("GitHub gave 0 of 60 rulesets.");
  });

  it("has one span with the counts, a gauge for each state only with a whole read, and a log record for a missing read", async () => {
    const capture = captureTelemetry();
    capture.register();
    try {
      await ratchetUse(["acme"], github);
      const first = await capture.metricPoints();
      // A read with a missing part has no gauge: its 0 is not a count
      expect([RATCHET_USE_METRIC, RATCHET_USE_DURATION_METRIC].map((name) => first.some((point) => point.name === name))).toEqual([false, true]);
      await ratchetUse(["acme"], served(async () => reply([node("app", ci()), node("tool", NONE)])));
      const span = (await capture.spans()).find((one) => one.name === "codeatlas.ratchet.use");
      expect(span?.attributes).toMatchObject({ "codeatlas.ratchet.use.gated": 2, "codeatlas.ratchet.use.requiring": 1, "codeatlas.ratchet.use.unread": 2 });
      const all = [...first, ...(await capture.metricPoints())];
      expect(new Set(all.filter((point) => point.name === RATCHET_USE_DURATION_METRIC).map((point) => point.attributes["codeatlas.ratchet.use.outcome"]))).toEqual(new Set(["no-read", "ok"]));
      const points = all.filter((point) => point.name === RATCHET_USE_METRIC);
      expect(points.map((point) => point.attributes["codeatlas.ratchet.state"])).toEqual(["required", "enforced", "shown", "none"]);
      expect((await capture.logRecords()).map((log) => log.severityText)).toEqual(["WARN"]);
    } finally {
      await capture.shutdown();
    }
  });

  it("answers as the procedure atlas.ratchetUse", async () => {
    const db = new Catalog(":memory:");
    try {
      const tools = atlasTools(queryOf(db.db), { github: async (args) => await github("", args.some((arg) => arg.startsWith("file=")) ? { file: "ci" } : args.includes("after=next") ? { after: "next" } : {}) });
      const answer = await callerOf(tools.module)(["atlas", "ratchetUse"], {});
      expect(answer).toMatchObject({ gated: 4, requiring: 2 });
      expect(answer).not.toHaveProperty("repos");
    } finally {
      db.close();
    }
  });
});

describe("a shared workflow", () => {
  const use = async (text: string, shared: string | null): Promise<Awaited<ReturnType<typeof ratchetUse>>["report"]> => (await ratchetUse(["acme"], served(async () => reply([node("app", text)]), shared))).report;
  const warns = NONE.replace(/(uses: .*reusable-ci.*)/, "$1\n    with:\n      ratchet: warn");

  it("counts for a repository that calls it, with the job of the caller", async () => {
    expect((await use(NONE, SHARED)).users[0]?.state).toBe("none");
    const report = await use(NONE, SHARED_RATCHET);
    expect(report).toMatchObject({ gated: 1, requiring: 1 });
    expect(report.users[0]?.jobs).toEqual([{ path: ".github/workflows/ci.yml", job: "ci", state: "required", check: "CI OK" }]);
  });

  it.each([
    ["the caller gives warn", warns, SHARED_RATCHET],
    ["the default is warn", NONE, SHARED_RATCHET.replace("default: fail", "default: warn")],
    ["the input is not known", NONE, SHARED_RATCHET.replace("inputs.ratchet", "inputs.other")],
    ["a condition can skip the job", NONE, SHARED_RATCHET.replace("github.event_name == 'pull_request'", "inputs.on")],
    ["the job continues after a fail", NONE, SHARED_RATCHET.replace("    if: github", "    continue-on-error: true\n    if: github")],
  ])("gives shown when %s", async (_name, text, shared) => {
    expect((await use(text, shared)).users[0]?.state).toBe("shown");
  });

  /** A shared CI whose job ratchet needs a job that starts only on a dispatched run. GitHub skips that job on a pull request. */
  const withPull = (condition: string): string =>
    SHARED_RATCHET.replace("jobs:\n", "jobs:\n  pull:\n    if: github.event_name == 'workflow_dispatch'\n    steps:\n      - run: gh pr view\n").replace("    if: github.event_name == 'pull_request'\n", `    needs: pull\n    if: ${condition}\n`);

  it("counts a job with a condition that is true for each pull request and for some other runs", async () => {
    const condition = "${{ !cancelled() && (github.event_name == 'pull_request' || needs.pull.outputs.found == 'true') }}";
    expect((await use(NONE, withPull(condition))).users[0]?.state).toBe("required");
  });

  it("does not count a job that GitHub skips together with the job that it needs", async () => {
    expect((await use(NONE, withPull("github.event_name == 'pull_request'"))).users[0]?.state).toBe("shown");
    const own = NONE.replace("  ci:\n", "  plan:\n    if: vars.PLAN == 'on'\n    steps:\n      - run: pnpm plan\n  ci:\n    needs: plan\n");
    expect((await use(own, SHARED_RATCHET)).users[0]?.state).toBe("shown");
  });

  it("shows the result of a patch of the shared workflow with a file in its place, at each pin", async () => {
    const place = "mark1russell7/template/.github/workflows/reusable-ci.yml";
    const call = served(async () => reply([node("app", NONE)]), SHARED);
    const before = await withShared(await gatesOfOwners(["acme"], call), call);
    expect(ratchetUseOf(before).requiring).toBe(0);
    expect(ratchetUseOf(withReplacement(before, { place, text: SHARED_RATCHET })).requiring).toBe(1);
    expect(ratchetUseOf(before).requiring).toBe(0);
    expect(() => withReplacement(before, { place: "acme/none/.github/workflows/ci.yml", text: SHARED_RATCHET })).toThrow("No repository has or calls the workflow");
    // The command does the same with a file, and it refuses an option that is not complete
    const [file, out] = [join(folder, "shared.yml"), join(folder, "replay.json")];
    writeFileSync(file, SHARED_RATCHET);
    expect(await ratchetUseCommand(["--out", out, "--require", "--replace", `${place}=${file}`], call)).toBe(0);
    expect(await ratchetUseCommand(["--out", out, "--require"], call)).toBe(1);
    expect(await ratchetUseCommand(["--out", out, "--replace", place], call)).toBe(1);
    // The file also takes the place of the workflow in its own repository
    const own = withReplacement(before, { place: "acme/app/.github/workflows/ci.yml", text: "on: push\njobs: {}\n" });
    expect(own.repos[0]?.workflows.find((one) => one.path.endsWith("/ci.yml"))?.text).toBe("on: push\njobs: {}\n");
  });

  it("counts through a workflow of the same repository, and stops for a workflow that calls itself", async () => {
    const path = ".github/workflows/ci.yml";
    const pull = NONE.replace(/uses: .*reusable-ci.*/, `uses: ./${path}`);
    const called = (uses: string): string => `on:\n  workflow_call:\njobs:\n  ci:\n    uses: ${uses}\n`;
    const both = (uses: string): RepoGates => facts(pull, { workflows: [{ path: ".github/workflows/pull.yml", text: pull }, { path, text: called(uses) }] });
    const shared = `mark1russell7/template/.github/workflows/reusable-ci.yml@${COMMIT}`;
    const [repo] = (await withShared({ repos: [both(shared)], unread: [] }, async () => fileReply(SHARED_RATCHET))).repos;
    expect(ratchetUserOf(repo ?? both(shared))).toMatchObject({ state: "required", jobs: [{ path: ".github/workflows/pull.yml", job: "ci", check: "CI OK" }, { path, state: "shown" }] });
    expect(ratchetUserOf(both(`./${path}`)).state).toBe("none");
  });

  it("does not count the local action, which is an action of the caller", async () => {
    expect((await use(NONE, SHARED_RATCHET.replace(/uses: metrograph.*/, "uses: ./.github/actions/ratchet"))).users[0]?.state).toBe("none");
  });

  it("gives no read, and no state, when GitHub has no text of it", async () => {
    expect(await use(NONE, null)).toMatchObject({ gated: 0, unread: [{ name: "acme/app", cause: expect.stringMatching(/reusable-ci\.yml@c{40}: GitHub gave no full text/) }] });
  });

  it("is read one time for all callers, at the commit of the call, and not for a repository with no gated package", async () => {
    const files: string[] = [];
    const call: GraphqlCall = async (_query, { owner, name, file }) => {
      files.push(`${owner}/${name} ${file}`);
      return fileReply(SHARED);
    };
    const other = NONE.replaceAll(COMMIT, "d".repeat(40));
    await withShared({ repos: [facts(NONE), facts(NONE, { repo: "two" }), facts(other, { required: [] }), facts(ci({ on: "push" }).replaceAll(COMMIT, "e".repeat(40)))], unread: [] }, call);
    expect(files).toEqual([`mark1russell7/template ${COMMIT}:.github/workflows/reusable-ci.yml`]);
  });
});

describe("the patches", () => {
  /** This function applies a patch with git in a new repository, and gives the new text of the workflow. */
  function applied(text: string, path = ".github/workflows/ci.yml"): string {
    const root = repos.with({ [path]: text });
    execFileSync("git", ["-C", root, "apply", "-"], { input: ratchetPatch({ workflows: [{ path, text }] }, COMMIT), stdio: "pipe" });
    return readFileSync(join(root, path), "utf8");
  }

  it.each([
    ["a list on one line", NONE],
    ["one job", NONE.replace("[ci]", "ci")],
    ["a list on more lines", NONE.replace("needs: [ci]", "needs:\n      - ci")],
    ["lines that end with CR LF", NONE.replaceAll("\n", "\r\n")],
  ])("put the ratchet into the required check with %s", (_name, text) => {
    expect(stateOf(text)).toBe("none");
    const after = applied(text);
    expect(stateOf(after)).toBe("required");
    expect(after.includes("\r\n")).toBe(text.includes("\r\n"));
  });

  it("use the pins of the workflow, and stop for a workflow that they do not know", () => {
    const pinned = NONE.replace("jobs:\n", `jobs:\n  build:\n    steps:\n      - uses: actions/checkout@${"d".repeat(40)} # v9\n`);
    expect(applied(pinned)).toContain(`      - uses: actions/checkout@${"d".repeat(40)} # v9\n        with:\n          persist-credentials: false\n          fetch-depth: 0`);
    expect(() => applied(NONE.replace("    needs: [ci]\n", ""))).toThrow("needs");
    expect(() => applied(ci())).toThrow("already");
    expect(() => applied(NONE.trimEnd())).toThrow("no line end");
    expect(() => applied(NONE.replace("CI OK", "Other"))).toThrow("No workflow");
  });

  it("come from the command, one for each repository that does not require the ratchet", async () => {
    const lines: string[] = [];
    const write = vi.spyOn(process.stderr, "write").mockImplementation((text) => lines.push(String(text)) > 0);
    try {
      const options = ["--out", join(folder, "use.json"), "--markdown", join(folder, "use.md"), "--patches", folder];
      expect(await ratchetUseCommand(options, github)).toBe(2);
      expect(await ratchetUseCommand([...options, "--commit", COMMIT], async (query, variables) => await github(query, { ...variables, login: "acme" }))).toBe(1);
    } finally {
      write.mockRestore();
    }
    expect(JSON.parse(readFileSync(join(folder, "use.json"), "utf8"))).toMatchObject({ gated: 4, requiring: 2 });
    expect(readFileSync(join(folder, LOGINS[0] ?? "", "tool.patch"), "utf8")).toContain("+    needs: [ci, ratchet]");
    expect(() => readFileSync(join(folder, LOGINS[0] ?? "", "app.patch"))).toThrow();
    const whole = async (text: string, ...more: string[]): Promise<number> => await ratchetUseCommand(["--out", join(folder, "whole.json"), ...more], served(async () => reply([node("app", text)])));
    expect([await whole(NONE), await whole(NONE, "--require"), await whole(ci(), "--require")]).toEqual([0, 1, 0]);
    // A repository that loses its ruleset leaves both counts, so the gate reads its name
    const lost = served(async () => reply([node("app", ci()), node("open", ci(), { rulesets: { totalCount: 0, nodes: [] } })]));
    expect(await ratchetUseCommand(["--out", join(folder, "lost.json"), "--require"], lost)).toBe(1);
    expect(lines.join("")).toContain("2 of 4 repositories with a gated package run the ratchet in a required check");
  });
});
