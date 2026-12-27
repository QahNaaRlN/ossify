import { createServer, build } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify from "../../dist/vite-plugin/index.js";
import { chromium } from "playwright";
import { writeFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
mkdirSync("artifacts/v2", { recursive: true });
const root = mkdtempSync(resolve("artifacts/v2", "hot-"));
const write = (file, src) => writeFileSync(resolve(root, file), src);
write(
  "index.html",
  '<!doctype html><main></main><script type="module" src="/entry.js"></script>',
);
write(
  "entry.js",
  `import {createApp} from 'vue'
import App from './App.vue'
createApp(App).mount('main')
if(import.meta.hot)import.meta.hot.on('vite:afterUpdate',()=>{window.updates=(window.updates||0)+1})
`,
);
write(
  "App.vue",
  '<script setup>import Child from "./Child.vue"</script><template><Child v-skeleton="true"/></template>',
);
const change = (n) =>
  write(
    "Child.vue",
    '<template><article class="card' + n + '"><p>Text</p></article></template>',
  );
change(1);
let stale,
  inject = false,
  injected = 0;
const plugin = ossify();
const replay = {
  name: "replay-stale-skeleton",
  enforce: "pre",
  transform(code, id) {
    if (!id.startsWith("\0virtual:ossify/")) return;
    if (!stale) stale = code;
    if (inject) {
      injected++;
      return stale;
    }
  },
};
const options = { root, configFile: false, logLevel: "error" };
async function fresh() {
  const clean = ossify();
  await build({ ...options, plugins: [clean, vue()], build: { write: false } });
  const plans = clean.api.skeletonPlans();
  assert.equal(plans.length, 1);
  return plans;
}
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || chromium.executablePath(),
});
const evidence = [];
try {
  const server = await createServer({
    ...options,
    server: { host: "127.0.0.1", port: 0 },
    plugins: [plugin, replay, vue()],
  });
  try {
    await server.listen();
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(15000);
    await page.goto(server.resolvedUrls.local[0]);
    assert.equal(await page.evaluate(() => document.compatMode), "CSS1Compat");
    await page.locator("[data-ossify].card1").waitFor({ state: "attached" });
    await page.evaluate(() => (window.persist = true));
    assert(stale);
    const initial = plugin.api.skeletonPlans();
    for (const n of [2, 3]) {
      inject = n === 2;
      const old = await page.evaluate(() => window.updates ?? 0);
      change(n);
      await page.waitForFunction((old) => window.updates > old, old);
      const expected = await fresh();
      const live = plugin.api.skeletonPlans();
      const current = "card" + n;
      assert.deepEqual(live, expected);
      assert(!isDeepStrictEqual(initial, expected));
      assert(JSON.stringify(expected).includes(current));
      await page
        .locator("[data-ossify]." + (inject ? "card1" : current))
        .waitFor({ state: "attached" });
      const observed = await page
        .locator("[data-ossify]")
        .first()
        .evaluate((e) => e.className);
      const mismatch = !observed.split(/\s+/).includes(current);
      assert.equal(mismatch, inject);
      assert(await page.evaluate(() => window.persist));
      evidence.push({
        current,
        observed,
        mismatch,
        injected,
        cleanPlanEqual: true,
      });
    }
    assert(injected > 0);
    assert.deepEqual(errors, []);
    console.log("E1 real HMR", JSON.stringify(evidence));
  } finally {
    await server.close();
  }
} finally {
  await browser.close();
  writeFileSync("artifacts/v2/hmr.json", JSON.stringify(evidence, null, 2));
}
