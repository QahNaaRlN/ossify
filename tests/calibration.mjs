import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { build, preview } from "vite";
import vue from "@vitejs/plugin-vue";
import { chromium } from "playwright";
import ossify, {
  layoutSignature,
  measureLayout,
} from "../dist/vite-plugin/index.js";

const root = mkdtempSync(join(process.cwd(), "fixture-"));
let server, browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const page = await browser.newPage();
  // Never give the application the reference markup.
  await page.setContent(
    "<style>body{margin:0}section{width:120px;background:white;border-left:1px solid black;box-sizing:border-box;margin-bottom:32px}i{display:block;height:16px;position:relative;left:40px;background:rgba(20,40,60,.5);border-radius:1px 2px 3px 4px;box-sizing:border-box;border-left:2px solid red;border-bottom:1px solid blue;width:120px} i+i{margin-top:6px} @media(min-width:501px){section{background:#eee}i{left:-40px}}@media(max-width:500px){section{margin-bottom:12px}i{height:20px}}</style><section><i>private</i><i></i><i></i></section>",
  );
  const samples = [];
  for (const width of [390, 960]) {
    await page.setViewportSize({ width, height: 800 });
    samples.push(await page.locator("section").evaluate(measureLayout));
  }
  assert.ok(!JSON.stringify(samples).includes("private"));
  assert.equal(samples[0].marginBottom, 12);
  await page.setContent("");
  mkdirSync(join(root, "src"));
  writeFileSync(
    join(root, "index.html"),
    '<style>body{margin:0}</style><div id="app"></div><script type="module" src="/main.js"></script>',
  );
  writeFileSync(
    join(root, "main.js"),
    `import {createApp} from 'vue'; import F from './src/Waiting.vue'; createApp(F,{count:location.search?2:3}).mount('#app')`,
  );
  writeFileSync(
    join(root, "src/Waiting.vue"),
    `<script setup>import Badge from "./Badge.vue";defineProps({count:Number})</script><template><section aria-live="polite"><div v-skeleton="true"><Badge/></div></section></template>`,
  );
  const child = join(root, "src/Badge.vue");
  writeFileSync(child, "<template><div>label</div></template>");
  const path = join(root, "local.json");
  process.env.OSSIFY_PROFILE = path;
  const profile = {
    "src/Waiting.vue": {
      signature: layoutSignature(root, ["src/Waiting.vue", "src/Badge.vue"]),
      defaults: { count: 3 },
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
  for (const width of [390, 960, 250]) {
    await page.setViewportSize({ width, height: 800 });
    const calibrated = page.locator("[data-ossify-calibrated]");
    const height = width === 960 ? 60 : 72;
    const panel = calibrated.locator("> div:visible");
    assert.equal(await panel.evaluate((n) => n.offsetHeight), height);
    assert.equal(await panel.evaluate((n) => n.offsetWidth), 120);
    assert.equal(
      await panel.evaluate((n) => getComputedStyle(n).marginBottom),
      width === 960 ? "32px" : "12px",
    );
    assert.equal(
      await page
        .locator('[aria-live="polite"] [data-ossify-calibrated]')
        .count(),
      1,
    );
    assert.equal(
      await panel
        .locator("i")
        .first()
        .evaluate((n) => n.offsetWidth),
      120,
    );
    assert.equal(
      await panel
        .locator("i")
        .first()
        .evaluate((n) => n.offsetLeft),
      0,
    );
    const style = await panel
      .locator("i")
      .nth(1)
      .evaluate((n) => {
        const s = getComputedStyle(n);
        return [
          s.borderTopRightRadius,
          s.borderBottomColor,
          s.borderLeftColor,
          s.backgroundColor,
        ];
      });
    assert.deepEqual(style.slice(0, 3), [
      "2px",
      "rgb(0, 0, 255)",
      "rgb(255, 0, 0)",
    ]);
    assert.match(style[3], /^rgba\(.+, 0\.5/);
    assert.equal(
      await calibrated.locator(".ossify-fill:visible").count(),
      width === 960 ? 4 : 3,
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
  }
  await page.goto(server.resolvedUrls.local[0] + "?custom");
  assert.equal(await page.locator("[data-ossify-calibrated]").count(), 0);
  assert.equal(await page.locator("[data-ossify]").count(), 1);
  writeFileSync(child, "<template><section>updated</section></template>");
  const stale = await compile();
  const output = stale.output
    .filter((f) => f.type === "chunk")
    .map((f) => f.code)
    .join("");
  assert.ok(output.includes("data-ossify"));
  assert.ok(!output.includes("data-ossify-calibrated"));
  writeFileSync(child, "<template><div>label</div></template>");
  samples[0].shapes[0][0] = "invalid";
  writeFileSync(path, JSON.stringify(profile));
  await assert.rejects(compile, /Invalid Ossify geometry profile/);
  console.log("Geometry profile passed");
} finally {
  await browser?.close();
  await server?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
