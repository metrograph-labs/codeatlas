/**
 * The scan of Layer 1a over repositories, keyed by the git blob id of each file. One blob in two repositories
 * (a template file, a copied helper) gets one parse. A cache from an earlier run makes a rescan read only new blobs.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { factsOf, syntaxOf, FACTS_VERSION, type FileFacts } from "./facts.ts";
import { hasGeneratedHeader, headerOf, headOf, isChosen, linguistGenerated, maxBytesOf, TEST, type FileChoice } from "./scan.ts";

/** One file of the tree of a commit. */
export interface TreeEntry {
  readonly path: string;
  /** The git blob id: the SHA-1 of the bytes of the file, with the header of git. */
  readonly blob: string;
  readonly bytes: number;
}

/** One file of a repository in the catalog. */
export interface FileRecord {
  readonly repo: string;
  readonly path: string;
  readonly blob: string;
  readonly bytes: number;
  readonly test: boolean;
}

/** The facts of one blob, or the first line of the parse error. */
export type BlobFacts = { readonly ok: true; readonly facts: FileFacts } | { readonly ok: false; readonly error: string };

/** The key of the facts of a blob: the blob id, the syntax and the version of the facts. */
export function factsKey(blob: string, path: string): string {
  return `${blob}:${syntaxOf(path)}:${FACTS_VERSION}`;
}

/** The cache of the facts: a `Map`, or the catalog database (`Catalog` of `store.ts`). */
export interface FactsCache {
  has(key: string): boolean;
  set(key: string, value: BlobFacts): unknown;
}

/** The counts of one scan, for the cost gate: each blob that a parse read, and each blob that the cache gave. */
export interface ScanCounts {
  readonly files: number;
  readonly parsed: number;
  readonly reused: number;
  readonly errors: number;
  readonly bytesParsed: number;
  /** The sources over the size limit of the choice. The scan does not read them. */
  readonly tooLarge: number;
  /**
   * The files of the choice `sources` that a generator writes: a mark in the first comment (`hasGeneratedHeader`), or
   * `linguist-generated` in `.gitattributes`. They get no file record, so their code is not a copy of a source.
   */
  readonly generated: number;
}

/**
 * The files of the tree of the commit `ref`, from `git ls-tree`. The default is HEAD.
 * The blob id comes from git, so the scan hashes nothing.
 * A link (mode 120000) and a submodule (a commit) are not blobs of source: the function skips them. An empty
 * repository has no HEAD, so its tree is empty.
 */
export function treeOf(root: string, ref = "HEAD"): TreeEntry[] {
  if (ref === "HEAD" && headOf(root) === null) return [];
  const out = execFileSync("git", ["-C", root, "ls-tree", "-r", "-z", "--long", "--end-of-options", ref], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const entries: TreeEntry[] = [];
  for (const line of out.split("\0")) {
    // <mode> SP <type> SP <object> SP+ <size> TAB <path>
    const match = /^(\d+) (\w+) ([0-9a-f]+) +(\S+)\t(.*)$/s.exec(line);
    if (match === null) continue;
    const [, mode, type, blob, size, path] = match as unknown as [string, string, string, string, string, string];
    if (type !== "blob" || mode === "120000") continue;
    entries.push({ path, blob, bytes: Number(size) });
  }
  return entries;
}

/**
 * This function gives the file records of the sources of one repository, and puts the facts of each new blob in
 * `cache`. The text of a blob comes from the worktree, which must be a clean checkout of HEAD. `choice` tells which
 * files are sources: the default `sources` is the source of a repository, and `published` is the code of a package.
 */
export function factsOfRepo(repo: string, root: string, cache: FactsCache, tree: readonly TreeEntry[] = treeOf(root), choice: FileChoice = "sources"): { readonly files: FileRecord[]; readonly counts: ScanCounts } {
  const files: FileRecord[] = [];
  const maxBytes = maxBytesOf(choice);
  let parsed = 0;
  let reused = 0;
  let errors = 0;
  let bytesParsed = 0;
  let tooLarge = 0;
  let generated = 0;
  const chosen = tree.filter((entry) => isChosen(choice, entry.path));
  // The published code runs as npm installs it, also when a generator wrote it. Only a source of the repository can be a copy
  const sources = choice === "sources";
  const marked = sources ? linguistGenerated(root, tree.map((entry) => entry.path), chosen.map((entry) => entry.path)) : new Set<string>();
  for (const entry of chosen) {
    if (entry.bytes > maxBytes) {
      tooLarge++;
      continue;
    }
    if (sources && (marked.has(entry.path) || hasGeneratedHeader(headerOrEmpty(join(root, entry.path))))) {
      generated++;
      continue;
    }
    files.push({ repo, path: entry.path, blob: entry.blob, bytes: entry.bytes, test: TEST.test(entry.path) });
    const key = factsKey(entry.blob, entry.path);
    if (cache.has(key)) {
      reused++;
      continue;
    }
    let result: BlobFacts;
    try {
      result = { ok: true, facts: factsOf(entry.path, readFileSync(join(root, entry.path), "utf8")) };
    } catch (error) {
      result = { ok: false, error: String(error instanceof Error ? error.message : error).split("\n")[0] ?? "" };
      errors++;
    }
    cache.set(key, result);
    parsed++;
    bytesParsed += entry.bytes;
  }
  return { files, counts: { files: files.length, parsed, reused, errors, bytesParsed, tooLarge, generated } };
}

/** This function gives the header of a file, or an empty text when the worktree has no file there. The parse then records the error. */
function headerOrEmpty(path: string): string {
  try {
    return headerOf(path);
  } catch {
    return "";
  }
}

/** One line of the JSON Lines output of the `facts` command. */
export type FactsLine =
  | { readonly kind: "blob"; readonly key: string; readonly facts: BlobFacts }
  | ({ readonly kind: "file" } & FileRecord)
  | { readonly kind: "repo"; readonly repo: string; readonly commit: string | null; readonly counts: ScanCounts };

/** This function reads the blob lines of an earlier output into a cache. Lines of another version stay out. */
export function cacheOf(lines: Iterable<string>): Map<string, BlobFacts> {
  const cache = new Map<string, BlobFacts>();
  for (const line of lines) {
    if (line === "") continue;
    const record = JSON.parse(line) as FactsLine;
    if (record.kind === "blob" && record.key.endsWith(`:${FACTS_VERSION}`)) cache.set(record.key, record.facts);
  }
  return cache;
}
