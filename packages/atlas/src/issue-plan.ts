/**
 * The dry run of the issues of a repository (CA22 of `docs/ROADMAP.md`): the findings, the issues that are there, and the
 * steps between the two. It reads a catalog or a checkout, it reads GitHub, and it writes nothing. The command `issues`
 * and the procedure `atlas.issuePlan` both use it.
 */
import { diagnostics } from "@mark1russell7/otel-ts/log";
import { metrics } from "@opentelemetry/api";
import { factsOfRepo, treeOf } from "./blobs.ts";
import { ownerOfCheckout } from "./clone.ts";
import { FACTS_VERSION } from "./facts.ts";
import { ATLAS_SCOPE, gh, type GhCall } from "./gh.ts";
import { findingPrecision, findingsOfRepo, issuesOf, NEW_ISSUES_LIMIT, planIssues, type FindingPrecision, type FindingsRead, type IssuePlan } from "./issues.ts";
import { queryOf } from "./query.ts";
import { commitTimeOf, headOf } from "./scan.ts";
import { spanOf } from "./span.ts";
import { Catalog } from "./store.ts";

const diagnostic = diagnostics(ATLAS_SCOPE);

/** The metric that counts the steps of the plans, by the kind of the step and the kind of the finding. */
export const PLANNED_STEPS_METRIC: string = "codeatlas.issues.planned";

/** The metric of the duration of a plan, in seconds. */
export const PLAN_DURATION_METRIC: string = "codeatlas.issues.plan.duration";

/** The plan of the issues of one repository, with the facts for a person who judges it. */
export interface IssueDryRun extends IssuePlan {
  /** The owner and the name of the repository. */
  readonly repo: string;
  readonly commit: string;
  readonly findings: number;
  /** The precision of each kind of finding, from the verdicts of the owner. */
  readonly precision: readonly FindingPrecision[];
}

/**
 * This function scans the clean checkout `root` and gives its findings, or null for a repository with no commit. The
 * scan has one span.
 */
export async function scanFindings(root: string, owner: string, repo: string): Promise<FindingsRead | null> {
  return await spanOf("codeatlas.issues.scan", async (span) => {
    const db = new Catalog(":memory:");
    try {
      const { files, counts } = factsOfRepo(repo, root, db, treeOf(root));
      db.putSnapshot(repo, headOf(root), new Date().toISOString(), FACTS_VERSION, files, counts, commitTimeOf(root), ownerOfCheckout(root));
      span.setAttributes({ "codeatlas.issues.files": counts.files, "codeatlas.issues.unread": counts.errors });
      return await findingsOfRepo(queryOf(db.db), repo, owner);
    } finally {
      db.close();
    }
  });
}

/**
 * This function plans the issues of the findings `read`. It reads the issues of the repository from GitHub, and it writes
 * nothing. With no read it throws, because no finding is then not a fix.
 */
export async function planOfFindings(slug: string, read: FindingsRead | null, limit: number = NEW_ISSUES_LIMIT, call: GhCall = gh): Promise<IssueDryRun> {
  const meter = metrics.getMeter(ATLAS_SCOPE);
  const planned = meter.createCounter(PLANNED_STEPS_METRIC, { unit: "{step}", description: "The steps of the plans of the issues." });
  const duration = meter.createHistogram(PLAN_DURATION_METRIC, { unit: "s", description: "The duration of a plan of the issues." });
  const started = performance.now();
  try {
    return await spanOf("codeatlas.issues.plan", async (span) => {
      if (read === null) throw new Error(`There is no snapshot of ${slug}. No issue changes.`);
      const current = await issuesOf(slug, call);
      const plan = planIssues(read.findings, current, read.place, limit, read.unread);
      for (const step of plan.steps) planned.add(1, { "codeatlas.issues.step": step.kind, "codeatlas.finding.kind": step.key.slice(0, step.key.indexOf(":")) });
      span.setAttributes({ "codeatlas.issues.findings": read.findings.length, "codeatlas.issues.steps": plan.steps.length, "codeatlas.issues.waiting": plan.waiting, "codeatlas.issues.no_read": plan.noRead.length });
      if (plan.noRead.length > 0) diagnostic.warn(`The parser did not read a file of ${plan.noRead.length} open issues, so they stay as they are.`, { "codeatlas.issues.no_read": plan.noRead.length });
      return { repo: slug, commit: read.place.commit, findings: read.findings.length, ...plan, precision: findingPrecision(current) };
    });
  } finally {
    duration.record((performance.now() - started) / 1000);
  }
}
