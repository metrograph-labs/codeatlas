/**
 * The conditions of the jobs and the steps of a workflow on a pull request (CA18 of `docs/ROADMAP.md`). GitHub gives the
 * state "skipped" to a job that its condition stops, and a skipped job passes a check of the ruleset. Thus a gate holds a
 * pull request only when its job starts on each pull request.
 *
 * The rule `mutation-plan` of `@mark1russell7/conventions` has a walk like this one, but the package does not export it.
 * When it does, this module takes that walk.
 */
import { evaluateExpression } from "@mark1russell7/conventions";

/** The fields of a job that tell if it starts. */
export interface ConditionalJob {
  readonly if?: unknown;
  readonly needs?: string | readonly string[] | null | undefined;
}

/** A condition with one of these functions replaces the rule of GitHub that each needed job must pass. */
const STATUS_FUNCTION = /\b(?:always|cancelled|failure|success)\s*\(/i;

/** This function gives the jobs that a job needs. */
export const needsOf = (job: ConditionalJob): readonly string[] => (typeof job.needs === "string" ? [job.needs] : (job.needs ?? []));

/**
 * This function tells if a condition is true on each pull request with a run that nobody cancels. A condition that reads
 * another value, for example a variable or the draft state, is not known, so it gives false.
 */
export function holdsOnPull(condition: unknown): boolean {
  if (condition === undefined || condition === null) return true;
  const text = String(condition).trim();
  const body = /^\$\{\{([\s\S]*)\}\}$/.exec(text)?.[1] ?? text;
  const known = body.replace(/\balways\s*\(\s*\)/gi, "true").replace(/\bcancelled\s*\(\s*\)/gi, "false");
  return evaluateExpression(known, "pull_request")?.truthy === true;
}

/**
 * This function tells if the job `id` starts on each pull request. With no status function in its condition, GitHub skips
 * the job when it skips one job of its chain of needs. A job with a status function between the two does not stop that.
 */
export function startsOnPull(id: string, jobs: Readonly<Record<string, ConditionalJob>>): boolean {
  const job = jobs[id];
  if (job === undefined || !holdsOnPull(job.if)) return false;
  return STATUS_FUNCTION.test(String(job.if ?? "")) || chainOf(id, jobs).every((need) => startsOnPull(need, jobs));
}

/** This function gives each job that the job `id` needs, also through another job. */
function chainOf(id: string, jobs: Readonly<Record<string, ConditionalJob>>): readonly string[] {
  const chain = new Set(needsOf(jobs[id] ?? {}));
  // A set gives the members that come in the loop too
  for (const need of chain) for (const next of needsOf(jobs[need] ?? {})) chain.add(next);
  return [...chain];
}
