# codeatlas

codeatlas finds the code that many repositories write again and again. It writes a duplication atlas: a data file of each copy, with its size, its repositories and its topic.

## What it measures

- **Function shapes.** For each function, the atlas keeps the sequence of its syntax node types, without names, literal values and types. Two functions with one shape differ only in their identifiers, their literals or their types. Thus a helper that two repositories wrote on their own gets one hash, also when one copy is JavaScript and the other is TypeScript.
- **Clone classes.** A clone class is a set of two or more functions with one shape and 40 nodes or more. Its duplicated nodes are its size times its copies minus one: the code that one shared function removes. A class inside a bigger class does not count again.
- **Shared names.** Each exported name that two or more repositories declare.
- **Packages by purpose.** For each purpose, for example seeded random or schemas, the atlas lists the packages that each repository imports. Two packages for one purpose show a split.
- **Corpus.** For each repository, the corpus counts the files, the lines and the bytes of each kind of file. Examples of kinds are source, tests, lockfiles and prose. The corpus is the base of each cost estimate.
- **Facts (Layer 1a).** For each git blob, the scan gives the symbols, the imports, the exports, the call sites and the debt markers. It also gives three clone hashes of each function: exact, renamed and shape. It also gives the global names of each file, as `fetch`, each with its use: `new`, `call`, `typeof` or `read`. A member of `globalThis`, `window`, `self` or `global` is also a use of its name, so `const WS = globalThis.WebSocket` gives `WebSocket`. The scan also follows an alias, as `var root = self || window`. The key of the facts is the blob id, so a rescan with `--cache` parses only new blobs. [docs/SCHEMA.md](docs/SCHEMA.md) gives the schema.
- **Formula skeletons.** For each arithmetic expression inside a function, the scan keeps its skeleton. Each operand is one token. The operators, the numbers and the members of `Math` stay. One skeleton with 3 or more arithmetic operators in two or more repositories is a lead for the owners, not a move. A stop list removes the generic forms, as a percent change.
- **Dimensions.** The dimension catalog `DIMENSIONS` gives each attribute that the atlas measures: its definition, its extractor, its unit and its measured precision. The command `dimensions` gives the value of each dimension for each function, file, repository and open pull request. A dimension counts only after a check of its precision. The package `precision` compares the values with ESLint, SonarJS, git and the TypeScript compiler. With `--coverage` it runs the tests of a sample again, with a probe in each function. The hotspot is the cognitive complexity times the churn times the part with no test.
- **Tenet checks.** The command `tenets` counts the units of each repository that pass a quality rule, and the units that apply. The rules are for debt markers, the age of the template pin, the coverage in CI and the age of open pull requests. A failed read is not a pass. [docs/SCHEMA.md](docs/SCHEMA.md#tenet-checks) gives the format.
- **API kinds.** The command `api-kinds` counts the public API of each home package by kind: functions, classes, interfaces, types and variables. The source is the committed API report of each package. The command gives the share of each kind and each area that has a procedure, from the manifests of the generated wraps. The tool `atlas.apiNames` gives the match of each declaration of one package: its procedure, or the reason of the wrap to leave it out.
- **Outside use.** The command `outside-use` counts the outside services that the code calls and the programs that it starts. The source is the checkout of each repository, with no tests. The command gives the share of each count that a package of `@procedures` reaches. A program in a variable is in a count of its own.
- **Catalog.** The command `catalog` writes the facts into one SQLite database, through `node:sqlite`. The workflow `Catalog` builds it each week over the public repositories, and keeps it as the cache of the next run.
- **Topics.** The words of the names and the paths put each class into an area of the shared rigor libraries. The areas are generators, statistics, gates, test generation, chaos and load, and measures.

The output is sorted, so one input gives one byte sequence.

## Use

```sh
node packages/atlas/src/cli.ts build --repos-dir <folder> --out atlas.json --markdown atlas.md
node packages/atlas/src/cli.ts build template=../template packing=../packing --min-nodes 60
node packages/atlas/src/cli.ts corpus --repos-dir <folder> --out corpus.json --markdown corpus.md
node packages/atlas/src/cli.ts catalog --repos-dir <folder> --out catalog.sqlite --markdown catalog.md
node packages/atlas/src/cli.ts trend --db catalog.sqlite [--previous trend.json] [--owner <owners> | --owners] --out trend.json
node packages/atlas/src/cli.ts previous-trend --owners --repo codeatlas --out trend.json
node packages/atlas/src/cli.ts queries --db catalog.sqlite --out queries.json
node packages/atlas/src/cli.ts dimensions --db catalog.sqlite --out dimensions.json --markdown dimensions.md
node packages/atlas/src/cli.ts pulls --db catalog.sqlite --owners
node packages/atlas/src/cli.ts tenets --db catalog.sqlite --out tenets.json --markdown tenets.md
node packages/precision/src/cli.ts --index dimensions.json --repos-dir <folder> --db catalog.sqlite --markdown precision.md
node packages/precision/src/cli.ts --index dimensions.json --repos-dir <folder with the installed and built clones> --coverage [--packages 12] --markdown coverage-precision.md
node packages/atlas/src/cli.ts formulas --db catalog.sqlite --finds labels/finds-1.jsonl --verdicts labels/formulas-1.jsonl --markdown formulas.md
node packages/atlas/src/cli.ts fan-out --db catalog.sqlite --prompt purpose-home/1 --model <id> --budget <tokens> --judged labels/pilot-1.jsonl,labels/subset-1.jsonl --markdown plan.md
node packages/atlas/src/cli.ts fan-out --run --db catalog.sqlite --repos-dir <folder> --approval <id> --rows judged.jsonl
node packages/atlas/src/cli.ts facts --repos-dir <folder> --out facts.jsonl --markdown facts.md [--cache <facts.jsonl>] [--files sources|published]
node packages/atlas/src/cli.ts clone --owners --into <folder> [--only <names.txt>]
node packages/atlas/src/cli.ts size --owners --out size.json --markdown size.md
node packages/atlas/src/cli.ts api-kinds --out api-kinds.json --markdown api-kinds.md
node packages/atlas/src/cli.ts outside-use --repos-dir <folder> --out outside-use.json --markdown outside-use.md
node packages/atlas/src/cli.ts issues (--db catalog.sqlite | --root <folder>) --repo <owner>/<name> [--limit 1] [--markdown issues.md] [--apply]
node packages/atlas/src/cli.ts ratchet [--base origin/main] [--root <folder>] [--coverage <folder>] [--markdown ratchet.md] [--warn]
node packages/atlas/src/cli.ts ratchet-history --root <folder>[,<folder> ...] [--changes 40] [--out history.json] [--markdown history.md]
node packages/atlas/src/cli.ts ratchet-use [--out use.json] [--markdown use.md] [--require] [--patches <folder> --commit <40 hex digits>] [--replace <owner>/<repository>/<path>=<file>]
node packages/atlas/src/cli.ts prune --db catalog.sqlite --owners
node packages/atlas/src/cli.ts fresh --owners --db catalog.sqlite [--changed <names.txt>] [--markdown fresh.md] [--gate]
node packages/site/src/build.ts --atlas atlas.json --out site
```

The scan reads the files that git keeps, so build output and `node_modules` stay out.

The scan also skips generated code. A source is generated code when one of these is true:

- Its path matches `GENERATED`, for example a file in a folder `generated/`.
- Its first comment has a mark: `@generated`, "do not edit", "auto-generated" or "this file was generated".
- `.gitattributes` gives it the attribute `linguist-generated`.

One generator writes all the copies, so they are one source and not duplication. The corpus gives such a file the kind `generated`. The line of each repository of `facts` gives `generated`, the count of these files.

The option `--files published` of `facts` reads the code of a package as npm installs it. This code includes the build output, the bundles, the minified files and the generated files, up to 10 MB for each file. The users of a package run this code, so its facts are the facts of the package. Give the folder of the unpacked package as a git repository with one commit. The line of each repository gives `tooLarge`, the count of files over the size limit.

The atlas reads each owner of `packages/atlas/src/owners.ts`: `mark1russell7` and `metrograph-labs`. The flag `--owners` gives each owner of that list. The option `--owner` takes one login, or a list of logins with commas. A repository name that two owners have stops the command, because the catalog keys each repository by its name. The owner of each repository comes from the remote `origin` of its clone, and each link of the site goes to that owner.

The command `previous-trend` reads the trend of the last deploy. It reads the Pages site of each owner, the current owner first. When each site gives 404, it reads the Pages artifact of the last deploy. Its exit code is 3 only for a repository with no deploy.

The command `clone` tries a repository again after a fault of GitHub or of the network, to four tries. A fault is a 5xx, a 429, a time-out or a lost connection. The command prints the reason of git for each repository that did not clone. The exit code stays 0 when the scan can go on. It is 1 when the template or each repository did not clone, so the run stops at its cause.

## The findings as issues

The command `issues` prints the steps that bring the issues of a repository in step with its findings. It writes on GitHub only with `--apply`. There are two kinds of findings:

- `complex-function`: a function with a cognitive complexity over 15.
- `copied-function`: a function that is in the repository more than one time, with the same code. Tests, generated files, small functions and callbacks with no name do not count.

An agent labeled the 63 copied functions of 18 public repositories: 61 are right, 0.968 [0.891, 0.991]. The rule for callbacks came from the same data, and no person checked the labels. Thus this figure is provisional. The labels are in `labels/copied-1.jsonl`.

The rules of the issues:

- A finding has one issue. Its key is the kind, the path and the name, so an edit does not make a second issue. A rename or a move of the function closes the issue and makes a new one.
- A run makes one new issue at most. The two kinds take turns, the most important finding of each kind first. The option `--limit` changes the number.
- The issue gets a new text when the value changes. It closes when the finding is gone, and it opens again when the finding comes back.
- The owner gives a verdict with the label `atlas:fix`, `atlas:fine` or `atlas:wrong`. A finding with the verdict fine or wrong closes, and it does not come back.
- An issue that a person closed stays closed. An issue with no mark of the atlas does not change.
- The output has the precision of each kind of finding: the verdicts fix and fine count as right.
- With no snapshot of the repository in the catalog, the command stops, and no issue closes.
- An issue of a file that did not parse stays as it is, because no read is not a fix.
- The read of the issues does not use the search of GitHub, because its index can miss an issue of the last run. When GitHub gives only a part of the issues, the command stops.
- The command sends a new issue one time only. After a fault, it reads the issues again to find the key. Thus a fault does not make a second issue.
- The label `atlas` stays on each issue. Without this label, the command does not find the issue, and it makes a new one.
- The text of an issue names only its own repository. A copy in another repository is not a finding.

With `--root`, the command scans one clean checkout and needs no catalog. With `--apply`, the remote `origin` of the checkout must be the repository of the issues. Thus a repository keeps its own issues in step in its own CI. It uses its own token, and no personal token. The action `metrograph-labs/codeatlas/.github/actions/findings` does this. Without `apply: "true"`, it only shows the steps in the summary of the job. With it, the step stops on each branch that is not the default branch.

```yaml
name: Findings
on:
  schedule:
    - cron: "17 6 * * 1"
  workflow_dispatch:
permissions: {}
concurrency: findings
jobs:
  findings:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    permissions:
      contents: read
      issues: write
    steps:
      - uses: actions/checkout@<commit>
        with:
          persist-credentials: false
      - uses: mark1russell7/template/.github/actions/setup-pnpm@<commit>
      - uses: actions/setup-node@<commit>
        with:
          node-version: "26"
      - uses: metrograph-labs/codeatlas/.github/actions/findings@<commit>
        with:
          apply: "true"
```

## The ratchet of the functions

The command `ratchet` compares the functions of a change with the merge base. It has four rules:

- A new function is at most at each limit.
- An earlier function does not go over a limit. A better function does not pay for it.
- The total excess of the repository does not rise. The excess of a function is its value over the limit, or 0.
- A hotspot does not get more complex. This rule needs the coverage report of the base (`--coverage <folder>`).

| Dimension | Limit | Source of the limit |
| --- | --- | --- |
| Cognitive complexity | 15 | The default of the SonarJS rule `cognitive-complexity` |
| Cyclomatic complexity | 20 | The default of the ESLint rule `complexity` |
| Nesting depth | 4 | The default of the ESLint rule `max-depth` |

A hotspot is a function whose cognitive complexity times its commits of the last 90 days is over 60, with no test that reaches it. The number 60 is the limit of the complexity (15) times 4 commits. With no coverage report, the rule does not run, and the summary tells it.

A function that is over a limit already does not fail. A change of it must not make the total worse. Tests and generated code do not count. A function that moves keeps its history. The ratchet finds it by its code, and then by its name. A function with no name, for example a callback, has its place and then only its code. Thus an edit of a callback is not a new function.

Some files need a rule of their own, so that no function goes past the ratchet:

- A file that did not parse before the change has no earlier functions. Each function of it is new.
- A hand-written TypeScript file in a folder with a name like `build` or `coverage` counts.
- A changed file over 10 MB that does not tell that it is generated gives no read. The check then fails.

An unchanged file has the same excess before and after. Thus the check reads only the changed files, and it needs no stored baseline.

To keep a function over a limit, write it with its reason in the root `package.json`. The ratchet then does not count this function. An exception gives no room to other functions: a function that loses its exception, or goes away, does not make the total better.

```json
{ "ratchet": { "allow": [{ "function": "src/table.ts#rowOf", "reason": "One case for each kind of row" }] } }
```

With no option `--base`, the ratchet finds the commit before the change:

| Run | Commit |
| --- | --- |
| A pull request | The first parent of its merge commit |
| A push or a merge queue | The commit before all commits of the push or of the group |
| A new branch, a force push of a branch, or a run that a person starts | The default branch |
| A computer | The main branch of `origin` |

The checkout of a push or of a new branch needs the full history (`fetch-depth: 0`). When the commit is not in the checkout, the check fails. A force push of the default branch also fails, because its earlier commit is lost. Give a base for it.

The script `lint` of this repository starts the ratchet. The shared CI has a step for that script, so a broken rule fails the check `CI OK`. The ruleset of `main` needs that check. The workflow `ratchet.yml` adds the summary table, and it can add the rule of the hotspots.

The exit code is 1 for a broken rule, and 2 when git or the parser gives no read. In CI, a repository uses the action `metrograph-labs/codeatlas/.github/actions/ratchet`. Its input `mode: warn` gives warnings and no fail. Its input `coverage` is the folder with the coverage report of the base.

### The replay of the ratchet

The command `ratchet-history` starts the ratchet again on the last changes of the main branch of local clones. It changes no clone. It gives the share of the changes that each rule and each limit refuses. Thus a repository knows the cost of the ratchet before it starts the ratchet in its CI. A change counts only when it changes a source file that the ratchet reads.

On 2026-12-28, the replay read the last 40 changes of 8 public repositories. The record is `labels/ratchet-history-2.json`. The record of the rules of `ratchet/3` is `labels/ratchet-history-1.json`. It has other changes.

| Rule | Refused changes of 102 | Refused by this rule only |
| --- | --- | --- |
| A new function over a limit | 36 | 1 |
| An earlier function that goes over a limit | 20 | 0 |
| A rise of the total excess | 54 | 12 |
| One rule or more | 55: 53.9 % [44.3 %, 63.3 %] | |

These repositories did not have the ratchet. Thus half of their changes to source files break a rule. A repository starts with `mode: warn`, and it changes to `mode: fail` when its own replay is low.

### The ratchet in the checks of the ruleset

A ratchet that no check of the ruleset needs stops no change. The command `ratchet-use` reads the rulesets and the workflows of each public repository that is not a fork and not archived. A gated package is a package whose default branch has a ruleset with a check. The command gives one state to each repository with a gated package:

| State | Meaning |
| --- | --- |
| `required` | A check of the ruleset fails with the ratchet |
| `enforced` | A job of pull requests fails, but no check of the ruleset needs that job |
| `shown` | The ratchet runs, but it cannot fail its job, or GitHub can skip that job |
| `none` | No job runs the ratchet |

On 2026-12-28, 66 of 67 repositories held a gated package, and 1 of them had the ratchet in such a check. With `--patches`, the command writes a patch of the workflow for each of the others. The patches of that day are in `notes/ratchet`. A ratchet in a shared workflow counts for each repository that calls it: the command reads that workflow at the commit of the call. GitHub skips a job when its condition is false, or when it skips a needed job. A skipped job passes the check, so the command counts only a job that starts on each pull request. Thus one change of the shared CI can do the work of most patches (`notes/ratchet/README.md`). With `--require`, the exit code is 1 when a repository with a package does not run the ratchet in such a check. The field `ungated` names each repository with a package and no check of a ruleset, so a lost ruleset also gives 1.

## Tools for agents

An agent can ask the catalog in place of reading the code again. The tools change nothing, except `atlas.rescan`, `atlas.issueSync` and `atlas.fanOutRun`. Most of them read the catalog.

| Tool | Answer |
| --- | --- |
| `atlas.repos` | Each repository of the catalog, with the commit and the time of its scan. |
| `atlas.find` | The functions with a name, their copies at each clone level, and the home of the name. |
| `atlas.copies` | The copies of one function at one clone level. |
| `atlas.near` | The near copies of one function: the functions that differ from it by some statements. |
| `atlas.nearPairs` | The pairs of near copies in all repositories, the most common code first. |
| `atlas.fanOut` | The next model judgments under a budget of tokens. It starts no model. |
| `atlas.fanOutRun` | The run of these judgments, under an approval of a person. Only the command line has it, because it uses tokens. |
| `atlas.homes` | The functions outside their homes of the map of homes. |
| `atlas.importers` | Each import of a specifier. |
| `atlas.findings` | The findings of one repository: the functions over the limit, and the functions that are there more than one time. |
| `atlas.categorySample` | A check of the categories of a labeler: the same number of functions of each category, in a mixed order, with no label shown. |
| `atlas.categorySheet` | The blind sheet of a check for a person: the functions that no person settled, with no label of an agent. |
| `atlas.categoryAnswers` | The check with the answers of a person. It refuses an unknown function, an unknown category and a second answer that differs. |
| `atlas.categoryCheck` | The precision and the recall of each category from the second labels, each with its interval and its state against the target. |
| `atlas.apiKinds` | The public API of each home package by kind, with the share that a procedure reaches. It reads GitHub, not the catalog. |
| `atlas.apiNames` | Each declaration of the public API of one home package, with its procedure or the reason to leave it out. |
| `atlas.issuePlan` | The dry run of the issues of one repository, from the catalog or a checkout. It reads GitHub and writes nothing. |
| `atlas.issueSync` | The same plan, and then its steps on GitHub: it makes, changes, opens and closes the issues of one repository. |
| `atlas.ratchet` | The ratchet of a change in a local checkout, before its pull request. It does not read the catalog. |
| `atlas.changeContext` | The callers and the callees of each changed function in a local checkout, as text for a review. It does not read the catalog. |
| `atlas.ratchetHistory` | The replay of the ratchet on the last changes of local checkouts, with the share of each rule and each limit. |
| `atlas.ratchetUse` | The repositories that cannot merge past the ratchet, from their rulesets and workflows. It reads GitHub, not the catalog. |
| `atlas.gates` | The repositories that run the ratchet or the findings in their CI, and the repositories with a package and no gate. |
| `atlas.coverageGate` | The repositories with tests and no function report of their coverage. |
| `atlas.tenets` | The tenet checks: the units that pass and the units that apply, of each repository. |
| `atlas.rescan` | A new scan of one repository of the catalog from a local clone. Only new blobs are parsed. |

Each catalog run of CI keeps the export of the tenet checks for 14 days as the artifact `tenets`. It keeps its catalog for 14 days as the artifact `catalog`. Download it, then serve the tools or call one:

```sh
gh run download --repo metrograph-labs/codeatlas --name catalog --dir .
node packages/atlas/src/cli.ts mcp --db catalog.sqlite
node packages/atlas/src/cli.ts tool find '{"name":"median"}' --db catalog.sqlite
```

The server has `atlas.rescan` only with `--write`, because that tool writes the catalog. The repository must be in the catalog already, and the remote `origin` of the clone must have its name. Thus a rescan cannot add a repository. The stamp check and the content of new pins wait for the next catalog run.

The server has `atlas.issueSync` only with `--write-issues`, because that tool writes on GitHub. The remote `origin` of a checkout must be the repository of the issues. Thus no issue shows the code of another repository.

To add the tools to Claude Code, start `claude mcp add codeatlas -- node <repo>/packages/atlas/src/cli.ts mcp --db <catalog.sqlite>`.

## The site

The site at https://metrograph-labs.github.io/codeatlas/ shows the newest atlas. It shows the topics, the repositories that share code, and each clone class with a link to each copy. The atlas data is at `data/atlas.json`, and the corpus is at `data/corpus.json`.

The site also shows the answers of the query set of the catalog. These are the copies at each level, the exact copies, the complex functions and the markers. Each function links to its line at the commit of the scan. These answers are at `data/queries.json`. The precision and the recall of each category of the labeler are at `data/categories.json`. They come from the label files `labels/subset-1.jsonl` and `labels/purpose-check-1.json`. The trend of each build is at `data/trend.json`. Each point of the trend has rows only for the repositories that are public at this time.

## CI

The workflow `Pages` (`.github/workflows/pages.yml`) clones each public repository of each owner every Monday, on each push to main and on a manual start. It builds the atlas and the site, and publishes them to GitHub Pages.
