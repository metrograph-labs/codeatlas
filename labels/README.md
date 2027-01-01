# The labeled sample of functions

This folder holds the hand-labeled sample of Layer 2. `docs/SCHEMA.md` gives the label sets and the rules of the drafts and the audit. These files and rules are fixed before the first draft.

| File | What it holds |
| --- | --- |
| `sample.json` | The draw: 130 functions of 7,473, with the seed, the rule, the size of each task and the audit size. |
| `homes.json` | The map of homes of `@mark1russell7/conventions` 0.15.0 (`conventions map --json`). The task `home` labels an area of this map. |
| `homes-2.json` | The id, the title and the scope of each of the 75 areas of `@mark1russell7/conventions` 0.74.20. The prompt `purpose-home/2` gives them to the model. |
| `fan-out-approvals.json` | The approvals of the fan-out (CA15): the id, the prompt, the model, the tokens, the file of the ledger, the person and the day. Only a person adds a row. It has no row yet. |
| `draft-a.jsonl`, `draft-b.jsonl` | The two blind drafts of the 130 items: the area, the category and the sentence of each. |
| `rater-c.jsonl` | A third blind model rater of the 97 items of the audit: the home, the category and a verdict on the sentence. It is not a person. |
| `owners-1.jsonl` | The verdicts of the owners of the copies on 50 moves of `moves-1.md`, each with its reason. |
| `owners-2.jsonl` | The verdicts of round 2 on 56 more moves of `moves-1.md`, each with its reason and its counts. |
| `missed-1.jsonl` | The copies that the owners found and the atlas did not list. |
| `missed-2.jsonl` | The two copies that round 2 found in the files of the listed functions. |
| `members-1.jsonl` | The other copies of each clone class of the subset, with their moves, and the owner verdict of each `pr` move. The lists named only one copy of each class. |
| `planned-1.jsonl`, `planned-2.jsonl` | The owner verdicts of the planned pairs of CA5, round 1 and round 2. |
| `owner-homes-1.jsonl` | The home of each of the 50 functions with an owner verdict, from that verdict. It is a labeled sample for CA12. |
| `finds-1.jsonl` | The fixed recall benchmark: the 16 real copies that the owners moved, 8 from `owners-1.jsonl` and 8 from `missed-1.jsonl`. |
| `formula-leads-1.md` | The first 30 formula leads (CA15), grouped by their home, for the owners to read. |
| `formula-leads-2.md` | The second round: 32 leads with a home and with no verdict (CA15). The command `codeatlas formulas --leads` wrote it from the local clones of 40 public repositories, on 2026-12-22. |
| `formulas-1.jsonl` | The owner verdicts of the formula leads (CA15): the hash of the class, the verdict, the reason and the day. |
| `formula-reads-2.jsonl` | The read of 30 leads of the second round by an agent (CA15). The field `person` is empty until a person checks the row. These rows are not owner verdicts. |
| `debt-markers-1.jsonl` | The verdict on each of the 70 hits of the debt marker rule in 9 npm packages. The rows have no text of the comments. |
| `pull-age-1.jsonl` | The check of 40 pull requests older than 7 days against the REST API of GitHub. |
| `copied-1.jsonl` | The verdict of an agent on each of the 63 copied functions of 18 public repositories (CA22). The field `by` tells who gave the verdict. The field `person` is empty until a person checks the row. |
| `purpose-check-1.json` | The check of the categories of `subset-1.jsonl` (CA12): 146 functions, 12 or fewer of each category, each with the label of an agent. The field `by` tells who gave the label. The field `person` is empty until a person checks the item. |
| `ratchet-history-1.json` | The replay of the ratchet on the last 40 changes of each of 8 public repositories (2026-12-24). It is a measurement and has no label. A test compares its version and its limits with the code. |
| `pilot-1.jsonl` | The labels of the first pilot of Layer 2 (CA13): 172 functions of `otel-ts`, `page-lifecycle-tracker` and `ste-lint`, from one blind model. |

The command `codeatlas sample` wrote `sample.json` from the catalog of the CI run 42455568174, at the commit `1b710df` of this repository. The function of an item is at its `repo`, `commit`, `path` and lines `line` to `endLine`.

The drafts and the audit add their labels to this folder, one file for each source. No person labeled the sample. Thus `codeatlas reference` makes a provisional reference from the facts and the three raters (`docs/SCHEMA.md`, the provisional reference).

## The first pilot of Layer 2

The pilot labels each function of three repositories with the population rule of the sample. The rule is: exported, not a test, 40 nodes or more, and one item for each renamed hash.

- The model came from a test on the first 40 items of the sample. Two models labeled the same 40 items with the same input.
- The larger model had 6 home hits that the small model did not have. The small model had 1 such hit. Thus the pilot uses the larger model.
- On the 40 items, the precision of the model is 90.0 % for the home, from 76.9 % to 96.0 %. For the purpose it is 92.5 %, from 80.1 % to 97.4 %. Both are against the 3-rater majority, provisional, with the Wilson 95 % interval.
- The cost: 216,583 tokens for 4,303 lines of functions in two batches. This is 50,300 tokens for each 1000 lines. A batch of 100 items costs 41,500 tokens for each 1000 lines.
- Facts settle the home of 2 of the 172 items. The model labels most of the other items `none` or the area of the repository.
- The labels propose 26 moves. 20 of them go to homes that are planned and not made: `text`, `cli` and `test-generation`. Thus they are not pull requests yet. The owners of the homes review the other 6.

## The first run on the functions with copies or shared names

`subset-1.jsonl` has the labels of 999 functions. Each function is in a clone class with 2 or more copies, or it has a name that 2 or more packages share. One model labeled them in 10 batches. The 40 check items of the sample were in the first batch. The check items are not in the file.

- The cost was 1,290,881 tokens for 25,076 lines.
- On the 40 check items, the home precision was 0.900 [0.769, 0.960] and the purpose precision was 0.875 [0.739, 0.945]. This precision is against the 3-rater majority and it is provisional.
- `moveOf` gives 154 pull requests, 127 moves to planned homes, 13 moves that the dependency rules block, and 705 cases with no move.
- Three of the blocked moves (`canonicalJson` two times, `stableStringify`) have a home now: `@mark1russell7/rigor-generators` 0.1.7. Thus the file has 157 pull requests and 10 blocked moves.
- That was 12.2 pull requests for each 100k tokens. The owners of the copies then checked the moves, and the precision of the raters did not hold.
- The owner precision: the owners checked 50 of the 157 moves with a test or a read of the home. 8 were right: 0.160 [0.083, 0.285]. 2 more were right in part, 4 are right after a change of the home, and 4 are real copies with another home. 32 were wrong. `owners-1.jsonl` has each verdict with its reason.
- The precision of the 3 raters (0.900) and the owner precision measure different things. A rater sees only the function. An owner sees the home too. Report both, each with its count.
- A cause of the wrong moves: some functions call a function of the home for the general part, and the rest is local policy. 8 of the 157 do so. All 6 of them with a verdict were wrong. `moveOf` now gives them the kind `uses the home`, and no pull request.
- A first rule took off each function in a file that imports the home: 21 functions. The owner of 6 of them found full local copies. An import alone is not a use, so the rule now reads the calls of the body.
- Thus the file has 149 pull requests, 8 functions that use the home, and 10 blocked moves. The owners checked 44 of the 149, and 8 were right: 0.182 [0.095, 0.320].
- The map of homes has two new planned areas: `files` (`mark1russell7/files`) and `plain-text` (`mark1russell7/text`). Thus 6 blocked moves go to them as planned moves, with the field `relabel`. The file has 133 planned moves and 4 blocked moves.
- The 4 blocked moves are `commitOf`, two `stopTree` functions and `writeZip`. Their home is a package of the monorepo, so the dependency rule still blocks them. Each has the reason in the field `reason`. No home has a plain layer for commands, git and process trees yet.
- At that precision, about 27 of the 149 are right, from 14 to 48. That is about 2.1 correct pull requests for each 100k tokens.
- The owner recall: the owners found 8 copies that the atlas did not list. The field `cause` of `missed-1.jsonl` gives the cause of each miss.
- `inline` (5): a formula inside a larger function, with no function of its own. Layer 1 hashes functions, so it does not see them.
- `listing` (1): the subset keeps one item of each clone class. The moves list named only that item, so the other copy of the class reached no owner.
- `unique` (1): a copy with a unique name and unique hashes. The subset rule needs a clone class or a shared name, so it does not see such a copy.
- `nested` (1): a copy of a nested function in an outer function that has no class. The subset takes only the class of the outer function.
- Of the 16 real copies that the owners moved, the atlas listed 8: 0.500 [0.280, 0.720]. This recall is only for the code of the owners that answered.
- `moves-1.md` lists the 149 moves by repository. The owner of each copy checks each move with a test before a pull request.
- The labels have a text kind. There are 157 plain string helpers in 25 repositories, 12 Markdown parsers, 7 text measurement functions and 3 functions for English word forms.
- No two of the 157 plain string helpers have the same shape. Thus 157 is a count by purpose, not a count of clones.

## Round 2 of the owner verdicts

`owners-2.jsonl` has the verdicts of the 56 moves of 11 repositories (2026-12-22). `AsyncBrowserContext` has 17, `template` 14, `ireko` 7, `crawler` 6 and `headroom` 6. There is one each of `concat-src`, `cue`, `grafana-infra`, `splay`, `splay-react` and `ts-base`. One agent read each copy and its home at the current `main`.

- 17 are right: 0.304 [0.199, 0.433]. 12 of them are one copy: the linter `ste-lint` in `AsyncBrowserContext`.
- Without that copy, 5 of 44 are right: 0.114 [0.050, 0.240]. For 4 of the 5, the copy is gone already.
- 7 are real copies with another home. Three of them compare versions, and their home is `package-id`, which is newer than the labels.
- 6 are right after a change of the home or a decision, 1 is right in part, and 25 are wrong.
- A differential test on seeded inputs gives the counts in the reasons. It ran each copy against the published home.
- The copies stay in their repositories. No pull request moved one in this round.
- The rates of round 1 and the sample `owner-homes-1.jsonl` do not change.

## The automation ledger (CA23)

Each month, this ledger lists the tasks that need a judgment, with their volume and their cost. The task with the most volume is the next one that a rule of the parser replaces. A rule replaces a task only when its precision passes the gate on the owner verdicts.

### The first entry

| Task | Who does it | Volume | Cost in tokens | Right results |
| --- | --- | --- | --- | --- |
| The home of a function with a copy or a shared name (CA14) | A model | 999 functions, 25,076 lines | 1,290,881 | 8 of 50 checked moves: 0.160 [0.083, 0.285] |
| The home of each function of three repositories (CA13) | A model | 172 functions, 4,303 lines | 216,583 | The owners did not check them |
| The formula leads (CA15) | A rule | 30 leads | 0 | Real copies 24 of 30: 0.800 [0.627, 0.905]. The right home 7 of 24: 0.292 [0.149, 0.492] |
| The planned pairs (CA5) | A rule | 41 pairs | 0 | 18 of 41: 0.439 [0.299, 0.590] |

- The task with the most volume is the home of a function with a copy. It used 86 % of the counted tokens.
- One part of it is a rule now: a function that calls the home for its general part gets no pull request. The rule took 8 of the 157 moves away.
- The largest group of errors is a home for a function that has none: 32 of the 50 verdicts. Thus the next rule finds this case before the model reads the function.
- The owners also used tokens for their verdicts. The atlas does not count them, so the cost of a rule is not zero for the owners.

## The owner sample for CA12

The owners of the copies are the agents that keep each repository. They read the home and test the behavior. Thus their verdicts give a labeled sample of the task `home`. `owner-homes-1.jsonl` has this sample.

- The rule: a verdict `right`, `partial` or `later` keeps the area of the model. `wrong-home` gives the other area of the reason. `wrong` gives the home `none`.
- The model labeled the home of 14 of the 50 correctly: 0.280 [0.175, 0.417]. The move precision is lower (0.160), because a correct area can wait for its home.
- 32 of the 50 have the home `none`. The model sees a general helper. The owner sees local policy that the home does not cover.
- The sample is not random. It has only functions with a proposed move. Thus it measures the precision of the moves, not the recall.
- No person labeled it. The owners are agents with tests, so it is better evidence than a blind rater, but it is not a human truth set.
- `raterOfText` reads the file as a rater, with the field `home` of each line.

### The precision and the recall of each category

`codeatlas categories --labels labels/owner-homes-1.jsonl --given model --truth home` gives the table of the 50 owner verdicts:

| Category | Precision | Recall |
| --- | --- | --- |
| `none` | no item | 0 of 32: 0.00 [0.00, 0.11] |
| `statistics` | 4 of 12: 0.33 [0.14, 0.61] | 4 of 4: 1.00 [0.51, 1.00] |
| `random` | 4 of 8: 0.50 [0.22, 0.78] | 4 of 4: 1.00 [0.51, 1.00] |
| `repo-structure` | 1 of 7: 0.14 [0.03, 0.51] | 1 of 3: 0.33 [0.06, 0.79] |
| `system-io` | 0 of 5: 0.00 [0.00, 0.43] | no item |
| `releases` | 0 of 4: 0.00 [0.00, 0.49] | no item |

- The ten other categories have 1 or 2 items each. The command prints them too.
- The recall of `none` is 0 by the choice of the sample: each function has a proposed move, so the model never gives `none`.
- Thus the recall of this table is only for the functions with a proposed move. It is not a recall over the code.

`codeatlas reference` gives the same table for each rater of the 130 items. A rater does not vote on its own figure:

| Rater | Home | Purpose |
| --- | --- | --- |
| `a` | 65 of 71: 0.915 [0.828, 0.961] | 34 of 38: 0.895 [0.759, 0.958] |
| `b` | 65 of 70: 0.929 [0.843, 0.969] | 34 of 36: 0.944 [0.819, 0.985] |
| `c` | 65 of 69: 0.942 [0.860, 0.977] | 34 of 34: 1.000 [0.898, 1.000] |

- These items are the ones on which the two other raters agree. No fact settled an item in this run.
- The largest category of the home has 18 items or fewer. Most categories have 1 to 3, so their intervals are too wide for a decision.
- A better figure needs the labels of a person. The 97 items of the audit have none yet.
- With them, `--person person=<answers.jsonl>` puts the answers of the person first, and the same command gives the final table.

### The check with the same number of each category

A sample of all the functions has 1 to 3 items of most categories, and that gives no figure. Thus `purpose-check-1.json` has 12 functions of each category of `subset-1.jsonl`, or all of them for a category with fewer than 12.

- The draw comes from the clones of 26 public repositories of 2026-12-24. They hold 711 of the 999 labeled functions with the same code hash. The draw leaves out the other 288. They changed after the labels, or no clone holds their repository.
- An agent read each function and gave its category. It did not see the label of the labeler, and the order of the items is mixed. The agent saw at most 30 lines of a long function.
- No person checked a label. The agent and the labeler are both models, so they can make the same mistakes. Thus each figure is provisional.
- A person labels a blind sheet. It has the functions in the mixed order, and no label of the agent. From the first label of a person, the labels of the agent do not count.
- The recall uses the size of each category, because one item of `compute` stands for 23 functions, and one item of `config-build` stands for 1. The table of `categories` has no such weight, so do not use it for this file.

A person does these steps:

```sh
node packages/atlas/src/cli.ts category-check --check labels/purpose-check-1.json --sheet sheet.jsonl
# Put a category into the field `category` of each line that you settle. A line with null stays open
node packages/atlas/src/cli.ts category-check --check labels/purpose-check-1.json --person sheet.jsonl --out labels/purpose-check-1.json
node packages/atlas/src/cli.ts category-check --check labels/purpose-check-1.json --labels labels/subset-1.jsonl --out result.json --markdown result.md
```

- A category has a figure from 10 labels of the person. The order is mixed, so label the whole sheet.
- This sheet does not replace the audit of the 97 functions, which is open. It gives more figures than that audit. Only 41 of those have a category from rater `c`, with 8 or fewer in each category.

The check has 146 items of 711 functions. No person checked a label, so each figure is provisional. The share with the right category is 0.84 [0.71, 0.90].

| Category | Functions | Checked | Precision | Recall | Target 0.85 |
| --- | ---: | ---: | --- | --- | --- |
| `compute` | 280 | 12 | 0.75 [0.47, 0.91] | 0.93 [0.76, 0.97] | open |
| `config-build` | 8 | 8 | no read | no read | no-read |
| `file-io` | 21 | 12 | 0.92 [0.65, 0.99] | 0.73 [0.17, 0.89] | open |
| `format-text` | 71 | 12 | 1.00 [0.76, 1.00] | 1.00 [0.47, 1.00] | open |
| `network-io` | 9 | 9 | no read | no read | no-read |
| `other` | 9 | 9 | no read | no read | no-read |
| `parse` | 67 | 12 | 0.92 [0.65, 0.99] | 0.96 [0.42, 0.99] | open |
| `process-io` | 17 | 12 | 0.83 [0.55, 0.95] | 1.00 [0.14, 1.00] | open |
| `state-control` | 16 | 12 | 0.75 [0.47, 0.91] | 0.73 [0.12, 0.89] | open |
| `test-support` | 18 | 12 | 0.67 [0.39, 0.86] | 1.00 [0.12, 1.00] | open |
| `transform-data` | 125 | 12 | 0.92 [0.65, 0.99] | 0.60 [0.39, 0.78] | open |
| `ui-render` | 40 | 12 | 0.92 [0.65, 0.99] | 1.00 [0.31, 1.00] | open |
| `validate` | 30 | 12 | 0.83 [0.55, 0.95] | 0.82 [0.22, 0.90] | open |

- No category reaches the target of 0.85 with its lower end, and no category is under the target with its upper end. 12 items are too few to tell.
- The most frequent difference goes to `transform-data`: 8 of the 24. The labeler gave these functions 6 other categories. Its recall is thus the lowest.
- The labeler gave `test-support` to 4 functions that do a calculation or a check for a test.

The command to repeat the figures is `codeatlas category-check --labels labels/subset-1.jsonl --check labels/purpose-check-1.json`.

## Gaps of the map

A gap is code with no allowed home. The pilot found these gaps:

- File helpers for general packages. The home of file helpers is `@procedures/fs`, in the `client` monorepo. A general package must not use it. Thus the four file helpers of `ste-lint` (`resolvePath`, `findConfigFile`, `globBase`, `findFiles`) stay in `ste-lint`, with the home `none`.
- JSON, glob and process helpers for general packages. `moveOf` blocks 10 moves to `system-io` from general packages. Examples are `globToRegExp`, `stopTree` and `packageFolders`.

## The planned pairs (CA5)

`planned-1.jsonl` has the owner verdicts of the 10 pairs of two open plans with the highest scores. The scores came from the catalog of 2026-11-08.

- The question to the owners of the two items: merge, split or keep. A split is one shared part and two local parts.
- A pair is right when both owners give merge or split. A pair is a negative label when both owners give keep.
- 4 of the 10 pairs are right, all splits: 0.400 [0.168, 0.687]. The 6 others are keeps, with no dispute.
- In each split, the shared part goes to a home: the rigor bench harness two times, `site-pages` one time and the packing engine one time.
- The scorer uses no model tokens. The owners used tokens for the verdicts, but the atlas does not count them.
- A keep pair shares a rule or a general word, for example `typed-scripts`, `model` or `api`. The words of the rule have a home already, so the two items do different work.
- `split if` is a split that depends on a fact. In `CA5-P8` the other owner gave the fact, so the pair is a keep.
- The filter `explained` comes from these keeps. A pair is explained when one rule or one home has each of its shared words.
- On the 10 pairs, the filter explains 5 of the 6 keeps and none of the 4 splits. The 10 pairs made the filter, so this is not an independent test.
- Of the 36 other pairs of two open plans, the filter explains 5. The 31 others go to their owners.

### Round 2

`planned-2.jsonl` has the owner verdicts of the 31 other pairs of two open plans.

- 13 pairs are right, all splits: 0.419 [0.264, 0.592]. 18 are keeps. With round 1, 17 of 41 are right: 0.415.
- In 3 pairs the two owners did not agree. The field `tieBreak` gives the verdict of a maintainer or of this repository, with the reason.
- The shared parts go to the rigor bench harness, `rigor-statistics`, `strategy-space`, `layout-contract` and `site-pages`.
- In 9 of the 13 splits, a home already had the shared part, or a part of it. The owners did not know this.
- Thus the field `homeHas` of `planned/4` names the modules of a home with shared words of the pair.
- A module counts when its path and its exported names have 2 or more shared words, and its path has 1 or more.
- For 5 of the 9 splits, the right module is in the first 3 of `homeHas`. The 4 splits with a new part get no module.
- `homeHas` does not find a module that has only one shared word, for example the explorer of `site-pages` for `CA5-P19`.
- After round 2, the owner of `vex` changed `CA5-P40` from keep to split. Thus round 2 has 14 splits: 0.452 [0.292, 0.622]. Both rounds have 18 of 41: 0.439 [0.299, 0.590].

### The precision of `homeHas`

`homehas-1.jsonl` has a label for each of the 47 modules that `homeHas` gives for 19 pairs. The two owners of each pair read each module at the current `main`.

- The question: does the module have a part that both items need? The answer is right, wrong or no part. A label is right or wrong, and no part counts as wrong.
- In 14 hits the two owners did not agree. Then the owner of the repository of the module decides. The field `tieBreak` gives the reason.
- In 6 of the 14 tie-breaks, the owner of the module was also an owner of the pair. The field `party` marks them.

| Measure | Count | Rate and Wilson interval |
| --- | --- | --- |
| Each hit is right | 17 of 47 | 0.362 [0.240, 0.505] |
| The first hit of a pair is right | 6 of 19 | 0.316 [0.154, 0.540] |
| A pair has 1 or more right hits | 13 of 19 | 0.684 [0.460, 0.846] |
| A split has a right hit | 9 of 18 | 0.500 [0.290, 0.710] |
| A split with a module that an owner names has a right hit | 9 of 11 | 0.818 [0.523, 0.949] |

- If the 6 party tie-breaks go the other way, the hit precision is between 13 of 47 (0.277) and 19 of 47 (0.404).
- Thus a hit is a lead to read, not a fact. The first hit is not better than the others, so the order of the hits is weak.
- Most right hits have specific words, for example `arm`, `order`, `sobol`, `probe` or `budget`. Most wrong hits have only general words, for example `model`, `run`, `route` or `data`.
- A hit in a repository of the pair is right 11 of 20 times. A hit in a third repository is right 6 of 27 times.
- In 4 of 8 keep pairs, a module of a home has a part that both items need. The owners keep the plans, but each plan can use that module.
- The owners name modules that `homeHas` misses: `check/measure.ts` of `site-pages` for `CA5-P1`, its explorer for `CA5-P19`, and the field `supports` of `strategy-space.ts` in `layout-contract` for `CA5-P25`.
- The owners also name `countOperators` of the package `strategy-space` for `CA5-P14` and `CA5-P37`. The homes list of `conventions` 0.38.3 does not have that package, so `homeHas` does not read it.
- With `conventions` 0.38.4, the homes list has `strategy-space`. A rerun on the stored titles finds `operators.ts` as the second hit of `CA5-P37`.
- `CA5-P14` shares only the word `operators` with that module, so the rule of 2 shared words does not match it.

### Two changes of the order that the labels do not support

We tried two changes of `homeHas` on the 47 labels. Neither change is in the code, because the gain is in the noise.

- A hit in a repository of the pair goes first: the first hit is right for 7 of 19 pairs, not 6 of 19.
- A hit must have a specific word: a stem in 20 or fewer of the 2,289 home modules. Then 10 of 21 hits are right, 0.476 [0.283, 0.676]. But 5 pairs lose all their right hits.
- At 30 or fewer modules, 12 of 34 hits are right, 0.353 [0.215, 0.521]. That is the same as no rule.
- The labels give the rule its limit. Thus the rates are in-sample, and a new sample is necessary to test the rule.
- `homeHas` stays as it is: it gives 3 leads for the owners to read.
- There is no new round of labels. Each owner answer from the normal work goes into `homehas-1.jsonl` with the same fields.
- At about 100 labels, we test the two changes again on the new labels only.

## The owner verdicts of the class members (CA14)

The field `owner` of `members-1.jsonl` has the verdict of the owner of each of the 26 `pr` moves.

- 18 are moves to the home of the atlas: 0.692 [0.500, 0.835].
- 4 are a right merge with the wrong home. The writers of a corpus manifest go to `layout-contract`, not `rigor-generators`.
- 3 are keeps, and 1 is wrong: a frozen copy that a test uses as the oracle of the home.
- Thus 22 of the 26 are real copies: 0.846 [0.665, 0.938].
- The owners found 4 more copies of the manifest writer with a different shape. They are near copies, for CA6.

## The formula leads (CA15)

The command `codeatlas formulas` gives the classes of formula skeletons. The first 30 classes go to their owners as leads to read. The option `--leads` writes the next round. It has only the classes with a home and with no verdict, because only they test the table of known formulas.

- In the first round, the words of the paths gave the home. Since `formulas/2`, a table of known formulas gives it (`formula-homes.ts`). A lead whose formula is not in the table names no home.
- The table is right for the 19 copies of the first round that it knows, and it gives no home to the 6 wrong classes. These verdicts also made the table, so this is not its precision.
- The verdicts of the second round give the home precision of the table. Each of them has the field `version`.
- Each owner verdict goes into `formulas-1.jsonl`.
- A lead makes three claims: the class is a real copy, the home is right, and each named member is a copy. Each claim has its precision.
- From the second round, an owner gives one of 4 labels:
  - `right`: each member is a copy, and the home is right.
  - `partial-home`: each member is a copy, and the home is wrong.
  - `partial-members`: some members are not copies.
  - `wrong`: no member is a copy.
- `LABEL_CLAIMS` in `formulas.ts` gives the answer of each label to each claim. A label counts only for the claims that it tests.
- The first-round label `partial` counts for the copy and against the home. It does not test the members.
- The scan stays in Layer 1 when the Wilson lower bound of the copy precision is 0.5 or more. Below that, we keep only the classes with the most repositories, or we stop the scan.
- The leads name a home when the Wilson lower bound of the home precision is 0.25 or more. Below that, a lead names the copy with no home.
- The leads name all the members of a class when the Wilson lower bound of the member precision is 0.5 or more.
- A claim with fewer than 20 verdicts stays open. In the first round, only the 7 `right` verdicts test the members, so the member precision waits for the second round.
- An owner verdict stays as the owner gave it. The first-round `partial` verdicts keep their label.
- The first round has 7 right, 17 partial and 6 wrong verdicts. The copy precision is 24 of 30: 0.800 [0.627, 0.905]. The home precision is 7 of 24: 0.292 [0.149, 0.492]. Thus the copies are real, and the choice of the home is the weak part.
- Each run gives the recall of `finds-1.jsonl` at the floors 2 and 3. Thus a change of the scan shows as a gain or a loss.
- The scan costs no model tokens. The report gives the tokens for each right move.

### The agent read of the second round

An agent read the code of 30 of the 32 leads on 2027-01-01, at the commits of 2026-12-22. `formula-reads-2.jsonl` has each label with its reason. It is not a person, so the figures are provisional and no gate reads them.

- The copy precision is 28 of 30: 0.933 [0.787, 0.982].
- The home precision is 19 of 26: 0.731 [0.539, 0.863]. In the first round it was 7 of 24.
- The member precision is 26 of 28: 0.929 [0.774, 0.980].
- Six of the 7 wrong homes are functions that round a number and give a number. The table sends them to `plain-text`, and no area of the map names such a function.
- The list names 8 places of a class or fewer. Seven of the classes have 84 more places, and the agent did not read them. Thus the member precision is only for the places of the list.
- The agent gave no label to the leads `6b75c40d85b9c880` and `33a3a12df4e72e31`, because it could read only one member of each.

## The precision of the copied functions (CA22)

The finding `copied-function` is a function that one repository has more than one time, with the same exact hash. `copied-1.jsonl` has a verdict on each finding in 18 public repositories, each at its commit of 2026-12-24.

- An agent read each function and the comments at each place. It is not a person.
- The verdicts are the ones of the issues: `fix` 40, `fine` 21 and `wrong` 2. The verdicts fix and fine are right: 61 of 63, 0.968 [0.891, 0.991].
- The first scan had 85 findings. 22 of them were callbacks with no name, and their key changes with each edit around them. Thus the rule leaves them out. The same data made this rule, so the figure is in-sample.
- One wrong finding is two functions with the same text that call a different local function. The exact hash does not see this. The issue tells the owner to compare such names.
- The other wrong finding is a file of old copies. A test compares them with the function that replaced them.
- Most `fine` rows are closures over the state of their file, or copies by choice, for example a reference evaluator that the tests compare with the fast one.

## The precision of the tenet checks

### The debt markers

The dimension `debt_marker` counts a TODO, FIXME, HACK or XXX that names no issue and no date.

- The repositories of the atlas have fewer than 10 such markers. Thus the check reads the code of npm packages.
- The rule was made on the comments of other packages. The 64 packages of this check were not in that set.
- The rule has 70 hits in 9 of the 64 packages. One model read each hit with the lines around it. It is not a person.
- 69 of the 70 are right: 0.986 [0.923, 0.997].
- The wrong hit names its issue on a later line of the comment. The rule reads only the line of the marker.
- 48 of the 70 hits are from one package, so the hits are not independent. The interval does not include this effect.
- The check measures the precision. It does not measure the debts that the rule misses.

### The age of the pull requests

The dimension `pr_age` comes from the GraphQL API of GitHub.

- The seeded sample has 40 of the 345 pull requests that were open for more than 7 days. They are in 29 repositories.
- For each one, the REST API gave the creation time and the state. 40 of 40 agree: 1.000 [0.912, 1.000].
- The two APIs read one database. Thus the check finds an error of the reader, not an error of GitHub.

### The pin drift

The dimension `pin_drift` is the age of the oldest change of the shared template that a repository does not have.

- The reference uses git alone. It reads the log of each used file of the template, and it does not use the tables of the atlas.
- The sample has the pins of 45 repositories. 42 of them had a drift of 0 days, and such a value is easy to get right.
- Thus the sample also has 200 drawn pins: a used file of the template at a commit of its history.
- 245 of 245 agree: 1.000 [0.985, 1.000].
- The two sides use one definition of a used file. Thus the check finds an error of the reader, not an error of the definition.
- A script that an action starts is not a used file, so a change of that script alone gives no drift.
