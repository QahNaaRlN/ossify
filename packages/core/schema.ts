import type { Node, SkeletonPlan } from "./index.js";
export type Layout = {
  classes: string[];
  width?: string;
  height?: string;
  aspectRatio?: string;
  radius?: string;
};
type Meta = Pick<Node, "origin" | "ruleId" | "evidence"> & { layout: Layout };
export type SkeletonNode = Meta &
  (
    | { kind: "container"; tag: string; children: SkeletonNode[] }
    | { kind: "shape"; shape: "circle" | "rect" }
    | { kind: "text"; lines: number; widths: string[] }
    | { kind: "repeat"; count: number; item: SkeletonNode }
    | { kind: "component"; ref: string; slots: Record<string, SkeletonNode[]> }
  );
export type SerializedSkeletonPlan = Omit<SkeletonPlan, "roots"> & {
  roots: SkeletonNode[];
};
export type Projection = "expanded" | "references";
type Reference = {
  node: Node;
  ref: string;
  size: number;
  slots: Record<string, SkeletonNode[]>;
};
// Metadata follows the lifetime of the expanded plan. No parser or Vite objects.
export const references = new WeakMap<Node, Reference>();
function meta(n: Node): Meta {
  const layout: Layout = { classes: [...n.classes] };
  const {
    width,
    height,
    "aspect-ratio": aspectRatio,
    "border-radius": radius,
  } = n.style;
  if (width) layout.width = width;
  if (height) layout.height = height;
  if (radius) layout.radius = radius;
  if (aspectRatio) layout.aspectRatio = aspectRatio;
  return {
    origin: { ...n.origin },
    ruleId: n.ruleId,
    evidence: n.evidence,
    layout,
  };
}
export function project(nodes: Node[], mode: Projection): SkeletonNode[] {
  const output: SkeletonNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const ref = mode === "references" && references.get(n);
    if (ref) {
      output.push({
        ...meta(ref.node),
        kind: "component",
        ref: ref.ref,
        slots: ref.slots,
      });
      i += ref.size - 1;
      continue;
    }
    const info = meta(n);
    if (n.kind === "repeat") {
      const children = project(n.children, mode);
      const item: SkeletonNode =
        children.length === 1
          ? children[0]
          : { ...info, kind: "container", tag: "template", children };
      output.push({ ...info, kind: "repeat", count: n.count!, item });
    } else if (
      n.kind === "text" ||
      (n.kind === "shape" && n.classes.includes("ossify-line"))
    ) {
      const widths = [n.style.width ?? "100%"];
      while (
        nodes[i + 1]?.tag === "br" &&
        nodes[i + 2]?.kind === "text" &&
        nodes[i + 1].origin.start === n.origin.start &&
        nodes[i + 2].origin.start === n.origin.start &&
        nodes[i + 2].origin.file === n.origin.file
      ) {
        i += 2;
        widths.push(nodes[i].style.width ?? "100%");
      }
      output.push({ ...info, kind: "text", lines: widths.length, widths });
    } else if (n.kind === "shape")
      output.push({
        ...info,
        kind: "shape",
        shape: n.style["border-radius"] === "50%" ? "circle" : "rect",
      });
    else
      output.push({
        ...info,
        kind: "container",
        tag: n.tag,
        children: project(n.children, mode),
      });
  }
  return output;
}
export function toSkeletonPlan(
  plan: SkeletonPlan,
  mode: Projection = "expanded",
): SerializedSkeletonPlan {
  const roots = project(plan.roots, mode);
  return {
    schemaVersion: 1,
    id: plan.id,
    dependencies: [...plan.dependencies],
    roots: mode === "references" ? structuredClone(roots) : roots,
  };
}
