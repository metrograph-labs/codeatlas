/**
 * The outside use of one source file: the hosts of its addresses, and the programs that it starts.
 *
 * The first walk reads the names of the file: its imports, its constants and the functions that start a process.
 * The second walk reads the addresses and the calls with these names.
 */
import { parseSync } from "@swc/core";
import { basename } from "node:path";
import { syntaxOf } from "./facts.ts";
import { isNode, type AstNode } from "./shape.ts";

/** The top names that no public service has (RFC 2606 and RFC 6761). */
const RESERVED = /(?:^|\.)(?:example|invalid|local|localhost|test|internal)$|(?:^|\.)example\.(?:com|net|org)$/;

/** The host of an address at the start of a text. A host that a value completes has no end here, so it does not match. */
const HTTPS_HOST = /^https:\/\/((?:[a-z0-9-]+\.)+[a-z]{2,})(?=[/:?#]|$)/i;

/** The modules whose functions make HTTP calls. */
const HTTP_MODULE = /^(?:node:)?https$|^undici$|^polite-crawler(?:\/|$)|^@procedures\/http(?:\/|$)/;

/** The modules whose functions start processes. */
const PROCESS_MODULE = /^(?:node:)?child_process$|^@procedures\/shell(?:\/|$)|^execa$|^cross-spawn$/;

/** The functions that start a process with the program as the first argument. */
const STARTERS: ReadonlySet<string> = new Set(["spawn", "spawnSync", "execFile", "execFileSync", "execa", "execaSync", "runCommand", "runCommandSync", "spawnProgram", "spawnProgramSync"]);

/** The functions that start a shell with a line of text. The first word of the line is the program. */
const LINE_STARTERS: ReadonlySet<string> = new Set(["exec", "execSync"]);

/** The name of a program: a word with no path and no space. */
const PROGRAM = /^[A-Za-z][\w.+-]*$/;

/** The fields and the names of a constant that hold a program. */
const PROGRAM_NAME = /(?:^|_)(?:program|command|binary|executable|bin)$/i;

/** The type of a record of `@procedures/shell` that names a program in its field `name`, and the function that takes such a record. */
const PROGRAM_RECORD = { type: "ProgramSpec", maker: "defineCliTool" } as const;

/** The outside use of one source file. */
export interface FileUse {
  /** True when the file makes HTTP calls. */
  readonly http: boolean;
  /** True when the file imports a module that starts processes. */
  readonly process: boolean;
  /** The host of each address that starts a string of the file. */
  readonly hosts: readonly string[];
  /** The program of each call that starts a process. */
  readonly programs: readonly string[];
  /** The strings of the file that name a program: a constant, a default value or a field. */
  readonly named: readonly string[];
  /** The count of the calls that start a program from a variable. */
  readonly unnamed: number;
}

/** This function gives the name of a program with no folder and no suffix of Windows, or undefined for another text. */
export function programOf(text: string): string | undefined {
  const name = basename(text.replaceAll("\\", "/")).replace(/\.(?:exe|cmd|bat)$/i, "");
  return PROGRAM.test(name) ? name : undefined;
}

/** This function gives the outside host of a text that starts with an `https:` address. */
export function hostOf(text: string): string | undefined {
  const host = HTTPS_HOST.exec(text)?.[1]?.toLowerCase();
  return host === undefined || RESERVED.test(host) ? undefined : host;
}

const valueOf = (node: unknown): string | undefined => (isNode(node) && (node.type === "Identifier" || node.type === "StringLiteral") ? String(node["value"]) : undefined);

/** This function gives the text of a string, or of a template with no value. */
function stringOf(node: unknown): string | undefined {
  if (!isNode(node)) return undefined;
  if (node.type === "StringLiteral") return String(node["value"]);
  if (node.type !== "TemplateLiteral") return undefined;
  const quasis = node["quasis"] as readonly { readonly cooked?: string }[];
  return quasis.length === 1 ? quasis[0]?.cooked : undefined;
}

/** The TypeScript nodes that hold an expression. Each other TypeScript node is a type. */
const TYPED_EXPRESSIONS: ReadonlySet<string> = new Set(["TsAsExpression", "TsConstAssertion", "TsNonNullExpression", "TsSatisfiesExpression", "TsTypeAssertion"]);

const bareExpression = (node: unknown): unknown => (isNode(node) && TYPED_EXPRESSIONS.has(node.type) ? bareExpression(node["expression"]) : node);

/** This function gives the name of the declared type of a variable. */
function typeNameOf(node: unknown): string | undefined {
  const annotation = isNode(node) && isNode(node["typeAnnotation"]) ? node["typeAnnotation"]["typeAnnotation"] : undefined;
  return isNode(annotation) && annotation.type === "TsTypeReference" ? valueOf(annotation["typeName"]) : undefined;
}

/** This function starts `each` for each node that is not a type. */
function walk(node: unknown, each: (node: AstNode) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) walk(item, each);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  if (isNode(node)) {
    if (node.type.startsWith("Ts") && !TYPED_EXPRESSIONS.has(node.type)) return;
    each(node);
  }
  for (const [field, value] of Object.entries(node)) if (field !== "span" && field !== "typeAnnotation") walk(value, each);
}

/** This function gives the expression of the first argument of a call. */
const firstArgument = (call: AstNode): unknown => (call["arguments"] as readonly { readonly expression: unknown }[])[0]?.expression;

/** This function gives the first text of a template, before its first value. */
const headOfTemplate = (node: AstNode): string => (node["quasis"] as readonly { readonly cooked?: string }[])[0]?.cooked ?? "";

/** This function tells if an expression is one field of a global object, for example `process.execPath`. */
const isMember = (node: unknown, object: string, field: string): boolean => isNode(node) && node.type === "MemberExpression" && valueOf(node["object"]) === object && valueOf(node["property"]) === field;

/** The names of one file: its imports of modules that call or start, and its constants. */
class FileNames {
  /** True when the file imports a module that makes HTTP calls. */
  http = false;
  /** True when the file imports a module that starts processes. */
  process = false;
  /** The local name of each function that starts a process, with its name in its module. */
  readonly #starters = new Map<string, string>();
  readonly #spaces = new Set<string>();
  readonly #constants = new Map<string, string>();

  /** This method reads the names that one node declares. */
  read(node: AstNode): void {
    if (node.type === "ImportDeclaration" && node["typeOnly"] !== true) this.#readImport(node, valueOf(node["source"]) ?? "");
    else if (node.type === "VariableDeclarator") this.#readVariable(valueOf(node["id"]), bareExpression(node["init"]));
  }

  #readImport(node: AstNode, from: string): void {
    if (HTTP_MODULE.test(from)) this.http = true;
    if (!PROCESS_MODULE.test(from)) return;
    this.process = true;
    for (const specifier of node["specifiers"] as readonly AstNode[]) {
      const local = valueOf(specifier["local"]) ?? "";
      if (specifier.type === "ImportSpecifier") this.#starters.set(local, valueOf(specifier["imported"]) ?? local);
      else if (specifier.type === "ImportDefaultSpecifier" && from === "cross-spawn") this.#starters.set(local, "spawn");
      else this.#spaces.add(local);
    }
  }

  #readVariable(name: string | undefined, value: unknown): void {
    if (name === undefined) return;
    const literal = stringOf(value);
    if (literal !== undefined) this.#constants.set(name, literal);
    // const run = promisify(execFile)
    if (!isNode(value) || value.type !== "CallExpression" || valueOf(value["callee"]) !== "promisify") return;
    const inner = this.#starters.get(valueOf(firstArgument(value)) ?? "");
    if (inner !== undefined) this.#starters.set(name, inner);
  }

  /** This method gives the function of its module that a call starts a process with, or undefined for another call. */
  starterOf(callee: unknown): string | undefined {
    if (!isNode(callee)) return undefined;
    if (callee.type === "Identifier") return this.#starters.get(String(callee["value"]));
    return callee.type === "MemberExpression" && this.#spaces.has(valueOf(callee["object"]) ?? "") ? valueOf(callee["property"]) : undefined;
  }

  /** This method gives the text of the first argument of a call that starts a process, or undefined for a variable. */
  commandOf(argument: unknown): string | undefined {
    if (!isNode(argument)) return undefined;
    // process.execPath is the program of Node.js
    if (isMember(argument, "process", "execPath")) return "node";
    if (argument.type === "Identifier") return this.#constants.get(String(argument["value"]));
    return stringOf(argument);
  }
}

/** This function gives the program of a line of a shell. A template gives it when a space follows the first word. */
function programOfLine(line: string | undefined, argument: unknown): string | undefined {
  const template = isNode(argument) && argument.type === "TemplateLiteral" ? /^\S+(?=\s)/.exec(headOfTemplate(argument))?.[0] : undefined;
  return programOf((line ?? template ?? "").trim().split(/\s+/)[0] ?? "");
}

/** The outside use that the second walk collects. */
class UseReader {
  readonly hosts = new Set<string>();
  readonly programs = new Set<string>();
  readonly named = new Set<string>();
  http = false;
  unnamed = 0;
  readonly #names: FileNames;

  /** The read of each type of node. */
  readonly #reads: Readonly<Record<string, (node: AstNode) => void>> = {
    StringLiteral: (node) => this.#address(String(node["value"])),
    // A template whose value follows the host at once can make a longer host
    TemplateLiteral: (node) => ((node["expressions"] as readonly unknown[]).length > 0 && /^https:\/\/[^/:?#]*$/i.test(headOfTemplate(node)) ? undefined : this.#address(headOfTemplate(node))),
    VariableDeclarator: (node) => {
      this.#name(valueOf(node["id"]), node["init"]);
      if (typeNameOf(node["id"]) === PROGRAM_RECORD.type) this.#record(node["init"]);
    },
    KeyValueProperty: (node) => this.#name(valueOf(node["key"]), node["value"]),
    AssignmentPattern: (node) => this.#name(valueOf(node["left"]), node["right"]),
    AssignmentPatternProperty: (node) => this.#name(valueOf(node["key"]), node["value"]),
    CallExpression: (node) => this.#call(node["callee"], firstArgument(node)),
  };

  constructor(names: FileNames) {
    this.#names = names;
  }

  read(node: AstNode): void {
    this.#reads[node.type]?.(node);
  }

  #address(text: string): void {
    const host = hostOf(text);
    if (host !== undefined) this.hosts.add(host);
  }

  /** This method keeps the text of a constant, a field or a default value whose name tells that it is a program. */
  #name(label: string | undefined, value: unknown): void {
    const program = programOf(stringOf(bareExpression(value)) ?? "");
    if (label !== undefined && program !== undefined && PROGRAM_NAME.test(label.replace(/([a-z])([A-Z])/g, "$1_$2"))) this.named.add(program);
  }

  /** This method reads the field `name` of an object that describes a program. */
  #record(value: unknown): void {
    const object = bareExpression(value);
    if (!isNode(object) || object.type !== "ObjectExpression") return;
    for (const property of object["properties"] as readonly AstNode[]) if (property.type === "KeyValueProperty" && valueOf(property["key"]) === "name") this.#name("program", property["value"]);
  }

  #call(callee: unknown, first: unknown): void {
    if (valueOf(callee) === "fetch" || isMember(callee, "globalThis", "fetch")) this.http = true;
    if (valueOf(callee) === PROGRAM_RECORD.maker) this.#record(first);
    // A function with the name of a program: program("ffmpeg")
    else this.#name(valueOf(callee), first);
    const starter = this.#names.starterOf(callee) ?? "";
    if (STARTERS.has(starter) || LINE_STARTERS.has(starter)) this.#start(LINE_STARTERS.has(starter), bareExpression(first));
  }

  #start(isLine: boolean, argument: unknown): void {
    const command = this.#names.commandOf(argument);
    const program = isLine ? programOfLine(command, argument) : programOf(command ?? "");
    if (program === undefined) this.unnamed++;
    else this.programs.add(program);
  }
}

/** This function reads the outside use of one source text. It throws when the text does not parse. */
export function outsideOfSource(file: string, text: string): FileUse {
  const syntax = syntaxOf(file);
  const module = parseSync(text, syntax === "js" ? { syntax: "ecmascript", jsx: true } : { syntax: "typescript", tsx: syntax === "tsx", decorators: true });
  const names = new FileNames();
  walk(module.body, (node) => names.read(node));
  const use = new UseReader(names);
  walk(module.body, (node) => use.read(node));
  return { http: names.http || use.http, process: names.process, hosts: [...use.hosts].sort(), programs: [...use.programs].sort(), named: [...use.named].sort(), unnamed: use.unnamed };
}
