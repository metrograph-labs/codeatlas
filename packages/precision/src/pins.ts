/**
 * The reference of the pin drift (CA30 of `docs/ROADMAP.md`): git alone gives the age of the oldest change of the
 * template that a repository does not have. The atlas reads one log for each ref and takes the pins with its own rule.
 * This check reads the pins with `git grep`, and one log for each used file, so an error of the reader shows.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { Catalog, pinAge, queryOf, templateVersionsOfRepo } from "@mark1russell7/codeatlas";
import type { Random } from "@mark1russell7/rigor-generators";

const DAY_MS = 86_400_000;

/** The scan of the template: the time of the measure of the atlas, and the commit that the pins are compared with. */
export interface TemplateScan {
  /** The name of the template repository. It is also the name of its clone. */
  readonly repo: string;
  readonly at: string;
  readonly commit: string;
}

/** One use of a shared workflow or action: its path in the template, and the ref after `@`. */
export interface SharedUse {
  readonly target: string;
  readonly ref: string;
}

function git(root: string, ...args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] });
}

/** This function gives the values of the `uses:` lines in `.github/` of a commit. A commit with no such line gives no value. */
function usesAt(root: string, commit: string, path: string): string[] {
  let out: string;
  try {
    out = git(root, "grep", "-hE", "^[[:space:]-]*uses:", commit, "--", path);
  } catch (error) {
    // The exit code 1 of git grep tells that no line matches
    if ((error as { status?: unknown }).status === 1) return [];
    throw error;
  }
  return out.split("\n").flatMap((line) => {
    const value = line.slice(line.indexOf("uses:") + 5).split("#")[0]?.replaceAll(/["']/g, "").trim() ?? "";
    return value === "" ? [] : [value];
  });
}

/** The uses of the template in one repository. The slug of the template ends with its name, for each owner. */
function sharedUses(root: string, template: string): SharedUse[] {
  return usesAt(root, "HEAD", ".github").flatMap((value) => {
    const [place = "", ref = ""] = value.split("@");
    const [, name, ...path] = place.split("/");
    return name === template && path[0] === ".github" && ref !== "" ? [{ target: path.join("/"), ref }] : [];
  });
}

/** The reader of one template clone. It keeps each answer of git, because many repositories have the same pin. */
class TemplateHistory {
  readonly #root: string;
  readonly #head: string;
  readonly #blobs = new Map<string, ReadonlyMap<string, string>>();
  readonly #used = new Map<string, ReadonlySet<string>>();
  readonly #oldest = new Map<string, number>();

  constructor(root: string, head: string) {
    this.#root = root;
    this.#head = head;
  }

  /** The blob of each file of `.github/` at a ref. */
  #blobsAt(ref: string): ReadonlyMap<string, string> {
    let blobs = this.#blobs.get(ref);
    if (blobs === undefined) {
      const lines = git(this.#root, "ls-tree", "-r", "--full-tree", "--end-of-options", ref, "--", ".github").split("\n").filter(Boolean);
      blobs = new Map(lines.map((line) => [line.slice(line.indexOf("\t") + 1), line.slice(0, line.indexOf("\t")).split(" ")[2] ?? ""]));
      this.#blobs.set(ref, blobs);
    }
    return blobs;
  }

  /** The file of a target: the workflow, or the action file of the folder. */
  #fileOf(target: string): string {
    const files = this.#blobsAt(this.#head);
    return [target, `${target}/action.yml`, `${target}/action.yaml`].find((path) => files.has(path)) ?? target;
  }

  /** The file of a target and each file that it uses at the head, through each local path. */
  usedFiles(target: string): ReadonlySet<string> {
    let used = this.#used.get(target);
    if (used === undefined) {
      const found = new Set([this.#fileOf(target)]);
      // The loop also reads the files that it adds
      for (const file of found) {
        for (const value of usesAt(this.#root, this.#head, file)) if (value.startsWith("./.github/")) found.add(this.#fileOf(value.slice(2)));
      }
      this.#used.set(target, (used = found));
    }
    return used;
  }

  /** The time of the oldest commit after `ref` that changes `path`, or `undefined` when the file is the same at the head. */
  oldestChange(ref: string, path: string): number | undefined {
    if (this.#blobsAt(ref).get(path) === this.#blobsAt(this.#head).get(path)) return undefined;
    const key = `${ref}\0${path}`;
    let time = this.#oldest.get(key);
    if (time === undefined) {
      const times = git(this.#root, "log", "--format=%ct", "--end-of-options", `${ref}..${this.#head}`, "--", path).split("\n").filter(Boolean).map(Number);
      if (times.length === 0) throw new Error(`git gives no commit after ${ref} that changes ${path}`);
      time = Math.min(...times) * 1000;
      this.#oldest.set(key, time);
    }
    return time;
  }
}

/** The reader of the pin drift in days, from git alone. A value that git cannot give is `undefined`. */
export interface PinDriftReader {
  /** The drift of a repository of the folder. A repository with no use of the template has no value. */
  readonly ofRepo: (repo: string) => number | undefined;
  /** The drift of a list of uses. */
  readonly ofUses: (uses: readonly SharedUse[]) => number | undefined;
}

/** This function gives the reader of the pin drift for the clones of `reposDir`. */
export function pinDriftReader(reposDir: string, scan: TemplateScan): PinDriftReader {
  const history = new TemplateHistory(join(reposDir, scan.repo), scan.commit);
  const orNone = (read: () => number | undefined): number | undefined => {
    try {
      return read();
    } catch {
      return undefined;
    }
  };
  const daysOf = (uses: readonly SharedUse[]): number | undefined => {
    if (uses.length === 0) return undefined;
    const times = uses.flatMap(({ target, ref }) => [...history.usedFiles(target)].flatMap((path) => history.oldestChange(ref, path) ?? []));
    return times.length === 0 ? 0 : Math.max(0, Math.floor((Date.parse(scan.at) - Math.min(...times)) / DAY_MS));
  };
  return { ofUses: (uses) => orNone(() => daysOf(uses)), ofRepo: (repo) => orNone(() => daysOf(sharedUses(join(reposDir, repo), scan.repo))) };
}

/** The commits of the template that `drawnPins` draws from: the newest ones, on each branch that the head has. */
const DRAW_COMMITS = 500;

/**
 * This function draws pins of old commits of the template. Most repositories have the newest template, so their drift is
 * 0. An atlas that always gives 0 agrees with them. The drawn pins have a drift, so they show such an error.
 */
export function drawnPins(root: string, commit: string, rng: Random, count: number): SharedUse[] {
  const commits = git(root, "rev-list", `--max-count=${DRAW_COMMITS}`, "--end-of-options", commit).split("\n").filter(Boolean);
  const files = git(root, "ls-tree", "-r", "--name-only", "--full-tree", "--end-of-options", commit, "--", ".github/workflows", ".github/actions").split("\n");
  const targets = files.flatMap((path) => (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path) ? [path] : /\/action\.ya?ml$/.test(path) ? [path.slice(0, path.lastIndexOf("/"))] : []));
  if (commits.length === 0 || targets.length === 0) return [];
  return Array.from({ length: count }, () => ({ target: rng.pick(targets), ref: rng.pick(commits) }));
}

/** The counts of a snapshot with no scanned file. */
const NO_FILES = { files: 0, parsed: 0, reused: 0, errors: 0, bytesParsed: 0, tooLarge: 0, generated: 0 };

/** This function gives the pin drift that the atlas gives for a repository with one pin, for each of `pins`. */
export async function atlasDrifts(root: string, scan: TemplateScan, pins: readonly SharedUse[]): Promise<(number | undefined)[]> {
  const catalog = new Catalog(":memory:");
  try {
    const put = (name: string, commit: string): string => catalog.putSnapshot(name, commit, scan.at, "precision", [], NO_FILES);
    catalog.putTemplateVersions(put(scan.repo, scan.commit), templateVersionsOfRepo(root, [...new Set(pins.map((pin) => pin.ref))], []));
    pins.forEach((pin, i) => catalog.putTemplateRecords(put(`pin-${i}`, "drawn"), { pins: [{ path: ".github/workflows/ci.yml", line: 1, ...pin }], files: [] }));
    const days = new Map((await pinAge(queryOf(catalog.db), { template: scan.repo })).repos.map((row) => [row.repo, row.days]));
    return pins.map((_, i) => days.get(`pin-${i}`));
  } finally {
    catalog.close();
  }
}
