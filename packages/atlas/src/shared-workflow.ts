/**
 * The workflows that a repository calls from another repository (CA18 of `docs/ROADMAP.md`). A gate in a shared workflow
 * holds each repository that calls it, but the caller has only the field `uses`. This module reads the text of the
 * shared workflow at the commit of the call, and gives its inputs the values of the caller.
 */
import * as z from "zod";
import type { GraphqlCall } from "./pulls.ts";

/** The files that one step reads at the same time. */
const AT_ONCE = 8;

const CALL = /^([\w-]+)\/([\w.-]+)\/(\.github\/workflows\/[\w.-]+\.ya?ml)@([\w./-]+)$/;
const INPUT = /^\$\{\{\s*inputs\.([\w-]+)\s*\}\}$/;

const FILE_QUERY = `query($owner: String!, $name: String!, $file: String!) {
  repository(owner: $owner, name: $name) { object(expression: $file) { ... on Blob { text isTruncated } } }
}`;
const FileReply = z.object({
  errors: z.array(z.object({ message: z.string() })).optional(),
  data: z.object({ repository: z.object({ object: z.object({ text: z.string().nullish(), isTruncated: z.boolean().nullish() }).nullish() }).nullish() }).nullish(),
});
const Called = z.object({ workflow_call: z.object({ inputs: z.record(z.string(), z.object({ default: z.unknown() })).nullish() }).nullish() });

/** The texts of shared workflows by the field `uses` of the call, and the calls with no read, each with its cause. */
export interface SharedRead {
  readonly texts: ReadonlyMap<string, string>;
  readonly failed: ReadonlyMap<string, string>;
}

/** This function tells if the field `uses` of a job calls a workflow of a repository at a commit or a branch. */
export const isSharedCall = (uses: string): boolean => CALL.test(uses);

/** This function reads the text of one shared workflow. It throws when GitHub gives no full text. */
async function workflowTextAt(uses: string, call: GraphqlCall): Promise<string> {
  const [, owner = "", name = "", path = "", ref = ""] = CALL.exec(uses) ?? [];
  const { errors = [], data } = FileReply.parse(JSON.parse(await call(FILE_QUERY, { owner, name, file: `${ref}:${path}` })));
  if (errors.length > 0) throw new Error(errors.map((error) => error.message).join(" "));
  const blob = data?.repository?.object;
  if (typeof blob?.text !== "string" || blob.isTruncated === true) throw new Error("GitHub gave no full text.");
  return blob.text;
}

/** This function reads each shared workflow one time. A call with no read is in `failed`, and it does not stop the others. */
export async function sharedTexts(calls: readonly string[], call: GraphqlCall): Promise<SharedRead> {
  const texts = new Map<string, string>();
  const failed = new Map<string, string>();
  const all = [...new Set(calls)];
  for (let at = 0; at < all.length; at += AT_ONCE) {
    await Promise.all(
      all.slice(at, at + AT_ONCE).map(async (uses) => {
        try {
          texts.set(uses, await workflowTextAt(uses, call));
        } catch (error) {
          failed.set(uses, String(error instanceof Error ? error.message : error).split("\n")[0] ?? "");
        }
      }),
    );
  }
  return { texts, failed };
}

/** This function gives the value of each input of a shared workflow: the value of the caller, or else the default. */
export function inputsOf(on: unknown, given: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> {
  const inputs = Called.safeParse(on).data?.workflow_call?.inputs ?? {};
  return Object.fromEntries(Object.entries(inputs).map(([name, input]) => [name, given[name] ?? input.default]));
}

/** This function gives the value of a field that is one input only, for example `${{ inputs.mode }}`. Another value stays the same. */
export function filled(value: unknown, inputs: Readonly<Record<string, unknown>>): unknown {
  const name = typeof value === "string" ? INPUT.exec(value)?.[1] : undefined;
  return name !== undefined && name in inputs ? inputs[name] : value;
}
