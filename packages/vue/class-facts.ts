import type { Node, Program } from "@babel/types";
import { parseExpression } from "@babel/parser";
import type { Source, El } from "./source.js";

type Value = string | number | boolean | null;
const key = (n: Node) =>
  n.type === "Identifier"
    ? n.name
    : n.type === "StringLiteral"
      ? n.value
      : undefined;
function property(object: Node | undefined, name: string) {
  if (object?.type !== "ObjectExpression") return;
  let match;
  for (const p of object.properties) {
    if (p.type !== "ObjectProperty" || p.computed) return;
    if (key(p.key) === name) match = p.value;
  }
  return match;
}
// Only for layout. A missing optional input is not proof of visibility.
export function layoutFacts(
  program: Program | undefined,
  source: Source,
  instance: El,
) {
  if (!program) return;
  const defs = new Map<string, Node>();
  const props = new Map<string, Value>();
  const values = new Map<string, string | undefined>();
  for (const p of instance.props) {
    if (p.type === 7 && p.name !== "bind") {
      if (p.name === "model") return;
      continue;
    }
    if (
      p.type === 7 &&
      (p.arg?.type !== 4 || !p.arg.isStatic || p.modifiers.length)
    )
      return;
    const name = (p.type === 6 ? p.name : p.arg!.loc.source).replace(
      /-([a-z])/g,
      (_, x: string) => x.toUpperCase(),
    );
    if (values.has(name)) return;
    values.set(name, p.type === 6 ? p.value?.content : undefined);
  }
  for (const n of program.body) {
    if (n.type !== "VariableDeclaration" || n.kind !== "const") continue;
    for (const d of n.declarations) {
      if (d.id.type !== "Identifier" || !d.init) continue;
      defs.set(d.id.name, d.init);
      const call = d.init;
      if (
        call.type !== "CallExpression" ||
        call.callee.type !== "Identifier" ||
        call.callee.name !== "withDefaults"
      )
        continue;
      const [macro, defaults] = call.arguments;
      if (
        macro?.type !== "CallExpression" ||
        macro.callee.type !== "Identifier" ||
        macro.callee.name !== "defineProps" ||
        defaults?.type !== "ObjectExpression"
      )
        continue;
      for (const field of defaults.properties) {
        if (field.type !== "ObjectProperty" || field.computed) return;
        const name = key(field.key);
        if (!name) continue;
        const v = field.value;
        const val = values.has(name)
          ? values.get(name)
          : v.type === "StringLiteral" ||
              v.type === "BooleanLiteral" ||
              v.type === "NumericLiteral"
            ? v.value
            : v.type === "NullLiteral" ||
                (v.type === "Identifier" && v.name === "undefined")
              ? null
              : undefined;
        if (val !== undefined) props.set(d.id.name + "." + name, val);
      }
    }
  }
  function computed(name: string) {
    const call = defs.get(name);
    if (call?.type !== "CallExpression" || call.callee.type !== "Identifier")
      return;
    const origin = source.origins.get(call.callee.name);
    const getter = call.arguments[0];
    if (
      origin?.source === "vue" &&
      origin.exportName === "computed" &&
      getter?.type === "ArrowFunctionExpression" &&
      !getter.params.length &&
      !getter.async
    )
      return getter.body;
  }
  return (expression: string, locals: readonly string[]) => {
    let budget = 64;
    function read(n: Node | undefined, indexOnly = false): Value | undefined {
      if (!n || --budget < 0) return;
      switch (n.type) {
        case "StringLiteral":
          return n.value;
        case "LogicalExpression": {
          const left = read(n.left, indexOnly);
          if (left === undefined) return;
          if (n.operator === "??")
            return left === null ? read(n.right, indexOnly) : left;
          if (n.operator === "||") return left || read(n.right, indexOnly);
          return;
        }
        case "Identifier":
          if (!locals.includes(n.name)) return read(computed(n.name));
          return;
        case "MemberExpression": {
          if (n.object.type !== "Identifier" || locals.includes(n.object.name))
            return;
          const name = n.object.name;
          if (!n.computed && n.property.type === "Identifier") {
            if (n.property.name === "value") return read(computed(name));
            // An arbitrary prop can select a predefined class, but cannot
            // become a generated class itself.
            const field = n.property.name;
            if (indexOnly || /(?:[Cc]lass|[Ww]idth|[Ss]ize)$/.test(field))
              return props.get(name + "." + field);
            return;
          }
          const index = read(n.property, true);
          if (typeof index === "string")
            return read(property(defs.get(name), index));
          return;
        }
        case "TemplateLiteral": {
          let result = "";
          for (let i = 0; i < n.quasis.length; i++) {
            result += n.quasis[i].value.cooked ?? "";
            if (i < n.expressions.length) {
              const part = read(n.expressions[i]);
              if (typeof part !== "string") return;
              result += part;
            }
            if (result.length > 512) return;
          }
          return result;
        }
      }
    }
    try {
      const value = read(parseExpression(expression));
      if (
        typeof value === "string" &&
        value.length <= 512 &&
        /^[\w\s:-]+$/.test(value)
      )
        return value;
    } catch {
      /* Dynamic classes are not executed. */
    }
  };
}
