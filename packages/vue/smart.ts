import type {
  Node,
  Program,
  CallExpression,
  VariableDeclarator,
} from "@babel/types";
import type { ElementNode } from "@vue/compiler-dom";
import { walk } from "vue/compiler-sfc";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { BindingRef, QueryBinding, Scalar } from "../core/adapters.js";
import type { Config } from "../core/index.js";
import { directive, expr, pascal, type El } from "./source.js";

export interface Inferred {
  condition: string;
  offset: number;
  insert: string;
  pageSize?: number;
  prop: string;
}
export interface Skip {
  line: number;
  column: number;
  reason: string;
}
export type ImportInfo = { source: string; exportName: string };
export type Consumer = {
  node: ElementNode;
  blocked: boolean;
  explicit: boolean;
};
type Call = {
  decl: VariableDeclarator;
  call: CallExpression;
  origin?: ImportInfo;
  constant: boolean;
};
const pkg = "@tanstack/vue-query";
function version(file: string) {
  try {
    const metadata = createRequire(resolve(file)).resolve(
      pkg + "/package.json",
    );
    const data = JSON.parse(readFileSync(metadata, "utf8"));
    if (data.name === pkg && typeof data.version === "string")
      return data.version as string;
  } catch {
    /* An unresolved package cannot prove the v5 contract. */
  }
}
function staticOptions(call: CallExpression) {
  const options: Record<string, Scalar> = Object.create(null);
  const first = call.arguments[0];
  if (first?.type === "ObjectExpression")
    for (const p of first.properties) {
      if (p.type === "SpreadElement" || p.computed)
        return Object.freeze(Object.create(null)) as Readonly<
          Record<string, Scalar>
        >;
      if (p.type !== "ObjectProperty") continue;
      const key =
        p.key.type === "Identifier"
          ? p.key.name
          : p.key.type === "StringLiteral"
            ? p.key.value
            : undefined;
      if (!key) continue;
      const v = p.value;
      delete options[key];
      if (
        v.type === "StringLiteral" ||
        v.type === "BooleanLiteral" ||
        v.type === "NumericLiteral"
      )
        options[key] = v.value;
      if (v.type === "NullLiteral") options[key] = null;
    }
  return Object.freeze(options);
}
function keyOf(
  p: Extract<
    VariableDeclarator["id"],
    { type: "ObjectPattern" }
  >["properties"][number],
) {
  if (p.type !== "ObjectProperty" || p.computed) return;
  return p.key.type === "Identifier"
    ? p.key.name
    : p.key.type === "StringLiteral"
      ? p.key.value
      : undefined;
}
export function infer(input: {
  config: Config;
  file: string;
  code: string;
  program: Program;
  offset: number;
  startLine: number;
  startColumn: number;
  imports: Map<string, ImportInfo>;
  consumers: Consumer[];
  localsAt: WeakMap<El, string[]>;
  redirected: boolean;
}) {
  const { config, file, code, program, imports, consumers, localsAt } = input;
  const skipped: Skip[] = [];
  const inferred = new Map<El, Inferred>();
  const result = { skipped, inferred };
  const candidates: Call[] = [];
  for (const s of program.body) {
    if (s.type !== "VariableDeclaration") continue;
    for (const decl of s.declarations) {
      const call = decl.init;
      if (call?.type !== "CallExpression") continue;
      const name = call.callee.type === "Identifier" ? call.callee.name : "";
      const origin = imports.get(name);
      const hasData =
        decl.id.type === "ObjectPattern" &&
        decl.id.properties.some((p) => keyOf(p) === "data");
      if (
        hasData ||
        origin?.exportName === "useQuery" ||
        (decl.id.type === "ObjectPattern" &&
          origin &&
          config.adapters.some((a) => a.name !== pkg && a.matchQuery))
      )
        candidates.push({ decl, call, origin, constant: s.kind === "const" });
    }
  }
  if (!candidates.length) return result;
  // Count additional calls even if their result is ignored or wrapped.
  let extraQuery = false;
  let shadowsUndefined = false;
  const direct = new Set(candidates.map((x) => x.call));
  walk(program, {
    enter(n: Node) {
      if (
        n.type === "CallExpression" &&
        n.callee.type === "Identifier" &&
        imports.get(n.callee.name)?.exportName === "useQuery" &&
        !direct.has(n)
      )
        extraQuery = true;
      if (
        n.type === "VariableDeclarator" &&
        n.id.type === "Identifier" &&
        n.id.name === "undefined"
      )
        shadowsUndefined = true;
    },
  });
  for (const { decl, call, origin, constant } of candidates) {
    function skip(reason: string, node?: El) {
      const loc = call.loc!.start;
      skipped.push({
        line: node?.loc.start.line ?? input.startLine + loc.line - 1,
        column:
          node?.loc.start.column ??
          loc.column + (loc.line === 1 ? input.startColumn : 1),
        reason,
      });
    }
    if (decl.id.type !== "ObjectPattern" || !constant) {
      skip("Use a const object pattern on the direct query call.");
      continue;
    }
    const fields: Record<string, BindingRef> = Object.create(null);
    let unsafe = false;
    for (const p of decl.id.properties) {
      const field = keyOf(p);
      if (
        !field ||
        fields[field] ||
        p.type !== "ObjectProperty" ||
        p.value.type !== "Identifier"
      ) {
        unsafe = true;
        continue;
      }
      fields[field] = Object.freeze({
        field,
        local: p.value.name,
        present: true,
      });
    }
    const uses = (local: string) =>
      consumers.filter(
        ({ node }) =>
          (expr(node, "if") === local || !!directive(node, "skeleton")) &&
          node.props.some(
            (p) =>
              p.type === 7 &&
              p.name === "bind" &&
              p.exp?.loc.source.trim() === local,
          ),
      );
    if (fields.data && uses(fields.data.local).some((x) => x.explicit))
      continue;
    if (extraQuery || candidates.length !== 1) {
      skip(
        "Multiple query sources. Set v-skeleton explicitly for each consumer.",
      );
      continue;
    }
    if (unsafe) {
      skip(
        "Remove rest, defaults, nested patterns or computed keys, or use v-skeleton.",
      );
      continue;
    }
    if (
      !origin ||
      !call.arguments.length ||
      call.arguments.some((a) => a.type === "SpreadElement")
    ) {
      skip("Unknown wrapper or call signature. Use an explicit boundary.");
      continue;
    }
    const isTanStack = origin.source === pkg;
    const packageVersion =
      isTanStack && !input.redirected ? version(file) : undefined;
    if (isTanStack && (!packageVersion || input.redirected)) {
      skip(
        "Cannot verify the Vue Query package. Check resolution or use v-skeleton.",
      );
      continue;
    }
    // Only these two framework flags can be added, never adapter-supplied source.
    if (
      isTanStack &&
      origin.exportName === "useQuery" &&
      packageVersion?.startsWith("5.")
    ) {
      for (const flag of ["isLoading", "isError"]) {
        if (fields[flag]) continue;
        let local = "ossify" + flag[0].toUpperCase() + flag.slice(1);
        while (code.includes(local)) local += "X";
        fields[flag] = Object.freeze({ field: flag, local, present: false });
      }
    }
    const facts = Object.freeze({
      ...origin,
      packageVersion,
      bindings: Object.freeze(fields),
      options: staticOptions(call),
    });
    const matches = config.adapters
      .map((a) => a.matchQuery?.(facts))
      .filter((x): x is QueryBinding => x !== undefined);
    const match = matches[0];
    if (matches.length !== 1 || !match) {
      skip(
        "No unique adapter contract for this import and version. Use v-skeleton.",
      );
      continue;
    }
    const { data, loading, error, pageSize } = match;
    const refs = [data, loading, error];
    if (
      match.missing !== "undefined" ||
      refs.some((r) => !r || fields[r.field] !== r) ||
      !data.present ||
      new Set(refs).size !== 3 ||
      (pageSize !== undefined &&
        (!Number.isSafeInteger(pageSize) || pageSize <= 0))
    ) {
      skip(
        "Adapter binding does not belong to this call or has invalid options.",
      );
      continue;
    }
    const targets = uses(data.local);
    if (targets.some((t) => t.explicit)) continue;
    if (targets.length !== 1) {
      skip(
        "Expected exactly one v-if and prop bound to the query data. Use v-skeleton.",
        targets[0]?.node,
      );
      continue;
    }
    const { node, blocked } = targets[0];
    const scope = localsAt.get(node) ?? [];
    const tag = imports.get(node.tag) ?? imports.get(pascal(node.tag));
    const props = node.props.filter(
      (p) =>
        p.type === 7 &&
        p.name === "bind" &&
        p.exp?.loc.source.trim() === data.local,
    );
    const binding = props[0];
    if (
      shadowsUndefined ||
      imports.has("undefined") ||
      blocked ||
      node.tagType !== 1 ||
      !tag ||
      tag.exportName !== "default" ||
      props.length !== 1 ||
      binding?.type !== 7 ||
      binding.arg?.type !== 4 ||
      !binding.arg.isStatic ||
      ["else", "else-if", "for", "show", "once", "memo"].some((k) =>
        directive(node, k),
      ) ||
      scope.includes(pascal(node.tag)) ||
      scope.includes(node.tag) ||
      scope.includes("undefined") ||
      refs.some((r) => scope.includes(r.local) || r.local === "undefined")
    ) {
      skip(
        "Ambiguous consumer or shadowed binding. Move the boundary to an unambiguous container.",
        node,
      );
      continue;
    }
    const insert = refs
      .filter((r) => !r.present)
      .map((r) => r.field + ": " + r.local + ", ")
      .join("");
    inferred.set(node, {
      condition:
        loading.local +
        " && " +
        data.local +
        " === undefined && !" +
        error.local,
      insert,
      offset: input.offset + decl.id.start! + 1,
      pageSize,
      prop: binding.arg.content,
    });
  }
  return result;
}
