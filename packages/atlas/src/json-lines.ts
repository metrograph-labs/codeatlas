/** The reader of a file with one JSON value for each line. */
import { readFileSync } from "node:fs";

/** This function gives the value of each line of the file `path`. It leaves out an empty line, and it names the line that is not JSON. */
export function jsonLines(path: string): unknown[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .flatMap((line, index): unknown[] => {
      if (line.trim() === "") return [];
      try {
        return [JSON.parse(line)];
      } catch (cause) {
        throw new Error(`The line ${index + 1} of ${path} is not JSON.`, { cause });
      }
    });
}
