import { createServer, build, preview } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify from "../../dist/vite-plugin/index.js";
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const out = resolve("artifacts/v2/equivalence");
mkdirSync(out, { recursive: true });
const sha = (value) => createHash("sha256").update(value).digest("hex");
function project() {
  const root = mkdtempSync(resolve(out, "root-"));
  const put = (name, text) => writeFileSync(resolve(root, name), text);
  put(
    "index.html",
    '<!doctype html><link rel="icon" href="data:,"><main></main><script type="module" src="/entry.js"></script>',
  );
  put(
    "entry.js",
    'import {createApp} from "vue"; import App from "./App.vue";createApp(App).mount("main")',
  );
  put(
    "App.vue",
    '<script setup>import Narrow from "./Narrow.vue";import Wide from "./Wide.vue"</script><template><Narrow/><Wide/></template><style>*{animation:none!important;transition:none!important}</style>',
  );
  for (const [name, width] of [
    ["Narrow", 64],
    ["Wide", 180],
  ]) {
    put(
      name + ".vue",
      `<script setup>import Avatar from "./Avatar.vue"</script><template><article v-skeleton="true"><Avatar/></article></template><style scoped>.photo{width:${width}px;background:teal}</style>`,
    );
  }
  const change = (h) =>
    put(
      "Avatar.vue",
      `<template><aside class="photo"><p>Text</p></aside></template><style scoped>.photo{height:${h}px;overflow:hidden}p{margin:0}</style>`,
    );
  change(48);
  return { root, change };
}
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || chromium.executablePath(),
});
const data = {};
const errors = [];
async function run(dev, second) {
  const { root, change } = project();
  const plugin = ossify();
  const opts = {
    root,
    configFile: false,
    plugins: [plugin, vue()],
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0 },
    preview: { host: "127.0.0.1", port: 0 },
  };
  if (!dev) {
    if (second) change(72);
    await build(opts);
  }
  const server = dev
    ? await createServer(opts)
    : await preview({ ...opts, plugins: [] });
  try {
    if (dev) await server.listen();
    const page = await browser.newPage({
      viewport: { width: 375, height: 300 },
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errors.push(e.message));
    async function capture(name, h) {
      await page.waitForFunction(
        (h) =>
          document.querySelectorAll(".photo").length === 2 &&
          [...document.querySelectorAll(".photo")].every(
            (e) => e.offsetHeight === h,
          ),
        h,
      );
      const sizes = await page
        .locator(".photo")
        .evaluateAll((nodes) =>
          nodes.map((e) => [e.offsetWidth, e.offsetHeight]),
        );
      const ir = plugin.api
        .skeletonPlans()
        .sort((a, b) => a.id.localeCompare(b.id));
      assert.equal(ir.length, 2);
      const png = await page.screenshot({
        path: resolve(out, name + ".png"),
        animations: "disabled",
      });
      data[name] = { sizes, ir: sha(JSON.stringify(ir)), png: sha(png) };
      assert.deepEqual(sizes, [
        [64, h],
        [180, h],
      ]);
    }
    await page.goto(server.resolvedUrls.local[0]);
    assert.equal(await page.evaluate(() => document.compatMode), "CSS1Compat");
    if (dev) {
      await capture("cold", 48);
      await page.reload();
      await capture("warm", 48);
      plugin.api.clearCache();
      server.moduleGraph.invalidateAll();
      await page.reload();
      await capture("reset", 48);
      await page.evaluate(() => (window.persist = true));
      change(72);
      await capture("css", 72);
      assert(await page.evaluate(() => window.persist));
    } else
      await capture(second ? "production72" : "production48", second ? 72 : 48);
    await page.close();
  } finally {
    if (dev) await server.close();
    else await new Promise((done) => server.httpServer.close(done));
  }
}
try {
  await run(true, false);
  await run(false, false);
  await run(false, true);
  assert.deepEqual(errors, []);
  assert.deepEqual(data.cold, data.warm);
  assert.deepEqual(data.cold, data.reset);
  assert.deepEqual(data.cold, data.production48);
  assert.deepEqual(data.css, data.production72);
  assert.notEqual(data.css.png, data.cold.png);
} finally {
  await browser.close();
  writeFileSync(
    resolve(out, "results.json"),
    JSON.stringify({ data, errors }, null, 2),
  );
  console.log("E2 scoped equivalence", JSON.stringify(data));
}
