import { describe, expect, it } from "vitest";
import { holdsOnPull, startsOnPull } from "./workflow-condition.ts";

describe("holdsOnPull", () => {
  it.each([
    [undefined],
    [null],
    [true],
    ["always()"],
    ["${{ !cancelled() }}"],
    ["github.event_name == 'pull_request'"],
    ["${{ github.event_name != 'push' }}"],
    ["${{ !cancelled() && (github.event_name == 'pull_request' || needs.pull.outputs.found == 'true') }}"],
    ["failure() || Always( )"],
  ])("is true for %s", (condition) => {
    expect(holdsOnPull(condition)).toBe(true);
  });

  it.each([
    [false],
    ["cancelled()"],
    ["success()"],
    ["vars.RATCHET == 'on'"],
    ["github.event_name == 'push'"],
    ["github.event_name == 'pull_request' && !github.event.pull_request.draft"],
    ["${{ !cancelled() && needs.pull.outputs.found == 'true' }}"],
    ["${{ always() }} || ${{ inputs.on }}"],
    ["always() &&"],
  ])("is false for %s", (condition) => {
    expect(holdsOnPull(condition)).toBe(false);
  });
});

describe("startsOnPull", () => {
  const PULL = "github.event_name == 'pull_request'";
  const skipped = { if: "github.event_name == 'workflow_dispatch'" };

  it("is false when GitHub skips a needed job, also through another job", () => {
    expect(startsOnPull("gate", { pull: skipped, gate: { if: PULL, needs: "pull" } })).toBe(false);
    expect(startsOnPull("gate", { pull: skipped, plan: { needs: ["pull"] }, gate: { needs: ["plan"] } })).toBe(false);
    expect(startsOnPull("gate", { gate: { needs: ["absent"] } })).toBe(false);
    // The job between the two starts, but GitHub reads the whole chain
    expect(startsOnPull("gate", { pull: skipped, plan: { if: "!cancelled()", needs: "pull" }, gate: { if: PULL, needs: "plan" } })).toBe(false);
  });

  it("is true when each needed job starts, or when a status function replaces the rule of the needed jobs", () => {
    expect(startsOnPull("gate", { plan: {}, gate: { if: PULL, needs: ["plan"] } })).toBe(true);
    expect(startsOnPull("gate", { pull: skipped, gate: { if: `!cancelled() && ${PULL}`, needs: "pull" } })).toBe(true);
  });
});
