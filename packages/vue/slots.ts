import type { RootNode } from "@vue/compiler-dom";
import { attr, directive, type El, type Source } from "./source.js";

export type Slots = Map<
  string,
  {
    provider: Source;
    nodes: RootNode["children"];
    outer: Slots;
    dynamic: boolean;
    scoped?: boolean;
  }
>;

// Capture lexical ownership, including the slot environment of a forwarding template.
export function bindings(provider: Source, component: El, outer: Slots): Slots {
  const slots: Slots = new Map();
  const rest: RootNode["children"] = [];
  function capture(n: El) {
    const d = directive(n, "slot");
    if (d?.type !== 7) return false;
    const name = !d.arg
      ? "default"
      : d.arg.type === 4 && d.arg.isStatic
        ? d.arg.content
        : "*";
    if (
      !n.children.some(
        (c) => c.type !== 3 && (c.type !== 2 || !!c.content.trim()),
      ) &&
      name !== "*" &&
      !d.exp
    )
      return true;
    slots.set(name, {
      provider,
      nodes: n.children,
      outer,
      scoped: !!d.exp,
      dynamic: !!(
        name === "*" ||
        directive(n, "if") ||
        directive(n, "for") ||
        directive(n, "else") ||
        directive(n, "else-if")
      ),
    });
    return true;
  }
  if (!capture(component)) {
    for (const n of component.children) {
      if (n.type === 3 || (n.type === 2 && !n.content.trim())) continue;
      if (n.type === 1 && n.tag === "template" && capture(n)) continue;
      rest.push(n);
    }
    if (rest.length)
      slots.set("default", { provider, nodes: rest, outer, dynamic: false });
  }
  return slots;
}

// A named model on an unmounted provider is reset on each mount.
// Keep this hint separate from visibility facts: it can never open a guard.
export function initialOutlet(provider: Source, instance: El, child: Source) {
  const key = provider.initialModels.get(instance);
  if (key === undefined) return;
  const model = directive(instance, "model");
  if (
    model?.type !== 7 ||
    model.modifiers.length ||
    (model.arg && (model.arg.type !== 4 || !model.arg.isStatic))
  )
    return;
  const camel = (s: string) =>
    s.replace(/-([a-z])/g, (_, x: string) => x.toUpperCase());
  const prop = camel(model.arg?.loc.source ?? "modelValue");
  for (const p of instance.props) {
    if (p === model) continue;
    if (p.type === 6) {
      if (camel(p.name) === prop) return;
      continue;
    }
    if (p.name === "model") return;
    if (
      p.name === "bind" &&
      (p.arg?.type !== 4 || !p.arg.isStatic || camel(p.arg.content) === prop)
    )
      return;
  }
  const keys = new Map<string, string>();
  for (const path of child.propKeys.get(prop) ?? []) keys.set(path, key);
  const local = child.modelBinding(prop);
  if (local) keys.set(local, key);
  return keys;
}
export function outletName(
  source: Source,
  node: El,
  facts?: ReadonlyMap<string, unknown>,
  initial?: Map<string, string>,
) {
  let name = attr(node, "name");
  const locals = source.localsAt.get(node);
  for (const p of node.props) {
    if (p.type !== 7 || p.name !== "bind") continue;
    if (p.arg?.type !== 4 || !p.arg.isStatic) return;
    if (p.arg.content !== "name") continue;
    if (name !== undefined || p.modifiers.length || p.exp?.type !== 4) return;
    let key = p.exp.content.trim();
    const literal = /^(['"])([\w-]+)\1$/.exec(key);
    if (literal) {
      name = literal[2];
      continue;
    }
    const cast = /^String\(\s*([$\w]+(?:\.[$\w]+)?)\s*\)$/.exec(key);
    if (cast) {
      if (locals?.includes("String") || source.shadowsBuiltin("String")) return;
      key = cast[1];
    }
    if (
      !/^[$\w]+(?:\.[$\w]+)?$/.test(key) ||
      locals?.includes(key.split(".")[0])
    )
      return;
    const value = initial?.get(key) ?? facts?.get(key);
    if (typeof value !== "string" && typeof value !== "number") return;
    name = String(value);
    if (!/^[\w-]+$/.test(name)) return;
  }
  return name ?? "default";
}
