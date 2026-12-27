// Browser-only probes. No dependency on compiler plans or generated node identifiers.
export function measure(selector) {
  const root = document.querySelector(selector);
  const fragments = [];
  const viewport = {
    left: 0,
    top: 0,
    right: innerWidth,
    bottom: Math.max(innerHeight, document.documentElement.scrollHeight),
  };
  function visit(el, clip) {
    const css = getComputedStyle(el);
    if (
      css.display === "none" ||
      css.opacity === "0" ||
      css.contentVisibility === "hidden"
    )
      return;
    const rect = el.getBoundingClientRect();
    function add(role, r) {
      if (css.visibility !== "visible") return;
      const x = Math.max(clip.left, r.left),
        y = Math.max(clip.top, r.top);
      const w = Math.min(clip.right, r.right) - x,
        h = Math.min(clip.bottom, r.bottom) - y;
      if (w > 0 && h > 0) fragments.push({ role, x, y, w, h });
    }
    const bar = el.matches(".ossify-fill,.ossify-line");
    const control = el.matches("button,input,textarea,select");
    const media = el.matches("img,svg,video,canvas");
    if (bar || control || media) {
      // A line box may be taller than its painted bar. Account for
      // symmetric vertical CSS insets without consulting the plan.
      const inset =
        bar && /^inset\(([\d.]+)px 0px(?: round |\))/.exec(css.clipPath);
      const dy = inset ? Number(inset[1]) : 0;
      add(
        bar ? "bar" : control ? "control" : "media",
        dy
          ? {
              left: rect.left,
              right: rect.right,
              top: rect.top + dy,
              bottom: rect.bottom - dy,
            }
          : rect,
      );
      return;
    }
    const next = { ...clip };
    for (const [axis, start, end, offset, size] of [
      ["X", "left", "right", "clientLeft", "clientWidth"],
      ["Y", "top", "bottom", "clientTop", "clientHeight"],
    ]) {
      if (css["overflow" + axis] !== "visible") {
        const s = rect[start] + el[offset];
        next[start] = Math.max(clip[start], s);
        next[end] = Math.min(clip[end], s + el[size]);
      }
    }
    for (const node of el.childNodes) {
      if (node.nodeType === 1) visit(node, next);
      else if (node.nodeType === 3 && node.textContent.trim()) {
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) add("text", r);
      }
    }
  }
  visit(root, viewport);
  return { fragments, width: innerWidth, height: viewport.bottom };
}

export function startTransition() {
  const entries = [];
  const supported =
    PerformanceObserver.supportedEntryTypes.includes("layout-shift");
  const collect = (list) => {
    for (const { startTime, value, hadRecentInput } of list)
      entries.push({ startTime, value, hadRecentInput });
  };
  const observer = supported
    ? new PerformanceObserver((list) => collect(list.getEntries()))
    : null;
  observer?.observe({ type: "layout-shift" });
  window.endMeasurement = () => {
    if (!observer) return { cls: null, entries };
    collect(observer.takeRecords());
    observer.disconnect();
    let start = -Infinity,
      last = -Infinity,
      sum = 0,
      cls = 0;
    for (const { startTime: t, value, hadRecentInput } of entries) {
      if (hadRecentInput) continue;
      if (t - last >= 1000 || t - start >= 5000) {
        sum = 0;
        start = t;
      }
      last = t;
      sum += value;
      cls = Math.max(cls, sum);
    }
    return { cls, entries };
  };
}

// One pixel per CSS pixel, with a shared origin and no resizing.
export function compareMasks({ before, after }) {
  const w = Math.max(before.width, after.width),
    h = Math.max(before.height, after.height);
  if (w * h > 16000000) throw Error("Mask outside lab budget");
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext("2d", { willReadFrequently: true });
  function paint({ fragments }) {
    c.clearRect(0, 0, w, h);
    c.fillStyle = "#153e39";
    for (const { x, y, w, h } of fragments)
      c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    return [c.getImageData(0, 0, w, h), canvas.toDataURL().split(",")[1]];
  }
  const [a, start] = paint(before),
    [b, end] = paint(after);
  let union = 0,
    intersection = 0;
  for (let i = 3; i < a.data.length; i += 4) {
    const x = a.data[i],
      y = b.data[i];
    if (!x && !y) continue;
    union++;
    if (x && y) intersection++;
    a.data[i - 3] = x && y ? 208 : x ? 0 : 220;
    a.data[i - 2] = x && y ? 222 : x ? 110 : 74;
    a.data[i - 1] = x && y ? 217 : x ? 155 : 24;
    a.data[i] = 255;
  }
  c.putImageData(a, 0, 0);
  return {
    iou: union ? intersection / union : null,
    intersection,
    union,
    start,
    end,
    diff: canvas.toDataURL().split(",")[1],
  };
}
