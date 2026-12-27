import { createServer, normalizePath } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify, { vueQueryAdapter } from "../dist/vite-plugin/index.js";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { generate, variants } from "./project.mjs";
const results = [];
mkdirSync("docs/results", { recursive: true });
async function run(size, mode) {
  const root = mkdtempSync(join(process.cwd(), "hot-"));
  generate(root, size, mode);
  const plugin = ["base", "manual"].includes(mode)
    ? null
    : ossify(
        mode === "smart"
          ? { mode: "smart", adapters: [vueQueryAdapter()] }
          : mode === "types"
            ? { typeAnalysis: "on-demand" }
            : {},
      );
  let own = 0;
  // Time the plugin hooks including awaited file reads and Vite resolution.
  if (plugin)
    for (const key of ["transform", "load", "handleHotUpdate"]) {
      const hook = plugin[key];
      const original = hook.handler ?? hook;
      const measured = async function (...args) {
        const start = performance.now();
        try {
          return await original.apply(this, args);
        } finally {
          own += performance.now() - start;
        }
      };
      plugin[key] = hook.handler ? { ...hook, handler: measured } : measured;
    }
  const server = await createServer({
    root,
    configFile: false,
    plugins: [plugin, vue()],
    logLevel: "error",
    server: {
      middlewareMode: true,
      watch: null,
      hmr: false,
      preTransformRequests: false,
    },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const request = (url) =>
      server.transformRequest(url.replace("/@id/__x00__", ""));
    const page = await request("/Page0.vue");
    const skeleton = page.code.match(
      /["']([^"']*virtual:ossify\/[a-f0-9]+)["']/,
    )?.[1];
    if (plugin) assert(skeleton, page.code);
    await request("/Row0.vue");
    if (skeleton) await request(skeleton);
    const file = normalizePath(join(root, "Row0.vue"));
    const source = readFileSync(file, "utf8");
    for (let i = -3; i < 50; i++) {
      const code = source.replace(
        'class="row"',
        'class="row rev' + (i + 3) + '"',
      );
      writeFileSync(file, code);
      const modules = [...server.moduleGraph.getModulesByFile(file)];
      const before = plugin ? { ...plugin.api.stats } : {};
      own = 0;
      const start = performance.now();
      const affected = plugin
        ? await plugin.handleHotUpdate.handler({
            file,
            server,
            modules,
            timestamp: Date.now(),
            read: async () => code,
          })
        : modules;
      for (const m of affected) server.moduleGraph.invalidateModule(m);
      const leaf = await request("/Row0.vue");
      assert(leaf.code.includes("rev" + (i + 3)));
      if (skeleton) {
        const updated = await request(skeleton);
        assert(updated.code.includes("rev" + (i + 3)));
      }
      const elapsed = performance.now() - start;
      if (i >= 0)
        results.push({
          size,
          mode,
          i,
          own,
          elapsed,
          stats: plugin
            ? Object.fromEntries(
                Object.entries(plugin.api.stats).map(([k, v]) => [
                  k,
                  v - before[k],
                ]),
              )
            : null,
        });
    }
    console.log(
      size,
      mode,
      "p95",
      results
        .slice(-50)
        .map((r) => r.own)
        .sort((a, b) => a - b)[47],
    );
    writeFileSync("docs/results/updates.json", JSON.stringify(results));
  } finally {
    await server.close();
    rmSync(root, { recursive: true });
  }
}
for (const size of [50, 500, 2000])
  for (const mode of variants) await run(size, mode);
