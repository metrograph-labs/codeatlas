/**
 * The fan-in by declaration (`docs/SCHEMA.md`, "Fan-in"). Each call site has the target that the syntax of its file
 * gives (`calls.ts`). This module follows each target through the imports, the re-exports and the packages of the
 * repository to one function. A call with no known declaration takes away the value of each function that it can reach.
 */
import { posix } from "node:path";
import { metrics } from "@opentelemetry/api";
import { NO_TARGET, targetOf, type CallTarget } from "./calls.ts";
import { ATLAS_SCOPE } from "./gh.ts";
import type { CatalogQuery } from "./query.ts";

/** The metric that counts the call sites of the fan-in. The attribute `codeatlas.fan_in.known` tells if the search knows the declaration. */
export const FAN_IN_SITES_METRIC: string = "codeatlas.fan_in.sites";

/** One symbol of a file, with the fields that the search reads. */
export interface FanInSymbol {
  readonly qualifiedName: string;
  readonly name: string;
  readonly kind: string;
  readonly parent: string | null;
  /** How a call reaches the symbol (`SlotKind` of `facts.ts`). */
  readonly slot: string | null;
}

/** One file of a repository, with the facts of its blob. */
export interface FanInFile {
  readonly path: string;
  readonly symbols: readonly FanInSymbol[];
  readonly exports: readonly { readonly name: string; readonly symbol: string | null; readonly from: string | null }[];
  readonly imports: readonly { readonly specifier: string; readonly kind: string; readonly names: readonly { readonly imported: string; readonly local: string }[] }[];
  readonly calls: readonly { readonly callee: string; readonly isNew: boolean; readonly target: string | null; readonly count: number }[];
}

/** One package of a repository: its name and its folder, or the empty text for the root. */
export interface FanInPackage {
  readonly name: string;
  readonly folder: string;
}

/** The place that a name of a module leads to. `outside` is code of no file of the repository. */
type Found = "outside" | "none" | "unknown" | { readonly file: FileIndex; readonly symbol: FanInSymbol } | { readonly module: FileIndex };

interface FileIndex {
  readonly file: FanInFile;
  readonly byName: ReadonlyMap<string, readonly FanInSymbol[]>;
  readonly members: ReadonlyMap<string, readonly FanInSymbol[]>;
  /** The functions in the properties of the object of each variable. */
  readonly objects: ReadonlyMap<string, readonly FanInSymbol[]>;
}

/** The longest chain of re-exports and base classes that the search follows. */
const MAX_CHAIN = 12;

const EXTENSIONS: readonly string[] = [".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".jsx", ".mjs", ".cjs"];

const lastName = (callee: string): string => callee.slice(callee.lastIndexOf(".") + 1);

/** This function gives the key of a function in the maps of `RepoFanIn`. */
export function fanInKey(path: string, qualifiedName: string): string {
  return `${path}\0${qualifiedName}`;
}

/** The slots of the functions that a member of a value can reach. */
const isMember = (slot: string | null): boolean => slot !== null && (slot === "instance" || slot === "static" || slot.startsWith("object"));

/** The search of the functions of one repository. */
class RepoCalls {
  readonly #files = new Map<string, FileIndex>();
  readonly #packages: readonly FanInPackage[];

  constructor(files: readonly FanInFile[], packages: readonly FanInPackage[]) {
    // The longest name first, so `@scope/a-b` does not match the package `@scope/a`
    this.#packages = [...packages].sort((a, b) => b.name.length - a.name.length);
    for (const file of files) {
      const byName = new Map<string, FanInSymbol[]>();
      const members = new Map<string, FanInSymbol[]>();
      const objects = new Map<string, FanInSymbol[]>();
      for (const symbol of file.symbols) {
        push(byName, symbol.qualifiedName, symbol);
        if (symbol.parent !== null) push(members, symbol.parent, symbol);
        else push(byName, symbol.name, symbol);
        if (symbol.slot?.startsWith("object ") === true) push(objects, symbol.slot.slice("object ".length), symbol);
      }
      this.#files.set(file.path, { file, byName, members, objects });
    }
  }

  files(): Iterable<FileIndex> {
    return this.#files.values();
  }

  /** This method gives the function that a target of the file `from` names, or tells why it has none. */
  declarationOf(from: FileIndex, text: string | null): Found {
    const target = targetOf(text);
    if (target === undefined) return text === NO_TARGET ? "none" : "unknown";
    const owner = target.specifier === "." ? this.#local(from, target) : this.#imported(from, target.specifier, target.name, 0);
    if (typeof owner === "string") return owner === "outside" ? "none" : owner;
    if (target.how === "call") return callable(owner);
    if (target.how === "new") return "module" in owner ? "none" : this.#maker(owner.file, owner.symbol, 0);
    return this.#member(owner, target.member, target.how === "value", 0);
  }

  #local(file: FileIndex, target: CallTarget): Found {
    const symbols = file.byName.get(target.name) ?? [];
    const symbol = symbols.find((one) => one.slot !== null) ?? symbols[0];
    if (symbol !== undefined) return { file, symbol };
    // An object of a variable that the file does not export has no symbol: only its functions name it
    return { file, symbol: { qualifiedName: target.name, name: target.name, kind: "variable", parent: null, slot: "value -" } };
  }

  /** The declaration of the export `name` of the module that `specifier` gives to the file. */
  #imported(from: FileIndex, specifier: string, name: string, depth: number): Found {
    const module = this.#module(from.file.path, specifier);
    if (typeof module === "string") return module;
    return name === "*" ? { module } : this.#export(module, name, depth);
  }

  #export(module: FileIndex, name: string, depth: number): Found {
    if (depth > MAX_CHAIN) return "unknown";
    const row = module.file.exports.find((one) => one.name === name && one.from === null);
    if (row !== undefined) {
      const symbols = module.byName.get(row.symbol ?? "") ?? [];
      const symbol = symbols.find((one) => one.slot !== null) ?? symbols[0];
      if (symbol !== undefined) return { file: module, symbol };
      return this.#binding(module, row.symbol ?? "", (kind) => kind !== "re-export", depth) ?? "unknown";
    }
    const named = this.#binding(module, name, (kind) => kind === "re-export", depth);
    if (named !== undefined) return named;
    let miss: Found = "unknown";
    for (const star of module.file.exports) {
      if (star.name !== "*" || star.from === null) continue;
      const found = this.#imported(module, star.from, name, depth + 1);
      if (typeof found !== "string") return found;
      if (found === "outside") miss = "unknown";
    }
    return miss;
  }

  /** The import or the re-export that gives the local name `name` to a module. */
  #binding(module: FileIndex, name: string, use: (kind: string) => boolean, depth: number): Found | undefined {
    for (const one of module.file.imports) {
      if (!use(one.kind)) continue;
      const binding = one.names.find((names) => names.local === name && name !== "*");
      if (binding !== undefined) return this.#imported(module, one.specifier, binding.imported, depth + 1);
    }
    return undefined;
  }

  /** The member of an owner. A class without the member asks its base class. */
  #member(owner: Exclude<Found, string>, member: string, isStatic: boolean, depth: number): Found {
    if (depth > MAX_CHAIN) return "unknown";
    if ("module" in owner) {
      const found = this.#export(owner.module, member, depth + 1);
      return typeof found === "string" ? found : callable(found);
    }
    switch (owner.symbol.kind) {
      case "class":
        return this.#classMember(owner.file, owner.symbol, member, isStatic, depth);
      case "namespace": {
        const found = (owner.file.members.get(owner.symbol.qualifiedName) ?? []).find((one) => one.name === member && one.slot === "name");
        return found === undefined ? "none" : { file: owner.file, symbol: found };
      }
      case "variable":
        return this.#variableMember(owner.file, owner.symbol, member, depth);
      default:
        return owner.symbol.slot === "opaque" ? "unknown" : "none";
    }
  }

  #classMember(file: FileIndex, symbol: FanInSymbol, member: string, isStatic: boolean, depth: number): Found {
    const isPrivate = member.startsWith("#");
    const slot = isPrivate ? "private" : isStatic ? "static" : "instance";
    const name = isPrivate ? member.slice(1) : member;
    const found = (file.members.get(symbol.qualifiedName) ?? []).find((one) => one.name === name && one.slot === slot);
    if (found !== undefined) return { file, symbol: found };
    // A field with a private name, as a callback: no other class can have it
    if (isPrivate) return "none";
    const base = this.#base(file, symbol, depth);
    return typeof base === "string" ? base : this.#member(base, member, isStatic, depth + 1);
  }

  /** A member of a variable: a function of its object, or a member of the value that it takes from another name. */
  #variableMember(file: FileIndex, symbol: FanInSymbol, member: string, depth: number): Found {
    const found = file.objects.get(symbol.qualifiedName)?.find((one) => one.name === member);
    if (found !== undefined) return { file, symbol: found };
    const slot = symbol.slot ?? "";
    const value = targetOf(slot.replace(/^value /, ""));
    if (value === undefined) return slot === "value -" ? "none" : "unknown";
    if (value.specifier === "." && value.name === symbol.qualifiedName) return "none";
    const next = value.specifier === "." ? this.#local(file, value) : this.#imported(file, value.specifier, value.name, depth + 1);
    if (typeof next === "string") return next === "outside" ? "none" : next;
    return this.#member(next, member, value.how === "value", depth + 1);
  }

  #base(file: FileIndex, symbol: FanInSymbol, depth: number): Exclude<Found, "outside"> {
    const text = (symbol.slot ?? "").replace(/^class /, "");
    if (text === NO_TARGET) return "none";
    const target = targetOf(text);
    if (target === undefined || target.name === "") return "unknown";
    const found = target.specifier === "." ? this.#local(file, target) : this.#imported(file, target.specifier, target.name, depth + 1);
    return found === "outside" ? "none" : found;
  }

  #maker(file: FileIndex, symbol: FanInSymbol, depth: number): Found {
    if (symbol.kind !== "class") return symbol.kind === "variable" ? "unknown" : "none";
    if (depth > MAX_CHAIN) return "unknown";
    const made = (file.members.get(symbol.qualifiedName) ?? []).find((one) => one.slot === "constructor");
    if (made !== undefined) return { file, symbol: made };
    const base = this.#base(file, symbol, depth);
    return typeof base === "string" ? base : "module" in base ? "unknown" : this.#maker(base.file, base.symbol, depth + 1);
  }

  /** The file of a specifier: a relative path, or a package of the repository. Each other package is outside. */
  #module(from: string, specifier: string): FileIndex | "outside" | "unknown" {
    if (/^\.\.?(?:\/|$)/.test(specifier)) return this.#fileAt(posix.join(posix.dirname(from), specifier)) ?? "unknown";
    // A path of `imports` or of `tsconfig.json`
    if (/^(?:#|@\/|~\/)/.test(specifier)) return "unknown";
    const owner = this.#packages.find((one) => specifier === one.name || specifier.startsWith(`${one.name}/`));
    if (owner === undefined) return "outside";
    const entry = specifier.slice(owner.name.length + 1);
    const names = entry === "" ? ["src/index", "index", "src/main", "lib/index"] : [`src/${entry}`, entry, `src/${entry}/index`];
    for (const name of names) {
      const found = this.#fileAt(posix.join(owner.folder, name));
      if (found !== undefined) return found;
    }
    return "unknown";
  }

  #fileAt(path: string): FileIndex | undefined {
    const exact = this.#files.get(path);
    if (exact !== undefined) return exact;
    // `./a.js` names the TypeScript file `a.ts`
    const stem = path.replace(/\.([cm]?)jsx?$/, "");
    for (const base of [stem, path, posix.join(path, "index")]) {
      for (const extension of EXTENSIONS) {
        const found = this.#files.get(`${base}${extension}`);
        if (found !== undefined) return found;
      }
    }
    return undefined;
  }
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else if (!list.includes(value)) list.push(value);
}

/** A call of a name reaches only a function with a name. A call of a variable or a parameter reaches no declaration. */
function callable(found: Exclude<Found, string>): Found {
  return "symbol" in found && found.symbol.slot === "name" ? found : "none";
}

/** The fan-in of the functions of one repository. */
export interface RepoFanIn {
  /** The calls of each function, by its path and its qualified name with a zero byte between them. */
  readonly calls: ReadonlyMap<string, number>;
  /** The functions with no value: a call of their name has no known declaration. */
  readonly unknown: ReadonlySet<string>;
  /** The count of all call sites, and of the call sites with no known declaration. */
  readonly sites: number;
  readonly unknownSites: number;
}

/** The names of the calls with no known declaration, for each way that a call has its name. */
interface UnknownCalls {
  readonly names: Set<string>;
  readonly members: Set<string>;
  readonly classes: Set<string>;
}

/** The set for the name of a call: a class for `new`, a member, or a plain name. */
function namesOf(unknown: UnknownCalls, call: FanInFile["calls"][number]): Set<string> {
  if (call.isNew) return unknown.classes;
  return call.callee.includes(".") ? unknown.members : unknown.names;
}

/** This function tells if a call with no known declaration can reach a function. */
function isLost(symbol: FanInSymbol, unknown: UnknownCalls): boolean {
  if (symbol.kind !== "function" && symbol.kind !== "method") return false;
  if (symbol.slot === "assigned") return true;
  if (symbol.slot === "constructor") return unknown.classes.has(lastName(symbol.parent ?? ""));
  return (symbol.slot === "name" && unknown.names.has(symbol.name)) || (isMember(symbol.slot) && unknown.members.has(symbol.name));
}

/**
 * This function counts the calls of each function of one repository by declaration. A call site with no known
 * declaration takes away the value of the functions with its name. A member call does this for the methods, and a call of
 * a plain name for the other functions.
 */
export function repoFanIn(files: readonly FanInFile[], packages: readonly FanInPackage[]): RepoFanIn {
  const repo = new RepoCalls(files, packages);
  const calls = new Map<string, number>();
  const lost: UnknownCalls = { names: new Set(), members: new Set(), classes: new Set() };
  let sites = 0;
  let unknownSites = 0;
  for (const file of repo.files()) {
    for (const call of file.file.calls) {
      sites += call.count;
      const found = repo.declarationOf(file, call.target);
      if (found === "unknown") {
        unknownSites += call.count;
        namesOf(lost, call).add(lastName(call.callee));
      } else if (typeof found !== "string" && "symbol" in found) {
        const key = fanInKey(found.file.file.path, found.symbol.qualifiedName);
        calls.set(key, (calls.get(key) ?? 0) + call.count);
      }
    }
  }
  const unknown = files.flatMap((file) => file.symbols.filter((symbol) => isLost(symbol, lost)).map((symbol) => fanInKey(file.path, symbol.qualifiedName)));
  return { calls, unknown: new Set(unknown), sites, unknownSites };
}

/** The fan-in of each current repository, by its name. */
export async function fanInOf(q: CatalogQuery): Promise<ReadonlyMap<string, RepoFanIn>> {
  const files = await q.selectFrom("current_file").select(["repo", "path", "blob"]).orderBy("repo").orderBy("path").execute();
  const manifests = await q.selectFrom("current_manifest").select(["repo", "path", "name"]).where("name", "is not", null).orderBy("repo").orderBy("path").execute();
  const packages = new Map<string, FanInPackage[]>();
  for (const row of manifests) push(packages, row.repo, { name: row.name ?? "", folder: posix.dirname(row.path) });
  const byRepo = new Map<string, { path: string; blob: string }[]>();
  for (const row of files) push(byRepo, row.repo, row);
  const out = new Map<string, RepoFanIn>();
  const counter = metrics.getMeter(ATLAS_SCOPE).createCounter(FAN_IN_SITES_METRIC, { unit: "{call}", description: "The call sites that the fan-in reads." });
  // One repository at a time, so the facts of all repositories are not in memory together
  for (const [repo, list] of byRepo) {
    const fanIn = repoFanIn(await filesOf(q, repo, list), packages.get(repo) ?? []);
    counter.add(fanIn.sites - fanIn.unknownSites, { "codeatlas.fan_in.known": true });
    counter.add(fanIn.unknownSites, { "codeatlas.fan_in.known": false });
    out.set(repo, fanIn);
  }
  return out;
}

async function filesOf(q: CatalogQuery, repo: string, list: readonly { readonly path: string; readonly blob: string }[]): Promise<FanInFile[]> {
  const symbols = await q
    .selectFrom("current_file as f").innerJoin("symbol as s", "s.blob", "f.blob").where("f.repo", "=", repo)
    .select(["f.path as path", "s.qualified_name as qualifiedName", "s.name as name", "s.kind as kind", "s.parent as parent", "s.slot as slot"])
    .orderBy("path").orderBy("s.line").orderBy("qualifiedName").execute();
  const exports = await q
    .selectFrom("current_file as f").innerJoin("export as e", "e.blob", "f.blob").where("f.repo", "=", repo)
    .select(["f.path as path", "e.name as name", "e.symbol as symbol", "e.from as from"]).execute();
  const imports = await q
    .selectFrom("current_file as f").innerJoin("import as i", "i.blob", "f.blob").where("f.repo", "=", repo)
    .select(["f.path as path", "i.specifier as specifier", "i.kind as kind", "i.names as names"]).orderBy("path").orderBy("i.ordinal").execute();
  const calls = await q
    .selectFrom("current_file as f").innerJoin("call_site as c", "c.blob", "f.blob").where("f.repo", "=", repo)
    .select(["f.path as path", "c.callee as callee", "c.is_new as isNew", "c.target as target", (eb) => eb.fn.countAll<number>().as("n")])
    .groupBy(["f.path", "c.callee", "c.is_new", "c.target"]).execute();
  const group = <T extends { readonly path: string }>(rows: readonly T[]): Map<string, T[]> => {
    const map = new Map<string, T[]>();
    for (const row of rows) {
      const old = map.get(row.path);
      if (old === undefined) map.set(row.path, [row]);
      else old.push(row);
    }
    return map;
  };
  const symbolsOf = group(symbols);
  const exportsOf = group(exports);
  const importsOf = group(imports);
  const callsOf = group(calls);
  return list.map(({ path }): FanInFile => ({
    path,
    symbols: symbolsOf.get(path) ?? [],
    exports: exportsOf.get(path) ?? [],
    imports: (importsOf.get(path) ?? []).map((row) => ({ specifier: row.specifier, kind: row.kind, names: JSON.parse(row.names) as { imported: string; local: string }[] })),
    calls: (callsOf.get(path) ?? []).map((row) => ({ callee: row.callee, isNew: row.isNew === 1, target: row.target, count: Number(row.n) })),
  }));
}
