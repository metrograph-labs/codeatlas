/** The changed lines of a unified diff, and the target of a relative import. */
import { posix } from "node:path";

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
/** The first characters of the lines of a hunk, with the count of lines that each one adds to the place after the change. */
const STEPS: ReadonlyMap<string, number> = new Map([["+", 1], [" ", 1], ["-", 0], ["\\", 0]]);

/**
 * This function gives the lines after the change that the section of one file in a unified diff changes. They are each added
 * line, and the line at the place of each removed line. A new file changes each of its lines: the function gives null for it.
 */
export function changedLines(section: string): Set<number> | null {
  if (/^new file mode /m.test(section)) return null;
  const lines = new Set<number>();
  // The line after the change, or 0 outside the hunks
  let line = 0;
  for (const text of section.split("\n")) {
    const hunk = HUNK.exec(text);
    const mark = text[0] ?? "";
    if (hunk !== null) line = Math.max(1, Number(hunk[1]));
    if (hunk !== null || line === 0) continue;
    if (mark === "+" || mark === "-") lines.add(line);
    const step = STEPS.get(mark);
    line = step === undefined ? 0 : line + step;
  }
  return lines;
}

const EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"];

/**
 * This function gives the path that a relative import names, or null. It tries the extensions and the index files that a
 * bundler tries, and an import of `./a.js` can name `a.ts`. `fromDir` is the folder of the importer, and `has` tells if a path is there.
 */
export function resolveImport(fromDir: string, specifier: string, has: (path: string) => boolean): string | null {
  const full = posix.normalize(posix.join(fromDir, specifier.split(/[?#]/, 1)[0] ?? ""));
  if (full === ".." || full.startsWith("../")) return null;
  const stems = new Set([full, full.replace(/\.[mc]?jsx?$/, "")]);
  const names = [...stems].flatMap((stem) => [stem, ...EXTENSIONS.map((extension) => stem + extension)]);
  return [...names, ...EXTENSIONS.map((extension) => `${full}/index${extension}`)].find(has) ?? null;
}
