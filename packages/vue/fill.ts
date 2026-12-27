import type { Node } from "../core/index.js";

// The skeleton pass owns details. Only assign space to public neutral
// placeholders. Keep the original root, attributes and node budget.
export function fillRegion(roots: Node[], allocated: boolean) {
  if (roots.length !== 1) return;
  const box = roots[0];
  if (box.kind !== "container") return;
  const full = box.classes.includes("h-full") || box.style.height === "100%";
  const constrained =
    box.style.height ||
    box.style["block-size"] ||
    box.classes.some((c) => /^(?:h-|size-|aspect-)/.test(c));
  if (box.ruleId === "conditional-fallback" && !box.children.length) {
    if (allocated && !constrained) box.classes.push("ossify-envelope");
    if (full || (allocated && !constrained)) box.classes.push("ossify-bands");
    return;
  }
  // Existing content and header stay in flow. Only an anonymous body
  // may take the remaining space of a vertical stack.
  if (
    box.classes.includes("flex-col") ||
    box.style["flex-direction"] === "column"
  ) {
    const rows = box.children.filter((c) =>
      c.classes.includes("ossify-collection-state"),
    );
    if (rows.length === 1) {
      if (allocated && !constrained) box.classes.push("ossify-region");
      rows[0].classes.push("ossify-stack-body");
    }
  }
}
