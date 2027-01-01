# The patch of the gate of the coverage reports

The patch adds one step to `.github/workflows/catalog.yml` of this repository. The step fails the catalog run when a repository with tests has no function report on `main`. It changes a workflow, so a person with that right applies it:

```sh
git apply notes/catalog/coverage-gate.patch
```

- The step starts `codeatlas coverage --gate`. It reads only the catalog of the run, so it sends no call to GitHub.
- A pull request skips the step, because it does not change the reports of the other repositories.
- A report that did not download gives the state `no-read`, and the step fails. The command names the repository and the cause.
- The catalog run [52935466632](https://github.com/metrograph-labs/codeatlas/actions/runs/52935466632) of 2026-12-31 has a report for 66 of 67 repositories. The other one has no code. Thus the step starts green on the same facts.

No run with this step started on GitHub. After the merge of the patch, remove this folder.
