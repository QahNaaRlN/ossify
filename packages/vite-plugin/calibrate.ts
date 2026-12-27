import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { renderFlow } from "./responsive.js";
import type { FlowSample } from "./flow.js";
import type { measureLayout } from "./measure.js";
import { parse } from "vue/compiler-sfc";
import type MagicString from "magic-string";
import { createHash } from "node:crypto";
import type { TemplateChildNode } from "@vue/compiler-dom";

type Sample = ReturnType<typeof measureLayout>;
// Include normalized filenames so moving or redirecting a dependency invalidates a sample.
export function layoutSignature(
  root: string,
  files: Iterable<string>,
  owner?: { file: string; code: string },
) {
  const base = realpathSync.native(root);
  const sources = new Map<string, string>();
  for (const file of files) {
    const target = realpathSync.native(path.resolve(root, file));
    const rel = path.relative(base, target).split(path.sep).join("/");
    check(rel !== ".." && !rel.startsWith("../") && !path.isAbsolute(rel));
    sources.set(
      rel,
      owner?.file === file ? owner.code : readFileSync(target, "utf8"),
    );
  }
  check(sources.size);
  const hash = createHash("sha256").update("ossify-layout-v1");
  for (const key of [...sources.keys()].sort())
    hash.update(JSON.stringify([key, sources.get(key)]));
  return hash.digest("hex");
}
export interface LayoutProfile {
  signature?: string;
  flow?: Record<string, FlowSample[]>;
  regions: Record<string, Sample[]>;
  defaults?: Record<string, number | boolean | string | null>;
  stretch?: boolean;
}
function check(valid: unknown): asserts valid {
  if (!valid) throw Error("Invalid Ossify geometry profile");
}
const num = (n: number) => {
  check(Number.isFinite(n) && Math.abs(n) < 100000);
  return Number(n.toFixed(5));
};
const pct = (n: number) => num(n * 100) + "%";
const color = (n: number) => {
  check(Number.isInteger(n) && n >= -1 && n <= 0xffffffff);
  return n < 0 ? "transparent" : "#" + n.toString(16).padStart(8, "0");
};
function draw(sample: Sample) {
  const { width, height, available, shapes } = sample;
  check(
    [width, height, available].every(
      (n) => Number.isFinite(n) && n > 0 && n < 100000,
    ) &&
      Array.isArray(shapes) &&
      shapes.length > 0 &&
      shapes.length <= 1500,
  );
  let left = 0,
    right = width;
  for (const row of shapes) {
    check(
      Array.isArray(row) &&
        row.length === 17 &&
        row.every((n) => Number.isFinite(n)) &&
        row[2] > 0 &&
        row[3] > 0,
    );
    left = Math.min(left, row[0]);
    right = Math.max(right, row[0] + row[2]);
  }
  // When descendants overflow, scale them inside the frame, never the frame itself.
  const framed = shapes.some(
    ([x, y, w, h]) => x === 0 && y === 0 && w === width && h === height,
  );
  if (framed && right > width) right += Math.min(16, width * 0.04);
  if (framed && left < 0) left -= Math.min(16, width * 0.04);
  const span = right - left;
  return shapes
    .map(([x, y, w, h, bg, ...values]) => {
      const fill = bg !== -1 && bg !== 0xffffffff;
      const frame = framed && x === 0 && y === 0 && w === width && h === height;
      const radii = values
        .slice(0, 4)
        .map((n) => num(n) + "px")
        .join(" ");
      const edges = values.slice(4, 8).map(color).join(" ");
      const border = values
        .slice(8)
        .map((v) => num(v) + "px")
        .join(" ");
      return (
        "<i" +
        (fill ? ' class="ossify-fill"' : "") +
        ' style="position:absolute;box-sizing:border-box;left:' +
        pct(frame ? 0 : (x - left) / span) +
        ";top:" +
        pct(y / height) +
        ";width:" +
        pct(frame ? 1 : w / span) +
        ";height:" +
        pct(h / height) +
        ";border-radius:" +
        radii +
        ";background-color:" +
        (fill ? "var(--ossify-base," + color(bg) + ")" : color(bg)) +
        ";border-style:solid;border-color:" +
        edges +
        ";border-width:" +
        border +
        '"></i>'
      );
    })
    .join("");
}
function layout(samples: Sample[], key: string, profile: LayoutProfile) {
  check(Array.isArray(samples) && samples.length > 0 && samples.length <= 12);
  const sorted = [...samples].sort((a, b) => a.available - b.available);
  const fixed = sorted.every((s) => s.width === sorted[0].width);
  const margin = (which: "marginTop" | "marginBottom") =>
    sorted.every((s) => s[which] === sorted[0][which])
      ? num(sorted[0][which] ?? 0)
      : 0;
  const top = margin("marginTop"),
    bottom = margin("marginBottom");
  let css = "";
  const markup = sorted
    .map((s, i) => {
      const block = draw(s);
      const selector = "." + key + "-" + i;
      css +=
        selector +
        "{display:" +
        (i ? "none" : "block") +
        ";height:" +
        (profile.stretch ? "100%" : num(s.height) + "px") +
        ";width:" +
        (fixed ? num(s.width) + "px" : "100%") +
        ";max-width:100%;margin-top:" +
        num((s.marginTop ?? 0) - top) +
        "px;margin-bottom:" +
        num((s.marginBottom ?? 0) - bottom) +
        "px;position:relative;pointer-events:none}";
      if (i) {
        const previous = sorted[i - 1].available;
        check(previous < s.available);
        css +=
          "@container " +
          key +
          " (min-width:" +
          num((previous + s.available) / 2) +
          "px){." +
          key +
          "-" +
          (i - 1) +
          "{display:none}" +
          selector +
          "{display:block}}";
      }
      return '<div class="' + key + "-" + i + '">' + block + "</div>";
    })
    .join("");
  const width =
    "100%;contain-intrinsic-inline-size:" + num(sorted[0].width) + "px";
  const style =
    "width:" +
    width +
    ";max-width:100%;min-width:0;container:" +
    key +
    " / inline-size;" +
    (profile.stretch ? "height:100%;" : "") +
    "margin-top:" +
    top +
    "px;margin-bottom:" +
    bottom +
    "px";
  return {
    css,
    html:
      '<div data-ossify data-ossify-calibrated aria-hidden="true" inert style="' +
      style +
      '">' +
      markup +
      "</div>",
  };
}
export function calibrate(
  out: MagicString,
  code: string,
  file: string,
  p: LayoutProfile,
) {
  const template = parse(code, { filename: file }).descriptor.template;
  check(template?.ast && p.regions && typeof p.regions === "object");
  const conditions = Object.entries(p.defaults ?? {}).map(([name, value]) => {
    check(
      /^[A-Za-z_$][\w$]*$/.test(name) &&
        (["string", "boolean", "number"].includes(typeof value) ||
          value === null),
    );
    return (
      "($props." +
      name +
      " == null || $props." +
      name +
      " === " +
      JSON.stringify(value) +
      ")"
    );
  });
  const active = (conditions.join(" && ") || "true")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
  const ranges = new Map<string, [number, number]>();
  let css = "";
  function visit(nodes: TemplateChildNode[]) {
    for (const n of nodes) {
      if (n.type !== 1) continue;
      const slot = n.props.find((x) => x.type === 7 && x.name === "slot");
      if (slot?.type === 7 && slot.arg && n.children.length) {
        const name = slot.arg.loc.source;
        check(!ranges.has(name));
        ranges.set(name, [
          n.children[0].loc.start.offset,
          n.children[n.children.length - 1].loc.end.offset,
        ]);
      } else visit(n.children);
    }
  }
  visit(template.ast.children);
  if (!ranges.size) {
    let start = template.loc.start.offset,
      end = template.loc.end.offset;
    const el = template.ast.children[0];
    if (
      el?.type === 1 &&
      el.children.length &&
      el.props.some(
        (p) =>
          p.type === 6 &&
          [
            "role",
            "aria-live",
            "aria-label",
            "aria-busy",
            "aria-hidden",
          ].includes(p.name),
      )
    ) {
      start = el.children[0].loc.start.offset;
      end = el.children[el.children.length - 1].loc.end.offset;
    }
    ranges.set("default", [start, end]);
  }
  check(ranges.size === Object.keys(p.regions).length);
  if (p.flow) {
    const setup = parse(code, { filename: file }).descriptor.scriptSetup;
    check(setup);
    out.appendLeft(
      setup.loc.start.offset,
      '\nimport {fit as vOssifyFit} from "virtual:ossify-fit";\n',
    );
  }
  for (const [name, [start, end]] of ranges) {
    const samples = p.regions[name];
    const key =
      "ossify-" +
      createHash("sha256")
        .update(JSON.stringify([file, name, p]))
        .digest("hex")
        .slice(0, 12);
    const group = p.flow?.[name]
      ? renderFlow(p.flow[name], key)
      : layout(samples, key, p);
    css += group.css;
    out.prependLeft(
      start,
      '<template v-if="' +
        active +
        '">' +
        group.html +
        "</template><template v-else>",
    );
    out.appendLeft(end, "</template>");
  }
  out.append("\n<style>" + css + "</style>\n");
}
