import { parseExpression } from "@babel/parser";
import type { Node, Program } from "@babel/types";
import type { El, Source } from "./source.js";

export const presentSlot = Symbol("present slot");
type Scalar = boolean | number | string | null | typeof presentSlot;
type Facts = ReadonlyMap<string, Scalar>;
const identifier = /^[$A-Z_a-z][$\w]*$/;
const unknown = undefined;

// A known truth value need not be a known operand. For example, x && false
// is always falsy but may evaluate to 0, so it cannot prove strict equality.
function evaluate(
  text: string,
  facts: Facts | undefined,
  locals: readonly string[] | undefined,
  truth: boolean,
) {
  if (text.length > 4096) return unknown;
  const lookup = (key: string, booleanOnly: boolean) => {
    if (locals?.includes(key.split(".")[0])) return;
    const value = facts?.get(key);
    return value === presentSlot ? (booleanOnly ? true : unknown) : value;
  };
  if (text === "true" || text === "false") return text === "true";
  if (text === "null") return null;
  if (identifier.test(text)) return lookup(text, truth);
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
        if (node.operator !== "===" && node.operator !== "!==") break;
        const a = read(node.left),
          b = read(node.right);
        if (a !== unknown && b !== unknown)
          return (a === b) === (node.operator === "===");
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
    return visit(parseExpression(text), truth);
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
export function propKeys(program?: Program) {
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
    if (
      call?.type === "CallExpression" &&
      call.callee.type === "Identifier" &&
      call.callee.name === "withDefaults" &&
      !hidden.has("withDefaults")
    )
      call = call.arguments[0];
    if (
      call?.type !== "CallExpression" ||
      call.callee.type !== "Identifier" ||
      call.callee.name !== "defineProps"
    )
      return;
    const add = (name: string) => {
      const paths: string[] = [];
      if (!destructured && !hidden.has(name)) paths.push(name);
      if (owner) paths.push(owner + "." + name);
      declared.set(name, paths);
    };
    const arg = call.arguments[0];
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
    if (!outer && !/^(true|false|null|[0-9]+|'.*'|".*")$/.test(expression))
      continue;
    const paths = child.propKeys.get(name);
    if (!paths?.length) continue;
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
  return facts.size ? facts : undefined;
}
