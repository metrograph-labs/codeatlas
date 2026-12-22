/**
 * The declaration of the callee of each call, from the syntax of one file (`docs/SCHEMA.md`, "Fan-in"). The walk of the
 * scopes in `facts.ts` gives the declarations and the calls. This module follows the callee of each call to its
 * declaration in the file, or to an import. `fan-in.ts` follows the import into the other files of the repository.
 *
 * The TypeScript compiler has no part in this module, so the precision check can use it as an independent tool.
 */
import { isNode, type AstNode } from "./shape.ts";

/** The declaration that gives a name to a scope. */
export type Decl =
  | { readonly kind: "function" | "class" | "namespace" | "type"; readonly node: AstNode }
  | { readonly kind: "import"; readonly specifier: string; readonly imported: string }
  | { readonly kind: "variable"; readonly type: unknown; readonly init: unknown; readonly scope: DeclScope }
  /** A name with a declaration that the walk does not follow: a part of a pattern, a type parameter or an enum. */
  | { readonly kind: "opaque" };

/** The value of `this`: a class (its instance or the class itself), or a value that the syntax does not give. */
export type Self = { readonly node: AstNode; readonly isStatic: boolean; readonly scope: DeclScope } | "unknown";

/** The part of a scope that the search of a declaration reads. */
export interface DeclScope {
  readonly parent: DeclScope | null;
  readonly names: ReadonlyMap<string, Decl>;
  readonly types: ReadonlyMap<string, Decl>;
  readonly self?: Self | undefined;
}

/** One call with the scope that holds it. */
export interface CallNode {
  readonly node: AstNode;
  readonly scope: DeclScope;
}

/**
 * How a call reaches its function: `call` of a name, `new` of a class, or a member of an object. The object is a value
 * (`value`), or an instance of a class or a type (`instance`).
 */
export type TargetHow = "call" | "new" | "value" | "instance";

/** The target of a call: a name of the file `.` or of an import, with the member that the call reads. */
export interface CallTarget {
  readonly how: TargetHow;
  /** The specifier of the import, or `.` for the file of the call. */
  readonly specifier: string;
  /** The member of a `value` or an `instance`, or the empty text. A private member keeps its `#`. */
  readonly member: string;
  /** The qualified name in the file, or the imported name of the module. */
  readonly name: string;
}

/** The text of a target that is no function of the repository: a global, a parameter, or a member of an external value. */
export const NO_TARGET = "-";

/** This function writes a target as text: the way, the specifier, the member and the name, with one tab between them. */
export function targetText(target: CallTarget): string {
  return [target.how, target.specifier, target.member, target.name].join("\t");
}

/** This function reads a target from its text. The text `NO_TARGET` and a null give undefined. */
export function targetOf(text: string | null): CallTarget | undefined {
  if (text === null || text === NO_TARGET) return undefined;
  const [how = "", specifier = "", member = "", ...name] = text.split("\t");
  return { how: how as TargetHow, specifier, member, name: name.join("\t") };
}

/**
 * The value of an expression: a name, an instance of a name, or a module. The text `none` is a value whose members are no
 * functions of the repository. The value `null` is an expression that the walk does not know.
 */
type Ref = "none" | null | NamedRef;
interface NamedRef {
  readonly how: "value" | "instance" | "module";
  readonly specifier: string;
  readonly name: string;
  /** The class in the file, for the types of its fields. */
  readonly node?: AstNode;
  readonly scope?: DeclScope;
}

const FUNCTION_VALUES: ReadonlySet<string> = new Set(["FunctionExpression", "ArrowFunctionExpression"]);
/** The wrappers that keep the value and the type of their expression. */
const KEEPS_TYPE: ReadonlySet<string> = new Set(["ParenthesisExpression", "TsNonNullExpression", "TsSatisfiesExpression", "TsConstAssertion", "TsInstantiation"]);
const CASTS: ReadonlySet<string> = new Set(["TsAsExpression", "TsTypeAssertion"]);
/** The values with members of the language only. */
const BUILT_IN: ReadonlySet<string> = new Set(["StringLiteral", "NumericLiteral", "BigIntLiteral", "BooleanLiteral", "RegExpLiteral", "TemplateLiteral", "ArrayExpression", ...FUNCTION_VALUES]);
/** The types with members of the language only. */
const BUILT_IN_TYPES: ReadonlySet<string> = new Set(["TsArrayType", "TsTupleType", "TsLiteralType", "TsFunctionType", "TsConstructorType", "TsTypeLiteral"]);
/** The global types that keep the members of their first argument. */
const TRANSPARENT: ReadonlySet<string> = new Set(["Readonly", "Partial", "Required", "NonNullable"]);
/** The global types whose members the syntax does not give. */
const COMPUTED_TYPES: ReadonlySet<string> = new Set(["Pick", "Omit", "InstanceType", "ReturnType", "Awaited", "Parameters", "Exclude", "Extract", "ThisType", "NoInfer"]);

/** This function removes the wrappers that do not change the value: parentheses, `!`, `satisfies`, and also the casts with `casts`. */
export function unwrapValue(node: unknown, casts = true): unknown {
  let inner = node;
  while (isNode(inner) && (KEEPS_TYPE.has(inner.type) || (casts && CASTS.has(inner.type)))) inner = inner["expression"];
  return inner;
}

/** This function gives the function or the class that a declaration gives to its name, or undefined. */
function definedBy(decl: Decl): AstNode | undefined {
  if (decl.kind === "function" || decl.kind === "class") return decl.node;
  if (decl.kind !== "variable") return undefined;
  const init = unwrapValue(decl.init);
  return isNode(init) && (FUNCTION_VALUES.has(init.type) || init.type === "ClassExpression") ? init : undefined;
}

function findDecl(name: string, scope: DeclScope, space: "names" | "types"): Decl | undefined {
  for (let current: DeclScope | null = scope; current !== null; current = current.parent) {
    const found = current[space].get(name);
    if (found !== undefined) return found;
  }
  return undefined;
}

function selfOf(scope: DeclScope): Self {
  for (let current: DeclScope | null = scope; current !== null; current = current.parent) if (current.self !== undefined) return current.self;
  return "unknown";
}

const identifierText = (node: unknown): string | undefined => (isNode(node) && (node.type === "Identifier" || node.type === "StringLiteral") ? String(node["value"]) : undefined);

/** This function gives the name of a member: a name, a private name with its `#`, or a string in brackets. */
export function memberNameOf(property: unknown): string | undefined {
  if (isNode(property) && property.type === "PrivateName") return `#${String(property["value"])}`;
  return isNode(property) && property.type === "Computed" ? (isNode(property["expression"]) && property["expression"].type === "StringLiteral" ? identifierText(property["expression"]) : undefined) : identifierText(property);
}

const isClass = (node: AstNode): boolean => node.type === "ClassDeclaration" || node.type === "ClassExpression";

/** The text of a value with no member. A value with no functions of the repository gives `NO_TARGET`. */
function refText(ref: Ref, how: TargetHow): string | null {
  if (ref === null) return null;
  return ref === "none" ? NO_TARGET : targetText({ how, specifier: ref.specifier, member: "", name: ref.name });
}

/** The search of the declarations of one file. */
export class CallResolver {
  readonly #names: ReadonlyMap<AstNode, string>;
  /** The expressions and the types that the search reads at this time. */
  readonly #open = new Set<AstNode>();

  constructor(names: ReadonlyMap<AstNode, string>) {
    this.#names = names;
  }

  /** This method gives the target of a call as text, `NO_TARGET`, or null when the syntax does not give the declaration. */
  target({ node, scope }: CallNode): string | null {
    const isNew = node.type === "NewExpression";
    const callee = unwrapValue(isNode(node["callee"]) && node["callee"].type === "OptionalChainingExpression" ? node["callee"]["base"] : node["callee"]);
    if (!isNode(callee)) return null;
    if (callee.type === "Identifier") return this.#named(String(callee["value"]), scope, isNew);
    if (FUNCTION_VALUES.has(callee.type)) return NO_TARGET;
    if (callee.type === "Super") return refText(this.#base(scope), "new");
    return callee.type === "SuperPropExpression" || callee.type === "MemberExpression" ? this.#memberTarget(callee, scope, isNew) : null;
  }

  #memberTarget(callee: AstNode, scope: DeclScope, isNew: boolean): string | null {
    const member = memberNameOf(callee["property"]);
    if (member === undefined) return null;
    const object = callee.type === "SuperPropExpression" ? this.#base(scope) : this.#privateOwner(callee, member, scope) ?? this.#refOf(callee["object"], scope);
    if (object === null || object === "none") return refText(object, "value");
    if (object.how === "module") return targetText({ how: isNew ? "new" : "call", specifier: object.specifier, member: "", name: member });
    // `new a.b()` with a class in a member: only a module gives its declaration
    return isNew ? null : targetText({ how: object.how, specifier: object.specifier, member, name: object.name });
  }

  /** This method gives the text of the base of a class for the slot of its symbol: the target, `NO_TARGET`, or null. */
  baseText(node: AstNode, scope: DeclScope): string | null {
    return refText(this.#baseOf(node, scope), "value");
  }

  /** This method gives the text of the value of an exported variable for the slot of its symbol. */
  valueText(decl: Decl & { readonly kind: "variable" }): string | null {
    const ref = this.#variable(decl);
    if (ref === null || ref === "none") return refText(ref, "value");
    return ref.how === "module" ? null : refText(ref, ref.how);
  }

  #named(name: string, scope: DeclScope, isNew: boolean): string | null {
    const decl = findDecl(name, scope, "names");
    const how = isNew ? "new" : "call";
    if (decl === undefined || (decl.kind === "import" && decl.imported === "*")) return NO_TARGET;
    if (decl.kind === "import") return targetText({ how, specifier: decl.specifier, member: "", name: decl.imported });
    const defined = definedBy(decl);
    if (defined === undefined || isClass(defined) !== isNew) return isNew || this.#requires(decl) ? null : NO_TARGET;
    const qualifiedName = this.#names.get(defined);
    return qualifiedName === undefined ? null : targetText({ how, specifier: ".", member: "", name: qualifiedName });
  }

  /** A variable with the value of `require()` is an import in JavaScript, and the walk does not follow it. */
  #requires(decl: Decl): boolean {
    const init = decl.kind === "variable" ? unwrapValue(decl.init) : undefined;
    return isNode(init) && init.type === "CallExpression" && identifierText(init["callee"]) === "require";
  }

  /** A private name belongs to the class that declares it, also when its object is not `this`. */
  #privateOwner(callee: AstNode, member: string, scope: DeclScope): Ref | undefined {
    const property = callee["property"];
    if (!isNode(property) || property.type !== "PrivateName") return undefined;
    for (let current: DeclScope | null = scope; current !== null; current = current.parent) {
      const self = current.self;
      if (self === undefined || self === "unknown") continue;
      const found = membersOf(self.node).find((one) => memberNameOf(one["key"]) === member);
      if (found !== undefined) return this.#classRef(self.node, found["isStatic"] === true ? "value" : "instance", self.scope);
    }
    return null;
  }

  #classRef(node: AstNode, how: "value" | "instance", scope: DeclScope): Ref {
    const name = this.#names.get(node);
    return name === undefined ? null : { how, specifier: ".", name, node, scope };
  }

  #base(scope: DeclScope): Ref {
    const self = selfOf(scope);
    if (self === "unknown") return null;
    const base = this.#baseOf(self.node, self.scope);
    return base === null || base === "none" ? base : { ...base, how: self.isStatic ? "value" : "instance" };
  }

  #baseOf(node: AstNode, scope: DeclScope): Ref {
    if (!isNode(node["superClass"])) return "none";
    const base = this.#refOf(node["superClass"], scope);
    return base === null || base === "none" || base.how === "value" ? base : null;
  }

  #refOf(expression: unknown, scope: DeclScope): Ref {
    const node = unwrapValue(expression, false);
    return isNode(node) ? this.#once(node, () => this.#expressionRef(node, scope)) : null;
  }

  /** A value or a type that leads back to itself, as `const a = a.next`, has no known declaration. */
  #once(node: AstNode, read: () => Ref): Ref {
    if (this.#open.has(node)) return null;
    this.#open.add(node);
    try {
      return read();
    } finally {
      this.#open.delete(node);
    }
  }

  #expressionRef(node: AstNode, scope: DeclScope): Ref {
    if (BUILT_IN.has(node.type)) return "none";
    if (CASTS.has(node.type)) return this.#typeRef(node["typeAnnotation"], scope);
    switch (node.type) {
      case "Identifier":
        return this.#valueOf(String(node["value"]), scope);
      case "ThisExpression": {
        const self = selfOf(scope);
        return self === "unknown" ? null : this.#classRef(self.node, self.isStatic ? "value" : "instance", self.scope);
      }
      case "NewExpression": {
        const made = this.#refOf(node["callee"], scope);
        return made === null || made === "none" ? made : made.how === "value" ? { ...made, how: "instance" } : null;
      }
      case "OptionalChainingExpression":
        return this.#refOf(node["base"], scope);
      case "MemberExpression":
        return this.#memberRef(node, scope);
      case "CallExpression":
        return this.#typeRef(this.#returnType(node, scope), scope);
      case "AwaitExpression":
        return this.#awaited(node["argument"], scope);
      default:
        return null;
    }
  }

  /** The value of `await`: the module of `import()`, or the argument of `Promise` in the type of the function. */
  #awaited(argument: unknown, scope: DeclScope): Ref {
    const node = unwrapValue(argument, false);
    if (!isNode(node) || node.type !== "CallExpression") return null;
    if (isNode(node["callee"]) && node["callee"].type === "Import") {
      const specifier = (node["arguments"] as readonly { readonly expression?: unknown }[] | undefined)?.[0]?.expression;
      return isNode(specifier) && specifier.type === "StringLiteral" ? { how: "module", specifier: String(specifier["value"]), name: "" } : null;
    }
    const type = typeNode(this.#returnType(node, scope));
    return type?.type === "TsTypeReference" && identifierText(type["typeName"]) === "Promise" ? this.#typeRef(firstArgument(type), scope) : null;
  }

  /** The written return type of a function of the file that the code calls by its name. */
  #returnType(call: AstNode, scope: DeclScope): unknown {
    const callee = unwrapValue(call["callee"]);
    const decl = isNode(callee) && callee.type === "Identifier" ? findDecl(String(callee["value"]), scope, "names") : undefined;
    return decl === undefined ? undefined : definedBy(decl)?.["returnType"];
  }

  #valueOf(name: string, scope: DeclScope): Ref {
    const decl = findDecl(name, scope, "names");
    // A name with no declaration in the file is a global of the language or of the platform
    if (decl === undefined) return "none";
    switch (decl.kind) {
      case "import":
        return decl.imported === "*" ? { how: "module", specifier: decl.specifier, name: "" } : { how: "value", specifier: decl.specifier, name: decl.imported };
      case "function":
        return "none";
      case "class":
      case "namespace":
        return this.#classRef(decl.node, "value", scope);
      case "variable":
        return this.#variable(decl);
      default:
        return null;
    }
  }

  #variable(decl: Decl & { readonly kind: "variable" }): Ref {
    if (isNode(decl.type)) return this.#typeRef(decl.type, decl.scope);
    const init = unwrapValue(decl.init, false);
    if (!isNode(init)) return null;
    if (init.type === "ObjectExpression") {
      const name = this.#names.get(init);
      return name === undefined ? null : { how: "value", specifier: ".", name };
    }
    return init.type === "ClassExpression" ? this.#classRef(init, "value", decl.scope) : this.#refOf(init, decl.scope);
  }

  /** A member of a value: a property of a global, a value of a module, or a field of a class of the file. */
  #memberRef(node: AstNode, scope: DeclScope): Ref {
    const member = memberNameOf(node["property"]);
    const object = this.#privateOwner(node, member ?? "", scope) ?? this.#refOf(node["object"], scope);
    if (member === undefined || object === null) return null;
    if (object === "none") return isGlobalChain(node, scope) ? "none" : null;
    if (object.how === "module") return { how: "value", specifier: object.specifier, name: member };
    if (object.node === undefined || object.scope === undefined || !isClass(object.node)) return null;
    const isStatic = object.how === "value";
    const field = membersOf(object.node).find((one) => (one.type === "ClassProperty" || one.type === "PrivateProperty") && memberNameOf(one["key"]) === member && (one["isStatic"] === true) === isStatic);
    if (field !== undefined) return isNode(field["typeAnnotation"]) ? this.#typeRef(field["typeAnnotation"], object.scope) : this.#refOf(field["value"], object.scope);
    const parameter = isStatic ? undefined : parameterProperty(object.node, member);
    return parameter === undefined ? null : this.#typeRef(parameter["typeAnnotation"], object.scope);
  }

  #typeRef(annotation: unknown, scope: DeclScope): Ref {
    const type = typeNode(annotation);
    return type === undefined ? null : this.#once(type, () => this.#writtenRef(type, scope));
  }

  #writtenRef(type: AstNode, scope: DeclScope): Ref {
    if (BUILT_IN_TYPES.has(type.type)) return "none";
    switch (type.type) {
      case "TsKeywordType":
        return type["kind"] === "any" || type["kind"] === "unknown" || type["kind"] === "object" ? null : "none";
      case "TsUnionType":
        return this.#unionRef(((type["types"] as readonly unknown[] | undefined) ?? []).filter((one) => !isNothing(one)), scope);
      case "TsTypeOperator":
        return this.#typeRef(type["typeAnnotation"], scope);
      case "TsTypeQuery":
        return this.#queryRef(type["exprName"], scope);
      case "TsTypeReference":
        return this.#namedType(type, scope);
      default:
        return null;
    }
  }

  /** A union with one part that has members, or a union of values with members of the language only. */
  #unionRef(parts: readonly unknown[], scope: DeclScope): Ref {
    if (parts.length === 1) return this.#typeRef(parts[0], scope);
    return parts.every((one) => this.#typeRef(one, scope) === "none") ? "none" : null;
  }

  /** The operand of `typeof` in a type: a module, as `typeof import("./a.ts")`, or a name. */
  #queryRef(query: unknown, scope: DeclScope): Ref {
    const module = isNode(query) && query.type === "TsImportType" && !isNode(query["qualifier"]) ? query["argument"] : undefined;
    if (isNode(module) && module.type === "StringLiteral") return { how: "module", specifier: String(module["value"]), name: "" };
    const name = identifierText(query);
    return name === undefined ? null : this.#valueOf(name, scope);
  }

  /** A type of a namespace or of a module, as `atlas.Catalog`. */
  #qualifiedType(typeName: AstNode, scope: DeclScope): Ref {
    const left = identifierText(typeName["left"]);
    const right = identifierText(typeName["right"]);
    const module = left === undefined ? null : this.#valueOf(left, scope);
    if (module === "none") return "none";
    return module !== null && module.how === "module" && right !== undefined ? { how: "instance", specifier: module.specifier, name: right } : null;
  }

  #namedType(type: AstNode, scope: DeclScope): Ref {
    const typeName = type["typeName"];
    if (isNode(typeName) && typeName.type === "TsQualifiedName") return this.#qualifiedType(typeName, scope);
    const name = identifierText(typeName);
    if (name === undefined) return null;
    const decl = findDecl(name, scope, "types");
    if (decl === undefined && TRANSPARENT.has(name)) return this.#typeRef(firstArgument(type), scope);
    if (decl === undefined) return COMPUTED_TYPES.has(name) ? null : "none";
    switch (decl.kind) {
      case "import":
        return decl.imported === "*" ? null : { how: "instance", specifier: decl.specifier, name: decl.imported };
      case "class":
        return this.#classRef(decl.node, "instance", scope);
      case "type":
        return decl.node.type === "TsInterfaceDeclaration" ? "none" : this.#typeRef(decl.node["typeAnnotation"], scope);
      default:
        return null;
    }
  }
}

/** The members of a class. */
function membersOf(node: AstNode): readonly AstNode[] {
  return Array.isArray(node["body"]) ? node["body"].filter(isNode) : [];
}

/** The parameter of the constructor that is a field too, as `constructor(private readonly store: Store)`. */
function parameterProperty(node: AstNode, name: string): AstNode | undefined {
  const maker = membersOf(node).find((one) => one.type === "Constructor" && isNode(one["body"]));
  for (const parameter of (maker?.["params"] as readonly AstNode[] | undefined) ?? []) {
    if (parameter.type !== "TsParameterProperty") continue;
    const param = parameter["param"];
    const target = isNode(param) && param.type === "AssignmentPattern" ? param["left"] : param;
    if (isNode(target) && identifierText(target) === name) return target;
  }
  return undefined;
}

function typeNode(annotation: unknown): AstNode | undefined {
  let type = annotation;
  while (isNode(type) && (type.type === "TsTypeAnnotation" || type.type === "TsParenthesizedType")) type = type["typeAnnotation"];
  return isNode(type) ? type : undefined;
}

function firstArgument(type: AstNode): unknown {
  return ((type["typeParams"] as AstNode | null | undefined)?.["params"] as readonly unknown[] | undefined)?.[0];
}

const isNothing = (type: unknown): boolean => isNode(type) && type.type === "TsKeywordType" && (type["kind"] === "null" || type["kind"] === "undefined");

/** This function tells if an expression is a chain of properties from a global, as `process.stdout`. */
function isGlobalChain(node: AstNode, scope: DeclScope): boolean {
  let root: unknown = node;
  while (isNode(root) && root.type === "MemberExpression" && memberNameOf(root["property"]) !== undefined) root = unwrapValue(root["object"]);
  return isNode(root) && root.type === "Identifier" && findDecl(String(root["value"]), scope, "names") === undefined;
}
