import { build, preview } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify from "../../dist/vite-plugin/index.js";
import { chromium } from "playwright";
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const out = resolve("artifacts/v2/regions");
mkdirSync(out, { recursive: true });
const root = mkdtempSync(resolve(out, "fixture-"));
const put = (file, data) => writeFileSync(resolve(root, file), data);
put(
  "index.html",
  '<!doctype html><style>body{margin:0} #frame{box-sizing:border-box;padding:8px}footer{height:40px;background:red}</style><main></main><script type="module" src="/client.js"></script>',
);
put(
  "client.js",
  'import App from "./App.vue";import {createApp} from "vue";createApp(App).mount("main")',
);
put(
  "Panel.vue",
  `<script setup>defineProps(["flag"])</script><template><section v-if="flag" class="private-content">secret</section><div v-else style="height:100%">public</div></template>`,
);
put(
  "App.vue",
  `<script setup>import Panel from "./Panel.vue";import {ref} from "vue";const busy=ref(true);const pending=ref(false);const rows=[];window.finish=()=>busy.value=false</script>
<template><section id="frame"><Panel v-skeleton="busy" /></section><footer>stable</footer>
<div id="stack"><div v-skeleton="busy" style="display:flex;flex-direction:column"><header style="height:24px">Heading</header><div v-if="pending">Wait</div><div v-else-if="rows.length">Rows</div><div v-else>Empty</div></div></div>
<div id="siblings" style="height:200px"><header>Title</header><Panel v-skeleton="busy" /></div></template>`,
);
const plugin = ossify();
await build({
  root,
  configFile: false,
  plugins: [plugin, vue()],
  logLevel: "error",
});
assert(!JSON.stringify(plugin.api.plans()).includes("private-content"));
const server = await preview({
  root,
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || chromium.executablePath(),
});
try {
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0]);
  assert.equal(
    await page
      .locator("#siblings [data-ossify]")
      .evaluate((el) => el.offsetHeight),
    16,
  );
  for (const width of [120, 480])
    for (const display of ["block", "grid", "flex"])
      for (const size of ["auto", 0, 8, 136, 268]) {
        const [height, overflow, mask] = await page.locator("#frame").evaluate(
          (host, [size, width, display]) => {
            host.style.cssText =
              "display:" +
              display +
              ";flex-direction:column;width:" +
              width +
              "px;height:" +
              (size === "auto" ? size : size + 16 + "px");
            const el = host.firstElementChild;
            return [
              el.offsetHeight,
              host.scrollHeight - host.clientHeight,
              getComputedStyle(el).maskImage,
            ];
          },
          [size, width, display],
        );
        assert.equal(
          height,
          size === "auto" ? 16 : size,
          JSON.stringify({ display, size, height, overflow }),
        );
        assert.equal(overflow, 0);
        if (size === 136) {
          assert.equal(mask, "none");
          const paint = await page
            .locator("#frame [data-ossify]")
            .evaluate((el) => {
              el.style.padding = "12px";
              el.style.border = "2px solid";
              const paint = getComputedStyle(el, "::after");
              const data = [
                paint.maskImage,
                paint.maskOrigin,
                paint.paddingLeft,
                el.offsetHeight,
              ];
              el.style.cssText = "";
              return data;
            });
          assert.match(paint[0], /gradient/);
          assert.deepEqual(paint.slice(1), [
            "content-box, content-box",
            "12px",
            136,
          ]);
        }
      }
  for (const size of [136, 248, "auto"]) {
    const [frame, body, header] = await page
      .locator("#stack")
      .evaluate((host, size) => {
        host.style.height = size === "auto" ? size : size + "px";
        const stack = host.firstElementChild;
        return [
          stack.offsetHeight,
          stack.lastElementChild.offsetHeight,
          stack.firstElementChild.offsetHeight,
        ];
      }, size);
    assert.equal(header, 24);
    if (size === "auto") assert(body >= 16 && body <= 48);
    else assert.equal(frame, size);
    assert.equal(frame, body + header);
  }
  await page.locator("#stack").evaluate((el) => (el.style.display = "none"));
  const top = await page.locator("footer").evaluate((el) => el.offsetTop);
  const cls = await page.evaluate(async () => {
    await document.fonts.ready;
    const frames = () =>
      new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      );
    await frames();
    const entries = [];
    const observer = new PerformanceObserver((list) =>
      entries.push(...list.getEntries()),
    );
    observer.observe({ type: "layout-shift" });
    window.finish();
    await frames();
    entries.push(...observer.takeRecords());
    observer.disconnect();
    return entries
      .filter((e) => !e.hadRecentInput)
      .reduce((sum, e) => sum + e.value, 0);
  });
  assert.equal(
    await page.locator("footer").evaluate((el) => el.offsetTop),
    top,
  );
  assert.equal(cls, 0);
  console.log("30 region sizes, auto, sibling and transition CLS passed");
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
