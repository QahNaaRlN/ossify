export function measureLayout(
  element: HTMLElement,
  available = element.parentElement?.clientWidth ?? element.offsetWidth,
) {
  const box = element.getBoundingClientRect();
  if (!available || !box.width || !box.height)
    throw Error("Expected a visible reference");
  // Only painted primitives. Never record text, selectors, HTML, handlers or resource URLs.
  const shapes: number[][] = [];
  const ctx = document
    .createElement("canvas")
    .getContext("2d", { willReadFrequently: true })!;
  const color = (style: string) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = style;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return a === 0 ? -1 : ((r << 16) + (g << 8) + b) * 256 + a;
  };
  for (const node of [element, ...element.querySelectorAll<HTMLElement>("*")]) {
    const rect = node.getBoundingClientRect();
    if (!node.offsetWidth || !node.offsetHeight) continue;
    const style = getComputedStyle(node);
    if (style.visibility === "hidden" || style.opacity === "0") continue;
    const bg = color(style.backgroundColor);
    const borders = ["Top", "Right", "Bottom", "Left"].map(
      (side) =>
        parseFloat(
          style.getPropertyValue("border-" + side.toLowerCase() + "-width"),
        ) || 0,
    );
    const edges = [
      style.borderTopColor,
      style.borderRightColor,
      style.borderBottomColor,
      style.borderLeftColor,
    ].map(color);
    if ((bg < 0 || bg === 4294967295) && !borders.some(Boolean)) continue;
    const radii = [
      style.borderTopLeftRadius,
      style.borderTopRightRadius,
      style.borderBottomRightRadius,
      style.borderBottomLeftRadius,
    ].map((s) =>
      Math.min(
        parseFloat(s) *
          (s.endsWith("%") ? Math.min(rect.height, rect.width) / 100 : 1) || 0,
        rect.height / 2,
        rect.width / 2,
      ),
    );
    shapes.push([
      rect.left - box.left,
      rect.top - box.top,
      rect.width,
      rect.height,
      bg,
      ...radii,
      ...edges,
      ...borders,
    ]);
  }
  const style = getComputedStyle(element);
  return {
    available,
    width: box.width,
    height: box.height,
    shapes,
    marginTop: parseFloat(style.marginTop) || 0,
    marginBottom: parseFloat(style.marginBottom) || 0,
  };
}
