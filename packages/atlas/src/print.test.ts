import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const run = (cli: string, ...args: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, cli), ...args], { encoding: "utf8" });

describe("the printers of the commands", () => {
  it("write the answer to the standard output, and the status lines to the standard error", () => {
    const script = `import { notes, printer } from ${JSON.stringify(new URL("./print.ts", import.meta.url).href)};\nprinter.json({ a: 1 });\nprinter.line("::warning::one");\nnotes.line("fresh: 1 repositories");\nnotes.error(new Error("no file"));`;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
    expect(result.stdout).toBe('{\n  "a": 1\n}\n::warning::one\n');
    expect(result.stderr).toBe("fresh: 1 repositories\nno file\n");
  });

  it("keep the usage of each command line on the standard error, with the exit code 2", () => {
    for (const cli of ["cli.ts", "../../precision/src/cli.ts"]) {
      const result = run(cli);
      expect([result.status, result.stdout]).toEqual([2, ""]);
      expect(result.stderr).toMatch(/--markdown \S+/);
    }
  });
}, 30_000);
