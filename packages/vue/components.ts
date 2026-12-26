import { parseExpression } from "@babel/parser";
import type { ComponentRule, Scalar } from "../core/adapters.js";
import { size, type Config } from "../core/index.js";
import { bindings } from "./slots.js";
import { pascal, type El, type Source } from "./source.js";

function staticProps(n: El) {
  const props: Record<string, Scalar> = Object.create(null);
  for (const p of n.props) {
    if (p.type === 6) {
      props[p.name] = p.value?.content ?? true;
      continue;
    }
    if (p.name !== "bind" || p.arg?.type !== 4 || !p.arg.isStatic || !p.exp)
      continue;
    try {
      const v = parseExpression(p.exp.loc.source);
      if (
        v.type === "NumericLiteral" ||
        v.type === "StringLiteral" ||
        v.type === "BooleanLiteral"
      )
        props[p.arg.content] = v.value;
      if (v.type === "NullLiteral") props[p.arg.content] = null;
    } catch {
      /* Dynamic bindings are never evaluated. */
    }
  }
  return Object.freeze(props);
}
export async function componentRule(
  c: Config,
  f: Source,
  n: El,
  resolve?: (spec: string, file: string) => Promise<string | undefined>,
) {
  const name = pascal(n.tag);
  let rule: ComponentRule | undefined = Object.hasOwn(c.components, name)
    ? c.components[name]
    : undefined;
  const origin = f.origins.get(n.tag) ?? f.origins.get(name);
  if (
    !rule &&
    (!origin ||
      !resolve ||
      f.shadowed.has(n) ||
      !c.adapters.some((a) => a.matchComponent))
  )
    return;
  const props = staticProps(n);
  const project = !!rule;
  if (!rule && origin && resolve) {
    const module = await resolve(origin.source, f.file);
    if (!module) return;
    const slots = Object.freeze([...bindings(f, n, new Map()).keys()]);
    for (const a of c.adapters) {
      rule = a.matchComponent?.(
        Object.freeze({ module, exportName: origin.exportName, props, slots }),
      );
      if (rule) break;
    }
  }
  if (!rule) return;
  if (
    !["rect", "text", "circle", "ignore"].includes(rule.shape) ||
    [rule.width, rule.height].some(
      (x) => x !== undefined && (typeof x !== "string" || !size.test(x)),
    )
  )
    throw Error("OSS008 Invalid component adapter shape or dimension.");
  const raw = rule.sizeFromProp ? props[rule.sizeFromProp] : undefined;
  const length =
    typeof raw === "number" || (typeof raw === "string" && /^\d+$/.test(raw))
      ? raw + "px"
      : raw;
  const square =
    typeof length === "string" && size.test(length) ? length : undefined;
  return {
    shape: rule.shape,
    width: rule.width ?? square,
    height: rule.height ?? square,
    project,
  };
}
