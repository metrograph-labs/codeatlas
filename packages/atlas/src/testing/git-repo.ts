/**
 * A helper of the tests: git repositories in the temporary folder, each with one commit of the files given.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** This function starts git in `root` with the author of the tests. */
const git = (root: string, ...args: string[]): void => {
  execFileSync("git", ["-C", root, "-c", "user.name=atlas", "-c", "user.email=atlas@example.com", "-c", "core.autocrlf=false", ...args], { stdio: "pipe" });
};

/** The repositories of one test file. `removeAll` deletes them. */
export class GitRepos {
  readonly #roots: string[] = [];

  /** This method makes a git repository with the files given, in one commit, and gives its folder. */
  with(files: Readonly<Record<string, string>>): string {
    const root = mkdtempSync(join(tmpdir(), "atlas-repo-"));
    this.#roots.push(root);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "files");
    return root;
  }

  /** This method adds a commit to the repository `root`: the new text of each file, or null to remove it. */
  commit(root: string, files: Readonly<Record<string, string | null>>): void {
    for (const [path, text] of Object.entries(files)) {
      const file = join(root, path);
      mkdirSync(join(file, ".."), { recursive: true });
      if (text === null) rmSync(file);
      else writeFileSync(file, text);
    }
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "change");
  }

  /** This method gives the checkout `root` the remote `origin` of a repository of GitHub, for example `o/r`, and gives its folder. */
  origin(root: string, slug: string): string {
    git(root, "remote", "add", "origin", `https://github.com/${slug}.git`);
    return root;
  }

  /** This method makes a git repository with no commit, as GitHub gives an empty repository, and gives its folder. */
  empty(): string {
    const root = mkdtempSync(join(tmpdir(), "atlas-repo-"));
    this.#roots.push(root);
    execFileSync("git", ["-C", root, "init", "-q"], { stdio: "pipe" });
    return root;
  }

  removeAll(): void {
    for (const root of this.#roots.splice(0)) rmSync(root, { recursive: true, force: true });
  }
}
