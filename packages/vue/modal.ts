import type { Program } from "@babel/types";
import { expr, type El, type Source } from "./source.js";

// Only initial state of a child that has not mounted yet is meaningful.
// Reject aliases and uses during setup, including calls to local functions
// that transitively reference the ref. Event-only closures may close it later.
export function initialRef(
  program: Program | undefined,
  source: Source,
  name: string,
) {
  if (!program || !/^[$\w]+$/.test(name)) return;
  let declaration;
  for (const n of program.body) {
    if (
      n.type !== "VariableDeclaration" ||
      n.kind !== "const" ||
      n.declarations.length !== 1
    )
      continue;
    const d = n.declarations[0];
    if (
      d.id.type !== "Identifier" ||
      d.id.name !== name ||
      d.init?.type !== "CallExpression" ||
      d.init.callee.type !== "Identifier"
    )
      continue;
    const origin = source.origins.get(d.init.callee.name);
    if (
      origin?.source !== "vue" ||
      origin.exportName !== "ref" ||
      d.init.arguments.length !== 1 ||
      d.init.arguments[0].type !== "BooleanLiteral"
    )
      return;
    declaration = { node: n, open: d.init.arguments[0].value };
  }
  if (!declaration) return;
  const affected = new Set([name]);
  // Follow references through function declarations, without materialising
  // source strings or interpreting JavaScript.
  const callers = new Map<string, Set<string | undefined>>();
  for (const statement of program.body) {
    if (statement === declaration.node) continue;
    const fn =
      statement.type === "FunctionDeclaration" ? statement.id?.name : undefined;
    const pending: unknown[] = [statement];
    while (pending.length) {
      const value = pending.pop();
      if (!value || typeof value !== "object") continue;
      if (
        "type" in value &&
        value.type === "Identifier" &&
        "name" in value &&
        typeof value.name === "string"
      ) {
        if (!callers.has(value.name)) callers.set(value.name, new Set());
        callers.get(value.name)!.add(fn);
      }
      for (const [key, item] of Object.entries(value)) {
        if (
          key !== "loc" &&
          !key.endsWith("Comments") &&
          typeof item === "object"
        )
          pending.push(item);
      }
    }
  }
  for (const id of affected)
    for (const caller of callers.get(id) ?? []) {
      if (!caller) return;
      affected.add(caller);
    }
  // An eagerly invoked writer in markup invalidates the initial-state proof.
  const roots = source.root?.children.filter(
    (child) => child.type !== 3 && !(child.type === 2 && !child.content.trim()),
  );
  const root = roots?.[0];
  if (roots?.length !== 1 || root?.type !== 1) return;
  for (const prop of root.props) {
    if (prop.type !== 7 || prop.name === "model") continue;
    if (prop.arg?.type === 4 && !prop.arg.isStatic) return;
    if (prop.name === "on") continue;
    const ids = prop.exp?.loc.source.match(/[$\w]+/g) ?? [];
    if (ids.some((id) => affected.has(id))) return;
  }
  return declaration.open;
}
export function modalState(source: Source, node: El, initial: boolean) {
  let expression: string | undefined;
  for (const p of node.props) {
    if (p.type === 6) {
      if (["model-value", "modelValue"].includes(p.name)) return;
      continue;
    }
    if (p.name !== "bind" && p.name !== "model") continue;
    if (p.name === "bind") {
      if (p.arg?.type !== 4 || !p.arg.isStatic) return;
      if (!["model-value", "modelValue"].includes(p.arg.content)) continue;
    } else if (p.arg) return;
    if (expression !== undefined || p.exp?.type !== 4 || p.modifiers.length)
      return;
    expression = p.exp.content.trim();
  }
  if (expression === "true" || expression === "false")
    return expression === "true";
  if (
    expression &&
    initial &&
    source.root?.children.includes(node) &&
    !source.localsAt.get(node)?.includes(expression) &&
    expr(node, "model") === expression
  )
    return source.initialRef(expression);
}
