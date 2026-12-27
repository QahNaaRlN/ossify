import MagicString from "magic-string";
import { createFilter } from "@rollup/pluginutils";
import path from "node:path";
import { normalizePath, type Plugin } from "vite";
import { parse } from "vue/compiler-sfc";
import type { TemplateChildNode } from "@vue/compiler-dom";

export interface IndicatorOptions {
  /** Application entry importing the stylesheet, relative to Vite root. */
  entry: string;
  /** Existing class names used exclusively by loading indicators. */
  pulse?: string[];
  spin?: string[];
  /** Globs for static, inert skeletons without a motion class. */
  placeholders?: string[];
  /** Limit text recognition to explicitly selected Vue files. */
  statuses?: {
    include: string[];
    match: (source: string, file: string) => boolean;
  };
}

const sheet = "virtual:ossify-indicators.css";
function motion(names: string[], selector: string, animation: string) {
  const selectors = names.map((name) => {
    if (!/^[a-zA-Z_][\w-]*$/.test(name))
      throw Error("Expected a single indicator class name");
    return "." + name;
  });
  if (selector) selectors.push(selector);
  if (!selectors.length) return "";
  const rule = ":is(" + selectors.join(",") + ")";
  return (
    rule +
    "{animation:" +
    animation +
    "!important}@media(prefers-reduced-motion:reduce){" +
    rule +
    "{animation:none!important}}"
  );
}

/** Adopt existing indicators without replacing their DOM or running their components early. */
export function loadingIndicators(options: IndicatorOptions): Plugin {
  const { pulse = [], spin = [], statuses, placeholders = [] } = options;
  if (!options.entry?.trim() || (statuses && !statuses.include.length))
    throw Error("Specify an entry and non-empty status include patterns");
  const styles = [
    motion(
      pulse,
      placeholders.length ? "[data-ossify-placeholder]" : "",
      "ossify-indicator-pulse var(--ossify-duration,1.6s) ease-in-out infinite",
    ),
    motion(
      spin,
      "",
      "ossify-indicator-spin var(--ossify-spin-duration,1s) linear infinite",
    ),
    statuses ? "[data-ossify-status]{cursor:progress}" : "",
    pulse.length || placeholders.length
      ? "@keyframes ossify-indicator-pulse{50%{opacity:.52}}"
      : "",
    spin.length ? "@keyframes ossify-indicator-spin{to{rotate:1turn}}" : "",
  ].join("\n");
  let entry: string,
    placeholder: ReturnType<typeof createFilter>,
    status: ReturnType<typeof createFilter>;
  return {
    name: "ossify:indicators",
    enforce: "pre",
    configResolved(config) {
      entry = normalizePath(path.resolve(config.root, options.entry));
      const filter = (patterns: string[]) =>
        createFilter(patterns, ["**/node_modules/**"], {
          resolve: config.root,
        });
      placeholder = filter(placeholders);
      status = filter(statuses?.include ?? []);
    },
    resolveId(id) {
      if (id === sheet) return "\0" + id;
    },
    load(id) {
      if (id === "\0" + sheet) return styles;
    },
    transform(code, id) {
      if (id === entry) {
        const out = new MagicString(code);
        out.append("\nimport " + JSON.stringify(sheet) + ";\n");
        return { code: out.toString(), map: out.generateMap({ hires: true }) };
      }
      if (!id.endsWith(".vue")) return;
      const isPlaceholder = placeholders.length > 0 && placeholder(id);
      const isStatus = !!statuses && status(id);
      if (!isPlaceholder && !isStatus) return;
      const { descriptor, errors } = parse(code, { filename: id });
      const template = descriptor.template;
      if (
        errors.length ||
        !template?.ast ||
        template.src ||
        (template.lang && template.lang !== "html")
      )
        return;
      const out = new MagicString(code);
      function visit(n: TemplateChildNode, root: boolean, live: boolean) {
        if (n.type !== 1) return;
        const attrs = n.props.map((p) => p.loc.source);
        const announced =
          live ||
          n.props.some((prop) => {
            const protectedName = /^(role|aria-live|aria-hidden)$/i;
            if (prop.type === 6) return protectedName.test(prop.name);
            if (prop.name !== "bind") return false;
            const arg = prop.arg;
            return (
              !arg ||
              arg.type !== 4 ||
              !arg.isStatic ||
              protectedName.test(arg.content)
            );
          });
        const add = (value: string) =>
          out.appendLeft(n.loc.start.offset + 1 + n.tag.length, " " + value);
        if (
          root &&
          isPlaceholder &&
          n.tagType === 0 &&
          !attrs.some((a) => a.startsWith("data-ossify-placeholder"))
        )
          add("data-ossify-placeholder");
        if (!isStatus) return;
        if (
          ["div", "p", "span", "section"].includes(n.tag) &&
          n.children.length &&
          n.children.every((c) => c.type === 2 || c.type === 5) &&
          !attrs.some((a) => a.includes("data-ossify-status"))
        ) {
          const text = n.children
            .map((c) => c.loc.source)
            .join("")
            .trim();
          if (text && statuses?.match(text, id))
            add(
              announced
                ? "data-ossify-status"
                : 'data-ossify-status role="status"',
            );
        }
        n.children.forEach((child) =>
          visit(
            child,
            false,
            announced || ["button", "a", "label"].includes(n.tag),
          ),
        );
      }
      template.ast.children.forEach((n) => visit(n, true, false));
      if (out.hasChanged())
        return { code: out.toString(), map: out.generateMap({ hires: true }) };
    },
  };
}
