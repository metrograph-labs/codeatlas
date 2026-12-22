/**
 * The printers of the commands. `printer` writes the answer of a command to the standard output: a text, a JSON value or
 * an annotation of GitHub Actions. `notes` writes the status lines, the usage and the errors to the standard error, so
 * that a pipe gets only the answer. Both put a mark in place of each text that has the shape of a token.
 */
import { createPrinter, type Printer } from "@mark1russell7/text/print";

/** The printer of the answer of a command, on the standard output. */
export const printer: Printer = createPrinter({ out: process.stdout, err: process.stderr });

/** The printer of the status lines, the usage and the errors of a command, on the standard error. */
export const notes: Printer = createPrinter({ out: process.stderr });
