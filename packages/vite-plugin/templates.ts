import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "vue/compiler-sfc";
import type { ElementNode, TemplateChildNode } from "@vue/compiler-dom";
import { normalizePath, type Plugin } from "vite";
import MagicString from "magic-string";

type Area = {
  tag: string;
  root: boolean;
  classes: string[];
  slot?: string;
  loop?: string;
  condition?: string;
  childTags: string[];
};
type Part = {
  select: (area: Area) => boolean;
  include?: (area: Area) => boolean;
  shape?: (area: Area) => string | undefined;
  count?: number;
};
export interface SkeletonTemplate {
  source: string;
  components?: Record<string, Part & { source: string }>;
  render: (project: (options: Part) => string) => string;
}
function info(n: ElementNode, nodesRoot = false): Area {
  const d = (name: string) =>
    n.props.find((p) => p.type === 7 && p.name === name);
  const arg = (name: string) => {
    const a = d(name);
    return a?.type === 7 ? a.arg?.loc.source : undefined;
  };
  const exp = (name: string) => {
    const a = d(name);
    return a?.type === 7 ? a.exp?.loc.source : undefined;
  };
  const dynamic = n.props.find(
    (p) => p.type === 7 && p.name === "bind" && p.arg?.loc.source === "class",
  );
  const initial =
    dynamic?.type === 7
      ? dynamic.exp?.loc.source
          .trim()
          .match(/^\[\s*['"]([\w: /.-]+)['"]\s*[,\]]/)?.[1]
      : "";
  const cl = n.props.find((p) => p.type === 6 && p.name === "class");
  return {
    root: nodesRoot,
    tag: n.tag,
    classes:
      cl?.type === 6
        ? (cl.value?.content.split(/\s+/).filter(Boolean) ?? [])
        : (initial?.split(/\s+/) ?? []),
    slot: arg("slot"),
    loop: exp("for"),
    condition: exp("if") ?? exp("else-if") ?? (d("else") ? "else" : undefined),
    childTags: n.children.flatMap((c) => (c.type === 1 ? [c.tag] : [])),
  };
}
type Child = { nodes: TemplateChildNode[]; options: Part };
function project(
  nodes: TemplateChildNode[],
  opt: Part,
  parts: Map<string, Child>,
  stack: string[] = [],
): string {
  const found: ElementNode[] = [];
  function find(list: TemplateChildNode[]) {
    for (const n of list)
      if (n.type === 1) {
        if (opt.select(info(n, list === nodes))) found.push(n);
        find(n.children);
      }
  }
  find(nodes);
  if (found.length !== 1)
    throw Error("Expected one skeleton source region, found " + found.length);
  const count = opt.count ?? 3;
  if (!Number.isInteger(count) || count < 1 || count > 24)
    throw Error("Invalid skeleton repeat");
  function render(n: TemplateChildNode, root = false): string {
    if (n.type === 2 || n.type === 5)
      return n.type === 2 && !n.content.trim()
        ? ""
        : '<span skeleton-shape="text" skeleton-width="' +
            (n.type === 2 ? Math.min(30, n.content.trim().length) : 12) +
            'ch"></span>';
    if (n.type !== 1 || ["script", "style", "noscript"].includes(n.tag))
      return "";
    const a = info(n);
    if (!root && (opt.include ? !opt.include(a) : a.condition !== undefined))
      return "";
    const shape = opt.shape?.(a);
    const cls = (shape ?? a.classes.join(" "))
      .split(/\s+/)
      .filter(
        (c) =>
          !/(?:^|:)(?:shrink-0|cursor-.*|animate-.*|pointer-events-auto)$/.test(
            c,
          ) && /^[\w@:/%.\-[\]]+$/.test(c),
      )
      .join(" ");
    const literal = a.loop?.match(/\s+(?:in|of)\s+(\d+)\s*$/);
    const copies = literal ? Math.min(24, Number(literal[1])) : count;
    if (!root && literal && !copies) return "";
    const repeat =
      a.loop && !root
        ? ' v-for="i in ' +
          copies +
          '" skeleton-count="' +
          copies +
          '" :key="i"'
        : "";
    const child = parts.get(a.tag);
    if (child) {
      if (stack.includes(a.tag) || stack.length >= 12)
        throw Error("Circular or too deep skeleton template: " + a.tag);
      const content = project(
        child.nodes,
        { include: opt.include, shape: opt.shape, ...child.options },
        parts,
        [...stack, a.tag],
      );
      return repeat
        ? '<div class="contents"' + repeat + ">" + content + "</div>"
        : content;
    }
    const attrs = (cls ? ' class="' + cls + '"' : "") + repeat;
    const container =
      /^(div|section|article|header|footer|aside|main|nav|ul|ol|li|p|span|label|h[1-6]|strong|small|form|template|Transition|TransitionGroup|button|form\.Field)$/.test(
        n.tag,
      );
    const inner =
      shape === undefined && container
        ? n.children.map((c) => render(c)).join("")
        : "";
    if (!inner) return '<span skeleton-shape="rect"' + attrs + "></span>";
    const tag = [
      "div",
      "section",
      "article",
      "header",
      "footer",
      "ul",
      "ol",
      "li",
      "p",
      "span",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
    ].includes(n.tag)
      ? n.tag
      : "div";
    return "<" + tag + attrs + ">" + inner + "</" + tag + ">";
  }
  if (stack.length) return render(found[0], true);
  return (
    '<div class="contents ossify-projection" v-skeleton="true">' +
    render(found[0], true) +
    "</div>"
  );
}
/** Run before ossify() and plugin-vue. Only the owner executes its setup. */
export function skeletonTemplates(
  templates: Record<string, SkeletonTemplate>,
): Plugin {
  const owners = new Map<string, SkeletonTemplate>();
  return {
    name: "ossify:templates",
    enforce: "pre",
    configResolved(config) {
      owners.clear();
      for (const [owner, t] of Object.entries(templates)) {
        owners.set(normalizePath(path.resolve(config.root, owner)), {
          ...t,
          components: Object.fromEntries(
            Object.entries(t.components ?? {}).map(([name, value]) => [
              name,
              {
                ...value,
                source: normalizePath(path.resolve(config.root, value.source)),
              },
            ]),
          ),
          source: normalizePath(path.resolve(config.root, t.source)),
        });
      }
    },
    async transform(code, id) {
      const t = owners.get(id);
      if (!t) return;
      this.addWatchFile(t.source);
      const source = parse(await readFile(t.source, "utf8"), {
        filename: t.source,
      });
      const owner = parse(code, { filename: id, ignoreEmpty: false });
      const ast = source.descriptor.template?.ast;
      const template = owner.descriptor.template;
      if (
        source.errors.length ||
        owner.errors.length ||
        !ast ||
        !template ||
        template.src
      )
        throw Error("Expected inline Vue templates and an inline owner: " + id);
      const parts = new Map<string, Child>();
      for (const [name, value] of Object.entries(t.components ?? {})) {
        this.addWatchFile(value.source);
        const child = parse(await readFile(value.source, "utf8"), {
          filename: value.source,
        });
        if (child.errors.length || !child.descriptor.template?.ast)
          throw Error("Expected inline template: " + value.source);
        parts.set(name, {
          nodes: child.descriptor.template.ast.children,
          options: value,
        });
      }
      const out = new MagicString(code);
      const setup = owner.descriptor.scriptSetup;
      if (!setup) {
        const lang = owner.descriptor.script?.lang;
        if (lang && !["ts", "tsx", "jsx", "js"].includes(lang))
          throw Error("Unsupported script language");
        out.prepend(
          "<script setup" +
            (lang ? ' lang="' + lang + '"' : "") +
            ">/* ossify */</script>\n",
        );
      } else if (!setup.content.trim()) {
        const pos = setup.loc.start.offset;
        if (code.slice(pos - 2, pos) === "/>")
          out.overwrite(pos - 2, pos, ">/* ossify */</script>");
        else out.appendLeft(pos, "/* ossify */");
      }
      let result = t.render((opts) => project(ast.children, opts, parts));
      const roots = template.ast?.children.filter((n) => n.type === 1);
      if (roots?.length === 1 && roots[0].type === 1) {
        const attrs = roots[0].props
          .filter(
            (p) =>
              p.type === 6 &&
              [
                "role",
                "aria-busy",
                "aria-label",
                "aria-live",
                "aria-hidden",
              ].includes(p.name),
          )
          .map((p) => p.loc.source);
        if (attrs.length)
          result =
            '<div class="contents" ' +
            attrs.join(" ") +
            ">" +
            result +
            "</div>";
      }
      out.overwrite(template.loc.start.offset, template.loc.end.offset, result);
      return { code: out.toString(), map: out.generateMap({ hires: true }) };
    },
    handleHotUpdate(ctx) {
      const affected = [...ctx.modules];
      for (const [id, t] of owners)
        if (
          [
            t.source,
            ...Object.values(t.components ?? {}).map((c) => c.source),
          ].includes(normalizePath(ctx.file))
        ) {
          const mod = ctx.server.moduleGraph.getModuleById(id);
          if (mod && !affected.includes(mod)) affected.push(mod);
        }
      if (affected.length > ctx.modules.length) return affected;
    },
  };
}
