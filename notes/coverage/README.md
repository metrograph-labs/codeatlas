# The patches of the last coverage reports

Each file is one patch for a public repository with code and tests that has no function report (`coverage-final.json`) on `main`. A person made the patches on 2026-12-29. Each patch changes a workflow, so a person with that right applies it.

The catalog run [52497637037](https://github.com/metrograph-labs/codeatlas/actions/runs/52497637037) of 2026-12-29 gives a report for 62 of 67 repositories. One of the other five has no code. The other four already have `@vitest/coverage-v8`. Their CI does not keep the report:

| Repository | Why it has no report | What the patch does |
| --- | --- | --- |
| `capacity` | A push to `main` starts no run of `ci.yml`, so the shared job `coverage` never starts. | It adds `coverage.yml`: one job for each push to `main`. |
| `lag` | `ci.yml` turns the shared job off (`coverage-on-main: false`), and its own script `coverage` keeps no artifact. | It adds `coverage.yml`. The script `test` of the browser test package starts `test:browser`, so the action skips that package. |
| `grafana-infra` | `ci.yml` does not use the shared CI. | It adds one step after the tests of the job `site`, for a push to `main` only. |
| `runner-gate-test` | `ci.yml` starts only for a pull request, and the guard of the repository refuses a shared workflow. | It starts `ci.yml` also for a push to `main`, and adds one step. |

To use a patch, start this command in a clone of its repository:

```sh
git apply <path of the atlas>/notes/coverage/<owner>/<repository>.patch
```

Each patch uses the action `coverage` of the template with `strict: "false"`. Thus a failed test gives a warning, and the run stays green.

The checks of each patch on 2026-12-29, on a copy of `main`:

- `pnpm check:conventions` gives the same breaks as before the patch.
- The commands of the action wrote a report, and the reader of the atlas matched each file of it: 1728 functions in 6 packages of `lag`, 1058 in 3 packages of `capacity`, 155 in `grafana-infra` and 124 in `runner-gate-test`.
- The package `lab` of `capacity` was not measured, because its tests are heavy. CI measures it.
- No workflow with a patch ran on GitHub. The first push to `main` after a patch shows the artifact `coverage`.

After the last patch, the table `No function report` of the next catalog run has only `no-code`. Then remove this folder.
