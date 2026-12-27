import type { FlowSample } from "./flow.js";
const allowed = new Set([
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
]);
function check(value: unknown): asserts value {
  if (!value) throw Error("Invalid responsive layout profile");
}
function color(value: number) {
  check(Number.isInteger(value) && value >= -1 && value <= 0xffffffff);
  return value < 0 ? "transparent" : "#" + value.toString(16).padStart(8, "0");
}
export function renderFlow(input: FlowSample[], key: string) {
  check(Array.isArray(input) && input.length > 0 && input.length <= 12);
  const samples = [...input].sort((a, b) => a.viewport - b.viewport);
  const selectors = new Map<string, string>();
  let css = "",
    budget = 1500;
  type Box = FlowSample["box"];
  function styles(n: Box) {
    check(n.edges.length === 4);
    const attrs = Object.entries(n.rules).map(([k, v]) => {
      check(
        allowed.has(k) &&
          typeof v === "string" &&
          v.length < 500 &&
          /^[a-zA-Z0-9.,%+*()/ -]+$/.test(v) &&
          !/(?:url|var|image|element|attr|paint|expression)\s*\(/i.test(v),
      );
      return k + ":" + v;
    });
    const fill = n.fill !== -1 && n.fill !== 0xffffffff;
    attrs.push(
      "border-style:solid",
      "border-color:" + n.edges.map(color).join(" "),
      "background-color:" +
        (fill ? "var(--ossify-base," + color(n.fill) + ")" : color(n.fill)),
    );
    return attrs.join(";");
  }
  function draw(nodes: Box[], root = false): string {
    check(
      --budget >= 0 &&
        nodes.every((n) => n.children.length === nodes[0].children.length),
    );
    const rules = nodes.map(styles);
    const signature = JSON.stringify([root, rules, nodes.map((n) => n.breaks)]);
    let name = selectors.get(signature);
    if (!name) {
      name = key + "-" + selectors.size;
      selectors.set(signature, name);
      const rule = (i: number) => {
        const declarations = rules[i].split(";");
        const margins = declarations.filter(
          (s) => root && s.startsWith("margin-"),
        );
        const outer = margins.length
          ? "." + key + "{" + margins.join(";") + "}"
          : "";
        return (
          outer +
          "." +
          key +
          " ." +
          name +
          "{" +
          declarations.filter((s) => !margins.includes(s)).join(";") +
          "}"
        );
      };
      css += rule(0);
      for (let i = 1; i < samples.length; i++) {
        if (rules[i] === rules[i - 1]) continue;
        const lo = samples[i - 1].viewport,
          hi = samples[i].viewport;
        check(Number.isFinite(lo) && Number.isFinite(hi) && lo > 0 && hi > lo);
        const points = nodes[i].breaks.filter(
          (p) => Number.isFinite(p) && p > lo && p <= hi,
        );
        if (points.length > 1)
          throw Error(
            "Provide an additional measurement between media breakpoints",
          );
        const at = points.length === 1 ? points[0] : (lo + hi) / 2;
        css += "@media(min-width:" + at + "px){" + rule(i) + "}";
      }
    }
    const fill = nodes[0].fill !== -1 && nodes[0].fill !== 0xffffffff;
    return (
      '<div class="' +
      name +
      (fill ? " ossify-fill" : "") +
      '">' +
      nodes[0].children
        .map((_, j) => draw(nodes.map((n) => n.children[j])))
        .join("") +
      "</div>"
    );
  }
  const body = draw(
    samples.map((s) => s.box),
    true,
  );
  return {
    css,
    html:
      '<div v-ossify-fit data-ossify data-ossify-calibrated aria-hidden="true" inert class="' +
      key +
      '" style="max-width:100%;min-width:0;overflow:clip;display:flow-root">' +
      body +
      "</div>",
  };
}

export const fitSource = `
const observers=new WeakMap()
export const fit={
 mounted(el){
 const child=el.firstElementChild
 let fitted=[]
 function update(){
 for(const target of fitted){target.style.scale='';target.style.transformOrigin=''}
 fitted=[]
 const width=el.clientWidth
 if(!width)return
 let frame=child
 while(frame.children.length===1 && frame.firstElementChild.offsetWidth===width && frame.firstElementChild.offsetHeight===frame.offsetHeight && !parseFloat(getComputedStyle(frame).borderLeftWidth))frame=frame.firstElementChild
 const origin=el.getBoundingClientRect().left
 const available=Math.max(width,frame.scrollWidth,child.scrollWidth,child.offsetWidth)
 if(available<=width)return
 // Preserve a full-width frame. Each child scales about the same point in parent space.
 fitted=frame.offsetWidth===width&&frame.children.length?Array.from(frame.children):[child]
 const scale=width/available
 for(const target of fitted){
 const offset=origin-target.getBoundingClientRect().left
 target.style.transformOrigin=offset+'px 0'
 target.style.scale=scale+' 1'
 }
 }
 const observer=new ResizeObserver(update)
 observer.observe(el)
 observer.observe(child)
 observers.set(el,observer)
 update()
 },
 unmounted(el){observers.get(el)?.disconnect();observers.delete(el)}
}
`;
