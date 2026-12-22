/**
 * The reference of the fan-in: the TypeScript compiler finds the declaration of the callee of each call of a repository.
 * The atlas finds the same declaration from the syntax alone, with no part of the compiler. Thus the two are independent.
 *
 * The clones of the check have no installed packages. The types of an external package are then `any`, and a member of
 * `any` has no declaration. A function with such a call of its name has no reference value.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
import { gitFiles, isSource, MAX_BYTES } from "@mark1russell7/codeatlas";

/** One function of the sample, with its place in the repository. */
export interface DeclaredFunction {
  readonly path: string;
  /** The name of the function without the names of the declarations that hold it. */
  readonly simple: string;
  readonly line: number;
  readonly endLine: number;
}

const OPTIONS: ts.CompilerOptions = {
  allowJs: true,
  checkJs: false,
  jsx: ts.JsxEmit.Preserve,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  target: ts.ScriptTarget.ESNext,
  allowImportingTsExtensions: true,
  noEmit: true,
  skipLibCheck: true,
  strict: true,
  types: [],
};

const EXTENSIONS = ["", ".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", "/index.ts", "/index.tsx", "/index.js"];

const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile();

/** The sources that a built path can come from: `dist/a.js` comes from `src/a.ts`. */
function sourceOf(path: string): string | undefined {
  const bare = path.replace(/\.d\.[cm]?ts$|\.[cm]?jsx?$/, "");
  for (const stem of [bare, bare.replace(/(^|\/)(?:dist|build|out)(?:\/(?:src|esm|cjs))?\//, "$1src/")]) {
    const found = EXTENSIONS.map((extension) => `${stem}${extension}`).find(isFile);
    if (found !== undefined) return found;
  }
  return isFile(path) ? path : undefined;
}

/** The file paths in a value of `exports`, with the types first. */
function pathsOfExport(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(pathsOfExport);
  if (typeof value !== "object" || value === null) return [];
  return Object.values(value).flatMap(pathsOfExport);
}

interface WorkspacePackage {
  readonly folder: string;
  readonly json: { readonly main?: unknown; readonly module?: unknown; readonly types?: unknown; readonly exports?: unknown };
}

/** This function gives each package of a repository by its name, from each `package.json` that git keeps. */
function packagesOf(root: string): Map<string, WorkspacePackage> {
  const packages = new Map<string, WorkspacePackage>();
  for (const path of gitFiles(root)) {
    if (path !== "package.json" && !path.endsWith("/package.json")) continue;
    try {
      const json = JSON.parse(readFileSync(join(root, path), "utf8")) as WorkspacePackage["json"] & { readonly name?: unknown };
      if (typeof json.name === "string") packages.set(json.name, { folder: join(root, dirname(path)), json });
    } catch {
      // A test fixture can hold a broken manifest: it names no package
    }
  }
  return packages;
}

/** The paths that the table `exports` gives for the key `./<subpath>`. A pattern with `*` gives the paths with its text. */
function exportedPaths(table: object, key: string): string[] {
  return Object.entries(table).flatMap(([name, value]) => {
    if (name === key) return pathsOfExport(value);
    const [head = "", tail] = name.split("*");
    if (tail === undefined || !key.startsWith(head) || !key.endsWith(tail)) return [];
    return pathsOfExport(value).map((path) => path.replaceAll("*", key.slice(head.length, key.length - tail.length)));
  });
}

/** The entry of a package for a subpath, from its `exports`, its `types` or its `main`. */
function entryOf({ folder, json }: WorkspacePackage, subpath: string): string | undefined {
  const root = subpath === "";
  const table = json.exports;
  const hasKeys = typeof table === "object" && table !== null && Object.keys(table).some((name) => name.startsWith("."));
  const fields = root ? [json.types, json.module, json.main].filter((one): one is string => typeof one === "string") : [];
  const candidates = [
    ...(hasKeys ? exportedPaths(table, root ? "." : `./${subpath}`) : root ? pathsOfExport(table) : []),
    ...fields,
    ...(root ? ["src/index.ts", "index.ts"] : [`src/${subpath}.ts`, subpath]),
  ];
  for (const candidate of candidates) {
    const found = sourceOf(join(folder, candidate));
    if (found !== undefined) return found;
  }
  return undefined;
}

/** This function makes the program of all sources of a repository. The packages of the repository resolve to their sources. */
function programOf(root: string): { readonly program: ts.Program; readonly files: ReadonlySet<string> } {
  const paths = gitFiles(root).filter((path) => isSource(path) && isFile(join(root, path)) && statSync(join(root, path)).size <= MAX_BYTES);
  const files = new Set(paths.map((path) => resolve(root, path)));
  const packages = packagesOf(root);
  const names = [...packages.keys()].sort((a, b) => b.length - a.length);
  const host = ts.createCompilerHost(OPTIONS, true);
  host.getCurrentDirectory = () => root;
  host.resolveModuleNameLiterals = (literals, from) =>
    literals.map(({ text }): ts.ResolvedModuleWithFailedLookupLocations => {
      let found: string | undefined;
      if (text.startsWith(".")) found = sourceOf(resolve(dirname(from), text));
      else {
        const name = names.find((one) => text === one || text.startsWith(`${one}/`));
        const owner = name === undefined ? undefined : packages.get(name);
        if (name !== undefined && owner !== undefined) found = entryOf(owner, text.slice(name.length + 1));
      }
      if (found === undefined || !/\.[cm]?[jt]sx?$/.test(found)) return { resolvedModule: undefined };
      const extension = /\.d\.[cm]?ts$/.test(found) ? ts.Extension.Dts : (found.slice(found.lastIndexOf(".")) as ts.Extension);
      return { resolvedModule: { resolvedFileName: found, extension, isExternalLibraryImport: false } };
    });
  return { program: ts.createProgram({ rootNames: [...files], options: OPTIONS, host }), files };
}

/** A function of the syntax tree of the compiler. */
export type FunctionNode = ts.FunctionLikeDeclaration;

/** This function tells if a node is a function, a method, a constructor or an accessor. */
export const isFunctionNode = (node: ts.Node | undefined): node is FunctionNode =>
  node !== undefined &&
  (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) || ts.isAccessor(node));

function unwrap(node: ts.Expression | undefined): ts.Expression | undefined {
  let inner = node;
  while (inner !== undefined && (ts.isParenthesizedExpression(inner) || ts.isAsExpression(inner) || ts.isSatisfiesExpression(inner) || ts.isNonNullExpression(inner) || ts.isTypeAssertionExpression(inner))) inner = inner.expression;
  return inner;
}

/** This function gives the function that a declaration defines: its body, or the function that is its first value. */
function functionOf(declaration: ts.Declaration): FunctionNode | undefined {
  if (ts.isAccessor(declaration)) return undefined;
  if (isFunctionNode(declaration)) return declaration.body === undefined ? undefined : declaration;
  let value: ts.Expression | undefined;
  if (ts.isVariableDeclaration(declaration) || ts.isPropertyDeclaration(declaration) || ts.isPropertyAssignment(declaration)) value = unwrap(declaration.initializer);
  else if (ts.isExportAssignment(declaration)) value = unwrap(declaration.expression);
  return isFunctionNode(value) ? value : undefined;
}

/** The name of a function, as the atlas gives it: its own name, or the name of the declaration that holds it. */
export function nameOf(node: FunctionNode): string | undefined {
  if (ts.isConstructorDeclaration(node)) return "constructor";
  if (node.name !== undefined) return nameText(node.name);
  let holder: ts.Node = node.parent;
  while (ts.isParenthesizedExpression(holder) || ts.isAsExpression(holder) || ts.isSatisfiesExpression(holder)) holder = holder.parent;
  if (ts.isVariableDeclaration(holder) || ts.isPropertyDeclaration(holder) || ts.isPropertyAssignment(holder)) return nameText(holder.name);
  return undefined;
}

const nameText = (name: ts.Node): string | undefined => (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) ? name.text.replace(/^#/, "") : undefined);

/** The name of the callee, for the symbol of the checker. */
function calleeName(node: ts.Expression): ts.Node | undefined {
  const callee = unwrap(node);
  if (callee === undefined) return undefined;
  if (ts.isPropertyAccessExpression(callee)) return callee.name;
  if (ts.isElementAccessExpression(callee) && ts.isStringLiteral(callee.argumentExpression)) return callee.argumentExpression;
  return ts.isIdentifier(callee) ? callee : undefined;
}

/**
 * This function counts the calls of each function of `wanted` in the repository at `root`, by declaration. A function
 * that the compiler does not find gets undefined. A member with a call of its name on a value of the type `any` also
 * gets undefined.
 */
export function declaredCallsOf(root: string, wanted: readonly DeclaredFunction[]): (number | undefined)[] {
  const base = resolve(root);
  const { program, files } = programOf(base);
  const checker = program.getTypeChecker();
  const names = new Set(wanted.map((one) => one.simple));
  const counts = new Map<FunctionNode, number>();
  /** The names with a call whose declaration the compiler does not know. */
  const unsure = new Set<string>();

  const add = (declarations: readonly ts.Declaration[] | undefined): void => {
    for (const one of new Set((declarations ?? []).map(functionOf))) if (one !== undefined) counts.set(one, (counts.get(one) ?? 0) + 1);
  };
  const construct = (node: ts.CallExpression | ts.NewExpression): void => {
    const maker = checker.getResolvedSignature(node)?.declaration;
    if (maker === undefined || !ts.isConstructorDeclaration(maker)) return;
    // The signature of an overload has no body: the implementation is another member of the class
    add([maker.parent.members.find((one) => ts.isConstructorDeclaration(one) && one.body !== undefined) ?? maker]);
  };
  const call = (node: ts.CallExpression | ts.NewExpression): void => {
    if (ts.isNewExpression(node) || node.expression.kind === ts.SyntaxKind.SuperKeyword) {
      if (names.has("constructor")) construct(node);
      return;
    }
    const name = calleeName(node.expression);
    if (name === undefined) return;
    const text = nameText(name) ?? "";
    // A name of an import can be different from the name of the function, so the checker reads each call of a name
    if (!names.has(text) && !(ts.isIdentifier(name) && name.parent === node)) return;
    let symbol = checker.getSymbolAtLocation(name);
    if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
    if (symbol === undefined || symbol.declarations === undefined) unsure.add(text);
    else add(symbol.declarations);
  };

  const places = new Map<string, FunctionNode[]>();
  const paths = new Set(wanted.map((one) => resolve(base, one.path)));
  for (const file of program.getSourceFiles()) {
    const path = resolve(file.fileName);
    if (!files.has(path)) continue;
    const visit = (node: ts.Node): void => {
      if ((ts.isCallExpression(node) && node.expression.kind !== ts.SyntaxKind.ImportKeyword) || ts.isNewExpression(node)) call(node);
      if (paths.has(path) && isFunctionNode(node)) {
        const end = file.getLineAndCharacterOfPosition(node.end).line + 1;
        const key = `${path}\0${nameOf(node) ?? ""}\0${end}`;
        places.set(key, [...(places.get(key) ?? []), node]);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return wanted.map((one) => {
    const found = (places.get(`${resolve(base, one.path)}\0${one.simple}\0${one.endLine}`) ?? []).filter((node) => {
      const file = node.getSourceFile();
      return Math.abs(file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1 - one.line) <= 1;
    });
    if (found.length !== 1 || unsure.has(one.simple)) return undefined;
    return counts.get(found[0] as FunctionNode) ?? 0;
  });
}
