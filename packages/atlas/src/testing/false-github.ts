/**
 * A helper of the tests: a false GitHub CLI that keeps the issues of one repository in a file. A command that runs many
 * times thus finds the issues of its earlier runs, as it does on GitHub.
 */
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** One issue of the false GitHub. */
export interface FalseIssue {
  readonly number: number;
  state: "OPEN" | "CLOSED";
  title: string;
  body: string;
  labels: { readonly name: string }[];
}

/** The program `gh`. It knows only the calls of the command `issues`, and each other call fails. */
const PROGRAM = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const file = path.join(__dirname, "issues.json");
const issues = JSON.parse(fs.readFileSync(file, "utf8"));
const [group, verb, ...rest] = process.argv.slice(2);
const option = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
const issue = issues.find((one) => String(one.number) === rest[0]);
const verbs = {
  "label create": () => {},
  "api graphql": () => {
    const nodes = issues.map((one) => ({ ...one, url: "https://github.com/o/r/issues/" + one.number, labels: { nodes: one.labels } }));
    fs.writeSync(1, JSON.stringify({ data: { repository: { hasIssuesEnabled: true, issues: { totalCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }) + "\\n");
  },
  "issue create": () => {
    const number = issues.length + 1;
    issues.push({ number, state: "OPEN", title: option("--title"), body: option("--body"), labels: [{ name: option("--label") }] });
    fs.writeSync(1, "https://github.com/" + option("--repo") + "/issues/" + number + "\\n");
  },
  "issue edit": () => {
    issue.title = option("--title") ?? issue.title;
    issue.body = option("--body");
  },
  "issue close": () => { issue.state = "CLOSED"; },
  "issue reopen": () => { issue.state = "OPEN"; },
};
verbs[group + " " + verb]();
fs.writeFileSync(file, JSON.stringify(issues));
`;

/** This class is one false GitHub. Its program `gh` is in the folder `bin`. */
export class FalseGitHub {
  readonly bin: string;
  readonly #file: string;

  constructor(bin: string) {
    this.bin = bin;
    this.#file = join(bin, "issues.json");
    writeFileSync(this.#file, "[]");
    writeFileSync(join(bin, "gh"), PROGRAM);
    chmodSync(join(bin, "gh"), 0o755);
  }

  /** This method gives the issues of the repository. */
  issues(): FalseIssue[] {
    return JSON.parse(readFileSync(this.#file, "utf8")) as FalseIssue[];
  }

  /** This method adds a label to an issue, as an owner does it on the page of the issue. */
  label(number: number, name: string): void {
    const issues = this.issues();
    issues.find((issue) => issue.number === number)?.labels.push({ name });
    writeFileSync(this.#file, JSON.stringify(issues));
  }
}
