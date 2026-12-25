/**
 * The context of a change in a local checkout: the changed functions, the functions that each one calls and the functions
 * that call it. An agent that reviews a diff reads it, because a guard outside the diff can stop a fault that the diff shows.
 *
 * Git gives the files of the two commits, so the worktree has no effect on the answer. The entry `./context` of
 * `@mark1russell7/code-shape` finds the functions and renders the text.
 */
import { codeContext, isCode, renderContext, resolveImport, type CodeFile } from "@mark1russell7/code-shape/context";
import { diagnostics } from "@mark1russell7/otel-ts/log";
import { metrics } from "@opentelemetry/api";
import { treeOf } from "./blobs.ts";
import { ATLAS_SCOPE } from "./gh.ts";
import { changedFiles, changeRange, git, textsOfBlobs, type ChangeRange } from "./ratchet.ts";
import { isSource, MAX_BYTES, TEST } from "./scan.ts";
import { spanOf } from "./span.ts";

const diagnostic = diagnostics(ATLAS_SCOPE);

/** The tokens of the blocks of a context with no given budget. */
export const CONTEXT_BUDGET = 8000;

/** The metric that counts the callers and the callees of a context, by their state: `shown` or `dropped`. */
export const CONTEXT_PARTS_METRIC: string = "codeatlas.context.parts";

/** The metric of the duration of a context, in seconds. */
export const CONTEXT_DURATION_METRIC: string = "codeatlas.context.duration";

/** The options of `changeContext`. */
export interface ChangeContextOptions {
  /** The folder of the checkout. */
  readonly root: string;
  /** The branch or commit that the change goes into. The default is `defaultBase`. */
  readonly base?: string | undefined;
  /** The changed commit. The default is `HEAD`. */
  readonly head?: string | undefined;
  /** The most tokens of the blocks. The default is `CONTEXT_BUDGET`. */
  readonly budget?: number | undefined;
}

/** The context of a change. */
export interface ChangeContext extends ChangeRange {
  /** The changed sources outside the tests. */
  readonly files: number;
  /** The changed functions of these files. */
  readonly changed: number;
  /** The changed functions that have a caller or a callee. */
  readonly functions: number;
  /** The callers and callees that the text shows. */
  readonly blocks: number;
  /** The callers and callees that did not fit in the budget. */
  readonly dropped: number;
  /** The estimate of the tokens of the text. */
  readonly tokens: number;
  /** The list of the changed functions, then one block of code for each caller and callee. It is empty with nothing to show. */
  readonly text: string;
}

/** A file that the scan of a context reads: a source outside the tests, with a size that a person writes. */
const isRead = (path: string, bytes = 0): boolean => isSource(path) && isCode(path) && !TEST.test(path) && bytes <= MAX_BYTES;

/** The section of a new file: `codeContext` takes each of its functions as changed. */
const NEW_FILE = "new file mode 100644\n";

/** This function gives the section of the diff of each path that is on the two sides. The paths are in the order of git. */
async function sectionsOf(root: string, { base, head }: ChangeRange, paths: readonly string[]): Promise<Map<string, string>> {
  if (paths.length === 0) return new Map<string, string>();
  const patch = await git(root, ["--literal-pathspecs", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--unified=3", base, head, "--", ...paths]);
  // Each line of code has a mark before it, so only a header starts with this word
  const sections = patch.split(/^(?=diff --git )/m).filter((section) => section !== "");
  if (sections.length !== paths.length) throw new Error(`git diff gave ${sections.length} files, and the change has ${paths.length}`);
  return new Map(paths.map((path, i) => [path, sections[i] ?? ""]));
}

async function read({ root, base, head, budget = CONTEXT_BUDGET }: ChangeContextOptions): Promise<ChangeContext> {
  const range = await changeRange({ root, base, head });
  const tree = treeOf(root, range.head).filter((entry) => isRead(entry.path, entry.bytes));
  const blobs = new Map(tree.map((entry) => [entry.path, entry.blob]));
  const texts = await textsOfBlobs(root, blobs.values());
  // A change of the mode only has the same blob on the two sides
  const files = (await changedFiles(root, range)).filter((file) => blobs.has(file.path) && file.before !== file.after);
  const sections = await sectionsOf(root, range, files.filter((file) => file.before !== null).map((file) => file.path));
  const diffs = new Map(files.map((file) => [file.path, sections.get(file.path) ?? NEW_FILE]));
  const code = tree.map((entry): CodeFile => ({ path: entry.path, text: texts.get(entry.blob) ?? "" }));
  const context = codeContext({ changed: code.filter((file) => diffs.has(file.path)), diffs, code, resolve: (folder, specifier) => resolveImport(folder, specifier, (path) => blobs.has(path)) });
  return { ...range, files: files.length, changed: context.functions.length, ...renderContext(context, [...diffs.keys()], budget, range.head) };
}

/**
 * This function gives the context of the change from `base` to `head` in the checkout `root`. It throws when git cannot give
 * the two commits, for example in a clone with a cut history. Each context has one span and one point of the duration.
 */
export async function changeContext(options: ChangeContextOptions): Promise<ChangeContext> {
  const meter = metrics.getMeter(ATLAS_SCOPE);
  const parts = meter.createCounter(CONTEXT_PARTS_METRIC, { unit: "{part}", description: "The callers and the callees of the changed functions." });
  const duration = meter.createHistogram(CONTEXT_DURATION_METRIC, { unit: "s", description: "The duration of the context of a change." });
  const started = performance.now();
  let result: "ok" | "error" = "error";
  try {
    return await spanOf("codeatlas.context", async (span) => {
      const context = await read(options);
      result = "ok";
      span.setAttributes({ "codeatlas.context.files": context.files, "codeatlas.context.changed": context.changed, "codeatlas.context.blocks": context.blocks, "codeatlas.context.dropped": context.dropped, "codeatlas.context.tokens": context.tokens });
      parts.add(context.blocks, { "codeatlas.context.part": "shown" });
      parts.add(context.dropped, { "codeatlas.context.part": "dropped" });
      if (context.dropped > 0) diagnostic.warn(`${context.dropped} callers and callees did not fit in the budget of the context.`, { "codeatlas.context.dropped": context.dropped });
      return context;
    });
  } finally {
    duration.record((performance.now() - started) / 1000, { "codeatlas.context.result": result });
  }
}
