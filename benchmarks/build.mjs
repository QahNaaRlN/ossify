import { build } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify, { vueQueryAdapter } from "../dist/vite-plugin/index.js";
import { gzipSync } from "node:zlib";
import { generate } from "./project.mjs";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
const [size, mode] = process.argv.slice(2);
const root = mkdtempSync(join(process.cwd(), "bench-"));
try {
  generate(root, +size, mode);
  const plugin = ["base", "manual"].includes(mode)
    ? null
    : ossify(
        mode === "smart"
          ? { mode: "smart", adapters: [vueQueryAdapter()] }
          : mode === "types"
            ? { typeAnalysis: "on-demand" }
            : {},
      );
  const start = performance.now();
  const { output } = await build({
    configFile: false,
    root,
    plugins: [plugin, vue()],
    logLevel: "error",
    build: { write: false, reportCompressedSize: false },
  });
  const ms = performance.now() - start;
  const files = output.map((f) =>
    Buffer.from(f.type === "chunk" ? f.code : f.source),
  );
  const sizeOf = (fn) => files.reduce((s, f) => s + fn(f).length, 0);
  const generated = files.reduce(
    (s, f) => s + (f.toString().match(/data-ossify/g)?.length || 0),
    0,
  );
  assert.equal(plugin?.api.plans().length ?? 0, plugin ? +size / 5 : 0);
  if (plugin) assert(generated > 0);
  if (mode === "types") assert(plugin.api.stats.typeQueries > 0);
  console.log(
    JSON.stringify({
      ms,
      peakKiB: process.resourceUsage().maxRSS,
      bytes: sizeOf((x) => x),
      gzip: sizeOf(gzipSync),
      generated,
      stats: plugin?.api.stats,
      timings: plugin?.api.timings,
    }),
  );
} finally {
  rmSync(root, { recursive: true });
}
