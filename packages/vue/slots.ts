import type { RootNode } from "@vue/compiler-dom";
import { directive, type El, type Source } from "./source.js";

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
