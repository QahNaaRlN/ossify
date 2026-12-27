import { createServer, build } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify from "../../dist/vite-plugin/index.js";
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const edits = Number(process.env.OSSIFY_EDITS ?? 12);
assert(Number.isSafeInteger(edits) && edits >= 4);
mkdirSync("artifacts/v2", { recursive: true });
function project() {
  const root = mkdtempSync(resolve("artifacts/v2", "stress-"));
  const put = (name, text) => writeFileSync(resolve(root, name), text);
  put(
    "index.html",
    '<!doctype html><link rel="icon" href="data:,"><main></main><script type="module" src="/entry.js"></script>',
  );
  put(
    "entry.js",
    `import {createApp} from "vue"
 import App from "./App.vue"
 createApp(App).mount("main")
 if(import.meta.hot)import.meta.hot.on("vite:afterUpdate",()=>window.updates=(window.updates||0)+1)`,
  );
  put(
    "App.vue",
    '<script setup>import Shared from "./Shared.vue";import Leaf from "./Leaf.vue"</script><template><article v-skeleton="true"><Shared/><Leaf/></article><section v-skeleton="true"><Shared/></section></template>',
  );
  function change(name, n) {
    put(
      name + ".vue",
      '<template><p class="' + name + n + '">Text</p></template>',
    );
  }
  change("Leaf", 0);
  change("Shared", 0);
  return { change, options: { root, configFile: false, logLevel: "error" } };
}
const hash = (plugin) => {
  const plans = plugin.api
    .skeletonPlans()
    .sort((a, b) => a.id.localeCompare(b.id));
  assert.equal(plans.length, 2);
  return createHash("sha256").update(JSON.stringify(plans)).digest("hex");
};
// Four distinct inputs, each compiled independently in another directory.
const original = process.env.NODE_ENV;
const references = {};
for (const state of ["00", "10", "11", "01"]) {
  const { change, options } = project();
  change("Leaf", state[0]);
  change("Shared", state[1]);
  const clean = ossify();
  await build({ ...options, plugins: [clean, vue()], build: { write: false } });
  references[state] = hash(clean);
}
assert.equal(new Set(Object.values(references)).size, 4);
const { change, options } = project();
if (original === undefined) delete process.env.NODE_ENV;
else process.env.NODE_ENV = original;
const plugin = ossify();
const server = await createServer({
  ...options,
  server: { host: "127.0.0.1", port: 0 },
  plugins: [plugin, vue()],
});
const samples = [];
let browser;
const errors = [];
let reloads = 0;
try {
  await server.listen();
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || chromium.executablePath(),
  });
  const page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  await page.goto(server.resolvedUrls.local[0]);
  assert.equal(await page.evaluate(() => document.compatMode), "CSS1Compat");
  await page.locator(".Shared0").nth(1).waitFor({ state: "attached" });
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) reloads++;
  });
  assert.equal(hash(plugin), references["00"]);
  global.gc?.();
  let changes = 0;
  server.watcher.on("change", () => changes++);
  const initial = process.memoryUsage();
  for (let i = 0; i < edits; i++) {
    const state = ["10", "11", "01", "00"][i % 4];
    const name = i % 2 ? "Shared" : "Leaf";
    // Space writes outside filesystem watcher coalescing, excluded from latency measurements.
    await new Promise((resolve) => setTimeout(resolve, 65));
    const old = await page.evaluate(() => window.updates || 0);
    const start = performance.now();
    change(name, state[i % 2]);
    await page
      .waitForFunction(
        ({ old, state }) =>
          window.updates > old &&
          document.querySelectorAll(".Shared" + state[1]).length === 2 &&
          document.querySelectorAll(".Leaf" + state[0]).length === 1,
        { old, state },
        { polling: 10 },
      )
      .catch(async (e) => {
        console.error({
          i,
          changes,
          old,
          state,
          errors,
          reloads,
          live: hash(plugin),
          expected: references[state],
          observed: await page.evaluate(() => [
            window.updates,
            document.querySelector("main").innerHTML,
          ]),
        });
        throw e;
      });
    const ms = performance.now() - start;
    const live = hash(plugin);
    assert.equal(live, references[state]);
    const dom = await page.evaluate(
      () => document.querySelectorAll("main *").length,
    );
    const { heapUsed, rss } = process.memoryUsage();
    samples.push({
      name,
      state,
      live,
      ms,
      dom,
      heapUsed,
      rss,
      cache: plugin.api.cacheSizes(),
    });
    assert.equal(dom, samples[0].dom);
    assert.equal(reloads, 0);
    assert.deepEqual(errors, []);
  }
  global.gc?.();
  const warm = process.memoryUsage();
  const sorted = samples.map((s) => s.ms).sort((a, b) => a - b);
  const summary = {
    edits,
    reloads,
    p95: sorted[Math.ceil(edits * 0.95) - 1],
    p99: sorted[Math.ceil(edits * 0.99) - 1],
    peakHeap: Math.max(...samples.map((s) => s.heapUsed)),
    peakRSS: process.resourceUsage().maxRSS * 1024,
    initial,
    warm,
    timings: plugin.api.timings,
  };
  await browser.close();
  browser = undefined;
  await server.close();
  const disposed = plugin.api.cacheSizes();
  assert(Object.values(disposed).every((n) => n === 0));
  global.gc?.();
  const residual = process.memoryUsage();
  writeFileSync(
    "artifacts/v2/stress.json",
    JSON.stringify(
      { summary, disposed, residual, references, samples },
      null,
      2,
    ),
  );
  console.log("E2 live stress", JSON.stringify(summary));
} finally {
  await browser?.close();
  await server.close();
}
