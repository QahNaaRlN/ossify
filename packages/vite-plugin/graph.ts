import { exportedCollection } from "../vue/array-facts.js";
import { parse as parseModule } from "@babel/parser";
import { realpathSync } from "node:fs";
import { normalizePath } from "vite";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { version } from "vue/compiler-sfc";
import { read, type Source, type El } from "../vue/source.js";
import { plan } from "../vue/plan.js";
import { createProvider, type FieldFacts } from "../vue/types.js";
import type { Config, SkeletonPlan } from "../core/index.js";
// Follow explicit ESM re-exports only. Never load a module through the runtime.
function reexports(source: string) {
  const links = new Map<string, { source: string; name: string }>();
  try {
    for (const statement of parseModule(source, {
      sourceType: "module",
      plugins: ["typescript"],
    }).program.body) {
      if (
        statement.type !== "ExportNamedDeclaration" ||
        !statement.source ||
        statement.exportKind === "type"
      )
        continue;
      for (const binding of statement.specifiers) {
        if (
          binding.type !== "ExportSpecifier" ||
          binding.exportKind === "type" ||
          binding.exported.type !== "Identifier"
        )
          continue;
        links.set(binding.exported.name, {
          source: statement.source.value,
          name:
            binding.local.type === "Identifier"
              ? binding.local.name
              : binding.local.value,
        });
      }
    }
  } catch {
    links.clear();
  }
  return links;
}

export type Resolve = (id: string, file: string) => Promise<string | undefined>;
export const hash = (s: string) =>
  createHash("sha256").update(s).digest("hex").slice(0, 20);
type Result = {
  tree: SkeletonPlan;
  warnings: string[];
  bindings?: Map<string, string>;
};
type Job = {
  promise: Promise<Result>;
  deps: Set<string>;
  absent?: Set<string>;
  value?: Result;
};
export class Graph {
  readonly stats = {
    parsed: 0,
    hits: 0,
    pathHits: 0,
    inputHits: 0,
    planHits: 0,
    retainedUpdates: 0,
    typeQueries: 0,
    fieldHits: 0,
    moduleHits: 0,
    services: 0,
  };
  readonly timings = {
    read: 0,
    parse: 0,
    resolve: 0,
    types: 0,
    plan: 0,
    generate: 0,
    serialize: 0,
  };
  readonly sources = new Map<
    string,
    { hash?: string; promise: Promise<Source> }
  >();
  private paths = new Map<string, Promise<string>>();
  private inputs = new Map<string, string>();
  // Retain a bounded window of unmarked build inputs, without parsing them.
  rememberInput(file: string, code: string) {
    this.active();
    file = normalizePath(file);
    if (this.live || this.sources.has(file) || code.length > 65536) return;
    this.inputs.set(file, code);
    if (this.inputs.size > 512)
      this.inputs.delete(this.inputs.keys().next().value!);
  }
  private physical(file: string) {
    this.active();
    const previous = this.paths.get(file);
    if (previous) {
      this.stats.pathHits++;
      return previous;
    }
    const pending = realpath(file).then(normalizePath);
    this.paths.set(file, pending);
    if (this.paths.size > 512)
      this.paths.delete(this.paths.keys().next().value!);
    pending.catch(() => {
      if (this.paths.get(file) === pending) this.paths.delete(file);
    });
    return pending;
  }
  // Vite may still serve a module after its heavyweight plan has been evicted.
  // Keep only its file edges until that module changes or the server closes.
  private unloaded = new Map<string, Set<string>>();
  private jobs = new Map<string, Job>();
  private reverse = new Map<string, Set<string>>();
  private fieldCache = new Map<
    string,
    { source: Source; value: FieldFacts; missing: string[] }
  >();
  private provider?: ReturnType<typeof createProvider>;
  get typeVersion() {
    return this.provider?.version;
  }
  private attempted = false;
  private disposed = false;
  private revision = 0;
  private environments = new WeakMap<object, number>();
  private nextEnvironment = 0;
  private environmentKey(environment?: object) {
    if (!environment) return 0;
    let id = this.environments.get(environment);
    if (id === undefined)
      this.environments.set(environment, (id = ++this.nextEnvironment));
    return id;
  }
  private active() {
    if (this.disposed) throw new Error("Ossify graph disposed");
  }
  sizes() {
    return {
      fields: this.fieldCache.size,
      sources: this.sources.size,
      inputs: this.inputs.size,
      paths: this.paths.size,
      relative: this.relativePaths.size,
      plans: this.jobs.size,
      evicted: this.unloaded.size,
      reverse: this.reverse.size,
      edges: [...this.reverse.values()].reduce((sum, ids) => sum + ids.size, 0),
    };
  }
  private signature: string;
  readonly physicalRoot: string;
  constructor(
    readonly root: string,
    readonly config: Config,
    private readonly live = false,
    private readonly redirected = false,
  ) {
    // A Windows temp directory can use an 8.3 alias. Vite resolves imports
    // using long names, and realpath also expands symlinked project roots.
    this.physicalRoot = normalizePath(realpathSync.native(root));
    this.signature = hash(
      JSON.stringify([
        1,
        version,
        "rules-4",
        {
          ...config,
          adapters: config.adapters.map(({ name, version }) => [name, version]),
        },
      ]),
    );
  }
  private relativePaths = new Map<string, string>();
  rel = (file: string) => {
    const known = this.relativePaths.get(file);
    if (known !== undefined) return known;
    let rel = path.relative(this.root, file).split(path.sep).join("/");
    if (
      this.physicalRoot !== this.root &&
      (rel === ".." || rel.startsWith("../") || path.isAbsolute(rel))
    )
      rel = path.relative(this.physicalRoot, file).split(path.sep).join("/");
    if (this.disposed) return rel;
    if (this.relativePaths.size >= 1024)
      this.relativePaths.delete(this.relativePaths.keys().next().value!);
    this.relativePaths.set(file, rel);
    return rel;
  };
  inside = (file: string) => {
    const rel = this.rel(file);
    return (
      !path.isAbsolute(rel) &&
      rel !== ".." &&
      !rel.startsWith("../") &&
      !rel.split("/").includes("node_modules")
    );
  };
  // Equal markup can refer to different bindings in a loop or scoped slot.
  // Keep the original key for unscoped boundaries and avoid source offsets.
  private lexicalScopes = new WeakMap<El, string>();
  id(file: string, n: El) {
    return hash(
      this.rel(file) + "#" + n.loc.source + (this.lexicalScopes.get(n) ?? ""),
    );
  }
  private parse(file: string, code: string) {
    const start = performance.now();
    this.stats.parsed++;
    try {
      const source = read(file, code, this.config, this.redirected);
      for (const boundary of source.boundaries) {
        const locals = source.localsAt.get(boundary);
        if (locals?.length)
          this.lexicalScopes.set(boundary, "\0" + JSON.stringify(locals));
      }
      return source;
    } finally {
      this.timings.parse += performance.now() - start;
    }
  }
  private remember(
    file: string,
    value: { hash?: string; promise: Promise<Source> },
  ) {
    this.sources.set(file, value);
    if (this.sources.size > 512)
      this.sources.delete(this.sources.keys().next().value!);
    value.promise.catch(() => {
      if (this.sources.get(file) === value) this.sources.delete(file);
    });
  }
  fromCode(file: string, code: string) {
    this.active();
    file = normalizePath(file);
    const previous = this.sources.get(file),
      digest = hash(code);
    if (previous?.hash === digest) {
      this.stats.hits++;
      return previous.promise;
    }
    if (previous?.hash) this.invalidate(file);
    const promise = Promise.resolve(this.parse(file, code));
    this.remember(file, { hash: digest, promise });
    return promise;
  }
  get(file: string): Promise<Source> {
    this.active();
    file = normalizePath(file);
    const hit = this.sources.get(file);
    if (hit) {
      this.stats.hits++;
      return hit.promise;
    }
    const start = performance.now();
    const input = this.inputs.get(file);
    if (input !== undefined) {
      this.inputs.delete(file);
      this.stats.inputHits++;
      return this.fromCode(file, input);
    }
    const promise = readFile(file, "utf8").then((code) => {
      this.timings.read += performance.now() - start;
      const entry = this.sources.get(file);
      if (entry?.promise === promise) entry.hash = hash(code);
      return this.parse(file, code);
    });
    this.remember(file, { promise });
    return promise;
  }
  private drop(key: string, keepLinks = false) {
    const deps = this.jobs.get(key)?.deps ?? this.unloaded.get(key);
    if (!deps) return;
    this.jobs.delete(key);
    if (this.live && keepLinks) {
      this.unloaded.set(key, deps);
      return;
    }
    this.unloaded.delete(key);
    for (const file of deps) {
      const links = this.reverse.get(file);
      links?.delete(key);
      if (!links?.size) this.reverse.delete(file);
    }
  }
  // Only for dev leaf updates. A changed owner, resolver, type or profile
  // must still use the full invalidation path. Never suppress Vue's own HMR.
  async retainLeaf(file: string, load: () => string | Promise<string>) {
    file = normalizePath(file);
    const previous = this.sources.get(file);
    if (
      !this.live ||
      !previous?.hash ||
      !this.reverse.has(file) ||
      !file.endsWith(".vue") ||
      this.config.mode !== "explicit" ||
      this.config.typeAnalysis === "on-demand" ||
      this.config.adapters.length
    )
      return false;
    try {
      const [source, code] = await Promise.all([previous.promise, load()]);
      if (this.sources.get(file) !== previous || source.boundaries.length)
        return false;
      const digest = hash(code);
      if (digest !== previous.hash) {
        // Only equal-width simple names inside static v-on bindings are
        // irrelevant. Preserve all offsets and compare every other byte.
        if (!source.root || code.length > 65536) return false;
        const edits: [number, number, string][] = [];
        function visit(nodes: NonNullable<Source["root"]>["children"]) {
          for (const n of nodes) {
            if (n.type !== 1) continue;
            for (const p of n.props) {
              if (
                p.type !== 7 ||
                p.name !== "on" ||
                p.arg?.type !== 4 ||
                !p.arg.isStatic ||
                p.exp?.type !== 4
              )
                continue;
              const { start, end, source: old } = p.exp.loc;
              const next = code.slice(start.offset, end.offset);
              const simple = /^[A-Za-z_$][\w$]*$/;
              if (next !== old && simple.test(old) && simple.test(next))
                edits.push([start.offset, end.offset, old]);
            }
            visit(n.children);
          }
        }
        visit(source.root.children);
        if (!edits.length) return false;
        let cursor = 0;
        const restored: string[] = [];
        for (const [start, end, old] of edits) {
          restored.push(code.slice(cursor, start), old);
          cursor = end;
        }
        restored.push(code.slice(cursor));
        if (hash(restored.join("")) !== previous.hash) return false;
        const updated = this.parse(file, code);
        this.remember(file, {
          hash: digest,
          promise: Promise.resolve(updated),
        });
      }
      this.stats.retainedUpdates++;
      return true;
    } catch {
      // Invalid source or a file disappearing during read is handled as usual.
      return false;
    }
  }
  invalidate(file: string) {
    this.revision++;
    file = normalizePath(file);
    this.inputs.delete(file);
    if (this.fieldCache.size)
      for (const [key, record] of this.fieldCache) {
        if (
          normalizePath(record.source.file) === file ||
          record.missing.includes(file) ||
          record.value.dependencies.some((d) => normalizePath(d) === file)
        )
          this.fieldCache.delete(key);
      }
    this.paths.clear();
    this.sources.delete(file);
    if (
      !this.reverse.has(file) &&
      !file.endsWith(".vue") &&
      !file.endsWith("tsconfig.json")
    )
      return new Set<string>();
    if (file === normalizePath(path.join(this.root, "tsconfig.json"))) {
      this.provider?.dispose();
      this.provider = undefined;
      this.attempted = false;
    } else if (this.provider) this.provider.invalidate(file);
    const ids = new Set<string>();
    for (const key of [...(this.reverse.get(file) ?? [])]) {
      ids.add(key.split(":")[1]);
      this.drop(key);
    }
    return ids;
  }
  plans() {
    return [...this.jobs.values()].flatMap((j) =>
      j.value ? [j.value.tree] : [],
    );
  }
  // Forget cached work without disconnecting virtual modules still in Vite.
  // Pending jobs retry against fresh snapshots on their next await.
  clearCache() {
    this.revision++;
    for (const key of this.jobs.keys()) this.drop(key, true);
    this.provider?.dispose();
    this.provider = undefined;
    this.attempted = false;
    this.fieldCache.clear();

    this.inputs.clear();
    this.paths.clear();
    this.relativePaths.clear();
    this.sources.clear();
  }
  dispose() {
    this.disposed = true;
    this.clearCache();
    this.unloaded.clear();
    this.reverse.clear();
  }
  async compile(
    file: string,
    index: number,
    id: string,
    ssr: boolean,
    resolve: Resolve,
    watch: (file: string) => void,
    environment?: object,
  ) {
    file = normalizePath(file);
    for (;;) {
      this.active();
      if (!this.sources.get(file)?.hash) await this.get(file);
      this.active();
      const key = [
        this.signature,
        id,
        ssr ? "server" : "client",
        this.environmentKey(environment),
        this.sources.get(file)?.hash,
      ].join(":");
      let job = this.jobs.get(key);
      if (job) {
        this.stats.planHits++;
        this.jobs.delete(key);
        this.jobs.set(key, job);
      } else {
        if (this.unloaded.has(key)) this.drop(key);
        const deps = new Set<string>();
        const track = (target: string) => {
          target = normalizePath(target);
          if (this.jobs.get(key)?.deps !== deps) return;
          deps.add(target);
          if (!this.reverse.has(target)) this.reverse.set(target, new Set());
          this.reverse.get(target)!.add(key);
        };
        // Vite dev treats addWatchFile as a module import. Keep negative
        // edges in the graph for create events without importing missing files.
        let absent: Set<string> | undefined;
        const trackAbsent = (target: string) => {
          track(target);
          (absent ??= new Set()).add(normalizePath(target));
        };
        const warnings: string[] = [];
        const promise = Promise.resolve().then(async () => {
          const owner = await this.get(file);
          const n = owner.boundaries[index];
          if (!n || this.id(file, n) !== id)
            throw Error(
              "OSS003 " +
                this.rel(file) +
                ":1:1 Boundary changed. Reload the parent component.",
            );
          const start = performance.now();
          // Keep the proof with the plan so warm and concurrent builds
          // produce the same imports as a fresh build.
          let bindings: Map<string, string> | undefined;
          let defaults: Map<string, string> | undefined;
          const barrels = new Map<string, ReturnType<typeof reexports>>();
          const tree = await plan(owner, n, {
            config: this.config,
            id,
            relative: this.rel,
            warn: (m) => warnings.push(m),
            resolveModule: resolve,
            supportsPackage: async (name, from) => {
              const resolved = await resolve(name, from);
              if (!resolved) return false;
              const file = normalizePath(resolved.split("?")[0]);
              const [entry, version] =
                name === "vue-final-modal"
                  ? ["dist/index.es.mjs", "4.5.5"]
                  : ["dist/esm/index.js", "0.40.4"];
              if (!file.endsWith("/node_modules/" + name + "/" + entry))
                return false;
              const manifest = file.slice(0, -entry.length) + "package.json";
              track(manifest);
              try {
                const pkg = JSON.parse(await readFile(manifest, "utf8"));
                return (
                  pkg.name === name &&
                  pkg.version === version &&
                  typeof pkg.module === "string" &&
                  pkg.module.replace(/^\.\//, "") === entry
                );
              } catch {
                return false;
              }
            },
            collection: async (spec, from, name) => {
              const resolved = await resolve(spec, from);
              if (
                !resolved ||
                !this.inside(resolved) ||
                !/[.][cm]?[jt]s$/.test(resolved)
              )
                return;
              track(resolved);
              const target = await this.physical(resolved);
              if (!this.inside(target)) return;
              track(target);
              const value = exportedCollection(
                await readFile(target, "utf8"),
                name,
              );
              if (value) return { value, file: target };
            },
            resolve: async (spec, from, name = "default") => {
              const visited = new Set<string>();
              for (let hop = 0; hop <= 12; hop++) {
                const t = performance.now();
                // No reverse edge exists while the resolver is pending.
                // Retry a raced lookup before accepting either a hit or a miss.
                let resolved: string | undefined;
                let startRevision: number;
                do {
                  startRevision = this.revision;
                  resolved = await resolve(spec, from);
                  this.active();
                } while (startRevision !== this.revision);
                if (!resolved && /^\.{1,2}\//.test(spec)) {
                  const local = normalizePath(
                    path.resolve(path.dirname(from), spec),
                  );
                  if (this.inside(local)) {
                    trackAbsent(local);
                    if (!path.extname(local)) {
                      for (const ext of [
                        ".vue",
                        ".ts",
                        ".js",
                        ".mts",
                        ".mjs",
                        ".cts",
                        ".cjs",
                      ]) {
                        trackAbsent(local + ext);
                        trackAbsent(local + "/index" + ext);
                      }
                    }
                  }
                }
                this.timings.resolve += performance.now() - t;
                if (
                  !resolved ||
                  !/\.(?:vue|[cm]?[jt]s)$/.test(resolved) ||
                  !this.inside(resolved)
                )
                  return;
                track(resolved);
                const target = await this.physical(resolved);
                const physicalRelative = path.relative(
                  this.physicalRoot,
                  target,
                );
                if (
                  physicalRelative === ".." ||
                  physicalRelative.startsWith(".." + path.sep) ||
                  path.isAbsolute(physicalRelative) ||
                  !this.inside(target)
                )
                  return;
                track(target);
                if (target.endsWith(".vue")) {
                  if (name !== "default") return;
                  // Only the owner's direct default import is in scope in
                  // script setup. Keep barrels and transitive imports separate.
                  if (
                    !this.live &&
                    !owner.scoped &&
                    !hop &&
                    from === owner.file &&
                    target === normalizePath(resolved)
                  ) {
                    defaults ??= new Map(
                      [...owner.imports].map(([local, source]) => [
                        source,
                        local,
                      ]),
                    );
                    const local = defaults.get(spec);
                    if (local)
                      (bindings ??= new Map()).set(this.rel(target), local);
                  }
                  return this.get(target);
                }
                const key = target + "#" + name;
                if (visited.has(key)) return;
                visited.add(key);
                let links = barrels.get(target);
                if (!links) {
                  links = reexports(await readFile(target, "utf8"));
                  barrels.set(target, links);
                }
                const next = links.get(name);
                if (!next) return;
                spec = next.source;
                name = next.name;
                from = target;
              }
              return;
            },
            facts:
              this.config.typeAnalysis === "on-demand"
                ? async (f, field) => {
                    if (f.setup?.lang !== "ts") return;
                    const t = performance.now();
                    try {
                      this.active();
                      if (!this.attempted) {
                        this.attempted = true;
                        this.provider = createProvider(this.physicalRoot);
                        if (this.provider) this.stats.services++;
                      }
                      if (!this.provider) return;
                      const fieldKey = f.file + "\0" + field;
                      const previous = this.fieldCache.get(fieldKey);
                      if (previous?.source === f) {
                        this.stats.fieldHits++;
                        previous.missing.forEach(trackAbsent);
                        previous.value.dependencies.forEach(track);
                        return previous.value;
                      }
                      this.stats.typeQueries++;
                      const missing = new Set<string>();
                      const result = this.provider.facts(f, field, (path) =>
                        missing.add(normalizePath(path)),
                      );
                      missing.forEach(trackAbsent);
                      if (result && this.jobs.get(key)?.deps === deps) {
                        if (this.fieldCache.size >= 512)
                          this.fieldCache.delete(
                            this.fieldCache.keys().next().value!,
                          );
                        this.fieldCache.set(fieldKey, {
                          source: f,
                          value: result,
                          missing: [...missing],
                        });
                      }
                      result?.dependencies.forEach(track);
                      return result;
                    } catch {
                      return undefined;
                    } finally {
                      this.timings.types += performance.now() - t;
                    }
                  }
                : undefined,
          });
          this.timings.plan += performance.now() - start;
          if (absent) {
            const current = this.jobs.get(key);
            if (current?.deps === deps) current.absent = absent;
          }
          return { tree, warnings, bindings };
        });
        job = { promise, deps };
        this.jobs.set(key, job);
        track(file);
      }
      try {
        const result = await job.promise;
        if (this.jobs.get(key) !== job) continue;
        job.value = result;
        for (const target of job.deps)
          if (target !== file && (!this.live || !job.absent?.has(target)))
            watch(target);
        if (this.jobs.size > 512)
          for (const [k, v] of this.jobs) {
            if (v.value && k !== key) this.drop(k, true);
            if (this.jobs.size <= 512) break;
          }
        return result;
      } catch (error) {
        if (this.jobs.get(key) !== job) continue;
        this.drop(key, true);
        throw error;
      }
    }
  }
}
