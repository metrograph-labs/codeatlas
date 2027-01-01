# The patch of the first repository with the findings as issues

The patch adds the workflow `findings.yml` to `mark1russell7/systems`. A person with the right to change a workflow applies it in a clone of that repository:

```sh
git apply <path of the atlas>/notes/findings/mark1russell7/systems.patch
```

The workflow starts each Monday and by hand. With `apply: "true"` and `limit: "1"`, one run makes one new issue at most.

The checks on 2027-01-01, on a fresh clone of `main` (`aa8ace03c8`):

- `git apply --check` passes.
- `atlas.gates` reads the workflow as an enforced use of `findings`.
- The dry run has 230 findings and one step: a new issue for `checkRun` in `packages/kind/src/verdict.ts`, with a cognitive complexity of 279. It wrote nothing on GitHub.

No run of this workflow started on GitHub. These are the steps of the first real proof:

1. Start the workflow by hand. It makes one issue with the label `atlas`.
2. Put the label `atlas:fine` on that issue, and start the workflow again. The issue closes and keeps the label, and no second issue has the same key.
3. Repair a finding that has an open issue, and start the workflow on `main`. The issue closes.

The tests `issues-cycle.test.ts` and `issues-wire.test.ts` replay the same steps against a scripted server. After the first real run, remove this folder.
