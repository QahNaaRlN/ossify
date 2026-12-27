import { parseExpression } from "@babel/parser";
import type { OssifyAdapter, ComponentRule } from "./adapters.js";
export type Options = {
  mode?: "explicit" | "smart";
  adapters?: OssifyAdapter[];
  typeAnalysis?: "off" | "on-demand";
  sourceRoot?: string;
  include?: string[];
  exclude?: string[];
  excludeClasses?: string[];
  repeat?: { fallback?: number; max?: number };
  maxDepth?: number;
  maxNodes?: number;
  motion?: "pulse" | "shimmer" | "none";
  unknownComponent?: "block" | "error";
  diagnostics?: { failOn?: "error" | "warning" };
  components?: Record<string, ComponentRule>;
};
export const size = /^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|rem|ch|%))$/;
export function configure(opts: Options) {
  const invalid = () => {
    throw Error(
      "OSS008 Invalid Ossify configuration. Check explicit mode, dimensions and limits.",
    );
  };
  const record = (v: unknown) =>
    typeof v === "object" &&
    v !== null &&
    !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype ||
      Object.getPrototypeOf(v) === null);
  if (
    !record(opts) ||
    [opts.repeat, opts.components, opts.diagnostics].some(
      (v) => v !== undefined && !record(v),
    ) ||
    (Object.hasOwn(opts, "components") && opts.components === undefined) ||
    opts.adapters === null ||
    opts.typeAnalysis === null ||
    opts.diagnostics?.failOn === null
  )
    invalid();
  const config = {
    mode: "explicit",
    motion: "pulse",
    maxDepth: 12,
    maxNodes: 1500,
    unknownComponent: "block",
    components: {},
    ...opts,
    repeat: { max: 24, fallback: 1, ...opts.repeat },
    automaticRepeat: opts.repeat?.fallback === undefined,
  };
  if (
    Object.keys(opts).some(
      (k) =>
        ![
          "mode",
          "adapters",
          "typeAnalysis",
          "sourceRoot",
          "include",
          "exclude",
          "excludeClasses",
          "motion",
          "maxDepth",
          "maxNodes",
          "unknownComponent",
          "components",
          "repeat",
          "diagnostics",
        ].includes(k),
    ) ||
    (opts.sourceRoot !== undefined &&
      (typeof opts.sourceRoot !== "string" ||
        !opts.sourceRoot.trim() ||
        opts.sourceRoot.includes("\0"))) ||
    !["explicit", "smart"].includes(config.mode) ||
    !["off", "on-demand"].includes(opts.typeAnalysis ?? "off") ||
    !["pulse", "shimmer", "none"].includes(config.motion) ||
    !["error", "block"].includes(config.unknownComponent) ||
    !["error", "warning"].includes(opts.diagnostics?.failOn ?? "error")
  )
    invalid();
  if (
    [
      config.maxDepth,
      config.maxNodes,
      config.repeat.max,
      config.repeat.fallback,
    ].some((n) => !Number.isSafeInteger(n) || n < 1) ||
    config.repeat.fallback > config.repeat.max
  )
    invalid();
  for (const list of [opts.include, opts.exclude, opts.excludeClasses])
    if (
      list !== undefined &&
      (!Array.isArray(list) || list.some((x) => typeof x !== "string"))
    )
      invalid();
  if (
    Object.keys(opts.repeat ?? {}).some(
      (k) => !["fallback", "max"].includes(k),
    ) ||
    Object.keys(opts.diagnostics ?? {}).some((k) => k !== "failOn")
  )
    invalid();
  if (
    !Array.isArray(opts.adapters ?? []) ||
    (opts.adapters ?? []).some(
      (a) =>
        !a ||
        typeof a.name !== "string" ||
        !a.name ||
        typeof a.version !== "string" ||
        !a.version ||
        (!a.matchQuery && !a.matchComponent) ||
        [a.matchQuery, a.matchComponent].some(
          (fn) => fn !== undefined && typeof fn !== "function",
        ),
    )
  )
    invalid();
  for (const r of Object.values(config.components))
    if (
      !record(r) ||
      Object.keys(r).some(
        (key) => !["shape", "width", "height", "sizeFromProp"].includes(key),
      ) ||
      (r.sizeFromProp !== undefined &&
        (typeof r.sizeFromProp !== "string" || !r.sizeFromProp)) ||
      !["text", "rect", "circle", "ignore"].includes(r.shape) ||
      [r.width, r.height].some(
        (x) => x !== undefined && (typeof x !== "string" || !size.test(x)),
      )
    )
      invalid();
  return {
    ...config,
    components: opts.components ?? {},
    adapters: opts.adapters ?? [],
  };
}
export type Config = ReturnType<typeof configure>;
import type { Expression as Expr } from "@babel/types";
function safe(e: Expr): boolean {
  switch (e.type) {
    case "Identifier":
    case "BooleanLiteral":
    case "StringLiteral":
    case "NullLiteral":
    case "NumericLiteral":
      return true;
    case "UnaryExpression":
      return e.operator === "!" && safe(e.argument);
    case "MemberExpression":
    case "OptionalMemberExpression":
      return (
        e.object.type !== "Super" &&
        safe(e.object) &&
        e.property.type !== "PrivateName" &&
        safe(e.property)
      );
    case "BinaryExpression":
    case "LogicalExpression":
      return (
        [
          "===",
          "!==",
          "==",
          "!=",
          "<",
          ">",
          "<=",
          ">=",
          "&&",
          "||",
          "??",
        ].includes(e.operator) &&
        e.left.type !== "PrivateName" &&
        safe(e.left) &&
        safe(e.right)
      );
    default:
      return false;
  }
}
const checkedConditions = new Set<string>();
export function safeWait(s: string) {
  if (checkedConditions.has(s)) return true;
  try {
    if (!safe(parseExpression(s))) return false;
    if (s.length <= 256) {
      if (checkedConditions.size >= 256) checkedConditions.clear();
      checkedConditions.add(s);
    }
    return true;
  } catch {
    return false;
  }
}
const textSizes: Record<string, string> = {
  name: "16ch",
  fullname: "16ch",
  email: "24ch",
  price: "8ch",
  amount: "8ch",
  createdat: "16ch",
  updatedat: "16ch",
  title: "70%",
};
export function estimate(
  field: string,
  heading: boolean,
  lines?: number,
  width?: string,
) {
  return estimateText(field, heading, lines, width).widths;
}
export function estimateText(
  field: string,
  heading: boolean,
  lines?: number,
  width?: string,
) {
  const name = field.replaceAll("_", "").toLowerCase();
  const n = lines ?? (!width && ["bio", "description"].includes(name) ? 3 : 1);
  const known = Object.hasOwn(textSizes, name);
  const ruleId = lines
    ? "explicit-lines"
    : width
      ? "length"
      : n > 1
        ? "multiline-field"
        : known
          ? "field-width"
          : heading
            ? "default-heading"
            : "default-text";
  const widths = Array.from({ length: n }, (_, i) =>
    n > 1
      ? i === n - 1
        ? "65%"
        : "100%"
      : (width ?? (known ? textSizes[name] : heading ? "70%" : "60%")),
  );
  return { widths, ruleId };
}
export type Node = {
  origin: { file: string; start: number; end: number };
  ruleId: string;
  evidence: "adapter" | "explicit" | "static" | "inferred" | "fallback";
  tag: string;
  classes: string[];
  scopes: string[];
  slotScopes?: string[];
  style: Record<string, string>;
  attrs: Record<string, string>;
  kind: "container" | "shape" | "text" | "repeat";
  children: Node[];
  count?: number;
};
export type SkeletonPlan = {
  schemaVersion: 1;
  id: string;
  roots: Node[];
  dependencies: string[];
};
export const css = (motion: string) => `
.ossify-projection{display:contents}
.ossify-projection :where(*){min-inline-size:0;max-inline-size:100%}
@layer base { :where([data-ossify]){max-inline-size:100%;min-inline-size:0}
:where([data-ossify] .ossify-fill,.ossify-split > .shrink-0,.ossify-split .flex > *){min-inline-size:0;max-inline-size:100%}
:where(.ossify-fill){display:inline-block;vertical-align:middle;box-sizing:border-box;max-width:100%;width:100%;height:1em;border-radius:var(--ossify-radius,5px)}
:where(.ossify-conditional){display:block;height:auto;min-height:1em}
:where(.ossify-conditional):empty::before{content:"";display:block;height:1em;flex:none}
:where(.ossify-envelope:only-child){height:100%;min-height:0;overflow:hidden}
:where(.ossify-envelope:only-child):empty::before{max-height:100%}
:where(.ossify-region:only-child){height:100%;min-height:0}
:where(.ossify-stack-body){flex:1 1 auto;min-height:0;height:calc(1lh + 1em)}
:where(.ossify-bands,.ossify-stack-body){position:relative}
:where([data-ossify] :has(> .ossify-line)){max-inline-size:100%}
:where(.ossify-input){width:20ch;height:calc(1lh + 6px)}
:where(.ossify-button){height:auto;width:auto}
:where(.ossify-button)::before{content:"";display:block;width:7ch;max-width:100%;height:1lh}
}
.ossify-fill{pointer-events:none;background-color:var(--ossify-base,#dce2eb)}
@supports (mask-size:100% round(down,100%,1em)){
.ossify-fill:is(.ossify-bands,.ossify-stack-body){background-color:revert-layer;background-image:none;animation:none}
:where(.ossify-bands,.ossify-stack-body)::after{
content:"";position:absolute;inset:0;box-sizing:border-box;padding:inherit;
background-color:var(--ossify-base,#dce2eb);
mask-image:repeating-linear-gradient(transparent 0 .1em,#000 .1em .9em,transparent .9em 4em),repeating-linear-gradient(transparent 0 1.6em,#000 1.6em 2.4em,transparent 2.4em 4em);
mask-origin:content-box;mask-clip:content-box;mask-repeat:no-repeat;
mask-size:90% round(down,100% + 3em,4em),62% round(down,100% + 1.5em,4em)
}
}
.flex.w-fit:has(> .ossify-fill.shrink-0 + .ossify-fill.shrink-0){inline-size:max-content;max-inline-size:100%}
.flex.w-fit > .ossify-fill.shrink-0,.ossify-fill.ossify-repeat-control{flex-shrink:1}
.ossify-split{flex-wrap:wrap}
.ossify-split > .flex-1{flex-basis:min(100%,16em)}
.ossify-split > .shrink-0 .flex-col.shrink-0{flex-shrink:1}
.ossify-line{height:.84em}
@supports (height:1lh){
.ossify-line.ossify-run{height:1lh;vertical-align:top;clip-path:inset(max(0px,.5lh - .42em) 0 round var(--ossify-radius,5px))}
}
@supports (height:1lh) and (mask-image:linear-gradient(black,black)){
.ossify-line.ossify-token{display:block;height:auto;overflow:hidden;user-select:none;mask-image:repeating-linear-gradient(transparent 0 .1lh,black .1lh .9lh,transparent .9lh 1lh)}
.ossify-line.ossify-token::before{content:var(--ossify-units,"");visibility:hidden;white-space:normal;overflow-wrap:anywhere;word-break:break-all}
}
.ossify-fluid,.ossify-measure{display:inline-grid;grid-template-columns:minmax(0,10.5em);max-width:100%;min-width:0}
.ossify-fluid{min-inline-size:min(100%,4em)}
.ossify-measure{vertical-align:top}
.ossify-flow{container:ossify-text / inline-size;min-width:0;display:grid;grid-auto-rows:1lh;align-items:center}
.ossify-heading{row-gap:.25em}
.ossify-middle,.ossify-wrap{display:none}
@container ossify-text (width < 10em){.ossify-wrap{display:inline-block}}
@container ossify-text (width < 7em){.ossify-middle{display:inline-block}}
.ossify-reserve{container:ossify-region / inline-size;contain-intrinsic-inline-size:36em;min-inline-size:0;flex-grow:1}
:where(.ossify-reserve)>:last-child{--ossify-rows:3;--ossify-gaps:1;min-block-size:calc(var(--ossify-rows)*var(--ossify-row-size,1.25em) + var(--ossify-gaps)*var(--ossify-row-gap,.25em))}
@container ossify-region (width < 16em){:where(.ossify-reserve)>:last-child{--ossify-rows:5}}
@container ossify-region (width < 12em){:where(.ossify-reserve)>:last-child{--ossify-rows:7;--ossify-gaps:2}}
@container ossify-region (width < 8em){:where(.ossify-reserve)>:last-child{--ossify-rows:9}}
@media (prefers-reduced-motion:no-preference){
${motion === "none" ? "" : motion === "pulse" ? ".ossify-fill,:where(.ossify-bands,.ossify-stack-body)::after{animation:ossify-pulse var(--ossify-duration,1.6s) ease-in-out infinite}@keyframes ossify-pulse{50%{opacity:.52}}" : ".ossify-fill,:where(.ossify-bands,.ossify-stack-body)::after{background-image:linear-gradient(100deg,transparent 30%,var(--ossify-highlight,#ffffff88),transparent 70%);background-size:200% 100%;animation:ossify-shimmer var(--ossify-duration,1.6s) linear infinite}@keyframes ossify-shimmer{from{background-position:200% 0}to{background-position:0 0}}"}
}`;
