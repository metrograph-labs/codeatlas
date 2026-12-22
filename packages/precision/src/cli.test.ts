import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { main } from "./cli.ts";

const folder = mkdtempSync(join(tmpdir(), "precision-cli-"));
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(folder, { recursive: true, force: true });
});

it("writes the report through the printer, which puts a mark in place of a token", async () => {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((text) => out.push(String(text)) > 0);
  vi.spyOn(process.stderr, "write").mockImplementation((text) => err.push(String(text)) > 0);
  const index = join(folder, "dimensions.json");
  writeFileSync(index, JSON.stringify({ functions: [], modules: [] }));
  // The report shows the seed. The text has the shape of a token and is no token
  const seed = `ghp_${"a1B2".repeat(9)}`;
  expect(await main(["--index", index, "--repos-dir", folder, "--seed", seed])).toBe(0);
  const report = out.join("");
  expect(report).toMatch(/^## Precision of the dimensions\n/);
  expect(report).toMatch(/[^\n]\n$/);
  expect(report).not.toContain(seed);
  expect(err.join("")).toMatch(/^precision: 0 of \d+ dimensions pass the gate/);
});
