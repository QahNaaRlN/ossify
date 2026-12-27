import type { Node, Program } from "@babel/types";
import { parse } from "@babel/parser";
import { expr, type El, type Source } from "./source.js";

export type Collection = {
  length: number;
  fields: Map<string, number>;
  mapped: boolean;
};
export function literal(node: Node | null | undefined): Collection | undefined {
  // Array.prototype.map normally preserves cardinality. The callback and
  // elements are never executed. Treat the derived count as an estimate.
  const mapped =
    node?.type === "CallExpression" &&
    node.callee.type === "MemberExpression" &&
    !node.callee.computed &&
    node.callee.property.type === "Identifier" &&
    node.callee.property.name === "map";
  const array =
    mapped && node.callee.type === "MemberExpression"
      ? node.callee.object
      : node;
  if (
    array?.type !== "ArrayExpression" ||
    array.elements.some((e) => e?.type === "SpreadElement")
  )
    return;
  const fields = new Map<string, number>();
  if (!mapped) {
    for (const [index, entry] of array.elements.entries()) {
      if (entry?.type !== "ObjectExpression") {
        fields.clear();
        break;
      }
      const row = new Map<string, number>();
      for (const p of entry.properties) {
        if (p.type !== "ObjectProperty" || p.computed) {
          row.clear();
          break;
        }
        const name =
          p.key.type === "Identifier"
            ? p.key.name
            : p.key.type === "StringLiteral"
              ? p.key.value
              : undefined;
        if (name === undefined) continue;
        const v = p.value;
        if (
          v.type === "ArrayExpression" &&
          !v.elements.some((e) => e?.type === "SpreadElement")
        )
          row.set(name, v.elements.length);
        else row.delete(name);
      }
      if (index === 0) for (const [k, v] of row) fields.set(k, v);
      else for (const [k, v] of fields) if (row.get(k) !== v) fields.delete(k);
      if (!fields.size) break;
    }
  }
  return { length: array.elements.length, fields, mapped };
}
export function localCollections(
  program: Program | undefined,
  code: string,
  exportsOnly = false,
) {
  const result = new Map<string, Collection>();
  for (const statement of program?.body ?? []) {
    const declaration =
      statement.type === "ExportNamedDeclaration"
        ? statement.declaration
        : exportsOnly
          ? undefined
          : statement;
    if (
      declaration?.type !== "VariableDeclaration" ||
      declaration.kind !== "const"
    )
      continue;
    for (const d of declaration.declarations) {
      if (d.id.type !== "Identifier") continue;
      const value = literal(d.init);
      // Other references can mutate or alias the collection.
      if (value && code.indexOf(d.id.name) === code.lastIndexOf(d.id.name))
        result.set(d.id.name, value);
    }
  }
  return result;
}
export function exportedCollection(code: string, name: string) {
  if (code.length > 262144) return;
  try {
    return localCollections(
      parse(code, { sourceType: "module", plugins: ["typescript"] }).program,
      code,
      true,
    ).get(name);
  } catch {
    return;
  }
}
export function nestedCounts(f: Source, n: El, child: Source) {
  const m = /^([$\w]+)\s+(?:of|in)\s+([$\w]+)$/.exec(expr(n, "for") ?? "");
  if (!m || f.localsAt.get(n)?.includes(m[2])) return;
  const fields = f.collections.get(m[2])?.fields;
  if (!fields?.size) return;
  const counts = new Map<string, number>();
  for (const p of n.props) {
    if (p.type !== 7 || p.name !== "bind") continue;
    if (p.arg?.type !== 4 || !p.arg.isStatic || p.modifiers.length) return;
    if (p.exp?.type !== 4 || p.exp.content.trim() !== m[1]) continue;
    for (const prop of child.propKeys.get(p.arg.content) ?? [])
      for (const [field, count] of fields)
        counts.set(prop + "." + field, count);
  }
  return counts;
}
