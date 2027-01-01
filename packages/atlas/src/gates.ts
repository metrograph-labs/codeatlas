/**
 * The use of the gates of the atlas (CA18 and CA22 of `docs/ROADMAP.md`): which repositories run the action `ratchet` or
 * `findings` in a workflow, and with which mode. A gate that no repository runs holds no gain, so the catalog counts it.
 *
 * `gateRecordsOfRepo` reads the workflows of a checkout. `gateUse` gives the answer from the catalog.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { diagnostics } from "@mark1russell7/otel-ts/log";
import { metrics } from "@opentelemetry/api";
import { parseYaml } from "@procedures/json";
import * as z from "zod";
import { treeOf, type TreeEntry } from "./blobs.ts";
import { ATLAS_SCOPE } from "./gh.ts";
import { cell } from "./planned.ts";
import type { CatalogQuery } from "./query.ts";
import { MAX_BYTES } from "./scan.ts";
import { spanOf } from "./span.ts";

const diagnostic = diagnostics(ATLAS_SCOPE);

/** The gates of the atlas that a repository can run: the names of the actions. */
export const ATLAS_GATES = ["ratchet", "findings"] as const;
export type AtlasGate = (typeof ATLAS_GATES)[number];

/** The repository of the actions. Its own workflows use the local form of an action. */
export const ATLAS_REPO: string = "codeatlas";

/** The gauge of the repositories that enforce a gate. */
export const GATE_REPOS_METRIC: string = "codeatlas.gates.repositories";

/** One step that runs a gate. */
export interface GateStep {
  readonly path: string;
  readonly job: string;
  readonly gate: AtlasGate;
  /** The commit or branch of the action, or an empty text for the local form. */
  readonly ref: string;
  /** True when the step can stop a bad change, or keeps the issues in step. A `mode: warn` and a dry run are false. */
  readonly enforced: boolean;
}

/** The gates in the workflows of one repository. `error` names the workflows that did not parse. */
export interface GateRecords {
  readonly steps: readonly GateStep[];
  readonly error: string | null;
}

const Scalar = z.union([z.string(), z.number(), z.boolean()]).nullable();

/** The part of a workflow that tells which gates it runs. The other fields stay unread. */
const Workflow = z.object({
  on: z.unknown(),
  jobs: z
    .record(z.string(), z.object({ "continue-on-error": Scalar.optional(), steps: z.array(z.object({ uses: z.string().optional(), "continue-on-error": Scalar.optional(), with: z.record(z.string(), Scalar).nullish() })).nullish() }))
    .nullish(),
});

const USES = /^(?:metrograph-labs\/codeatlas\/|\.\/)\.github\/actions\/(ratchet|findings)(?:@(\S+))?$/;

/** This function tells if the workflow starts for a pull request. The value `on` is a name, a list of names or an object. */
export function onPullRequest(on: unknown): boolean {
  if (typeof on === "string") return on === "pull_request";
  if (Array.isArray(on)) return on.includes("pull_request");
  return typeof on === "object" && on !== null && "pull_request" in on;
}

/** This function tells if a job or a step passes after its own fail. An expression is not known, so it counts too. */
export const passesOnFail = (value: unknown): boolean => value !== undefined && value !== null && value !== false;

/** The rule of each gate that tells if a step enforces it. An input that is an expression is not known, so it does not count. */
const ENFORCED: Readonly<Record<AtlasGate, (inputs: Readonly<Record<string, unknown>>, on: unknown) => boolean>> = {
  // An expression can give warn, so only the text fail or no text counts
  ratchet: (inputs, on) => onPullRequest(on) && [undefined, "fail"].includes(inputs["mode"] as string | undefined),
  findings: (inputs) => String(inputs["apply"]) === "true",
};

/**
 * This function gives the steps of the text of one workflow that run a gate. With `local`, the local form
 * `./.github/actions/<gate>` counts too. It throws when the text is not a workflow.
 */
export function gateStepsOf(path: string, text: string, local = false): GateStep[] {
  const workflow = Workflow.parse(parseYaml(text));
  return Object.entries(workflow.jobs ?? {}).flatMap(([job, { steps, "continue-on-error": soft }]) =>
    (steps ?? []).flatMap((step): GateStep[] => {
      const match = USES.exec(step.uses ?? "");
      if (match === null || (step.uses?.startsWith("./") === true && !local)) return [];
      const gate = match[1] as AtlasGate;
      return [{ path, job, gate, ref: match[2] ?? "", enforced: ENFORCED[gate](step.with ?? {}, workflow.on) && (gate === "findings" || !(passesOnFail(soft) || passesOnFail(step["continue-on-error"]))) }];
    }),
  );
}

const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;

/** This function gives the gates in the workflows of the clean checkout `root` of the repository `name`. */
export function gateRecordsOfRepo(name: string, root: string, tree: readonly TreeEntry[] = treeOf(root)): GateRecords {
  const steps: GateStep[] = [];
  const failed: string[] = [];
  for (const entry of tree) {
    if (!WORKFLOW.test(entry.path) || entry.bytes > MAX_BYTES) continue;
    try {
      steps.push(...gateStepsOf(entry.path, readFileSync(join(root, entry.path), "utf8"), name === ATLAS_REPO));
    } catch {
      failed.push(entry.path);
    }
  }
  return { steps, error: failed.length === 0 ? null : `The workflow does not parse: ${failed.join(", ")}` };
}

/** One repository that runs a gate. */
export interface GateUser {
  readonly repo: string;
  /** True when one step or more enforces the gate. */
  readonly enforced: boolean;
  readonly steps: readonly Omit<GateStep, "gate" | "enforced">[];
}

/** The use of one gate. */
export interface GateUse {
  readonly gate: AtlasGate;
  readonly users: readonly GateUser[];
  /** The repositories with a package and with no step of the gate. */
  readonly without: readonly string[];
}

/** The use of all gates, with the repositories whose workflows did not get a full read. */
export interface GateReport {
  readonly gates: readonly GateUse[];
  readonly unread: readonly { readonly repo: string; readonly cause: string }[];
}

/**
 * This function gives the repositories that run each gate, from the current snapshots. A repository with no package needs no
 * gate, so it does not count. A repository with a workflow that did not parse is in `unread`, and not in `without`.
 */
export async function gateUse(q: CatalogQuery): Promise<GateReport> {
  return await spanOf("codeatlas.gates", async (span) => {
    const packages = await q.selectFrom("current_manifest").select("repo").distinct().orderBy("repo").execute();
    const runs = await q.selectFrom("current_snapshot as s").leftJoin("gate_run as g", "g.snapshot", "s.id").select(["s.repo as repo", "g.snapshot as read", "g.error as error"]).orderBy("repo").execute();
    const rows = await q.selectFrom("current_snapshot as s").innerJoin("gate_step as g", "g.snapshot", "s.id").select(["s.repo as repo", "g.path as path", "g.job as job", "g.gate as gate", "g.ref as ref", "g.enforced as enforced"]).orderBy("repo").orderBy("path").orderBy("g.n").execute();
    const unread = runs.flatMap((run) => (run.read === null ? [{ repo: run.repo, cause: "The catalog has no read of the workflows." }] : run.error === null ? [] : [{ repo: run.repo, cause: run.error }]));
    const notRead = new Set(unread.map((row) => row.repo));
    const gauge = metrics.getMeter(ATLAS_SCOPE).createGauge(GATE_REPOS_METRIC, { unit: "{repository}", description: "The repositories that enforce a gate of the atlas." });
    const gates = ATLAS_GATES.map((gate): GateUse => {
      const byRepo = Map.groupBy(rows.filter((row) => row.gate === gate), (row) => row.repo);
      const users = [...byRepo].map(([repo, steps]): GateUser => ({ repo, enforced: steps.some((step) => step.enforced === 1), steps: steps.map(({ path, job, ref }) => ({ path, job, ref })) }));
      gauge.record(users.filter((user) => user.enforced).length, { "codeatlas.gate": gate });
      return { gate, users, without: packages.map((row) => row.repo).filter((repo) => !byRepo.has(repo) && !notRead.has(repo)) };
    });
    span.setAttributes({ "codeatlas.gates.repositories": packages.length, "codeatlas.gates.unread": unread.length });
    if (unread.length > 0) diagnostic.warn(`The workflows of ${unread.length} repositories have no full read, so their gates are not known.`, { "codeatlas.gates.unread": unread.length });
    return { gates, unread };
  });
}

/** This function writes the use of the gates as Markdown. */
export function gatesMarkdown(report: GateReport): string {
  const lines = ["## Use of the gates of the atlas", "", "A repository enforces the ratchet when a workflow of pull requests runs it with the mode fail. It enforces the findings when a step writes the issues. A gate in a shared workflow does not count here. The command `ratchet-use` counts it.", "", "| Gate | Enforced by | Only shown by | Repositories with a package and no gate |", "| --- | --- | --- | ---: |"];
  const names = (users: readonly GateUser[]): string => (users.length === 0 ? "none" : users.map((user) => `\`${user.repo}\``).join(", "));
  for (const { gate, users, without } of report.gates) lines.push(`| \`${gate}\` | ${names(users.filter((user) => user.enforced))} | ${names(users.filter((user) => !user.enforced))} | ${without.length} |`);
  if (report.unread.length > 0) lines.push("", ...report.unread.map((row) => `- Not read: \`${row.repo}\`. ${cell(row.cause)}`));
  return `${lines.join("\n")}\n`;
}
