import {
  toSkeletonPlan,
  type Projection,
  type SerializedSkeletonPlan,
} from "../core/schema.js";
export {
  toSkeletonPlan,
  type SerializedSkeletonPlan,
  type Projection,
  type Layout,
  type SkeletonNode,
} from "../core/schema.js";
import { fitSource } from "./responsive.js";
export { measureFlow, type FlowSample } from "./flow.js";
import { readFileSync } from "node:fs";
export { layoutSignature } from "./calibrate.js";
import { layoutSignature, calibrate, type LayoutProfile } from "./calibrate.js";
export type { LayoutProfile };
export { measureLayout } from "./measure.js";
import { normalizePath, version as viteVersion } from "vite";
import { version as vueVersion } from "vue/compiler-sfc";
import { checkVersions, localTypeVersion } from "./compatibility.js";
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
export type { Options, Options as OssifyOptions, SkeletonPlan };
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
    clearCache: () => void;
    cacheSizes: () => ReturnType<Graph["sizes"]>;
    timings: Graph["timings"];
    plans: () => SkeletonPlan[];
    skeletonPlans: (mode?: Projection) => SerializedSkeletonPlan[];
    stats: {
      parsed: number;
      hits: number;
      pathHits: number;
      inputHits: number;
      planHits: number;
      retainedUpdates: number;
      typeQueries: number;
      fieldHits: number;
      moduleHits: number;
      services: number;
    };
  };
} {
  const config = configure(options);
  // Only share exact importer/specifier pairs within one production environment.
  // Watch mode must re-run the resolver when aliases or files change.
  let shareImports = false;
  let sourceMaps = true;
  let imports = new WeakMap<object, Map<string, Promise<string | undefined>>>();
  // A plan already belongs to one environment and one SSR/client target.
  // Weak keys release the generated virtual module with its plan.
  let modules = new WeakMap<SkeletonPlan, string>();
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
  const profiled = new Map<string, Set<string>>();
  function refreshProfiles() {
    profiles = profilePath ? JSON.parse(readFileSync(profilePath, "utf8")) : {};
  }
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
  type LoadContext = ThisParameterType<
    Exclude<NonNullable<Plugin["load"]>, { handler: unknown }>
  >;
  async function compileBoundary(
    context: Pick<
      LoadContext,
      "resolve" | "addWatchFile" | "warn" | "environment"
    >,
    owner: string,
    index: number,
    key: string,
    ssr: boolean,
    binding?: string,
  ) {
    const result = await graph.compile(
      owner,
      index,
      key,
      ssr,
      (spec, file) => {
        const resolve = async () => {
          const dep = await context.resolve(spec, file, { skipSelf: true });
          return dep?.external ? undefined : dep?.id;
        };
        if (!shareImports || !context.environment) return resolve();
        let map = imports.get(context.environment);
        if (!map) imports.set(context.environment, (map = new Map()));
        const key = (ssr ? "s" : "c") + file + "\0" + spec;
        const hit = map.get(key);
        if (hit) return hit;
        if (map.size >= 1024) map.delete(map.keys().next().value!);
        const pending = resolve();
        map.set(key, pending);
        return pending;
      },
      (file) => context.addWatchFile(file),
      context.environment,
    );
    result.warnings.forEach((w) => context.warn(w));
    if (dev && !binding) {
      const cached = modules.get(result.tree);
      if (cached !== undefined) {
        graph.stats.moduleHits++;
        return cached;
      }
    }
    const start = performance.now();
    const js = generate(
      result.tree,
      dev && !ssr,
      dev ? undefined : intern,
      binding,
      binding ? result.bindings : undefined,
    );
    if (dev && !binding) modules.set(result.tree, js);
    graph.timings.generate += performance.now() - start;
    return js;
  }
  const plugin: Plugin & {
    api: {
      clearCache: () => void;
      cacheSizes: () => ReturnType<Graph["sizes"]>;
      timings: Graph["timings"];
      plans: () => SkeletonPlan[];
      skeletonPlans: (mode?: Projection) => SerializedSkeletonPlan[];
      stats: Graph["stats"];
      inspect: (
        resolve: import("./graph.js").Resolve,
        explain?: boolean,
      ) => ReturnType<typeof inspect>;
    };
  } = {
    name: "ossify",
    enforce: "pre",
    api: {
      clearCache() {
        graph.clearCache();
        imports = new WeakMap();
        modules = new WeakMap();
      },
      cacheSizes: () => graph.sizes(),
      get timings() {
        return graph.timings;
      },
      get stats() {
        return graph.stats;
      },
      plans: () => graph.plans(),
      skeletonPlans: (mode) =>
        graph.plans().map((tree) => toSkeletonPlan(tree, mode)),
      inspect: (resolve, explain) =>
        inspect(graph, accept, validate, resolve, explain),
    },
    configResolved(c) {
      dev = c.command === "serve";
      sourceMaps = dev || c.build.sourcemap !== false;
      shareImports = !dev && !c.build.watch;
      imports = new WeakMap();
      profilePath = process.env.OSSIFY_PROFILE;
      if (profilePath) profilePath = normalizePath(path.resolve(profilePath));
      refreshProfiles();
      root = normalizePath(path.resolve(c.root, options.sourceRoot ?? "."));
      checkVersions(
        viteVersion,
        vueVersion,
        config.typeAnalysis === "on-demand"
          ? localTypeVersion(root)
          : undefined,
      );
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
    resolveId: {
      filter: { id: /^virtual:ossify/ },
      handler(id) {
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
    },
    load: {
      filter: { id: /^\0virtual:ossify/ },
      async handler(id, opts) {
        if (id === "\0virtual:ossify-fit") return fitSource;
        if (id === "\0virtual:ossify-runtime") return runtime;
        if (id.startsWith("\0virtual:ossify-view/"))
          return views.get(id.slice(1));
        if (id === "\0" + style) return css(config.motion);
        const entry = entries.get(id);
        if (!entry) return;
        return compileBoundary(
          this,
          entry.owner,
          entry.index,
          id.slice(prefix.length + 1),
          !!opts?.ssr,
        );
      },
    },
    closeBundle() {
      imports.delete(this.environment);
      if (dev) {
        graph?.dispose();
        entries.clear();
        owned.clear();
        changed.clear();
        profiled.clear();
        views.clear();
        modules = new WeakMap();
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
      if (file === profilePath && event !== "delete") refreshProfiles();
      if (event === "delete") {
        forget(file);
        profiled.delete(file);
      }
    },
    handleHotUpdate: {
      order: "post",
      async handler({ file, server, modules, read }) {
        if (file === profilePath) refreshProfiles();
        const owners = [...profiled].filter(
          ([, deps]) => file === profilePath || deps.has(file),
        );
        if (
          !owners.length &&
          modules.length &&
          modules.every((m) => m.id?.includes("type=style"))
        ) {
          graph.sources.delete(file);
          return;
        }
        if (
          !owners.length &&
          !profilePath &&
          !changed.has(file) &&
          !owned.has(file) &&
          (await graph.retainLeaf(file, read))
        )
          return modules;
        const affected = new Set(modules);
        for (const [owner] of owners) {
          const mod = server.moduleGraph.getModuleById(owner);
          if (mod) {
            server.moduleGraph.invalidateModule(mod);
            affected.add(mod);
          }
        }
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
    transform: {
      filter: { id: /\.vue$/ },
      async handler(code, file, opts) {
        if (!accept(file)) return;
        profiled.delete(file);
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
        for (const [index, n] of f.boundaries.entries()) {
          validate(f, n);
          const mark = directive(n, "skeleton");
          const auto = f.inferred.get(n);
          if (auto?.insert) out.appendLeft(auto.offset, auto.insert);
          const cond = directive(n, "if");
          const id = prefix + graph.id(file, n);
          let name = "OssifySkeleton" + index;
          while (code.includes(name) || names.has(name)) name += "X";
          names.add(name);
          // Production can import the shared view directly. Scoped owners
          // need a separate module to avoid self-imports. Keep HMR on its
          // independently invalidatable boundary module.
          if (shareImports && this.environment && !f.scoped) {
            const direct = await compileBoundary(
              this,
              file,
              index,
              id.slice(prefix.length),
              !!opts?.ssr,
              name,
            );
            out.appendLeft(f.setup!.loc.start.offset, "\n" + direct + "\n");
          } else {
            current.add("\0" + id);
            const entry = entries.get("\0" + id);
            if (!entry) entries.set("\0" + id, { owner: file, index });
            else entry.index = index;
            out.appendLeft(
              f.setup!.loc.start.offset,
              "\nimport " + name + " from " + JSON.stringify(id) + ";\n",
            );
          }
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
        }
        forget(file, current);
        const start = performance.now();
        const profile = profiles[graph.rel(file)];
        if (profile && f.boundaries.length) {
          if (
            f.boundaries.some(
              (node) => expr(node, "skeleton")?.trim() !== "true",
            )
          )
            throw Error(
              "Geometry profiles require dedicated fallback components with v-skeleton=true",
            );
          if (profilePath) this.addWatchFile(profilePath);
          const deps = new Set([file]);
          profiled.set(file, deps);
          if (profile.signature) {
            for (const [i, n] of f.boundaries.entries()) {
              await graph.compile(
                file,
                i,
                graph.id(file, n),
                !!opts?.ssr,
                async (spec, from) => {
                  const dep = await this.resolve(spec, from, {
                    skipSelf: true,
                  });
                  return dep?.external ? undefined : dep?.id;
                },
                (dep) => {
                  deps.add(dep);
                  this.addWatchFile(dep);
                },
              );
            }
          }
          if (
            profile.signature &&
            profile.signature === layoutSignature(root, deps, { file, code })
          ) {
            calibrate(out, code, graph.rel(file), profile);
          } else
            this.warn(
              "OSS006 " +
                graph.rel(file) +
                ":1:1 Missing or stale layout signature. Measure again to enable the profile.",
            );
        }
        const output = {
          code: out.toString(),
          map: sourceMaps
            ? out.generateMap({
                source: file,
                hires: true,
                includeContent: true,
              })
            : null,
        };
        graph.timings.serialize += performance.now() - start;
        return output;
      },
    },
  };
  return plugin;
}

export { loadingIndicators, type IndicatorOptions } from "./indicators.js";
export { skeletonTemplates, type SkeletonTemplate } from "./templates.js";
