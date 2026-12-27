import { parseExpression } from "@babel/parser";
import type { Node, Program } from "@babel/types";
import type { El, Source } from "./source.js";

export const presentSlot = Symbol("present slot");
const falsy = Symbol("falsy predicate");
export type Scalar =
  typeof falsy | boolean | number | string | null | typeof presentSlot;
type Facts = ReadonlyMap<string, Scalar>;
const identifier = /^[$A-Z_a-z][$\w]*$/;
const unknown = undefined;

// A known truth value need not be a known operand. For example, x && false
// is always falsy but may evaluate to 0, so it cannot prove strict equality.
function evaluate(
  text: string | Node,
  facts: Facts | undefined,
  locals: readonly string[] | undefined,
  truth: boolean,
) {
  if (typeof text === "string" && text.length > 4096) return unknown;
  const lookup = (key: string, booleanOnly: boolean) => {
    if (locals?.includes(key.split(".")[0])) return;
    const value = facts?.get(key);
    if (value === falsy) return booleanOnly ? false : unknown;
    return value === presentSlot ? (booleanOnly ? true : unknown) : value;
  };
  if (text === "true" || text === "false") return text === "true";
  if (text === "null") return null;
  if (typeof text === "string" && identifier.test(text))
    return lookup(text, truth);
  function visit(node: Node, asTruth: boolean, depth = 0): Scalar | undefined {
    if (depth > 32) return unknown;
    const read = (n: Node, t = false) => visit(n, t, depth + 1);
    switch (node.type) {
      case "NullLiteral":
        return null;
      case "BooleanLiteral":
      case "NumericLiteral":
      case "StringLiteral":
        return node.value;
      case "Identifier":
        return lookup(node.name, asTruth);
      case "MemberExpression":
        if (
          !node.computed &&
          node.property.type === "Identifier" &&
          node.property.name === "length" &&
          node.object.type === "MemberExpression" &&
          !node.object.computed &&
          node.object.object.type === "Identifier" &&
          node.object.property.type === "Identifier"
        )
          return lookup(
            node.object.object.name +
              "." +
              node.object.property.name +
              ".length",
            asTruth,
          );
        if (
          !node.computed &&
          node.object.type === "Identifier" &&
          node.property.type === "Identifier"
        )
          return lookup(node.object.name + "." + node.property.name, asTruth);
        break;
      case "UnaryExpression":
        if (node.operator === "!") {
          const v = read(node.argument, true);
          if (v !== unknown) return !v;
        }
        break;
      case "BinaryExpression": {
        if ([">", "<", ">=", "<="].includes(node.operator)) {
          const a = read(node.left),
            b = read(node.right);
          if (typeof a !== "number" || typeof b !== "number") return unknown;
          return node.operator === ">"
            ? a > b
            : node.operator === "<"
              ? a < b
              : node.operator === ">="
                ? a >= b
                : a <= b;
        }
        if (node.operator !== "===" && node.operator !== "!==") break;
        const a = read(node.left),
          b = read(node.right);
        if (a !== unknown && b !== unknown)
          return (a === b) === (node.operator === "===");
        break;
      }
      case "ConditionalExpression": {
        const test = read(node.test, true);
        if (test !== unknown)
          return read(test ? node.consequent : node.alternate, asTruth);
        break;
      }
      case "LogicalExpression": {
        if (node.operator === "??") break;
        const and = node.operator === "&&";
        const a = read(node.left, asTruth);
        if (a !== unknown)
          return Boolean(a) === and ? read(node.right, asTruth) : a;
        if (asTruth) {
          const b = read(node.right, true);
          if (b !== unknown && Boolean(b) !== and) return !and;
        }
      }
    }
    return unknown;
  }
  try {
    return visit(
      typeof text === "string" ? parseExpression(text) : text,
      truth,
    );
  } catch {
    return unknown;
  }
}

export function conditionValue(
  text: string | undefined,
  facts: Facts | undefined,
  locals?: string[],
) {
  if (!text) return text;
  const value = evaluate(text, facts, locals, true);
  return value === unknown ? text : String(Boolean(value));
}

// Only declared props in a statically visible setup macro are eligible.
// A same-name setup binding hides the shorthand but not props.field.
export function propKeys(
  program?: Program,
  defaults = new Map<string, Scalar>(),
) {
  const declared = new Map<string, string[]>(),
    hidden = new Set<string>();
  if (!program) return declared;
  let destructured = false;
  for (const n of program.body) {
    if (n.type === "ImportDeclaration")
      for (const spec of n.specifiers) hidden.add(spec.local.name);
    if (n.type === "VariableDeclaration")
      for (const d of n.declarations) {
        if (d.id.type === "Identifier") hidden.add(d.id.name);
        else destructured = true;
      }
    if (
      (n.type === "ClassDeclaration" ||
        n.type === "FunctionDeclaration" ||
        n.type === "TSEnumDeclaration") &&
      n.id
    )
      hidden.add(n.id.name);
  }
  if (hidden.has("defineProps")) return declared;
  function record(call: Node | null | undefined, owner?: string) {
    let fallback: Node | undefined;
    if (
      call?.type === "CallExpression" &&
      call.callee.type === "Identifier" &&
      call.callee.name === "withDefaults" &&
      !hidden.has("withDefaults")
    ) {
      fallback = call.arguments[1];
      call = call.arguments[0];
    }
    if (
      call?.type !== "CallExpression" ||
      call.callee.type !== "Identifier" ||
      call.callee.name !== "defineProps"
    )
      return;
    function staticFields(object: Node | undefined) {
      if (object?.type !== "ObjectExpression") return;
      const result = new Map<string, Node>();
      for (const p of object.properties) {
        if (p.type !== "ObjectProperty" || p.computed) return;
        const key =
          p.key.type === "Identifier"
            ? p.key.name
            : p.key.type === "StringLiteral"
              ? p.key.value
              : undefined;
        if (key !== undefined) result.set(key, p.value);
      }
      return result;
    }
    const arg = call.arguments[0];
    const declaredFields = staticFields(fallback ?? arg);
    const add = (name: string) => {
      const field = declaredFields?.get(name);
      const v = fallback ? field : staticFields(field)?.get("default");
      if (
        v?.type === "BooleanLiteral" ||
        v?.type === "NumericLiteral" ||
        v?.type === "StringLiteral"
      ) {
        if (
          v.value !== "" &&
          v.value !== name.replace(/[A-Z]/g, (x) => "-" + x.toLowerCase())
        )
          defaults.set(name, v.value);
      } else if (v?.type === "NullLiteral") defaults.set(name, null);

      const paths: string[] = [];
      if (!destructured && !hidden.has(name)) paths.push(name);
      if (owner) paths.push(owner + "." + name);
      declared.set(name, paths);
    };
    if (arg?.type === "ObjectExpression")
      for (const p of arg.properties) {
        if (
          p.type === "ObjectProperty" &&
          !p.computed &&
          p.key.type === "Identifier"
        )
          add(p.key.name);
      }
    if (arg?.type === "ArrayExpression")
      for (const p of arg.elements)
        if (p?.type === "StringLiteral") add(p.value);
    const shape =
      call.typeArguments?.type === "TSTypeParameterInstantiation"
        ? call.typeArguments.params[0]
        : undefined;
    const typeName =
      shape?.type === "TSTypeReference" && shape.typeName.type === "Identifier"
        ? shape.typeName.name
        : undefined;
    const iface = typeName
      ? program?.body.find(
          (n) => n.type === "TSInterfaceDeclaration" && n.id.name === typeName,
        )
      : undefined;
    const fields =
      shape?.type === "TSTypeLiteral"
        ? shape.members
        : iface?.type === "TSInterfaceDeclaration"
          ? iface.body.body
          : [];
    for (const p of fields) {
      if (
        p.type === "TSPropertySignature" &&
        !p.computed &&
        p.key.type === "Identifier"
      )
        add(p.key.name);
    }
  }
  for (const n of program.body) {
    if (n.type === "ExpressionStatement") record(n.expression);
    if (n.type === "VariableDeclaration" && n.kind === "const")
      for (const d of n.declarations)
        if (d.id.type === "Identifier") record(d.init, d.id.name);
  }
  return declared;
}

export function forward(
  node: El,
  source: Source,
  child: Source,
  outer?: Facts,
  waiting?: string,
) {
  const facts = new Map<string, Scalar>();
  const seen = new Set<string>();
  for (const p of node.props) {
    if (p.type === 7 && p.name !== "bind") {
      if (p.name === "model") return;
      continue;
    }
    if (
      p.type === 7 &&
      (p.arg?.type !== 4 || !p.arg.isStatic || p.modifiers.length)
    )
      return;
    const key = p.type === 6 ? p.name : p.arg!.loc.source;
    const name = key.replace(/-([a-z])/g, (_, x: string) => x.toUpperCase());
    if (seen.has(name)) return;
    seen.add(name);
    if (p.type === 6) {
      const v = p.value?.content;
      if (
        v &&
        v !== key &&
        v !== name.replace(/[A-Z]/g, (x) => "-" + x.toLowerCase())
      )
        for (const path of child.propKeys.get(name) ?? []) facts.set(path, v);
      continue;
    }
    if (p.exp?.type !== 4) continue;
    const expression = p.exp.content.trim();
    const paths = child.propKeys.get(name);
    if (!paths?.length) continue;
    // The target predicate will be falsy. Its exact value need not be false.
    if (
      waiting &&
      expression === waiting &&
      /^[$\w]+(?:\.[$\w]+)*$/.test(expression)
    ) {
      for (const path of paths) facts.set(path, falsy);
      continue;
    }
    if (expression.startsWith("[") && expression.length <= 4096) {
      try {
        const array = parseExpression(expression);
        if (
          array.type === "ArrayExpression" &&
          !array.elements.some((x) => x?.type === "SpreadElement")
        )
          for (const path of paths)
            facts.set(path + ".length", array.elements.length);
      } catch {
        /* Unsupported syntax stays unknown. */
      }
      continue;
    }
    const value = evaluate(expression, outer, source.localsAt.get(node), false);
    // Vue may cast empty strings and hyphenated prop names to Boolean.
    if (
      value === unknown ||
      value === "" ||
      value === key ||
      value === name.replace(/[A-Z]/g, (x) => "-" + x.toLowerCase())
    )
      continue;
    for (const path of paths) facts.set(path, value);
  }
  for (const [name, value] of child.defaults) {
    if (!seen.has(name))
      for (const path of child.propKeys.get(name) ?? []) facts.set(path, value);
  }
  return facts.size ? facts : undefined;
}

// Extract recipes once per SFC. Keep scalar values local to the concrete
// component instance, with separate script and template namespaces (unref).
export function recipes(
  program: Program | undefined,
  source: Source,
  models: WeakMap<El, string>,
) {
  const entries = new Map<
    string,
    { expr: Node; reactive: boolean; ref: boolean }
  >();
  if (!program) return entries;
  const trusted = new Set<Node>();
  for (const statement of program.body) {
    if (statement.type !== "VariableDeclaration" || statement.kind !== "const")
      continue;
    for (const d of statement.declarations) {
      if (d.id.type !== "Identifier" || !d.init) continue;
      const init = d.init;
      let value: Node = init;
      const reactive = init.type === "CallExpression";
      let ref = false;
      if (reactive) {
        if (init.callee.type !== "Identifier" || init.arguments.length !== 1)
          continue;
        const origin = source.origins.get(init.callee.name);
        if (origin?.source !== "vue") continue;
        value = init.arguments[0];
        if (origin.exportName === "computed") {
          if (
            value.type !== "ArrowFunctionExpression" ||
            value.async ||
            value.params.length ||
            value.body.type === "BlockStatement"
          )
            continue;
          value = value.body;
        } else if (origin.exportName !== "ref") continue;
        else ref = true;
      }
      if (entries.size >= 128) continue;
      const reads = new Set<Node>();
      if (!pure(value, reads)) continue;
      for (const read of reads) trusted.add(read);
      entries.set(d.id.name, { expr: value, reactive, ref });
      trusted.add(d.id);
      // Trust only the scalar read. A bare identifier anywhere inside a
      // pure initializer could forward the ref object itself to an alias.
    }
  }
  if (![...entries.values()].some((entry) => entry.reactive)) return entries;
  // References outside a pure initializer can escape or be written. Reject
  // the binding even if the use appears only inside a deferred handler.
  const reject = (name: string) => {
    if (entries.get(name)?.reactive) entries.delete(name);
  };
  const pending: unknown[] = [program.body];
  while (pending.length) {
    const item = pending.pop();
    if (!item || typeof item !== "object") continue;
    const node = item as Node;
    if (trusted.has(node)) continue;
    if (node.type === "Identifier") reject(node.name);
    for (const [k, v] of Object.entries(item))
      if (k !== "loc" && typeof v === "object") pending.push(v);
  }
  const nodes = [...(source.root?.children ?? [])];
  const targets = new Map<string, El>();
  function inspect(text: string, write = false) {
    if (write || /(?:\+\+|--|[^!=<>]=(?!=|>))/.test(text))
      for (const name of text.match(/[$\w]+/g) ?? []) reject(name);
  }
  while (nodes.length) {
    const el = nodes.pop()!;
    if (el.type === 5) inspect(el.content.loc.source);
    if (el.type !== 1) continue;
    for (const p of el.props) {
      if (p.type === 6) {
        if (p.name === "ref" && p.value) reject(p.value.content);
        continue;
      }
      if (p.name === "model" && p.exp?.type === 4) {
        const name = p.exp.content.trim();
        if (
          identifier.test(name) &&
          !targets.has(name) &&
          !source.localsAt.get(el)?.includes(name)
        ) {
          targets.set(name, el);
          continue;
        }
      }
      if (p.exp)
        inspect(
          p.exp.type === 4 ? p.exp.content : p.exp.loc.source,
          p.name === "on" || p.name === "model" || p.arg?.loc.source === "ref",
        );
    }
    for (const child of el.children) nodes.push(child);
  }
  for (const [name, element] of targets) {
    const entry = entries.get(name);
    if (
      entry?.ref &&
      (entry.expr.type === "StringLiteral" ||
        entry.expr.type === "NumericLiteral")
    )
      models.set(element, String(entry.expr.value));
    reject(name);
  }
  return entries;
}
function pure(n: Node, trusted: Set<Node>, depth = 0): boolean {
  if (depth > 32) return false;
  const sub = (v: Node) => pure(v, trusted, depth + 1);
  switch (n.type) {
    case "Identifier":
    case "NullLiteral":
    case "StringLiteral":
    case "NumericLiteral":
    case "BooleanLiteral":
      return true;
    case "MemberExpression":
      if (n.property.type === "Identifier" && n.property.name === "value")
        trusted.add(n);
      return (
        !n.computed &&
        n.object.type === "Identifier" &&
        n.property.type === "Identifier"
      );
    case "UnaryExpression":
      return n.operator === "!" && sub(n.argument);
    case "BinaryExpression":
    case "LogicalExpression":
      return sub(n.left) && sub(n.right);
    case "ConditionalExpression":
      return sub(n.test) && sub(n.consequent) && sub(n.alternate);
    default:
      return false;
  }
}
export function derive(source: Source, facts = new Map<string, Scalar>()) {
  if (!source.recipes.size) return facts;
  const script = new Map<string, Scalar>();
  for (const [name, value] of facts)
    if (name.includes(".")) script.set(name, value);
  for (const [name, { expr, reactive }] of source.recipes) {
    const value = evaluate(expr, script, undefined, false);
    if (value === undefined) continue;
    script.set(reactive ? name + ".value" : name, value);
    facts.set(name, value);
  }
  return facts;
}
