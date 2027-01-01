# Roadmap

This file lists the items of the roadmap of this repository. The status page of the site reads it.

The goal: a catalog of all code of all repositories in one database, as an algebra. Questions about quality, features and duplication are then queries. [SCHEMA.md](SCHEMA.md) gives the layers, the keys and the relations.

## In progress

| ID | Status | Priority | Title |
| --- | --- | --- | --- |
| CA15 | in progress: the formula skeletons are in Layer 1. The first 30 leads have two precisions: real copies 24 of 30 (lower bound 0.63, gate 0.5), the right home 7 of 24 (0.15, gate 0.25). The home comes from a table of known formulas since `formulas/2`, and the verdicts on the 32 leads of the second round (`labels/formula-leads-2.md`) give its precision. An agent read 30 of these leads: the right home is 19 of 26, and the owner verdicts are open. `codeatlas fan-out` plans the judgments that are not paid yet, under a budget. With `--run` it sends them to a model. The run waits for an approval in `labels/fan-out-approvals.json` | P2 | Layer 2 fan-out over all public repositories, after the formula skeletons |
| CA20 | in progress: 17 dimensions are built. 16 of them count after a precision check. The tools of the check are ESLint, SonarJS, git, the TypeScript compiler, the GitHub API and a labeled sample. The catalog page shows the gap of each other dimension, target 11-16 | P1 | A catalog of dimensions as data: the definition, the extractor, the unit and the measured precision of each. The first 10 come from the parser |
| CA21 | done 2026-12-22: the workflow `Fresh index` scans each repository with a new head every 3 hours. In the last 7 days, 918 commits waited 1.0 hours at the median and 3.0 hours at p95. The gate fails at a wait of 6 hours | P1 | The index on each push: a push to `main` scans the changed files again, so new code is in the catalog on the same day |
| CA18 | in progress: the command `ratchet`, the tool `atlas.ratchet` and the action `ratchet` are built. The script `lint` runs the ratchet, so the required check `CI OK` of this repository needs it. An earlier function cannot go over a limit since `ratchet/3`. Since `ratchet/4`, a planted function in an unread, large or build-folder file fails, an exception gives no room, and a push compares each of its commits. The command `ratchet-history` replays the ratchet on the last 40 changes of 8 repositories: 55 of 102 changes to source files fail. The command `ratchet-use` and the tool `atlas.ratchetUse` read the rulesets: 1 of 66 repositories with a gated package runs the ratchet in a required check. The command follows the call of a shared workflow. It counts only a job that starts on each pull request. With the patch `notes/ratchet/workflow.patch` of the template in the shared CI, the same read gives 62 of 66. Each scan reads which repositories run the action. The command `drift` and the tool `atlas.gates` give the repositories that enforce it, that only show it, and that do not run it. The shared CI takes that patch next. The other 4 repositories take a patch of their own | P1 | The ratchet: a new function over the limit fails CI, and the total of a repository cannot rise |

## Next

| ID | Status | Priority | Title |
| --- | --- | --- | --- |
| CA22 | in progress: the command `issues` plans the steps, and it writes on GitHub only with `--apply`. The tool `atlas.findings` gives the findings, the tool `atlas.issuePlan` gives the dry run, and the tool `atlas.issueSync` does the steps. There are two kinds: the complex function and the copied function (61 of 63 right by an agent, lower bound 0.89). With the action `findings`, a repository keeps its own issues in step in its own CI, with no catalog and no personal token. The tests replay the life of an issue over many runs: one issue for each finding, no second one, a close after the repair, and a verdict that stays. The same life passes with the real GitHub CLI against a scripted server. A fault of GitHub after a new issue makes no second one. The tool `atlas.gates` counts the repositories that use the action. The patch of `notes/findings` gives the action to the first outside repository. Its dry run on 2027-01-01 has 230 findings and one new issue. The real run is next | P1 | Findings as issues: one issue for each finding, with a stable key, an update, a close and an owner verdict |
| CA26 | done 2026-12-22: 339 of 339 functions agree with a probe in the source (lower bound 0.99). A function whose file changed after the CI run has no value | P2 | The coverage passes a precision check: the tests of a sample run again with coverage, and the hits agree with the report |
| CA30 | done 2026-12-22: 245 of 245 pins agree with git alone (lower bound 0.98). They are the pins of 45 repositories and 200 drawn pins of the history | P2 | The pin drift passes a precision check: git alone gives the oldest missing change of a sample of pins, and the days agree |
| CA27 | done 2026-12-22: the hotspot counts, because its three parts count. The ratchet refuses a hotspot that gets more complex, when it gets the coverage report of the base | P2 | The hotspot counts when its three parts count, and the ratchet uses it |

## Later

| ID | Status | Priority | Title |
| --- | --- | --- | --- |
| CA23 | in progress: `labels/README.md` has the first entry. It names the task with the most volume, and the rule that comes next | P2 | The automation ledger: each month, the judgment task with the most volume goes into the parser |
| CA12 | in progress: the commands `reference` and `categories` give the precision and the recall of each category. An owner sample of 50 gives a home precision of 0.28. The command `category-check` draws the same number of functions of each category. An agent labeled the 146 functions of `labels/purpose-check-1.json`: the share with the right category is 0.84 [0.71, 0.90], provisional. The site shows each category. The command gives a blind sheet and takes the answers of a person. The labels of a person are next | P1 | A hand-labeled sample, for the precision and recall of each judgment category |

## Done

| ID | Status | Priority | Title |
| --- | --- | --- | --- |
| CA19 | done 2026-12-31 | P2 | Coverage everywhere: a function report (`coverage-final.json`) on `main` for each of the 66 repositories with code. The command `coverage --gate` fails when a repository with tests loses its report. No workflow starts it yet: the patch of `notes/catalog` adds that step |
| CA29 | done 2026-12-22 | P1 | The tenet checks: the debt markers, the pin drift, the coverage and the age of the pull requests of each repository, as counts in one export of CI |
| CA6 | done 2026-12-22 | P3 | Near copies: functions with one shape after small edits (type-3 clones). The catalog keeps the statements of each function, and two tools give the near copies |
| CA28 | done 2026-11-09 | P1 | The template passes its own rule `coverage-provider`: each package with Vitest tests has `@vitest/coverage-v8` at the range of Vitest |
| CA25 | done 2026-12-22 | P1 | The fan-in passes its precision check: it counts by declaration, and 171 of 171 functions with a shared name agree with the TypeScript compiler |
| CA24 | done 2026-11-09 | P1 | The fan-out passes its precision check: 194 of 200 agree with `typescript-eslint` |
| CA11 | done 2026-11-09 | P2 | Layer 1, more sources: coverage from the CI artifacts, dependency versions, template drift with the gate of the pin age (p90 at most 3 days), conventions breaks |
| CA4 | done 2026-11-08 | P2 | The private repositories: a local scan into a separate private database, on this machine only |
| CA5 | done 2026-11-08 | P2 | Planned duplication: 18 of 41 pairs are right (0.44) and 17 of 47 `homeHas` hits are right (0.36), so both give leads to read |
| CA14 | done 2026-11-08 | P1 | Layer 2 on 999 functions with copies or shared names: 149 moves to check, owner precision 0.16 and owner recall 0.50 |
| CA13 | done 2026-11-08 | P1 | Layer 2 pilot on 3 repositories: 50,300 tokens for each 1000 lines, and the precision against the 3-rater majority, provisional |
| CA16 | done 2026-11-08 | P2 | Tools for agents: query the catalog and scan again, fast and cheap |
| CA3 | done 2026-11-08 | P2 | The rigor candidates: for each topic, the classes that a shared library removes |
| CA17 | done 2026-11-08 | P1 | The query set on the site: quality, features and duplication |
| CA2 | done 2026-11-08 | P2 | The trend: the catalog of each week as history, by repository |
| CA10 | done 2026-11-08 | P1 | Layer 3: the algebra, a SQLite schema with a typed query layer |
| CA9 | done 2026-11-08 | P1 | Layer 1 in CI over all public repositories, into one SQLite database |
| CA8 | done 2026-11-08 | P1 | Layer 1: a parser scan of each file, with no model tokens |
| CA7 | done 2026-11-08 | P0 | Phase 0: count the corpus and write the schema of the catalog |
| CA1 | done 2026-11-05 | P1 | The site: the atlas as a page to explore, built each week |
