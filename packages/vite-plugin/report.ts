import { createRequire } from "node:module";
import { normalizePath } from "vite";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { version as vite } from "vite";
import { version as vue } from "vue/compiler-sfc";
import { generate } from "../vue/plan.js";
import type { Source, El } from "../vue/source.js";
import type { Graph, Resolve } from "./graph.js";
import type { Node } from "../core/index.js";
const guidance: Record<string, [string, string]> = {
  OSS001: [
    "Invalid marker or hint",
    "Use a side-effect-free condition and valid static hints.",
  ],
  OSS002: [
    "Unresolved component",
    "Import a local SFC or add a component rule.",
  ],
  OSS003: [
    "Ambiguous boundary",
    "Move v-skeleton to a container inside the access guard.",
  ],
  OSS004: [
    "Unresolved condition or slot",
    "Provide a static slot or move the condition outside the boundary.",
  ],
  OSS005: ["Expansion limit", "Reduce nested repeats or set a component rule."],
  OSS006: [
    "Uncertain CSS layout",
    "Use static classes and explicit dimensions.",
  ],
  OSS007: ["Skipped inference", "Set an explicit loading condition."],
  OSS008: [
    "Invalid configuration",
    "Check the plugin options and supported versions.",
  ],
  OSS009: [
    "Cannot analyze source",
    "Check syntax, imports and supported template format.",
  ],
};
function diagnostic(
  graph: Graph,
  input: string,
  file: string,
  severity: "warning" | "error" | "info",
) {
  const m = input.match(/^(OSS\d{3}) (.*?):(\d+):(\d+) (.*)/);
  const code = m?.[1] ?? "OSS009";
  const [message, suggestion] = guidance[code] ?? guidance.OSS009;
  const filename = m?.[2] ?? file;
  return {
    code,
    severity,
    file: path.isAbsolute(filename) ? graph.rel(filename) : filename,
    line: Number(m?.[3] ?? 1),
    column: Number(m?.[4] ?? 1),
    ruleId: code.toLowerCase(),
    message,
    suggestion: code === "OSS009" ? suggestion : m?.[5] || suggestion,
  };
}
async function* walk(dir: string): AsyncGenerator<string> {
  for (const d of await readdir(dir, { withFileTypes: true })) {
    const file = normalizePath(path.join(dir, d.name));
    if (d.isDirectory() && !["node_modules", ".git", ".vite"].includes(d.name))
      yield* walk(file);
    else if (d.isFile() && file.endsWith(".vue")) yield file;
  }
}
function fallbackCount(nodes: Node[]): number {
  return nodes.reduce(
    (sum, n) =>
      sum + Number(n.evidence === "fallback") + fallbackCount(n.children),
    0,
  );
}
export async function inspect(
  graph: Graph,
  accept: (file: string) => boolean,
  validate: (f: Source, n: El) => void,
  resolve: Resolve,
  explain = false,
) {
  const explanations: Array<
    Pick<Node, "origin" | "ruleId" | "evidence"> & {
      id: string;
      reason: string;
    }
  > = [];
  function describe(nodes: Node[], id: string) {
    for (const { origin, evidence, ruleId, children } of nodes) {
      explanations.push({
        origin,
        evidence,
        ruleId,
        id,
        reason:
          reasons[ruleId] ??
          "Preserve the static element or requested placeholder geometry.",
      });
      describe(children, id);
    }
  }
  const start = performance.now();
  const modules = new Set<string>();
  const diagnostics = new Map<string, ReturnType<typeof diagnostic>>();
  const counts = {
    found: 0,
    created: 0,
    skipped: 0,
    uniqueModules: 0,
    fallbacks: 0,
  };
  for await (const file of walk(graph.root)) {
    if (!accept(file)) continue;
    function record(input: unknown, severity: "warning" | "error" | "info") {
      const d = diagnostic(
        graph,
        input instanceof Error ? input.message : String(input),
        file,
        severity,
      );
      diagnostics.set(JSON.stringify(d), d);
    }
    let f: Source;
    try {
      f = await graph.get(file);
    } catch (e) {
      record(e, "error");
      continue;
    }
    for (const skipped of f.skipped) {
      counts.found++;
      counts.skipped++;
      record(
        "OSS007 " +
          graph.rel(file) +
          ":" +
          skipped.line +
          ":" +
          skipped.column +
          " " +
          skipped.reason,
        "info",
      );
    }
    for (const [index, n] of f.boundaries.entries()) {
      counts.found++;
      try {
        validate(f, n);
        const id = graph.id(file, n);
        const { tree, warnings } = await graph.compile(
          file,
          index,
          id,
          false,
          resolve,
          () => {},
        );
        for (const w of warnings) record(w, "warning");
        if (!modules.has(id)) {
          const now = performance.now();
          if (explain) describe(tree.roots, id);
          generate(tree);
          graph.timings.generate += performance.now() - now;
          counts.fallbacks += fallbackCount(tree.roots);
          modules.add(id);
        }
        counts.created++;
      } catch (e) {
        counts.skipped++;
        record(e, "error");
      }
    }
  }
  if (
    graph.config.mode === "smart" &&
    !graph.config.adapters.some((a) => a.matchQuery)
  ) {
    const info = diagnostic(
      graph,
      "OSS007 .:1:1 Configure a query adapter to enable smart inference.",
      ".",
      "info",
    );
    diagnostics.set(JSON.stringify(info), info);
  }
  counts.uniqueModules = modules.size;
  const list = [...diagnostics.values()].sort((a, b) =>
    a.file < b.file
      ? -1
      : a.file > b.file
        ? 1
        : a.line - b.line ||
          a.column - b.column ||
          a.code.localeCompare(b.code),
  );
  return {
    schemaVersion: 1,
    versions: {
      ossify: createRequire(import.meta.url)("../../package.json").version,
      node: process.versions.node,
      vite,
      vue,
      typescript: graph.typeVersion ?? null,
    },
    counts,
    timingsMs: { ...graph.timings, total: performance.now() - start },
    diagnostics: list,
    ...(explain ? { explanations } : {}),
  };
}
export type Report = Awaited<ReturnType<typeof inspect>>;

const reasons: Record<string, string> = {
  "field-width": "Use the normalized field width from the size table.",
  "default-text": "Use 60% for text of unknown width.",
  "default-heading": "Use 70% for a heading of unknown width.",
  "explicit-lines":
    "Use the requested line count and shorten the final line of multiline text.",
  "multiline-field":
    "Use three lines for a long text field and shorten the final line.",
  "repeat-literal":
    "Use the array or numeric range length within expansion limits.",
  length: "Use the length of the static text in character units.",
  "type-literal": "Use the width of the inferred literal type.",
  "responsive-text":
    "Use container width to select extra lines for a text fragment.",
  "adapter-page-size": "Use the page size reported by the query adapter.",
  "type-tuple": "Use the inferred tuple length.",
  "repeat-explicit": "Use the explicit repeat count.",
  "repeat-map":
    "Estimate cardinality from the literal receiver of map without evaluating its callback.",
  "repeat-single":
    "Show one representative when the collection length is unknown.",
  "repeat-fill": "Fit complete rows in an independently sized column.",
  "repeat-estimate":
    "Use the configured fallback count within the remaining repeat budget.",
  "component-rule": "Use the configured component shape and dimensions.",
  "modal-panel":
    "Project the proven open modal content as an inert in-flow panel.",
  "adapter-component": "Use the matching UI adapter rule.",
  "replaced-selector":
    "Tag-specific styles may be lost on the inert replacement.",
  budget: "Replace the subtree to stay within the expansion budget.",
  unknown: "Use one block because no local component could be analyzed.",
  depth: "Stop at a recursive edge or the depth limit.",
  "dynamic-slot": "Use a block for an unresolved slot.",
  "table-fallback":
    "Add valid table structure around a local placeholder within the node budget.",
  "conditional-fallback": "Reserve space for omitted conditional content.",
  inert: "Replace interactive or external content with an inert shape.",
};
