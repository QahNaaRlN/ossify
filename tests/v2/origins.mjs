import { parse } from "vue/compiler-sfc";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

// Instrument disposable copies only. Never infer expected elements from the generated plan.
export function mark(file, source, catalog) {
  const { descriptor, errors } = parse(source, { filename: file });
  assert.deepEqual(errors, []);
  const root = descriptor.template?.ast;
  if (!root) return source;
  const edits = [];
  function visit(node) {
    if (
      node.type === 1 &&
      node.tagType === 0 &&
      !["script", "style"].includes(node.tag)
    ) {
      const { offset, line, column } = node.loc.start;
      const key =
        "qaorigin-" +
        createHash("sha256")
          .update(file + "#" + offset)
          .digest("hex")
          .slice(0, 16);
      assert(!catalog[key]);
      catalog[key] = { file, line, column, tag: node.tag };
      const attr = node.props.find((p) => p.type === 6 && p.name === "class");
      if (!attr)
        edits.push([offset + 1 + node.tag.length, ' class="' + key + '"']);
      else if (attr.value && /^['"]/.test(attr.value.loc.source))
        edits.push([attr.value.loc.start.offset + 1, key + " "]);
      else
        throw Error(
          "Unsupported class syntax in test copy " + file + ":" + line,
        );
    }
    for (const c of node.children ?? []) visit(c);
  }
  visit(root);
  for (const [at, text] of edits.reverse())
    source = source.slice(0, at) + text + source.slice(at);
  return source;
}

// Paths use the occurrence under the nearest labelled parent, not a document-wide index.
export function collect() {
  const records = [],
    counts = new Map();
  function walk(e, parent) {
    const style = getComputedStyle(e);
    if (style.display === "none" || style.opacity === "0") return;
    const box = e.getBoundingClientRect();
    const id = [...e.classList].find((c) => c.startsWith("qaorigin-"));
    if (
      id &&
      box.width > 0 &&
      box.height > 0 &&
      style.visibility === "visible"
    ) {
      const stem = parent + "/" + id,
        instance = counts.get(stem) ?? 0;
      counts.set(stem, instance + 1);
      const path = stem + "#" + instance;
      records.push({
        id,
        path,
        parent,
        instance,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      });
      parent = path;
    }
    // The renderer replaces each control/media element as a whole.
    if (e.matches("button,input,textarea,select,svg,video,img,canvas")) return;
    for (const c of e.children) walk(c, parent);
  }
  walk(document.querySelector(".frame"), "");
  return records;
}
export function compare(before, after) {
  const pairs = [],
    missing = [],
    extra = [],
    counts = [];
  // A repeated source path contributes one structural representative.
  const group = (rows) => {
    const result = new Map();
    for (const node of rows) {
      const k = node.path.replace(/#\d+/g, "");
      if (!result.has(k)) result.set(k, []);
      result.get(k).push(node);
    }
    return result;
  };
  const a = group(before),
    b = group(after);
  for (const path of new Set([...b.keys(), ...a.keys()])) {
    const left = a.get(path) ?? [],
      right = b.get(path) ?? [];
    if (!left.length) {
      missing.push(path);
      continue;
    }
    if (!right.length) {
      extra.push(path);
      continue;
    }
    if (left.length !== right.length)
      counts.push({ path, loading: left.length, reference: right.length });
    pairs.push({
      path,
      delta: Object.fromEntries(
        ["x", "y", "width", "height"].map((k) => [k, left[0][k] - right[0][k]]),
      ),
    });
  }
  const tp = pairs.length,
    fp = extra.length,
    fn = missing.length;
  return {
    pairs,
    missing,
    extra,
    counts,
    precision: tp + fp ? tp / (tp + fp) : null,
    recall: tp + fn ? tp / (tp + fn) : null,
    f1: 2 * tp + fp + fn ? (2 * tp) / (2 * tp + fp + fn) : null,
  };
}
