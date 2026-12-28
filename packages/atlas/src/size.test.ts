import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { GhCall } from "./gh.ts";
import { corpusSize, corpusSizeMarkdown, readCorpusSize, sizeArgs, sizesOf, type RepoSize } from "./size.ts";

const node = (flags: Partial<Record<"isPrivate" | "isArchived" | "isFork", boolean>>, languages: Record<string, number> | null): string =>
  JSON.stringify({
    name: "r",
    isPrivate: false,
    isArchived: false,
    isFork: false,
    ...flags,
    languages: languages === null ? null : { totalSize: Object.values(languages).reduce((a, b) => a + b, 0), edges: Object.entries(languages).map(([name, size]) => ({ size, node: { name } })) },
  });

const PUBLIC = [node({}, { TypeScript: 100, JavaScript: 20, CSS: 5 }), node({}, null), node({ isArchived: true, isFork: true }, { C: 7 }), node({ isFork: true }, { Go: 9 })].join("\n");

describe("the size of the corpus", () => {
  it("counts each repository in one group, with the bytes of its languages", async () => {
    const owners: string[] = [];
    const gh: GhCall = async (args) => {
      owners.push(args.find((arg) => arg.startsWith("owner="))!);
      return owners.length === 1 ? `${PUBLIC}\n` : `${node({ isPrivate: true }, { TypeScript: 40, Shell: 2 })}\n`;
    };
    const size = await readCorpusSize(["a", "b"], "2026-12-22T00:00:00Z", gh);
    expect(owners).toEqual(["owner=a", "owner=b"]);
    expect(size).toMatchObject({
      measuredAt: "2026-12-22T00:00:00Z",
      scope: "all",
      publicActive: { repos: 2, bytes: 125, tsjsBytes: 120 },
      privateActive: { repos: 1, bytes: 42, tsjsBytes: 40 },
      archived: { repos: 1, bytes: 7, tsjsBytes: 0 },
      forks: { repos: 1, bytes: 9, tsjsBytes: 0 },
    });
    expect(corpusSizeMarkdown(size)).toContain("| Public, in use | 2 | 0.0 | 0.0 |");
  });

  it("gives no private number when the token sees no private repository, and not zero", () => {
    const size = corpusSize(sizesOf(PUBLIC), "x");
    expect([size.scope, size.privateActive]).toEqual(["public", null]);
    expect(corpusSizeMarkdown(size)).toContain("| Private, in use | no read | no read | no read |");
  });

  it("loses no repository and no byte, for each set of flags", async () => {
    const repo: fc.Arbitrary<RepoSize> = fc.record({ private: fc.boolean(), archived: fc.boolean(), fork: fc.boolean(), bytes: fc.nat(1e9), tsjsBytes: fc.constant(0) });
    await fc.assert(
      fc.property(fc.array(repo), (repos) => {
        const size = corpusSize(repos, "x");
        const groups = [size.publicActive, size.archived, size.forks, ...(size.privateActive === null ? [] : [size.privateActive])];
        expect(groups.reduce((total, group) => total + group.repos, 0)).toBe(repos.length);
        expect(groups.reduce((total, group) => total + group.bytes, 0)).toBe(repos.reduce((total, r) => total + r.bytes, 0));
      }),
    );
  });

  it("stops on an owner with no repository, and on a name that is not a GitHub name", async () => {
    await expect(readCorpusSize(["a"], "x", async () => "\n")).rejects.toThrow("GitHub gave no repository of a.");
    expect(() => sizeArgs("--x")).toThrow("is not a GitHub name");
  });
});
