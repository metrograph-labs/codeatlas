/**
 * The run that brings the issues of a repository in step with its findings (CA22 of `docs/ROADMAP.md`): the plan, and with
 * `apply` the steps on GitHub. The command `issues`, which the action `findings` starts, and the procedure
 * `atlas.issueSync` both use it.
 */
import { diagnostics } from "@mark1russell7/otel-ts/log";
import { originOf, ownerOfCheckout } from "./clone.ts";
import { ATLAS_SCOPE, gh, type GhCall } from "./gh.ts";
import { planOfFindings, type IssueDryRun } from "./issue-plan.ts";
import { applyIssues, NEW_ISSUES_LIMIT, type FindingsRead } from "./issues.ts";
import { repoOfRemote } from "./rescan.ts";
import { spanOf } from "./span.ts";

const diagnostic = diagnostics(ATLAS_SCOPE);

/** The answer of a run. */
export interface IssuesResult extends IssueDryRun {
  readonly applied: boolean;
  /** The address of each new issue. */
  readonly created: readonly string[];
}

/** The options of a run. */
export interface SyncOptions {
  /** The most new issues. The default is `NEW_ISSUES_LIMIT`. */
  readonly limit?: number | undefined;
  /** With true, the run writes on GitHub. */
  readonly apply: boolean;
  readonly call?: GhCall | undefined;
}

/** The command and the procedure call this function before they write. It throws when the remote `origin` of a checkout is not the repository. The issues must not show the code of another repository. */
export function checkOrigin(root: string, slug: string): void {
  const origin = originOf(root);
  const found = origin === undefined ? undefined : `${ownerOfCheckout(root)}/${repoOfRemote(origin)}`;
  if (found?.toLowerCase() !== slug.toLowerCase()) throw new Error(`The checkout ${root} is not a clone of ${slug}: its remote origin is not that repository.`);
}

/** This function plans the issues of the findings of one repository, and it does the steps with `apply`. */
export async function syncIssues(slug: string, read: FindingsRead | null, { limit = NEW_ISSUES_LIMIT, apply, call = gh }: SyncOptions): Promise<IssuesResult> {
  return await spanOf("codeatlas.issues.sync", async (span) => {
    span.setAttribute("codeatlas.issues.applied", apply);
    const plan = await planOfFindings(slug, read, limit, call);
    const created = apply ? await applyIssues(slug, plan.steps, call) : [];
    span.setAttribute("codeatlas.issues.created", created.length);
    if (apply && plan.waiting > 0) diagnostic.info(`${plan.waiting} findings have no issue, because a run makes ${limit} new issues at most.`, { "codeatlas.issues.waiting": plan.waiting });
    return { ...plan, applied: apply, created };
  });
}
