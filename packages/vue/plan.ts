import { modalState } from "./modal.js";
import { layoutValue } from "./layout.js";
import { literal, nestedCounts, type Collection } from "./array-facts.js";
import { columnCount } from "./collection.js";
import { conditionValue, derive, forward, presentSlot } from "./visibility.js";
import { references, project, type SkeletonNode } from "../core/schema.js";
import { componentRule } from "./components.js";
import { bindings, initialOutlet, outletName, type Slots } from "./slots.js";
import type { FieldFacts } from "./types.js";
import { parseExpression } from "@babel/parser";
import type { RootNode, SourceLocation } from "@vue/compiler-dom";
import {
  estimateText,
  size,
  type Node,
  type Config,
  type SkeletonPlan,
} from "../core/index.js";
import {
  attr,
  directive,
  expr,
  pascal,
  issue,
  type Source,
  type El,
} from "./source.js";
const tags = new Set(
  "div article section header footer main aside nav ul ol li dl dt dd table thead tbody tfoot tr th td caption colgroup col h1 h2 h3 h4 h5 h6 p span strong small em b i blockquote figure figcaption pre code br hr fieldset legend label form address time".split(
    " ",
  ),
);
const replaced = new Set(
  "img picture video audio canvas svg button a input select textarea iframe object embed".split(
    " ",
  ),
);
function staticTarget(n: El) {
  let target = attr(n, "is");
  for (const p of n.props) {
    if (p.type !== 7 || p.name !== "bind") continue;
    if (!p.arg || p.arg.type !== 4 || !p.arg.isStatic) return "";
    if (p.arg.content !== "is") continue;
    if (target !== undefined || !p.exp) return "";
    try {
      const x = parseExpression(p.exp.loc.source);
      if (x.type !== "StringLiteral") return "";
      target = x.value;
    } catch {
      return "";
    }
  }
  return target ?? "";
}
type Context = {
  config: Config;
  id: string;
  relative: (s: string) => string;
  collection?: (
    spec: string,
    from: string,
    name: string,
  ) => Promise<{ value: Collection; file: string } | undefined>;
  supportsPackage?: (
    name: "vue-final-modal" | "@tanstack/vue-form",
    from: string,
  ) => Promise<boolean>;
  resolveModule?: (spec: string, file: string) => Promise<string | undefined>;
  resolve: (
    id: string,
    file: string,
    name?: string,
  ) => Promise<Source | undefined>;
  warn: (s: string) => void;
  facts?: (f: Source, path: string) => Promise<FieldFacts | undefined>;
};
// No expression evaluation. Unknown (including a shadowable undefined)
// differs from a known zero-length interpolation.
function literalLength(expression: string) {
  if (expression === "null") return 0;
  if (!/^['"\x60\d]|^(?:true|false)$/.test(expression)) return;
  try {
    const n = parseExpression(expression);
    if (
      n.type === "StringLiteral" ||
      n.type === "NumericLiteral" ||
      n.type === "BooleanLiteral"
    )
      return Array.from(String(n.value)).length;
    if (n.type === "TemplateLiteral" && !n.expressions.length)
      return Array.from(n.quasis[0].value.cooked ?? "").length;
  } catch {
    /* Leave unsupported syntax dynamic. */
  }
}

function lineLimit(parent: El) {
  const classes = (attr(parent, "class") ?? "").split(/\s+/);
  const style = new Map<string, string>();
  for (const part of (attr(parent, "style") ?? "").split(";")) {
    const [key, value] = part.split(":").map((x) => x.trim().toLowerCase());
    if (value && layoutValue(key, value)) style.set(key, value);
  }
  const space = style.get("white-space");
  if (
    space
      ? space === "nowrap" || space === "pre"
      : classes.some((c) =>
          ["truncate", "whitespace-nowrap", "whitespace-pre"].includes(c),
        )
  )
    return 1;
  const clamp =
    style.get("line-clamp") ??
    style.get("-webkit-line-clamp") ??
    classes.find((c) => /^line-clamp-[1-9]\d?$/.test(c))?.slice(11);
  return clamp ? Number(clamp) : Infinity;
}

export async function plan(
  owner: Source,
  boundary: El,
  ctx: Context,
): Promise<SkeletonPlan> {
  const { config: c, relative } = ctx;
  // A visit represents weight rendered copies under all surrounding loops.
  const deps = new Set([relative(owner.file)]);
  let remaining = c.maxNodes;
  const hasRules =
    Object.keys(c.components).length > 0 ||
    c.adapters.some((a) => a.matchComponent);
  const fluid = new Set<Node>();
  const stack = new Set<string>();
  let visits = 0;
  let estimatedDepth = 0;
  let skippedCondition = 0;
  let slots: Slots = new Map();
  const environments = new WeakMap<
    Slots,
    NonNullable<ReturnType<typeof forward>>
  >();
  let ownerFacts: ReturnType<typeof derive> | undefined;
  const outlets = new WeakMap<Slots, Map<string, string>>();
  const instances = new WeakMap<Slots, El>();
  const layout = new WeakMap<
    Slots,
    NonNullable<ReturnType<Source["layoutFacts"]>>
  >();
  const counts = new WeakMap<Slots, Map<string, number>>();
  const supplied = new WeakMap<Slots, Record<string, SkeletonNode[]>>();
  const query = owner.inferred.get(boundary);
  const waiting = query ? undefined : expr(boundary, "skeleton");
  function visibility(f: Source, n: El, directiveName: string) {
    const text = expr(n, directiveName);
    if (!text) return;
    const locals = f.localsAt.get(n);
    const value = conditionValue(text, environments.get(slots), locals);
    if (
      value === "true" ||
      value === "false" ||
      !waiting ||
      f !== owner ||
      locals?.length
    )
      return value;
    // In the target state only the entire explicit predicate is falsy.
    // Never distribute that fact over operands, unrelated scopes or props.
    if (text === waiting) return "false";
    if (
      text === "!(" + waiting + ")" ||
      (/^[$A-Z_a-z][$\w]*$/.test(waiting) && text === "!" + waiting)
    )
      return "true";
    return value;
  }
  async function facts(f: Source, path: string, parent?: El) {
    if (parent && f.localsAt.get(parent)?.includes(path.split(".")[0])) return;
    if (!ctx.facts || !path || !/^[$\w]+(?:\??\.[$\w]+)*$/.test(path)) return;
    const result = await ctx.facts(f, path);
    for (const file of result?.dependencies ?? []) deps.add(relative(file));
    return result;
  }
  function report(f: Source, loc: SourceLocation, code: string, msg: string) {
    const message = issue(relative(f.file), loc, code, msg);
    if (
      (code === "OSS002" && c.unknownComponent === "error") ||
      c.diagnostics?.failOn === "warning"
    )
      throw Error(message);
    ctx.warn(message);
  }
  function base(f: Source, loc: SourceLocation, tag: string): Node {
    return {
      kind: "container",
      tag,
      origin: {
        file: relative(f.file),
        start: loc.start.offset,
        end: loc.end.offset,
      },
      scopes: f.scoped ? [relative(f.file)] : [],
      classes: [],
      style: {},
      attrs: {},
      children: [],
      ruleId: "static",
      evidence: "static",
    };
  }

  // Only intersect public geometry. Never lower the children of a hidden arm.
  async function fillsParent(f: Source) {
    const visible = (source: Source) =>
      source.root!.children.filter(
        (n) => n.type !== 3 && !(n.type === 2 && !n.content.trim()),
      );
    const arms = visible(f);
    if (arms.length < 2 || arms.length > remaining || arms.length > 32)
      return false;
    const native = (n: El) =>
      [
        "div",
        "section",
        "article",
        "main",
        "aside",
        "header",
        "footer",
        "nav",
      ].includes(n.tag);
    const unsafe = (n: El) =>
      n.props.some(
        (p) =>
          p.type === 7 &&
          !(
            ["if", "else", "else-if", "on"].includes(p.name) ||
            (p.name === "bind" &&
              p.arg?.type === 4 &&
              p.arg.isStatic &&
              !["class", "style", "hidden", "is"].includes(p.arg.content))
          ),
      ) || attr(n, "hidden") !== undefined;
    const full = (n: El) => {
      const classes = (attr(n, "class") ?? "").split(/\s+/);
      const style = attr(n, "style")?.trim();
      if (
        classes.some(
          (x) =>
            x !== "h-full" &&
            x !== "min-h-0" &&
            /(?:^|:)(?:!?(?:(?:max-|min-)?h-|size-|hidden$|absolute$|fixed$|m[tyb]?-)|\[)/.test(
              x,
            ),
        )
      )
        return false;
      if (style) return /^height\s*:\s*100%\s*;?$/i.test(style);
      return (
        classes.includes("h-full") && !c.excludeClasses?.includes("h-full")
      );
    };
    const imports = [];
    for (const [i, n] of arms.entries()) {
      if (
        n.type !== 1 ||
        !directive(n, !i ? "if" : i === arms.length - 1 ? "else" : "else-if") ||
        unsafe(n)
      )
        return false;
      if (native(n)) {
        if (!full(n)) return false;
        continue;
      }
      const key = pascal(n.tag);
      const origin = f.origins.get(n.tag) ?? f.origins.get(key);
      if (
        !origin ||
        !/^\.{1,2}\//.test(origin.source) ||
        !origin.source.endsWith(".vue") ||
        f.shadowed.has(n) ||
        f.localsAt.get(n)?.some((x) => x === key || x === n.tag) ||
        attr(n, "class") !== undefined ||
        attr(n, "style") !== undefined ||
        stack.size >= c.maxDepth
      )
        return false;
      imports.push(origin);
    }
    if (imports.length === arms.length) return false;
    for (const origin of imports) {
      let source;
      try {
        source = await ctx.resolve(origin.source, f.file, origin.exportName);
      } catch (e) {
        if (e instanceof Error && e.message.startsWith("OSS009 ")) return false;
        throw e;
      }
      if (!source?.root || stack.has(source.file)) return false;
      deps.add(relative(source.file));
      const nodes = visible(source),
        root = nodes[0];
      if (
        nodes.length !== 1 ||
        root.type !== 1 ||
        !native(root) ||
        unsafe(root) ||
        directive(root, "if") ||
        !full(root)
      )
        return false;
    }
    return true;
  }
  function readsData(f: Source, n: El, path: string): boolean {
    const list = f.listChecks.get(path);
    if (list && !f.localsAt.get(n)?.includes(path)) {
      const matches = (el: El): boolean => {
        if (f.localsAt.get(el)?.includes(list)) return false;
        const loop = expr(el, "for");
        if (loop) return loop.split(/\s+(?:of|in)\s+/)[1]?.trim() === list;
        return el.children.some(
          (c) =>
            c.type === 1 &&
            !directive(c, "if") &&
            !directive(c, "else-if") &&
            !directive(c, "else") &&
            matches(c),
        );
      };
      return matches(n);
    }
    if (
      !f.dataPaths.has(path) ||
      f.localsAt.get(n)?.includes(path.split(".")[0])
    )
      return false;
    function reads(value: string) {
      const suffix = value.trim().slice(path.length);
      return (
        value.trim().startsWith(path) &&
        /^\??\.[$\w]+(?:\s*\?\?\s*(?:''|""))?$/.test(suffix)
      );
    }
    function visit(el: El): boolean {
      if (f.localsAt.get(el)?.includes(path.split(".")[0])) return false;
      if (
        el.props.some(
          (p) =>
            p.type === 7 &&
            p.name === "bind" &&
            p.exp &&
            reads(p.exp.loc.source),
        )
      )
        return true;
      return el.children.some((c) =>
        c.type === 5
          ? reads(c.content.loc.source)
          : c.type === 1 &&
            !directive(c, "if") &&
            !directive(c, "else-if") &&
            !directive(c, "else") &&
            visit(c),
      );
    }
    return visit(n);
  }
  // An exhaustive list/empty switch occupies one public region. Keep
  // its cardinality and private controls opaque, including prior guards.
  function collectionSwitch(nodes: RootNode["children"], start: number) {
    let list = false;
    for (let i = start; i < nodes.length && i < start + 32; i++) {
      const n = nodes[i];
      if (n.type === 3) continue;
      if (
        n.type !== 1 ||
        directive(n, "for") ||
        directive(n, "show") ||
        attr(n, "skeleton-ignore") != null
      )
        return false;
      if (directive(n, "else")) return list && n.children.length > 0;
      const test = expr(n, "if") ?? expr(n, "else-if");
      if (!test || (i > start && !directive(n, "else-if"))) return false;
      if (/^[$\w]+(?:\.[$\w]+)?\.length(?:\s*(?:===|!==|>)\s*0)?$/.test(test))
        list = true;
    }
    return false;
  }
  async function children(
    f: Source,
    nodes: RootNode["children"],
    weight: number,
    parent?: El,
  ) {
    const result: Node[] = [];
    let takeAlternative = false;
    let absent: string | undefined;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.type === 3) continue;
      if (remaining < weight) {
        report(
          f,
          n.loc,
          "OSS005",
          "Node budget reached. Reduce repeats or increase maxNodes.",
        );
        break;
      }
      if (n.type === 1) {
        const alternative = !!(directive(n, "else") || directive(n, "else-if"));
        const condition = visibility(f, n, alternative ? "else-if" : "if");
        // Only a direct predecessor requiring !data is disjoint from data.
        const dataAlternative =
          alternative &&
          !!condition &&
          (takeAlternative || absent === condition) &&
          readsData(f, n, condition);
        absent =
          !alternative && condition
            ? /^(?:[$\w]+(?:\.[$\w]+)*\s*&&\s*)?!\s*([$\w]+(?:\.[$\w]+)?)$/.exec(
                condition,
              )?.[1]
            : undefined;
        if (alternative && !takeAlternative && !dataAlternative) continue;
        takeAlternative = condition === "false";
        if (takeAlternative) continue;
        if (
          condition &&
          condition !== "true" &&
          !dataAlternative &&
          !readsData(f, n, condition) &&
          nodes !== f.root?.children &&
          collectionSwitch(nodes, i)
        ) {
          const box = base(f, n.loc, "span");
          box.kind = "shape";
          box.classes = ["ossify-fill", "ossify-collection-state"];
          box.ruleId = "conditional-fallback";
          box.evidence = "fallback";
          result.push(box);
          remaining -= weight;
          report(
            f,
            n.loc,
            "OSS004",
            "Unresolved collection state. Reserved one neutral row.",
          );
          continue;
        }
        if (
          alternative &&
          !dataAlternative &&
          condition &&
          condition !== "true"
        ) {
          skippedCondition++;
          report(
            f,
            n.loc,
            "OSS004",
            "Unknown alternative skipped. Move the condition outside the boundary.",
          );
          continue;
        }
        result.push(...(await element(f, n, weight, false, parent)));
      } else if (n.type === 2 || n.type === 5) {
        let access = "",
          field = "",
          length = 0,
          dynamic = false;
        for (; i < nodes.length; i++) {
          const t = nodes[i];
          if (t.type === 2) length += Array.from(t.content).length;
          else if (t.type === 5) {
            const x = t.content.loc.source.trim();
            const known = literalLength(x);
            if (known !== undefined) {
              length += known;
              continue;
            }
            dynamic = true;
            access = access ? "-" : x;
            if (/^[\w$]+(?:\??\.[\w$]+)*$/.test(x)) field = x.split(".").pop()!;
          } else break;
        }
        i--;
        if (!dynamic && !length) continue;
        const lines = parent
          ? Number(attr(parent, "skeleton-lines")) || undefined
          : undefined;
        const typed =
          dynamic && !lines && !(parent && attr(parent, "skeleton-width"))
            ? (await facts(f, access, parent))?.literalWidth
            : undefined;
        if (typed === 0 && !length) continue;
        const { widths, ruleId } = estimateText(
          field,
          !!parent && /^h[1-6]$/.test(parent.tag),
          lines,
          typed
            ? typed + length + "ch"
            : !dynamic && !lines
              ? length + "ch"
              : undefined,
        );
        const limit = parent && !lines ? lineLimit(parent) : Infinity;
        if (
          !lines &&
          dynamic &&
          !typed &&
          length &&
          widths.length === 1 &&
          widths[0].endsWith("ch")
        )
          widths[0] = parseFloat(widths[0]) + length + "ch";
        if (widths.length > limit) widths.length = limit;
        for (const [j, w] of widths.entries()) {
          if (remaining < weight * (j ? 2 : 1)) {
            report(f, n.loc, "OSS005", "Reduce skeleton-lines.");
            break;
          }
          if (j) {
            result.push(base(f, n.loc, "br"));
            remaining -= weight;
          }
          const line = base(f, n.loc, "span");
          line.kind = "text";
          line.classes = ["ossify-fill", "ossify-line"];
          line.style.width = w;
          // Only a proven length can drive an inert CSS line box. Keep the
          // count bounded and do not serialize the source text or its words.
          if (
            parent &&
            !lines &&
            nodes.length === 1 &&
            widths.length === 1 &&
            limit > 1 &&
            (typed || !dynamic) &&
            !attr(parent, "skeleton-width") &&
            !attr(parent, "skeleton-height") &&
            (Number.isFinite(limit) ||
              /(?:^|;)\s*overflow-wrap\s*:\s*anywhere\s*(?:;|$)/i.test(
                attr(parent, "style") ?? "",
              ))
          ) {
            const count = Number.parseFloat(w);
            if (count >= 2 && count <= 512 && /^\d+ch$/.test(w)) {
              line.classes.push("ossify-token");
              if (Number.isFinite(limit))
                line.style["max-height"] = limit + "lh";
            }
          }
          // Flex and grid turn a lone text run into an anonymous item.
          // Reserve the inherited line box independently of the painted bar.
          if (
            parent &&
            nodes.length === 1 &&
            !lines &&
            widths.length === 1 &&
            !dynamic &&
            !line.classes.includes("ossify-token") &&
            !attr(parent, "skeleton-height")
          )
            line.classes.push("ossify-run");
          // A percentage alone has no intrinsic width in an empty flex item.
          if (
            dynamic &&
            limit === Infinity &&
            widths.length === 1 &&
            w.endsWith("%") &&
            !(
              parent &&
              [
                "skeleton-width",
                "skeleton-height",
                "skeleton-lines",
                "width",
              ].some((key) => attr(parent, key) != null)
            )
          ) {
            line.classes.push("ossify-fluid");
            fluid.add(line);
          }
          line.evidence = lines ? "explicit" : dynamic ? "inferred" : "static";
          line.ruleId = typed ? "type-literal" : ruleId;
          result.push(line);
          remaining -= weight;
        }
      }
    }
    return result;
  }
  // The HTML parser foster-parents stray spans out of a table before
  // hydration. Repair only local replacements, never reparent real content.
  function structuralFallback(
    f: Source,
    parent: El,
    nodes: Node[],
    weight: number,
  ) {
    const tag = parent.tag;
    for (const node of nodes) {
      if (node.kind === "repeat") {
        structuralFallback(
          f,
          parent,
          node.children,
          weight * (node.count ?? 1),
        );
        continue;
      }
      if (
        node.tag !== "span" ||
        node.kind !== "shape" ||
        node.evidence !== "fallback"
      )
        continue;
      if (tag === "ul" || tag === "ol") {
        node.tag = "li";
        node.style.display = "block";
        continue;
      }
      if (tag === "colgroup") {
        node.tag = "col";
        node.style.display = "table-column";
        continue;
      }
      const depth = tag === "table" ? 2 : tag === "tr" ? 0 : 1;
      const wrappers = Math.min(depth, Math.floor(remaining / weight));
      let cell = node;
      if (wrappers) {
        cell = { ...node };
        Object.assign(node, base(f, parent.loc, depth === 2 ? "tbody" : "tr"), {
          evidence: "fallback",
          ruleId: "table-fallback",
        });
        remaining -= wrappers * weight;
        if (wrappers === 2) {
          const row = base(f, parent.loc, "tr");
          row.children = [cell];
          node.children = [row];
        } else node.children = [cell];
      }
      // When the budget ends at the row or section, keep that valid box.
      cell.tag =
        wrappers === depth
          ? tag === "thead"
            ? "th"
            : "td"
          : depth - wrappers === 2
            ? "tbody"
            : "tr";
      cell.style.display =
        cell.tag === "tr"
          ? "table-row"
          : cell.tag === "tbody"
            ? "table-row-group"
            : "table-cell";
    }
  }
  async function element(
    f: Source,
    n: El,
    weight: number,
    expanded = false,
    parent?: El,
  ): Promise<Node[]> {
    const a = (key: string) => attr(n, key);
    const tag = n.tag;
    const warn = (code: string, msg: string) => report(f, n.loc, code, msg);
    if (++visits > c.maxNodes) {
      warn("OSS005", "Component expansion limit reached.");
      const box = base(f, n.loc, "span");
      box.kind = "shape";
      box.classes = ["ossify-fill"];
      box.ruleId = "budget";
      box.evidence = "fallback";
      remaining -= weight;
      return [box];
    }
    if (
      a("skeleton-ignore") != null ||
      ["script", "style", "noscript"].includes(tag)
    )
      return [];
    if (n !== boundary) {
      for (const type of ["if", "show"]) {
        const condition = visibility(f, n, type);
        if (type === "if" && condition && readsData(f, n, condition)) continue;
        if (condition === "false") return [];
        if (condition && condition !== "true") {
          skippedCondition++;
          warn(
            "OSS004",
            "Condition skipped. Move access guards outside the boundary.",
          );
          return [];
        }
      }
    }
    const node = base(f, n.loc, tag);
    // Only unconditional string literals contribute layout. Never evaluate bindings.
    const classes = [a("class") ?? ""];
    for (const prop of n.props) {
      if (
        prop.type !== 7 ||
        prop.name !== "bind" ||
        prop.arg?.loc.source !== "class" ||
        !prop.exp
      )
        continue;
      try {
        const contextual = layout.get(slots)?.(
          prop.exp.loc.source,
          f.localsAt.get(n) ?? [],
        );
        if (contextual) {
          classes.push(contextual);
          continue;
        }
        const value = parseExpression(prop.exp.loc.source);
        for (const part of value.type === "ArrayExpression"
          ? value.elements
          : [value]) {
          if (part?.type === "StringLiteral" && !/url\s*\(/i.test(part.value))
            classes.push(part.value);
        }
      } catch {
        // Unsupported expressions retain the OSS006 diagnostic below.
      }
    }
    node.classes = classes
      .join(" ")
      .split(/\s+/)
      .filter((x) => x && !c.excludeClasses?.includes(x));
    for (const prop of ["width", "height"]) {
      const v = a("skeleton-" + prop) ?? a(prop);
      if (v && size.test(v)) node.style[prop] = v;
      else if (v && /^\d+$/.test(v)) node.style[prop] = v + "px";
    }
    const inline = a("style");
    if (inline && !/["'\\]|\/\*/.test(inline)) {
      for (const declaration of inline.split(";")) {
        const separator = declaration.indexOf(":");
        if (separator < 1) continue;
        const key = declaration.slice(0, separator).trim().toLowerCase();
        if ((key === "width" || key === "height") && a("skeleton-" + key))
          continue;
        const value = declaration.slice(separator + 1).trim();
        if (layoutValue(key, value)) node.style[key] = value;
      }
    }
    if (
      f.styles.some(
        (s) =>
          s.module ||
          (s.lang && s.lang !== "css") ||
          /v-bind\(|url\(/.test(s.content),
      ) ||
      n.props.some(
        (p) =>
          p.type === 7 &&
          p.name === "bind" &&
          ["style", "class"].includes(p.arg?.loc.source ?? ""),
      )
    )
      warn(
        "OSS006",
        "Check dynamic styles and CSS resources. Set explicit dimensions.",
      );
    const block = (reason: string, fallback = false) => {
      remaining -= weight;
      node.kind = "shape";
      node.tag = ["li", "tr", "td", "th", "thead", "tbody", "tfoot"].includes(
        tag,
      )
        ? tag
        : "span";
      node.classes.unshift("ossify-fill");
      node.ruleId = reason;
      node.evidence = fallback
        ? "fallback"
        : a("skeleton-shape")
          ? "explicit"
          : "static";
      return [node];
    };
    const loop = expr(n, "for");
    if (loop && !expanded) {
      let count = Number(a("skeleton-count")) || 0;
      let estimated = false;
      let typedCount = false;
      let adapterCount = false;
      let literalCount = false;
      let mapped = false;
      if (!count) {
        const path = loop
          .split(/\s+(?:of|in)\s+/)
          .slice(1)
          .join(" ")
          .trim();
        const local = f.localsAt.get(n)?.includes(path.split(".")[0]);
        let collection = local ? undefined : f.collections.get(path);
        let range: number | undefined;
        if (!collection && /^[0-9.(]/.test(path)) {
          try {
            const value = parseExpression(path);
            if (
              value.type === "NumericLiteral" &&
              Number.isSafeInteger(value.value) &&
              value.value >= 0
            )
              range = value.value;
          } catch {
            // Unsupported expressions retain the unknown collection policy.
          }
        }
        if (!collection && path.startsWith("[")) {
          try {
            collection = literal(parseExpression(path));
          } catch {
            /* Unknown collection */
          }
        }
        const origin = local ? undefined : f.origins.get(path);
        if (origin && ctx.collection && origin.source.startsWith(".")) {
          const imported = await ctx.collection(
            origin.source,
            f.file,
            origin.exportName,
          );
          if (imported) {
            collection = imported.value;
            deps.add(relative(imported.file));
          }
        }
        const known =
          range ??
          collection?.length ??
          (local ? undefined : counts.get(slots)?.get(path));
        if (known !== undefined) {
          count = known;
          mapped = !!collection?.mapped;
          literalCount = !mapped;
        } else {
          const page =
            query?.pageSize &&
            stack.size === 1 &&
            stack.has(f.file) &&
            [query.prop, "props." + query.prop].includes(path)
              ? query.pageSize
              : undefined;
          const tuple = (await facts(f, path, n))?.tupleLength;
          typedCount = tuple !== undefined;
          adapterCount = !typedCount && page !== undefined;
          estimated = !typedCount && !adapterCount;
          count = tuple ?? page ?? c.repeat.fallback;
        }
      }
      const capacity =
        estimated && c.automaticRepeat && !estimatedDepth
          ? columnCount(parent, n)
          : undefined;
      if (capacity !== undefined) count = capacity;
      // Share a single fallback budget down a chain of unknown lists.
      if (estimated && estimatedDepth && count > 1) {
        count = 1;
        warn(
          "OSS005",
          "Nested estimate limited to one item. Set skeleton-count for known lengths.",
        );
      }
      if (!count) return [];
      const limit = Math.max(1, Math.floor(c.repeat.max / weight));
      if (count > limit) {
        warn("OSS005", "List limited to repeat.max.");
        count = limit;
      }
      if (count > Math.floor(remaining / weight)) {
        warn("OSS005", "Reduce nested repeats.");
        return block("budget", true);
      }
      node.kind = "repeat";
      node.count = count;
      node.evidence = literalCount
        ? "static"
        : adapterCount
          ? "adapter"
          : a("skeleton-count")
            ? "explicit"
            : "inferred";
      node.ruleId = mapped
        ? "repeat-map"
        : literalCount
          ? "repeat-literal"
          : adapterCount
            ? "adapter-page-size"
            : typedCount
              ? "type-tuple"
              : a("skeleton-count")
                ? "repeat-explicit"
                : capacity !== undefined
                  ? "repeat-fill"
                  : c.automaticRepeat
                    ? "repeat-single"
                    : "repeat-estimate";
      if (estimated) estimatedDepth++;
      node.children = await element(f, n, weight * count, true);
      if (estimated) estimatedDepth--;
      if (!node.children.length) return [];
      return [node];
    }
    const rule = hasRules
      ? await componentRule(c, f, n, ctx.resolveModule)
      : undefined;
    const shape = a("skeleton-shape") ?? rule?.shape;
    if (shape === "ignore") return [];
    if (rule?.height && a("skeleton-height") === undefined)
      node.style.height = rule.height;
    if (rule?.width && a("skeleton-width") === undefined)
      node.style.width = rule.width;
    if (shape === "circle") node.style["border-radius"] = "50%";
    if (shape === "text") node.classes.push("ossify-line");
    if (
      shape ||
      replaced.has(tag) ||
      directive(n, "html") ||
      directive(n, "text")
    ) {
      const lostSelector = f.styles.some((s) =>
        new RegExp(
          "(^|[\\s,>+~{])" +
            tag.replace(/[^a-zA-Z0-9-]/g, "") +
            "(?=[\\s:{.#>+~,\\[])",
        ).test(s.content),
      );
      if (lostSelector)
        warn("OSS006", "Replaced tag may lose selector styles. Use a class.");
      const result = block(shape ?? "inert");
      // Percentage placeholders have no intrinsic width when a label
      // shrink-wraps its contents. Only infer the default text field.
      if (
        tag === "input" &&
        parent?.tag === "label" &&
        !shape &&
        !directive(n, "bind") &&
        (a("type") ?? "text").toLowerCase() === "text" &&
        !a("size")
      )
        node.classes.push("ossify-input");
      if (expanded && tag === "button" && !shape)
        node.classes.push("ossify-repeat-control");
      if (lostSelector && node.evidence === "static") {
        node.evidence = "inferred";
        node.ruleId = "replaced-selector";
      }
      if (
        !shape &&
        tag === "button" &&
        n.children.some(
          (child) =>
            child.type === 5 || (child.type === 2 && child.content.trim()),
        )
      ) {
        node.classes.push("ossify-button");
      }
      if (rule && a("skeleton-shape") === undefined) {
        node.evidence = rule.project ? "explicit" : "adapter";
        node.ruleId = rule.project ? "component-rule" : "adapter-component";
      }
      return result;
    }
    if (tag === "slot") {
      const name = outletName(
        f,
        n,
        environments.get(slots),
        outlets.get(slots),
      );
      if (name === undefined || slots.has("*")) {
        warn("OSS004", "Unresolved slot key. Supply a stable name.");
        return block("dynamic-slot", true);
      }
      const binding = slots.get(name);
      if (
        binding?.dynamic ||
        (binding?.scoped &&
          !n.props.some(
            (p) =>
              p.type === 7 &&
              p.name === "bind" &&
              p.arg?.type === 4 &&
              p.arg.isStatic &&
              p.arg.content !== "name",
          ))
      ) {
        warn(
          "OSS004",
          "Unresolved slot. Use a static name and explicit slot bindings.",
        );
        return block("dynamic-slot", true);
      }
      if (!binding) return children(f, n.children, weight);
      const previous = slots;
      slots = binding.outer;
      // Nested instances supplied by the caller are not recursive imports.
      const entered = stack.delete(f.file);
      try {
        const skippedBefore = skippedCondition;
        const roots = await children(binding.provider, binding.nodes, weight);
        if (
          !roots.length &&
          directive(n, "bind") &&
          skippedCondition > skippedBefore &&
          remaining >= weight
        )
          return block("conditional-fallback", true);
        function slotted(root: Node) {
          if (root.kind === "repeat") root.children.forEach(slotted);
          else (root.slotScopes ??= []).push(relative(f.file));
        }
        if (f.scoped) roots.forEach(slotted);
        const capture = supplied.get(previous);

        if (capture && !Object.hasOwn(capture, name))
          capture[name] = project(roots, "references");
        return roots;
      } finally {
        slots = previous;
        if (entered) stack.add(f.file);
      }
    }
    if (tag === "template") return children(f, n.children, weight);
    if (!tags.has(tag)) {
      const key = tag === "component" ? staticTarget(n) : tag;
      const origin =
        f.shadowed.has(n) ||
        f.localsAt.get(n)?.some((name) => name === key || name === pascal(key))
          ? undefined
          : (f.origins.get(key) ?? f.origins.get(pascal(key)));
      if (
        !f.shadowed.has(n) &&
        (!origin || origin.source === "vue") &&
        ["Transition", "TransitionGroup"].includes(
          origin?.exportName ?? pascal(tag),
        ) &&
        !a("tag") &&
        !directive(n, "bind")
      ) {
        return children(f, n.children, weight);
      }
      const field = /^([$\w]+)\.Field$/.exec(key);
      if (
        field &&
        !f.localsAt.get(n)?.includes(field[1]) &&
        f.isForm(field[1]) &&
        (await ctx.supportsPackage?.("@tanstack/vue-form", f.file))
      ) {
        const content = bindings(f, n, slots);
        const binding = content.get("default");
        const slot = directive(n, "slot");
        if (
          binding &&
          !binding.dynamic &&
          content.size === 1 &&
          slot?.type === 7 &&
          !slot.arg
        )
          return children(f, binding.nodes, weight, n);
      }
      if (
        origin?.source === "vue-final-modal" &&
        origin.exportName === "VueFinalModal" &&
        (await ctx.supportsPackage?.("vue-final-modal", f.file))
      ) {
        const open = modalState(f, n, f !== owner);
        if (open === false) return [];
        if (open !== true) {
          warn(
            "OSS004",
            "Modal visibility is unknown. Keep the open condition outside the loading boundary.",
          );
          return block("conditional-fallback", true);
        }
        // Render the inert content in document flow. No backdrop, portal,
        // dialog semantics, listeners or slot function calls.
        const content = bindings(f, n, slots).get("default");
        if (
          !content ||
          content.dynamic ||
          content.nodes.some(
            (c) => c.type === 1 && c.tag === "template" && directive(c, "slot"),
          )
        )
          return block("unknown", true);
        node.tag = "div";
        node.classes = ["ossify-modal-panel"];
        node.style = { "margin-inline": "auto" };
        const instance = instances.get(slots);
        const resolveClass = instance && f.layoutFacts(instance);
        if (resolveClass) layout.set(slots, resolveClass);
        const contentClass = n.props.find(
          (p) =>
            p.type === 7 &&
            p.name === "bind" &&
            p.arg?.loc.source === "content-class",
        );
        const resolved =
          contentClass?.type === 7 && contentClass.exp
            ? resolveClass?.(
                contentClass.exp.loc.source,
                f.localsAt.get(n) ?? [],
              )
            : a("content-class");
        if (resolved)
          node.classes.push(
            ...resolved
              .split(/\s+/)
              .filter((x) => x && !c.excludeClasses?.includes(x)),
          );
        node.ruleId = "modal-panel";
        node.evidence = "adapter";
        remaining -= weight;
        node.children = await children(f, content.nodes, weight, n);
        return [node];
      }
      let child: Source | undefined;
      if (origin) {
        try {
          child = await ctx.resolve(origin.source, f.file, origin.exportName);
        } catch (error) {
          // Only syntax errors in dependent SFCs are eligible for OSS002.
          // Configuration, invalid hints and resolver failures must surface.
          if (!(error instanceof Error && error.message.startsWith("OSS009 ")))
            throw error;
          warn(
            "OSS002",
            "Cannot parse " +
              tag +
              ". Fix the imported component or set a component rule.",
          );
          return block("unknown", true);
        }
      }
      if (!child?.root) {
        warn(
          "OSS002",
          "Unknown " + tag + ". Configure a component rule or height.",
        );
        return block("unknown", true);
      }
      deps.add(relative(child.file));
      if (stack.has(child.file) || stack.size >= c.maxDepth) {
        warn("OSS005", "Recursive or deep component. Set a component rule.");
        return block("depth", true);
      }
      stack.add(child.file);
      const outer = slots;
      slots = bindings(f, n, outer);
      instances.set(slots, n);
      if (f !== owner && slots.size && directive(n, "model")) {
        const keys = initialOutlet(f, n, child);
        if (keys?.size) outlets.set(slots, keys);
      }
      const lengths = nestedCounts(f, n, child);
      if (lengths?.size) counts.set(slots, lengths);
      const props = forward(
        n,
        f,
        child,
        environments.get(outer) ??
          (f === owner ? (ownerFacts ??= derive(owner)) : undefined),
        n === boundary ? waiting : undefined,
      );
      const env = derive(child, props);
      for (const [name, binding] of slots)
        if (!binding.dynamic) env.set("$slots." + name, presentSlot);
      if (env.size) environments.set(slots, env);
      const contents: Record<string, SkeletonNode[]> = Object.create(null);
      if (slots.size) supplied.set(slots, contents);
      const roots = await children(child, child.root.children, weight);
      if (
        n === boundary &&
        !roots.length &&
        skippedCondition &&
        (await fillsParent(child))
      ) {
        const shell = base(f, n.loc, "span");
        shell.classes.push("ossify-envelope");
        roots.push(shell);
      }
      if (roots.length)
        references.set(roots[0], {
          node,
          ref: relative(child.file),
          size: roots.length,
          slots: contents,
        });
      slots = outer;
      stack.delete(child.file);
      if (roots.length === 1 && roots[0].kind !== "repeat") {
        roots[0].classes.push(...node.classes);
        roots[0].scopes.push(...node.scopes);
        Object.assign(roots[0].style, node.style);
      } else if (node.classes.length)
        warn("OSS006", "Multiple roots. Add classes inside the component.");
      return roots;
    }
    if (
      tag === "form" ||
      tag === "label" ||
      tag === "fieldset" ||
      tag === "legend"
    )
      node.tag = "div";
    if (
      (tag === "col" || tag === "colgroup") &&
      /^[1-9]\d{0,3}$/.test(a("span") ?? "")
    )
      node.attrs.span = a("span")!;
    if (/^(rtl|ltr|auto)$/.test(a("dir") ?? "")) node.attrs.dir = a("dir")!;
    for (const k of ["colspan", "rowspan"])
      if (["th", "td"].includes(tag) && /^\d+$/.test(a(k) ?? ""))
        node.attrs[k] = a(k)!;
    // Spend the last available node on a visible replacement, not an
    // empty container whose children cannot fit. A repeat carries its weight.
    if (
      remaining < 2 * weight &&
      n.children.some((child) => child.type !== 3)
    ) {
      warn("OSS005", "Insufficient space for descendants. Increase maxNodes.");
      return block("budget", true);
    }
    remaining -= weight;
    node.children = await children(f, n.children, weight, n);
    if (
      [
        "tr",
        "thead",
        "tbody",
        "tfoot",
        "table",
        "colgroup",
        "ul",
        "ol",
      ].includes(tag)
    )
      structuralFallback(f, n, node.children, weight);
    // A non-shrinking panel can starve the flexible column on narrow cards.
    const columns = node.children;
    if (
      node.classes.includes("flex") &&
      !node.classes.includes("flex-col") &&
      columns.length === 2 &&
      columns.every((child) => child.classes.includes("flex-col")) &&
      columns.some((child) => child.classes.includes("flex-1")) &&
      columns.some((child) => child.classes.includes("shrink-0"))
    ) {
      node.classes.push("ossify-split");
    }
    return [node];
  }
  const roots = await element(owner, boundary, 1);
  // A guard may remove every visible descendant. Keep the guard opaque:
  // reuse only the public outer box, never information from a skipped branch.
  function hasDetail(node: Node): boolean {
    return (
      node.kind === "shape" ||
      node.kind === "text" ||
      node.children.some(hasDetail)
    );
  }
  if (skippedCondition && !roots.some(hasDetail)) {
    if (!roots.length) roots.push(base(owner, boundary.loc, "span"));
    const box = roots[0];
    if (box.kind === "container") {
      box.classes.unshift("ossify-fill", "ossify-conditional");
      box.ruleId = "conditional-fallback";
      box.evidence = "fallback";
    }
  }
  // Only adapt simple text fragments. Keep mixed layouts, explicit sizing,
  // repetitions and typed estimates on their normal rendering path.
  function textLeaf(node: Node): Node | undefined {
    if (fluid.has(node)) return node;
    if (
      node.kind !== "container" ||
      node.children.length !== 1 ||
      !["div", "span", "p", "strong", "small", "em", "b", "i"].includes(
        node.tag,
      ) ||
      Object.keys(node.style).length
    )
      return;
    return textLeaf(node.children[0]);
  }
  if (roots.length > 1 && remaining >= 3 * roots.length + 1) {
    const lines = roots.map(textLeaf);
    if (lines.every((line): line is Node => !!line)) {
      for (const [index, line] of lines.entries()) {
        const bar = (width: string, extra: string[] = []): Node => ({
          ...line,
          classes: ["ossify-fill", "ossify-line", ...extra],
          style: { width },
          children: [],
        });
        const bars = [bar("100%")];
        if (index === lines.length - 1)
          bars.push(bar("85%", ["ossify-middle"]));
        bars.push(bar(index === 0 ? "70%" : "55%", ["ossify-wrap"]));
        const flow: Node = {
          ...line,
          kind: "container",
          classes:
            index === 0 ? ["ossify-flow", "ossify-heading"] : ["ossify-flow"],
          style: {},
          children: bars,
        };
        line.kind = "container";
        line.classes = ["ossify-measure"];
        line.ruleId = "responsive-text";
        line.style = {};
        line.children = [flow];
      }
    }
  }
  return {
    id: ctx.id,
    schemaVersion: 1,
    roots,
    dependencies: [...deps].sort(),
  };
}
export const runtime = "export const scope=(id,s='')=>id?{[id+s]:''}:{}";
export function generate(
  plan: SkeletonPlan,
  dev = false,
  intern?: (code: string) => string,
  binding?: string,
  bindings?: ReadonlyMap<string, string>,
) {
  const ids = new Map<string, string>();
  // Scope attributes are identical for all nodes belonging to one SFC.
  // Compute them once per render, including the distinct slotted variant.
  const scopesByCall = new Map<string, string>();
  function scopeSpread(file: string, slot = false) {
    if (!ids.has(file)) ids.set(file, "S" + ids.size);
    const call = "scope(" + ids.get(file) + (slot ? ",'-s'" : "") + ")";
    if (!scopesByCall.has(call))
      scopesByCall.set(call, "a" + scopesByCall.size);
    return "..." + scopesByCall.get(call);
  }
  const q = JSON.stringify;
  function render(n: Node, root: boolean): string {
    if (n.kind === "repeat")
      return (
        "Array.from({length:" +
        n.count +
        "},(_,i)=>h(Fragment,{key:i},[" +
        n.children.map((x) => render(x, root)).join(",") +
        "]))"
      );
    const scopes = [...new Set(n.scopes)].map((file) => scopeSpread(file));
    for (const file of new Set(n.slotScopes))
      scopes.push(scopeSpread(file, true));
    const props = {
      ...n.attrs,
      class: n.classes.join(" "),
      style:
        n.classes.includes("ossify-token") && /^\d{1,3}ch$/.test(n.style.width)
          ? {
              ...n.style,
              "--ossify-units": q(
                "0".repeat(Math.min(512, parseInt(n.style.width, 10))),
              ),
            }
          : n.style,
      ...(root ? { "aria-hidden": "true", "data-ossify": "" } : {}),
    };
    const serialized = q(props);
    const attrs = scopes.length
      ? serialized.slice(0, -1) + "," + scopes.join(",") + "}"
      : serialized;
    const children = n.children.length
      ? ",[" + n.children.map((x) => render(x, false)).join(",") + "]"
      : "";
    return "h(" + q(n.tag) + "," + attrs + children + ")";
  }
  const roots = plan.roots.map((n) => render(n, true)).join(",");
  const setup = [...scopesByCall]
    .map(([call, id]) => "const " + id + "=" + call + ";")
    .join("");
  const body = "{" + setup + "return [" + roots + "]}";
  // Compile equivalent render trees once. Scope owners remain live imports
  // evaluated at draw time, including in cyclic component graphs.
  if (intern) {
    const params = [...ids.values()].join(",");
    const prefix = binding ?? "";
    const draw = prefix + "Draw";
    const scopes = [...ids]
      .map(([file, id]) => (bindings?.get(file) ?? prefix + id) + ".__scopeId")
      .join(",");
    const template = intern(
      [
        "import {h,Fragment} from 'vue'",
        "import {scope} from 'virtual:ossify-runtime'",
        "import 'virtual:ossify.css'",
        "export default (" + params + ")=>" + body,
      ].join("\n"),
    );
    const declaration = binding ? "const " + binding + "=" : "export default ";
    return [
      "import " + draw + " from " + q(template) + ";",
      ...[...ids]
        .filter(([file]) => !bindings?.has(file))
        .map(
          ([file, id]) =>
            "import " +
            prefix +
            id +
            " from " +
            q("virtual:ossify-source/" + file).replaceAll("<", "\\u003c") +
            ";",
        ),
      declaration +
        "{inheritAttrs:false,render:()=>" +
        draw +
        "(" +
        scopes +
        ")};",
    ].join("\n");
  }
  return [
    "import {h,Fragment} from 'vue'",
    "import 'virtual:ossify.css'",
    ...[...ids].map(
      ([file, id]) =>
        "import " + id + " from " + q("virtual:ossify-source/" + file),
    ),
    "const scope=(c,s='')=>c.__scopeId?{[c.__scopeId+s]:''}:{}",
    "const draw=()=>" + body,
    dev
      ? `
 import {shallowRef} from 'vue'
 const current=shallowRef(draw)
 export {draw}
 if(import.meta.hot){
 const ref=import.meta.hot.data.current??=current
 import.meta.hot.accept(next=>{if(next)ref.value=next.draw})
 }
 export default {inheritAttrs:false,render(){return (import.meta.hot?.data.current??current).value()}}`
      : "export default {inheritAttrs:false,render:draw}",
  ].join("\n");
}
