import { fitSource } from "./responsive.js";
export { measureFlow, type FlowSample } from "./flow.js";
import { readFileSync } from "node:fs";
import { calibrate, type LayoutProfile } from "./calibrate.js";
export type { LayoutProfile };
export { measureLayout } from "./measure.js";
import { normalizePath } from "vite";
import path from "node:path";
import { Graph, hash } from "./graph.js";
import { inspect } from "./report.js";
import MagicString from "magic-string";
import { createFilter } from "@rollup/pluginutils";
import type { Plugin } from "vite";
import type { Directive } from "vue";
import {
  configure,
  css,
  safeWait,
  type Options,
  type SkeletonPlan,
} from "../core/index.js";
import { expr, directive, issue, type Source, type El } from "../vue/source.js";
import { generate, runtime } from "../vue/plan.js";
export type { Options, SkeletonPlan };
export type {
  OssifyAdapter,
  QueryFacts,
  QueryBinding,
  BindingRef,
  ComponentRule,
  ComponentFacts,
} from "../core/adapters.js";
export { vueQueryAdapter } from "../adapters/vue-query/index.js";
declare module "vue" {
  interface GlobalDirectives {
    vSkeleton: Directive<unknown, unknown>;
  }
}
const prefix = "virtual:ossify/";
const source = "virtual:ossify-source/";
const style = "virtual:ossify.css";
function validate(f: Source, n: El) {
  if (f.inferred.has(n)) return;
  const wait = expr(n, "skeleton");
  const cond = expr(n, "if");
  if (!wait || !safeWait(wait))
    throw Error(
      issue(
        f.file,
        n.loc,
        "OSS001",
        "Use a loading flag without calls or assignments.",
      ),
    );
  if (
    ["else", "else-if", "for", "show"].some((x) => directive(n, x)) ||
    (directive(n, "if") &&
      (!cond ||
        !/^[$a-zA-Z_][\w$]*$/.test(cond) ||
        !n.props.some(
          (p) =>
            p.type === 7 &&
            p.name === "bind" &&
            p.exp?.loc.source.trim() === cond,
        )))
  )
    throw Error(
      issue(
        f.file,
        n.loc,
        "OSS003",
        "Move v-skeleton to a container. Keep access guards outside.",
      ),
    );
}
export default function ossify(options: Options = {}): Plugin & {
  api: {
    timings: Graph["timings"];
    plans: () => SkeletonPlan[];
    stats: {
      parsed: number;
      hits: number;
      pathHits: number;
      inputHits: number;
      planHits: number;
      typeQueries: number;
      services: number;
    };
  };
} {
  const config = configure(options);
  const views = new Map<string, string>();
  function intern(code: string) {
    const id = "virtual:ossify-view/" + hash(code);
    views.set(id, code);
    return id;
  }
  let dev = false,
    root = "",
    filter: ReturnType<typeof createFilter>;
  let graph: Graph;
  let profiles: Record<string, LayoutProfile> = {};
  let profilePath: string | undefined;
  const changed = new Map<string, Set<string>>();
  const entries = new Map<string, { owner: string; index: number }>();
  const owned = new Map<string, Set<string>>();
  const accept = (file: string) =>
    file.endsWith(".vue") && graph.inside(file) && filter(file);
  function forget(file: string, current = new Set<string>()) {
    owned.get(file)?.forEach((id) => {
      if (!current.has(id)) entries.delete(id);
    });
    if (current.size) owned.set(file, current);
    else owned.delete(file);
  }
  const plugin: Plugin & {
    api: {
      timings: Graph["timings"];
      plans: () => SkeletonPlan[];
      stats: Graph["stats"];
      inspect: (
        resolve: import("./graph.js").Resolve,
      ) => ReturnType<typeof inspect>;
    };
  } = {
    name: "ossify",
    enforce: "pre",
    api: {
      get timings() {
        return graph.timings;
      },
      get stats() {
        return graph.stats;
      },
      plans: () => graph.plans(),
      inspect: (resolve) => inspect(graph, accept, validate, resolve),
    },
    configResolved(c) {
      dev = c.command === "serve";
      profilePath = process.env.OSSIFY_PROFILE;
      profiles = profilePath
        ? JSON.parse(readFileSync(profilePath, "utf8"))
        : {};
      root = normalizePath(path.resolve(c.root, options.sourceRoot ?? "."));
      const redirected = c.resolve.alias.some(({ find }) =>
        typeof find === "string"
          ? "@tanstack/vue-query" === find ||
            "@tanstack/vue-query".startsWith(find + "/")
          : new RegExp(find).test("@tanstack/vue-query"),
      );
      graph = new Graph(root, config, dev, redirected);
      if (config.mode === "smart" && !config.adapters.some((a) => a.matchQuery))
        c.logger.info(
          "OSS007 Configure a query adapter to enable smart inference.",
        );
      filter = createFilter(
        config.include ?? ["**/*.vue"],
        [
          ...(options.exclude ?? []),
          normalizePath(path.resolve(c.root, c.build.outDir)) + "/**",
        ],
        { resolve: root },
      );
    },
    resolveId(id) {
      if (
        id === "virtual:ossify-fit" ||
        id === style ||
        id.startsWith(prefix) ||
        id === "virtual:ossify-runtime" ||
        views.has(id)
      )
        return "\0" + id;
      if (id.startsWith(source)) {
        const file = normalizePath(
          path.resolve(graph.physicalRoot, id.slice(source.length)),
        );
        if (graph.inside(file) && file.endsWith(".vue")) return file;
      }
    },
    async load(id, opts) {
      if (id === "\0virtual:ossify-fit") return fitSource;
      if (id === "\0virtual:ossify-runtime") return runtime;
      if (id.startsWith("\0virtual:ossify-view/"))
        return views.get(id.slice(1));
      if (id === "\0" + style) return css(config.motion);
      const entry = entries.get(id);
      if (!entry) return;
      const result = await graph.compile(
        entry.owner,
        entry.index,
        id.slice(prefix.length + 1),
        !!opts?.ssr,
        async (spec, file) => {
          const dep = await this.resolve(spec, file, { skipSelf: true });
          return dep?.external ? undefined : dep?.id;
        },
        (file) => this.addWatchFile(file),
      );
      result.warnings.forEach((w) => this.warn(w));
      const start = performance.now();
      const js = generate(
        result.tree,
        dev && !opts?.ssr,
        dev ? undefined : intern,
      );
      graph.timings.generate += performance.now() - start;
      return js;
    },
    closeBundle() {
      if (dev) {
        graph?.dispose();
        entries.clear();
        owned.clear();
        changed.clear();
      }
    },
    watchChange(file, { event }) {
      if (!dev || event !== "update") {
        const ids = graph.invalidate(file);
        if (dev && ids.size) {
          changed.set(file, ids);
          if (changed.size > 512) changed.delete(changed.keys().next().value!);
        }
      }
      if (event === "delete") forget(file);
    },
    handleHotUpdate: {
      order: "post",
      handler({ file, server, modules }) {
        if (
          modules.length &&
          modules.every((m) => m.id?.includes("type=style"))
        ) {
          graph.sources.delete(file);
          return;
        }
        const affected = new Set(modules);
        const ids = new Set([
          ...graph.invalidate(file),
          ...(changed.get(file) ?? []),
        ]);
        changed.delete(file);
        for (const id of ids) {
          const mod = server.moduleGraph.getModuleById("\0" + prefix + id);
          if (mod) {
            server.moduleGraph.invalidateModule(mod);
            affected.add(mod);
          }
        }
        return [...affected];
      },
    },
    async transform(code, file) {
      if (!accept(file)) return;
      if (config.mode === "explicit" && !code.includes("skeleton")) {
        graph.rememberInput(file, code);
        forget(file);
        return;
      }
      const f = await graph.fromCode(file, code);
      for (const skip of f.skipped)
        this.info(
          "OSS007 " +
            graph.rel(file) +
            ":" +
            skip.line +
            ":" +
            skip.column +
            " " +
            skip.reason,
        );
      const current = new Set<string>();
      if (!f.hints.length && !f.boundaries.length) {
        forget(file);
        return;
      }
      const out = new MagicString(code);
      for (const loc of f.hints) out.remove(loc.start.offset, loc.end.offset);

      const names = new Set<string>();
      f.boundaries.forEach((n, index) => {
        validate(f, n);
        const mark = directive(n, "skeleton");
        const auto = f.inferred.get(n);
        if (auto?.insert) out.appendLeft(auto.offset, auto.insert);
        const cond = directive(n, "if");
        const id = prefix + graph.id(file, n);
        let name = "OssifySkeleton" + index;
        while (code.includes(name) || names.has(name)) name += "X";
        names.add(name);
        current.add("\0" + id);
        const entry = entries.get("\0" + id);
        if (!entry) entries.set("\0" + id, { owner: file, index });
        else entry.index = index;
        out.appendLeft(
          f.setup!.loc.start.offset,
          "\nimport " + name + " from " + JSON.stringify(id) + ";\n",
        );
        const test = (auto?.condition ?? expr(n, "skeleton")!)
          .replaceAll("&", "&amp;")
          .replaceAll('"', "&quot;");
        out.prependLeft(
          n.loc.start.offset,
          "<" + name + ' v-if="' + test + '" />',
        );
        if (mark)
          out.overwrite(
            mark.loc.start.offset,
            mark.loc.end.offset,
            cond ? "" : "v-else",
          );
        if (cond)
          out.overwrite(
            cond.loc.start.offset,
            cond.loc.start.offset + 4,
            "v-else-if",
          );
      });
      forget(file, current);
      const start = performance.now();
      const profile = profiles[graph.rel(file)];
      if (profile && f.boundaries.length) {
        if (
          f.boundaries.some((node) => expr(node, "skeleton")?.trim() !== "true")
        )
          throw Error(
            "Geometry profiles require dedicated fallback components with v-skeleton=true",
          );
        if (profilePath) this.addWatchFile(profilePath);
        calibrate(out, code, graph.rel(file), profile);
      }
      const output = {
        code: out.toString(),
        map: out.generateMap({
          source: file,
          hires: true,
          includeContent: true,
        }),
      };
      graph.timings.serialize += performance.now() - start;
      return output;
    },
  };
  return plugin;
}

export { loadingIndicators, type IndicatorOptions } from "./indicators.js";
export { skeletonTemplates, type SkeletonTemplate } from "./templates.js";
