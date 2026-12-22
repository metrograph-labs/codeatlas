/**
 * The three clone levels of a function, from one walk of its syntax tree.
 *
 * - `shape`: the node types only. It is the hash of `codeatlas/1` (`shapeOf`), with the same bytes.
 * - `renamed`: the shape, plus the index of the first use of each identifier, and the spread markers.
 * - `exact`: the renamed tokens with the names, the literal values and the type annotations.
 *
 * Each stream is a function of the stream below it in the list. Thus one `exact` hash gives one `renamed`
 * hash, and one `renamed` hash gives one `shape` hash. This is the law of the chain.
 */
import { createHash } from "node:crypto";
import { isNode, type AstNode } from "./shape.ts";

const SKIP_FIELDS: ReadonlySet<string> = new Set(["span", "ctxt", "type"]);
const VALUE_FIELDS: ReadonlySet<string> = new Set(["operator", "kind"]);
const LITERALS: ReadonlySet<string> = new Set([
  "StringLiteral",
  "NumericLiteral",
  "BigIntLiteral",
  "BooleanLiteral",
  "RegExpLiteral",
  "TemplateElement",
  "JSXText",
]);

/** The hashes of the three clone levels of a function, and its size in nodes. */
export interface CloneHashes {
  readonly nodes: number;
  readonly shape: string;
  readonly renamed: string;
  readonly exact: string;
}

/** The text of a literal value, for the `exact` level. */
export function literalText(node: AstNode): string {
  if (node.type === "RegExpLiteral") return `/${String(node["pattern"])}/${String(node["flags"])}`;
  if (node.type === "TemplateElement") return String(node["raw"] ?? node["cooked"] ?? "");
  if (node.type === "BigIntLiteral") return String(node["raw"] ?? node["value"]);
  return JSON.stringify(node["value"] ?? node["raw"] ?? null);
}

interface Streams {
  readonly shape: string[];
  readonly renamed: string[];
  readonly exact: string[];
  readonly names: Map<string, number>;
  /** Only for `statementHashes`: the stream of each statement. A nested statement gets a stream of its own. */
  readonly units?: Streams[];
}

/** This function gives the stream of a node: a new one for a statement when the walk splits the statements. */
function streamOf(node: AstNode, inList: boolean, out: Streams): Streams {
  if (out.units === undefined || node.type === "BlockStatement" || !(inList || node.type.endsWith("Statement"))) return out;
  const unit: Streams = { shape: [], renamed: [], exact: [], names: new Map(), units: out.units };
  out.units.push(unit);
  return unit;
}

/** The fields that hold a list of statements: of a block, and of a case of a `switch`. */
const STATEMENT_LISTS: ReadonlySet<string> = new Set(["stmts", "consequent"]);

function walk(node: AstNode, inType: boolean, stream: Streams, inList = false): void {
  const out = inType ? stream : streamOf(node, inList, stream);
  const both = (token: string): void => {
    if (!inType) {
      out.shape.push(token);
      out.renamed.push(token);
    }
    out.exact.push(inType ? `T|${token}` : token);
  };
  if (node.type.startsWith("Ts")) {
    // A type node adds nothing to shape and renamed. A node that wraps an expression (as, !, satisfies)
    // adds its expression. The exact level keeps the whole node.
    out.exact.push(`T|(${node.type}`);
    for (const [field, value] of Object.entries(node)) {
      if (SKIP_FIELDS.has(field)) continue;
      const keep = field === "expression" && isNode(value) ? inType : true;
      walkValue(field, value, keep, out);
    }
    out.exact.push("T|)");
    return;
  }
  both(node.type);
  if (node.type === "Identifier") {
    const name = String(node["value"]);
    if (!inType) {
      let index = out.names.get(name);
      if (index === undefined) {
        index = out.names.size;
        out.names.set(name, index);
      }
      out.renamed.push(`#${index}`);
    }
    out.exact.push(inType ? `T|=${name}` : `=${name}`);
    // swc keeps the type of a parameter on its identifier. Only the exact level reads it.
    const annotation = node["typeAnnotation"];
    if (isNode(annotation)) walk(annotation, true, out);
    return;
  }
  if (LITERALS.has(node.type)) {
    out.exact.push(`${inType ? "T|" : ""}=${literalText(node)}`);
    return;
  }
  for (const [field, value] of Object.entries(node)) {
    if (SKIP_FIELDS.has(field)) continue;
    walkValue(field, value, inType, out);
  }
}

function walkValue(field: string, value: unknown, inType: boolean, out: Streams): void {
  const both = (token: string): void => {
    if (!inType) {
      out.shape.push(token);
      out.renamed.push(token);
    }
    out.exact.push(inType ? `T|${token}` : token);
  };
  if (typeof value === "string") {
    if (VALUE_FIELDS.has(field)) both(value);
  } else if (Array.isArray(value)) {
    both("[");
    for (const item of value) {
      if (isNode(item)) walk(item, inType, out, STATEMENT_LISTS.has(field));
      else if (isWrapper(item)) walkWrapper(item, inType, out);
    }
    both("]");
  } else if (isNode(value)) {
    walk(value, inType, out);
  } else if (isWrapper(value)) {
    walkWrapper(value, inType, out);
  }
}

/** swc wraps arguments and spread elements in `{ spread, expression }` objects with no type. */
function isWrapper(value: unknown): value is { readonly expression: AstNode; readonly spread?: unknown } {
  return typeof value === "object" && value !== null && isNode((value as { expression?: unknown }).expression);
}

function walkWrapper(value: { readonly expression: AstNode; readonly spread?: unknown }, inType: boolean, out: Streams): void {
  // The spread marker is not in shape: codeatlas/1 has no token for it
  if (value.spread !== undefined && value.spread !== null) {
    if (!inType) out.renamed.push("...");
    out.exact.push(inType ? "T|..." : "...");
  }
  walk(value.expression, inType, out);
}

const hex = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 16);

const nodesOf = (out: Streams): number => out.shape.filter((token) => token !== "[" && token !== "]").length;

function walkParts(parts: readonly unknown[], out: Streams): void {
  for (const part of parts) {
    if (isNode(part)) walk(part, false, out);
    else if (Array.isArray(part)) for (const item of part) if (isNode(item)) walk(item, false, out);
  }
}

/** This function gives the three clone hashes of the parts of a function (its parameters and its body). */
export function cloneHashes(parts: readonly unknown[]): CloneHashes {
  const out: Streams = { shape: [], renamed: [], exact: [], names: new Map() };
  walkParts(parts, out);
  return {
    nodes: nodesOf(out),
    // The same bytes as shapeOf, so the classes of codeatlas/1 and codeatlas/2 compare
    shape: hex(out.shape.join(" ")),
    renamed: hex(JSON.stringify(out.renamed)),
    exact: hex(JSON.stringify(out.exact)),
  };
}

/** One statement of a function: the hash of its own tokens, and its size in nodes. */
export interface StatementHash {
  readonly hash: string;
  readonly nodes: number;
}

/**
 * This function gives the statements of a function in source order. The first item is the head: the parameters, and
 * the expression of an arrow function with no block. A statement that holds others, for example `if`, gives its own
 * tokens, and then each statement in it gives an item. Thus an added statement adds one item and changes no other.
 *
 * Each hash reads the `renamed` tokens of its statement, with a new index of the names for each statement. Two
 * functions with one `renamed` hash have the same list.
 */
export function statementHashes(parts: readonly unknown[]): StatementHash[] {
  const units: Streams[] = [];
  const head: Streams = { shape: [], renamed: [], exact: [], names: new Map(), units };
  walkParts(parts, head);
  return [head, ...units].map((unit) => ({ hash: hex(JSON.stringify(unit.renamed)).slice(0, 12), nodes: nodesOf(unit) }));
}

/** This function gives the hash of a type: its tokens with names and literals, as the `exact` level writes them. */
export function typeHash(node: unknown): string {
  const out: Streams = { shape: [], renamed: [], exact: [], names: new Map() };
  if (isNode(node)) walk(node, true, out);
  return hex(JSON.stringify(out.exact));
}
