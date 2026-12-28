# The patches of the ratchet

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

- The patches pin the action to `f278d1eb2a`, the commit of main on that day. That commit does not have the rules of `ratchet/4`. Write the patches again with a later commit.
- The mode is `fail`. In the replay of 8 repositories, 55 of 102 changes break a rule. For a slow start, add the input `mode: warn` to the step. The ratchet then stops no change.
- A patch no longer applies after a change of the same lines. Write it again with the command.
- `runner-gate-test` has one job only, so a person made its patch. The ratchet is a step of that job.
- `capacity` has a limit for its jobs at one time. Its patch adds one job, so check that limit first.
- After the last patch, a scheduled job can start `ratchet-use --require`. It fails when a repository no longer runs the ratchet in a check of its ruleset. No workflow starts it now.
- One step in the shared workflow `reusable-ci.yml` can do the work of all patches. Its owner decides that.
