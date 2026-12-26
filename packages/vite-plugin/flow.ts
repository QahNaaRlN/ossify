type FlowBox = {
  breaks: number[];
  rules: Record<string, string>;
  fill: number;
  edges: number[];
  children: FlowBox[];
};
export type FlowSample = { viewport: number; breaks: number[]; box: FlowBox };
/** Capture geometry only. Standalone so it can also run via locator.evaluate(). */
export function measureFlow(element: HTMLElement): FlowSample {
  const byNode = new Map<Element, Set<number>>();
  const properties = [
    "display",
    "position",
    "top",
    "right",
    "bottom",
    "left",
    "width",
    "height",
    "min-width",
    "min-height",
    "max-width",
    "max-height",
    "box-sizing",
    "flex-direction",
    "flex-grow",
    "flex-shrink",
    "flex-basis",
    "flex-wrap",
    "justify-content",
    "align-items",
    "align-content",
    "align-self",
    "row-gap",
    "column-gap",
    "grid-template-columns",
    "grid-template-rows",
    "grid-auto-flow",
    "aspect-ratio",
    "overflow-x",
    "overflow-y",
    "margin-top",
    "margin-right",
    "margin-bottom",
    "margin-left",
    "padding-top",
    "padding-right",
    "padding-bottom",
    "padding-left",
    "border-top-width",
    "border-right-width",
    "border-bottom-width",
    "border-left-width",
    "border-top-left-radius",
    "border-top-right-radius",
    "border-bottom-left-radius",
    "border-bottom-right-radius",
    "transform",
    "z-index",
  ];
  const canvas = document
    .createElement("canvas")
    .getContext("2d", { willReadFrequently: true })!;
  function color(value: string) {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = value;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return a ? ((r << 16) + (g << 8) + b) * 256 + a : -1;
  }
  function read(el: Element): FlowBox {
    const s = getComputedStyle(el);
    if (!el.computedStyleMap)
      throw Error("Geometry capture requires CSS Typed OM");
    const typed = el.computedStyleMap();
    const rules: Record<string, string> = {};
    for (const key of properties) {
      const value =
        key.startsWith("border-") && key.endsWith("-width")
          ? s.getPropertyValue(key)
          : (typed.get(key)?.toString() ?? s.getPropertyValue(key));
      if (value) rules[key] = value;
    }
    return {
      breaks: [...(byNode.get(el) ?? [])],
      rules,
      fill: color(s.backgroundColor),
      edges: [
        s.borderTopColor,
        s.borderRightColor,
        s.borderBottomColor,
        s.borderLeftColor,
      ].map(color),
      children: Array.from(el.children, read),
    };
  }
  const breaks = new Set<number>();
  function visit(list: CSSRuleList, selector = "") {
    for (const rule of Array.from(list)) {
      const match = rule instanceof CSSStyleRule ? rule.selectorText : selector;
      if (rule instanceof CSSMediaRule) {
        const m = rule.conditionText.match(
          /^\(\s*(?:min-width\s*:|width\s*>=)\s*([\d.]+)(px|rem|em)\s*\)$/,
        );
        if (m) {
          const at = Number(m[1]) * (m[2] === "px" ? 1 : 16);
          function mark(sel: string) {
            if (!sel) return;
            try {
              const matches = Array.from(element.querySelectorAll(sel));
              if (element.matches(sel)) matches.push(element);
              for (const node of matches) {
                const points = byNode.get(node) ?? new Set<number>();
                points.add(at);
                byNode.set(node, points);
                breaks.add(at);
              }
            } catch {
              /* Unsupported selector. Do not copy selector text. */
            }
          }
          mark(match);
          for (const c of Array.from(rule.cssRules))
            if (c instanceof CSSStyleRule) mark(c.selectorText);
        }
      }
      if ("cssRules" in rule) visit((rule as CSSGroupingRule).cssRules, match);
    }
  }
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      visit(sheet.cssRules);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "SecurityError")) throw e;
    }
  }
  return { viewport: innerWidth, breaks: [...breaks], box: read(element) };
}
