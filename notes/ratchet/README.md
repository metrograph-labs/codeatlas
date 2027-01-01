# The patches of the ratchet

## The short way: one patch for the shared CI

The file [`notes/ratchet/workflow.patch`](https://github.com/mark1russell7/template/blob/c39190558568e998a39f3c38c80bad4f1e1cf086/notes/ratchet/workflow.patch) of `mark1russell7/template` adds one job to `reusable-ci.yml` of that repository. It replaces the earlier patch `shared-ci.patch` of this folder. Each repository that calls the shared CI then runs the ratchet in its check `CI OK`. Use it in place of the patches of these repositories.

On 2027-01-01, the command `ratchet-use` read all public repositories. It then did the same read with the patched file in place of each pin of the shared CI:

| Read | Repositories with the ratchet in a required check |
| --- | ---: |
| `main` on that day | 1 of 66 |
| With `workflow.patch` at each pin | 62 of 66 |

To do the second read again, apply the patch in a clone of the template, then start this command. It writes nothing on GitHub:

```sh
node packages/atlas/src/cli.ts ratchet-use --markdown use.md --replace mark1russell7/template/.github/workflows/reusable-ci.yml=<clone>/.github/workflows/reusable-ci.yml
```

The other 4 repositories need their own patch. These 4 patches have the same pin of the action as `workflow.patch`, and each one applied to `main` on that day:

| Repository | Why the shared CI does not do it |
| --- | --- |
| `grafana-infra`, `runner-gate-test` | The workflow of pull requests does not call the shared CI. |
| `wirelab`, `capacity` | The job that calls the shared CI has a condition. GitHub can skip that job, and a skipped job passes the check. With both patches, the ratchet runs two times there. |

Read these points first:

- No run of this job started on GitHub. The first pull request of the template shows it.
- The input `ratchet` has the default `fail`. A repository that starts slowly gives `ratchet: warn`, and the command then shows it as `shown`.
- The job starts for each pull request, also in a private repository. There it uses paid minutes.
- A repository gets the job with its next pin of the shared CI.

## One patch for each repository

Each file is one patch for the workflow of one public repository. It adds a job that runs the action `ratchet`, and the check `CI OK` then needs that job. The ruleset of the repository does not change.

The command made the patches on 2026-12-28 from the main branch of each repository:

```sh
node packages/atlas/src/cli.ts ratchet-use --patches notes/ratchet --commit <commit of main>
```

To use a patch, start this command in a clone of its repository:

```sh
git apply <path of the atlas>/notes/ratchet/<owner>/<repository>.patch
```

Read these points first:

- Except for the 4 patches above, the patches pin the action to `f278d1eb2a`, the commit of main on that day. That commit does not have the rules of `ratchet/4`. Write the patches again with a later commit.
- The mode is `fail`. In the replay of 8 repositories, 55 of 102 changes break a rule. For a slow start, add the input `mode: warn` to the step. The ratchet then stops no change.
- A patch no longer applies after a change of the same lines. Write it again with the command.
- `runner-gate-test` has one job only, so a person made its patch. The ratchet is a step of that job.
- `capacity` has a limit for its jobs at one time. Its patch adds one job, so check that limit first.
- After the last patch, a scheduled job can start `ratchet-use --require`. It fails when a repository no longer runs the ratchet in a check of its ruleset. No workflow starts it now.
- The owner of the shared CI decides if `workflow.patch` goes in.
