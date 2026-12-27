import { createServer, normalizePath } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify from "../../dist/vite-plugin/index.js";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
mkdirSync("artifacts/v2", { recursive: true });
const root = mkdtempSync(resolve("artifacts/v2", "cache-"));
const leaf = normalizePath(resolve(root, "Leaf.vue"));
const render = (handler, cls = "first") =>
  `<script setup>function save(){} function send(){}</script><template><button @click="${handler}" class="${cls}">Text</button></template>`;
writeFileSync(leaf, render("save"));
writeFileSync(
  resolve(root, "App.vue"),
  '<script setup>import Leaf from "./Leaf.vue"</script><template><Leaf v-skeleton="true"/></template>',
);
async function start() {
  const plugin = ossify();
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
  const request = (url) =>
    server.transformRequest(url.replace("/@id/__x00__", ""));
  const owner = await request("/App.vue");
  const view = owner.code.match(
    /["']([^"']*virtual:ossify\/[a-f0-9]+)["']/,
  )?.[1];
  assert(view);
  await request("/Leaf.vue");
  await request(view);
  return { server, plugin, view, request };
}
const { server, plugin, view, request } = await start();
const times = [];
let closed = false;
try {
  async function update(code, expected) {
    const before = plugin.api.plans()[0];
    writeFileSync(leaf, code);
    const modules = [...server.moduleGraph.getModulesByFile(leaf)];
    const t = performance.now();
    const affected = await plugin.handleHotUpdate.handler({
      file: leaf,
      modules,
      read: times.length % 2 ? async () => code : () => code,
      server,
      timestamp: Date.now(),
    });
    times.push(performance.now() - t);
    const virtual = affected.some((m) => m.id?.includes("virtual:ossify/"));
    assert.equal(
      virtual,
      !expected,
      "unexpected virtual invalidation for " + code,
    );
    assert(
      affected.some((m) => m.id === leaf),
      "Vue leaf must update",
    );
    for (const m of affected) server.moduleGraph.invalidateModule(m);
    const updated = await request("/Leaf.vue");
    await request(view);
    assert.equal(plugin.api.plans()[0] === before, expected);
    return updated.code;
  }
  const mod = server.moduleGraph.getModuleById(
    "\0" + view.slice(view.indexOf("virtual:ossify/")),
  );
  assert(mod);
  server.moduleGraph.invalidateModule(mod);
  await request(view);
  assert.equal(plugin.api.stats.moduleHits, 1);
  await update(render("save"), true);
  assert.match(await update(render("send"), true), /\.send|: send/);
  await update(render("save", "other"), false);
  assert(JSON.stringify(plugin.api.skeletonPlans()).includes("other"));
  await update(render("send", "third"), false);
  await update(render("send()", "third"), false);
  await update(render("save", "other"), false);
  const count = Number(process.env.OSSIFY_EDITS ?? 20);
  for (let i = 0; i < count; i++)
    await update(render(i % 2 ? "save" : "send", "other"), true);
  assert.equal(plugin.api.stats.retainedUpdates, count + 2);
  const warm = plugin.api.skeletonPlans();
  await server.close();
  closed = true;
  const cold = await start();
  try {
    assert.deepEqual(warm, cold.plugin.api.skeletonPlans());
  } finally {
    await cold.server.close();
  }
  times.sort((a, b) => a - b);
  const summary = {
    events: times.length,
    p95HookMs: times[Math.ceil(times.length * 0.95) - 1],
    stats: plugin.api.stats,
    timings: plugin.api.timings,
    heap: process.memoryUsage().heapUsed,
  };
  writeFileSync("artifacts/v2/cache.json", JSON.stringify(summary, null, 2));
  console.log("E2", JSON.stringify(summary));
} finally {
  if (!closed) await server.close();
}
