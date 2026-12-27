import { attr, directive, pascal, type Source, type El } from "./source.js";
import type { Context } from "./plan.js";

// Read geometry only. Never lower the children of a hidden arm.
export async function fullSurface(
  f: Source,
  ctx: Context,
  stack: ReadonlySet<string>,
  deps: Set<string>,
  remaining: number,
) {
  const { config: c, relative } = ctx;
  const visible = (source: Source) =>
    source.root!.children.filter(
      (n) => n.type !== 3 && !(n.type === 2 && !n.content.trim()),
    );
  const arms = visible(f);
  if (arms.length < 2 || arms.length > remaining || arms.length > 32)
    return false;
  const native = (n: El) =>
    [
      "div",
      "section",
      "article",
      "main",
      "aside",
      "header",
      "footer",
      "nav",
    ].includes(n.tag);
  const unsafe = (n: El) =>
    n.props.some(
      (p) =>
        p.type === 7 &&
        !(
          ["if", "else", "else-if", "on"].includes(p.name) ||
          (p.name === "bind" &&
            p.arg?.type === 4 &&
            p.arg.isStatic &&
            !["class", "style", "hidden", "is"].includes(p.arg.content))
        ),
    ) || attr(n, "hidden") !== undefined;
  const full = (n: El, surface = false) => {
    const classes = (attr(n, "class") ?? "").split(/\s+/);
    const style = attr(n, "style")?.trim();
    if (
      classes.some(
        (x) =>
          x !== "h-full" &&
          x !== "min-h-0" &&
          !(surface && x.startsWith("min-h-")) &&
          /(?:^|:)(?:!?(?:(?:max-|min-)?h-|size-|hidden$|absolute$|fixed$|m[tyb]?-)|\[)/.test(
            x,
          ),
      )
    )
      return false;
    if (style) return /^height\s*:\s*100%\s*;?$/i.test(style);
    return classes.includes("h-full") && !c.excludeClasses?.includes("h-full");
  };
  // Terminal alternatives may share a viewport even if temporary
  // states before them do not. This is sizing evidence only.
  const last = arms.at(-1),
    previous = arms.at(-2);
  if (
    arms.length >= 3 &&
    last?.type === 1 &&
    previous?.type === 1 &&
    directive(last, "else") &&
    directive(previous, "else-if") &&
    arms.every(
      (arm, i) =>
        arm.type === 1 &&
        !!directive(
          arm,
          !i ? "if" : i === arms.length - 1 ? "else" : "else-if",
        ) &&
        !directive(arm, "for"),
    ) &&
    [previous, last].every(
      (arm) => native(arm) && !unsafe(arm) && full(arm, true),
    )
  ) {
    return true;
  }
  const imports = [];
  for (const [i, n] of arms.entries()) {
    if (
      n.type !== 1 ||
      !directive(n, !i ? "if" : i === arms.length - 1 ? "else" : "else-if") ||
      unsafe(n)
    )
      return false;
    if (native(n)) {
      if (!full(n)) return false;
      continue;
    }
    const key = pascal(n.tag);
    const origin = f.origins.get(n.tag) ?? f.origins.get(key);
    if (
      !origin ||
      !/^\.{1,2}\//.test(origin.source) ||
      !origin.source.endsWith(".vue") ||
      f.shadowed.has(n) ||
      f.localsAt.get(n)?.some((x) => x === key || x === n.tag) ||
      attr(n, "class") !== undefined ||
      attr(n, "style") !== undefined ||
      stack.size >= c.maxDepth
    )
      return false;
    imports.push(origin);
  }
  if (imports.length === arms.length) return false;
  for (const origin of imports) {
    let source;
    try {
      source = await ctx.resolve(origin.source, f.file, origin.exportName);
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("OSS009 ")) return false;
      throw e;
    }
    if (!source?.root || stack.has(source.file)) return false;
    deps.add(relative(source.file));
    const nodes = visible(source),
      root = nodes[0];
    if (
      nodes.length !== 1 ||
      root.type !== 1 ||
      !native(root) ||
      unsafe(root) ||
      directive(root, "if") ||
      !full(root)
    )
      return false;
  }
  return true;
}
