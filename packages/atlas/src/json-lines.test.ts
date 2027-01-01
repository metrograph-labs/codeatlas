import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { jsonLines } from "./json-lines.ts";

const folder = mkdtempSync(join(tmpdir(), "json-lines-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

it("gives the value of each line, and names a line that is cut", () => {
  const path = join(folder, "rows.jsonl");
  writeFileSync(path, '{"a":1}\n\n2\n');
  expect(jsonLines(path)).toEqual([{ a: 1 }, 2]);
  writeFileSync(path, '{"a":1}\n{"a":');
  expect(() => jsonLines(path)).toThrow(`The line 2 of ${path} is not JSON.`);
});
