import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { build, preview } from "vite";
import vue from "@vitejs/plugin-vue";
import { chromium } from "playwright";
import ossify, {
  layoutSignature,
  measureLayout,
  measureFlow,
} from "../dist/vite-plugin/index.js";

const root = mkdtempSync(join(process.cwd(), "fixture-"));
let server, browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const page = await browser.newPage();
  // Never give the application the reference markup.
  await page.setContent(
    `<style>body{margin:0}section{margin-bottom:8px}.wrap{display:flex;flex-wrap:wrap;gap:8px}i{height:56px;width:120px;background:#eee}.grid,.other{display:grid;gap:10px}@media(min-width:640px){.grid{grid-template-columns:repeat(2,1fr)}}@media(min-width:768px){.other{grid-template-columns:repeat(2,1fr)}}section{box-sizing:border-box;border:1px solid red}.wide{width:1600px;height:1px}</style><section><div class="wrap">${"<i></i>".repeat(6)}</div><div class="grid"><i></i><i></i></div><div class="other"><i></i><i></i></div><div class="wide"></div></section>`,
  );
  const samples = [],
    flow = [];
  for (const width of [390, 960]) {
    await page.setViewportSize({ width, height: 800 });
    flow.push(await page.locator("section").evaluate(measureFlow));
    samples.push(await page.locator("section").evaluate(measureLayout));
  }
  assert.ok(!JSON.stringify(samples).includes("private"));
  assert.deepEqual(flow[1].breaks, [640, 768]);
  await page.setContent("");
  mkdirSync(join(root, "src"));
  writeFileSync(
    join(root, "index.html"),
    '<style>body{margin:0}</style><div id="app"></div><script type="module" src="/main.js"></script>',
  );
  writeFileSync(
    join(root, "main.js"),
    `import {createApp} from 'vue'; import F from './src/Waiting.vue'; createApp(F).mount('#app')`,
  );
  writeFileSync(
    join(root, "src/Waiting.vue"),
    `<script setup>/* waiting */</script><template><section aria-live="polite"><div v-skeleton="true"><div>label</div></div></section></template>`,
  );
  const path = join(root, "local.json");
  process.env.OSSIFY_PROFILE = path;
  const profile = {
    "src/Waiting.vue": {
      signature: layoutSignature(root, ["src/Waiting.vue"]),
      flow: { default: flow },
      regions: { default: samples },
    },
  };
  writeFileSync(path, JSON.stringify(profile));
  const compile = () =>
    build({
      root,
      configFile: false,
      plugins: [ossify(), vue()],
      logLevel: "silent",
    });
  await compile();
  server = await preview({
    root,
    configFile: false,
    preview: { host: "127.0.0.1", port: 0 },
  });
  await page.goto(server.resolvedUrls.local[0]);
  for (const width of [
    320, 480, 600, 639, 640, 674, 675, 768, 1024, 1440, 480,
  ]) {
    await page.setViewportSize({ width, height: 800 });
    const calibrated = page.locator("[data-ossify-calibrated]");
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r())),
        ),
    );
    assert.equal(
      await calibrated
        .locator("> div")
        .evaluate((n) => n.getBoundingClientRect().width),
      width,
    );
    const lines = Math.ceil(6 / Math.floor((width - 2 + 8) / 128));
    assert.equal(
      await calibrated.evaluate((n) => n.offsetHeight),
      lines * 64 -
        8 +
        (width >= 640 ? 56 : 122) +
        (width >= 768 ? 56 : 122) +
        3,
      String(width),
    );
    assert.equal(
      await calibrated.evaluate((n) => getComputedStyle(n).marginBottom),
      "8px",
    );
    assert.equal(await calibrated.locator(".ossify-fill:visible").count(), 10);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
  }
  console.log("Responsive profile passed");
} finally {
  await browser?.close();
  await server?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
