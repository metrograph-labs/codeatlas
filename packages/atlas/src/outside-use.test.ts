import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { WRAPS_REPO } from "./api-kinds.ts";
import { hostOf, outsideOfSource, programOf } from "./outside-source.ts";
import { isPageHost, OUTSIDE_DURATION_METRIC, outsideMarkdown, outsideUse, serviceOf, type OutsideReport } from "./outside-use.ts";
import { GitRepos } from "./testing/git-repo.ts";

const AT = "2026-12-23T00:00:00Z";
const HOME = WRAPS_REPO.split("/")[1] ?? "";

describe("outsideOfSource", () => {
  it("reads the host of each address at the start of a string, in a file that makes calls", () => {
    const use = outsideOfSource("a.ts", 'const base = "https://api.osv.dev/v1";\nconst hint = "Read https://help.osv.dev first";\nawait fetch(`https://crates.io/api/${name}`);');
    expect(use.http).toBe(true);
    expect(use.hosts).toEqual(["api.osv.dev", "crates.io"]);
  });

  it("does not take a host that a value completes", () => {
    const use = outsideOfSource("a.ts", "await fetch(`https://s3.region.com${rest}`);\nawait fetch(`https://${host}.io/a`);");
    expect(use.hosts).toEqual([]);
  });

  it("tells a file with calls from a file with only addresses", () => {
    expect(outsideOfSource("a.ts", 'export const link = "https://crates.io/a";').http).toBe(false);
    expect(outsideOfSource("a.ts", 'import { get } from "node:https";').http).toBe(true);
    expect(outsideOfSource("a.ts", 'import type { Agent } from "node:https";').http).toBe(false);
    expect(outsideOfSource("a.ts", "globalThis.fetch(url);").http).toBe(true);
  });

  it("reads the program of a call: a string, a constant, a renamed import, a namespace and promisify", () => {
    const use = outsideOfSource(
      "a.ts",
      [
        'import { execFile, spawn as start } from "node:child_process";',
        'import * as cp from "node:child_process";',
        "const run = promisify(execFile);",
        'const GH = "gh" as const;',
        'start("ffmpeg", []);',
        "run(GH, []);",
        'cp.spawnSync("C:\\\\tools\\\\tofu.exe");',
        "cp.spawn(process.execPath, []);",
      ].join("\n"),
    );
    expect(use.programs).toEqual(["ffmpeg", "gh", "node", "tofu"]);
    expect([use.process, use.unnamed]).toEqual([true, 0]);
  });

  it("reads the first word of the line of a shell", () => {
    const use = outsideOfSource("a.ts", 'import { exec, execSync } from "node:child_process";\nexecSync("docker ps -a");\nexec(`kubectl get ${kind}`);');
    expect(use.programs).toEqual(["docker", "kubectl"]);
  });

  it("counts a program in a variable, and does not read a function of the file with the same name", () => {
    expect(outsideOfSource("a.ts", 'import { spawn } from "node:child_process";\nspawn(options.path, []);').unnamed).toBe(1);
    const own = outsideOfSource("a.ts", 'function spawn(name: string) {}\nspawn("gate");\npattern.exec("gate a");');
    expect([own.programs, own.unnamed, own.process]).toEqual([[], 0, false]);
  });

  it("reads the names of a program: a constant, a field, a default and a record of the shell package", () => {
    const text = [
      'const DEFAULT_PROGRAM = "tesseract";',
      'const options = { binary: "whisper-cli", other: "nothing" };',
      'function a({ command = "pdftoppm" }) {}',
      'const spec: ProgramSpec = { name: "helm" };',
      'defineCliTool({ name: "nmap" });',
      'program("jq");',
    ].join("\n");
    expect(outsideOfSource("a.ts", text).named).toEqual(["helm", "jq", "nmap", "pdftoppm", "tesseract", "whisper-cli"]);
  });

  it("throws for a text that does not parse", () => {
    expect(() => outsideOfSource("a.ts", "const = ;")).toThrow();
  });
});

describe("the names", () => {
  it("joins the hosts of one service, and keeps an unknown host as its own service", () => {
    expect(["api.github.com", "raw.githubusercontent.com", "s3.us-east-1.amazonaws.com", "api.osv.dev"].map(serviceOf)).toEqual(["GitHub API", "GitHub API", "Amazon Web Services", "api.osv.dev"]);
  });

  it("does not take a reserved name as an outside host", () => {
    expect(["https://api.example.com/a", "https://db.test/a", "https://a.internal", "http://crates.io", "https://localhost:80"].map(hostOf)).toEqual(Array(5).fill(undefined));
    expect(hostOf("https://Crates.io?a")).toBe("crates.io");
  });

  it("knows the hosts of pages and of our own sites", () => {
    expect(["github.com", "docs.rs", "mark1russell7.github.io", "api.github.com"].map(isPageHost)).toEqual([true, true, true, false]);
  });

  it("gives the name of a program with no folder and no suffix", () => {
    expect(["/usr/bin/git", "npm.cmd", "two words", "-x", ""].map(programOf)).toEqual(["git", "npm", undefined, undefined, undefined]);
  });
});

describe("outsideUse", () => {
  const repos = new GitRepos();
  const folders: string[] = [];
  afterAll(() => {
    repos.removeAll();
    for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  });

  const home = repos.with({
    "packages/gh/package.json": '{"name":"@procedures/gh"}',
    "packages/gh/src/index.ts": 'export const API = "https://api.github.com";',
    "packages/ocr/package.json": '{"name":"@procedures/ocr"}',
    // The package names its program in one file and starts it in another file
    "packages/ocr/src/names.ts": 'export const PROGRAM = "tesseract";',
    "packages/ocr/src/run.ts": 'import { runCommand } from "@procedures/shell";\nrunCommand(program, []);',
    "packages/words/package.json": '{"name":"@procedures/words"}',
    "packages/words/src/index.ts": 'export const COMMAND = "ffmpeg";',
    "packages/docs/package.json": '{"name":"@procedures/docs","private":true}',
    "packages/docs/src/index.ts": 'export const API = "https://crates.io/api";',
  });
  const app = repos.with({
    "src/index.ts": 'import { spawn } from "node:child_process";\nawait fetch("https://api.github.com/a");\nawait fetch("https://crates.io/b");\nconst page = "https://github.com/a";\nspawn("tesseract");\nspawn("ffmpeg");',
    "src/raw.ts": 'await fetch("https://raw.githubusercontent.com/a");',
    "src/index.test.ts": 'await fetch("https://pypi.org/a");',
    "src/made.ts": '// Code generated by a tool. DO NOT EDIT.\nawait fetch("https://pypi.org/a");',
  });
  const list = [
    { name: HOME, path: home },
    { name: "app", path: app },
  ];
  const row = (report: OutsideReport, kind: "services" | "programs", name: string) => report[kind].rows.find((item) => item.name === name);

  it("counts the services, with the packages that reach each service", () => {
    const report = outsideUse(list, AT);
    expect([report.services.count, report.services.reached]).toEqual([2, 1]);
    expect(row(report, "services", "GitHub API")).toEqual({ name: "GitHub API", hosts: ["api.github.com", "raw.githubusercontent.com"], repos: ["app"], files: 2, procedures: ["@procedures/gh"] });
    // A private package gives no procedure to other code
    expect(row(report, "services", "crates.io")?.procedures).toEqual([]);
  });

  it("counts the programs, and a package that starts no process reaches none", () => {
    const report = outsideUse(list, AT);
    expect([report.programs.count, report.programs.reached, report.programs.unnamed]).toEqual([2, 1, 1]);
    expect(row(report, "programs", "tesseract")?.procedures).toEqual(["@procedures/ocr"]);
    expect(row(report, "programs", "ffmpeg")?.procedures).toEqual([]);
  });

  it("names a file that did not parse, and counts the other files", () => {
    const broken = repos.with({ "a.ts": "const = ;", "b.ts": 'await fetch("https://pypi.org/a");' });
    const report = outsideUse([...list, { name: "broken", path: broken }], AT);
    expect(report.noRead.map(({ repo, path }) => [repo, path])).toEqual([["broken", "a.ts"]]);
    expect(row(report, "services", "pypi.org")?.repos).toEqual(["broken"]);
    expect(outsideMarkdown(report)).toContain("- `broken` `a.ts`: ");
  });

  it("gives no share with no checkout of the procedures, and none with no file", () => {
    expect(() => outsideUse([{ name: "app", path: app }], AT)).toThrow(`The checkout of ${WRAPS_REPO} is not in the list`);
    expect(() => outsideUse([{ name: HOME, path: repos.empty() }], AT)).toThrow("No source file read.");
  });

  it("writes the counts and the rows as Markdown", () => {
    const markdown = outsideMarkdown(outsideUse(list, AT));
    expect(markdown).toContain("| Outside services | 2 | 1 | 50.0% |");
    expect(markdown).toContain("| Programs | 2 | 1 | 50.0% |");
    expect(markdown).toContain("| `tesseract` | 1 | 1 | `@procedures/ocr` |");
    expect(markdown).not.toContain("Not read:");
  });

  it("gives a span and a duration with the outcome of each read", async () => {
    const capture = captureTelemetry();
    capture.register();
    try {
      outsideUse(list, AT);
      expect(() => outsideUse([], AT)).toThrow();
      const spans = (await capture.spans()).filter((span) => span.name === "codeatlas.outside-use");
      expect(spans.map((span) => span.attributes["codeatlas.outside_use.outcome"])).toEqual(["read", "failed"]);
      expect(spans[0]?.attributes["codeatlas.outside_use.services"]).toBe(2);
      const points = (await capture.metricPoints()).filter((point) => point.name === OUTSIDE_DURATION_METRIC);
      expect(points.map((point) => point.attributes["codeatlas.outside_use.outcome"])).toEqual(["read", "failed"]);
    } finally {
      await capture.shutdown();
    }
  });

  it("writes the report from the command, and fails with no checkout of the procedures", () => {
    const folder = mkdtempSync(join(tmpdir(), "atlas-outside-"));
    folders.push(folder);
    const out = join(folder, "use.json");
    const run = (...args: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, "cli.ts"), "outside-use", "--out", out, ...args], { encoding: "utf8" });
    const good = run(`${HOME}=${home}`, `app=${app}`);
    expect(good.status, good.stderr).toBe(0);
    expect((JSON.parse(readFileSync(out, "utf8")) as OutsideReport).services.count).toBe(2);
    rmSync(out);
    const lost = run(`app=${app}`);
    expect(lost.status).toBe(1);
    expect(lost.stdout).toContain("::error::The checkout of");
    expect(() => readFileSync(out)).toThrow();
    expect(run().status).toBe(2);
  });
});
