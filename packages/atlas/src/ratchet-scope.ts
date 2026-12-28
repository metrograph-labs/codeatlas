/**
 * The scope of the ratchet: the files that it reads, and the functions that it counts after the exceptions. A source
 * that a person wrote is in the scope. The scan of the atlas can leave it out for its folder or its size.
 */
import { placeOf, type RatchetFunction, type RatchetValues } from "./ratchet-function.ts";
import { isSource, PUBLISHED_MAX_BYTES, TEST } from "./scan.ts";

/** A larger file with no mark of generated code has no read. The scan skips a file from 400,000 bytes, with no word. */
export const RATCHET_MAX_BYTES: number = PUBLISHED_MAX_BYTES;

const TYPESCRIPT = /\.(?:[cm]?ts|tsx)$/;

/** The folders of build output. A build writes JavaScript there, so a TypeScript file in one is a source. */
const OUTPUT_FOLDER = /(?<=^|\/)(?:build|dist|coverage|out)\//g;

/** This function tells if the ratchet reads a file: a source outside the tests, also TypeScript in a build folder. */
export function isRatchetSource(file: string): boolean {
  return !TEST.test(file) && isSource(TYPESCRIPT.test(file) ? file.replaceAll(OUTPUT_FOLDER, "") : file);
}

const lower = (a: RatchetValues, b: RatchetValues): RatchetValues => ({ cognitive: Math.min(a.cognitive, b.cognitive), cyclomatic: Math.min(a.cyclomatic, b.cyclomatic), depth: Math.min(a.depth, b.depth) });

/**
 * This function leaves out the functions with an exception, before and after a change. `pairs` gives the earlier form of
 * each function. An exception gives no room to the other functions. A function that had one does not lower the total: not when it
 * moves, goes away or loses the exception.
 */
export function countedFunctions(
  before: readonly RatchetFunction[],
  after: readonly RatchetFunction[],
  pairs: ReadonlyMap<RatchetFunction, RatchetFunction>,
  allowed: { readonly before: ReadonlySet<string>; readonly after: ReadonlySet<string> },
): { readonly before: RatchetFunction[]; readonly after: RatchetFunction[] } {
  const later = new Map([...pairs].map(([fn, old]) => [old, fn]));
  return {
    before: before.flatMap((old) => {
      const fn = later.get(old);
      if (fn !== undefined && allowed.after.has(placeOf(fn))) return [];
      if (!allowed.before.has(placeOf(old))) return [old];
      return fn === undefined ? [] : [{ ...old, values: lower(old.values, fn.values) }];
    }),
    after: after.filter((fn) => !allowed.after.has(placeOf(fn))),
  };
}
