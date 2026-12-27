import { attr, type El } from "./source.js";

function pixels(value: string | undefined) {
  if (!value || !/^(?:0|(?:\d+(?:\.\d+)?|\.\d+)px)$/.test(value)) return;
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : undefined;
}

// A static column can fill without layout reads only when the two boxes
// and their spacing are independent of their contents.
function box(node: El) {
  if (node.tag !== "div" && node.tag !== "section" && node.tag !== "article")
    return;
  if (
    node.props.some((p) =>
      p.type === 7
        ? p.name !== "for" &&
          p.name !== "skeleton" &&
          !(
            p.name === "bind" &&
            p.arg?.type === 4 &&
            p.arg.isStatic &&
            p.arg.content === "key"
          )
        : p.name !== "style",
    )
  )
    return;
  const declarations = new Map<string, string>();
  for (const entry of (attr(node, "style") ?? "").split(";")) {
    if (!entry.trim()) continue;
    const [key, value, ...more] = entry.split(":").map((x) => x.trim());
    if (
      more.length ||
      !value ||
      declarations.has(key) ||
      !["height", "gap", "display", "flex-direction"].includes(key)
    )
      return;
    declarations.set(key, value);
  }
  return declarations;
}
export function columnCount(parent: El | undefined, row: El) {
  if (
    !parent ||
    parent.children.some(
      (c) => c !== row && c.type !== 3 && !(c.type === 2 && !c.content.trim()),
    )
  )
    return;
  const column = box(parent);
  if (
    column?.get("display") !== "flex" ||
    column.get("flex-direction") !== "column"
  )
    return;
  const h = pixels(column.get("height"));
  const gap = pixels(column.get("gap") ?? "0");
  if (h === undefined || gap === undefined) return;
  if (h === 0) return 0;
  const step = pixels(box(row)?.get("height"));
  if (!step) return;
  return Math.floor((h + gap) / (step + gap));
}
