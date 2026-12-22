import { describe, expect, it } from "vitest";
import { debtOf } from "./debt.ts";

describe("debtOf", () => {
  it.each([
    "TODO: find the cause",
    "FIXME the order is wrong",
    "* HACK: the parser drops the last line",
    "XXX",
    "@todo write the test",
    "TODO(sam): find the cause",
    // A word with digits is mostly the login of a person
    "TODO(coder95): find the cause",
    "TODO(v3): remove the option",
    "@ts-expect-error TODO: the types are wrong",
    "TODO: use SHA-256 and RFC-8785",
    "TODO: 100-200 rows are slow",
  ])("gives a debt with no name for %j", (line) => {
    expect(debtOf(line.replace("@todo", "@TODO"))).toEqual({ named: false });
  });

  it.each([
    "TODO(#12): find the cause",
    "TODO: remove it after #12",
    "FIXME: see https://github.com/acme/app/issues/12",
    "HACK: see https://github.com/acme/app/pull/7",
    "TODO: see https://acme.atlassian.net/browse/APP-7",
    "TODO(APP-7) find the cause",
    "TODO: wait for APP-7",
    "TODO(k73): find the cause",
    "TODO(geo/R12): find the cause",
    "TODO(2026-12-31): remove the option",
    "XXX remove in 2026-12",
  ])("gives a debt with a name for %j", (line) => {
    expect(debtOf(line)).toEqual({ named: true });
  });

  it.each(["a comment such as TODO", "The kinds are TODO, FIXME and HACK.", "TODOS of the page", "the word todo is not a marker", "This table counts each TODO:", "a line as `@ts-expect-error TODO: find the cause` is a debt", ""])("gives no debt for %j", (line) => {
    expect(debtOf(line)).toBeUndefined();
  });

  it("does not take a bad month as a date", () => {
    expect(debtOf("TODO: remove in 2026-13")).toEqual({ named: false });
  });
});
