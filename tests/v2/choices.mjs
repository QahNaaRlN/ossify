import { build, preview } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify from "../../dist/vite-plugin/index.js";
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const out = resolve("artifacts/v2/choices");
mkdirSync(out, { recursive: true });
const root = mkdtempSync(resolve(out, "fixture-"));
const put = (file, data) => writeFileSync(resolve(root, file), data);
put(
  "index.html",
  '<!doctype html><link rel="icon" href="data:,"><main><!--ssr--></main><script type="module" src="/client.js"></script>',
);
const n = 20;
const ids = Array.from({ length: n }, (_, i) => i);
// Each condition belongs to Vue, outside both loading boundaries. The
// control uses the same getter with a plain placeholder while loading.
function view(control) {
  const key = control ? "control" : "plugin";
  const branch = (i, k) =>
    control
      ? `<div class="${k} variant-${i}"></div>`
      : `<div class="${k} variant-${i}" v-skeleton="busy"><span :title="fail()">private-marker-17</span></div>`;
  return `<script setup>
import {ref} from "vue"
const busy=ref(true)
const bits=ref(${JSON.stringify(ids.map((i) => i % 2 === 0))})
const choices=bits.value.map((_,i)=>({get compact(){globalThis.calls.${key}++;return bits.value[i]}}))
function fail(){throw Error('loading binding executed')}
globalThis.${key}Toggle=i=>bits.value[i]=!bits.value[i]
</script><template><section class="${key}">${ids.map((i) => `<template v-if="choices[${i}].compact">${branch(i, "short")}</template><template v-else>${branch(i, "tall")}</template>`).join("")}</section></template>`;
}
put("Opaque.js", 'export default {setup(){throw Error("unexpected mount")}}');
put("Control.vue", view(true));
put("Subject.vue", view(false));
put(
  "Panel.vue",
  '<template><article v-if="unknown" style="height:100%">private-marker</article><div v-else class="h-full"/></template>',
);
put(
  "App.vue",
  '<script setup>import Panel from "./Panel.vue";import Control from "./Control.vue";import Subject from "./Subject.vue";import Opaque from "./Opaque.js";const busy=true</script><template><div><section id="host"><Panel v-skeleton="busy"/></section><Control/><Subject/><table v-skeleton="busy"><tbody><tr><td>A</td><Opaque class="unknown-cell"/><td>B</td></tr><Opaque class="unknown-row"/></tbody></table></div></template>',
);
const entry =
  'import App from "./App.vue";import {createSSRApp} from "vue";globalThis.calls={control:0,plugin:0};const app=createSSRApp(App);';
put(
  "server.js",
  entry +
    'import {renderToString} from "vue/server-renderer";export const render=()=>renderToString(app)',
);
put(
  "client.js",
  entry +
    'window.before=[...document.querySelectorAll(".plugin > div")];app.mount("main");window.ready=true',
);
const make = () => {
  const plugin = ossify();
  return {
    plugin,
    options: {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [plugin, vue()],
    },
  };
};
const server = make(),
  client = make();
await build({
  ...server.options,
  build: {
    ssr: resolve(root, "server.js"),
    outDir: "ssr",
    rollupOptions: { output: { entryFileNames: "render.mjs" } },
  },
});
const { render } = await import(pathToFileURL(resolve(root, "ssr/render.mjs")));
const html = await render();
assert.deepEqual(globalThis.calls, { control: n, plugin: n });
assert(!html.includes("private-marker"));
await build(client.options);
const plans = (x) =>
  x.plugin.api.plans().sort((a, b) => a.id.localeCompare(b.id));
const ir = plans(server);
assert.equal(ir.length, 2 * n + 2);
assert.deepEqual(plans(client), ir);
assert(!/private-marker|fail\(|choices\[/.test(JSON.stringify(ir)));
put(
  "dist/index.html",
  readFileSync(resolve(root, "dist/index.html"), "utf8").replace(
    "<!--ssr-->",
    () => html,
  ),
);
const vite = await preview({
  root,
  configFile: false,
  preview: { host: "127.0.0.1", port: 0 },
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || chromium.executablePath(),
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (["warning", "error"].includes(m.type())) errors.push(m.text());
  });
  await page.goto(vite.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.ready, null, { timeout: 5000 });
  assert.equal(
    await page
      .locator("tbody > tr:first-child > td.unknown-cell:nth-child(2)")
      .count(),
    1,
  );
  assert.equal(
    await page.locator("tbody > tr:nth-child(2) > td.unknown-row").count(),
    1,
  );
  for (const width of [120, 480])
    for (const height of [8, 240, 860, "auto"]) {
      const actual = await page.locator("#host").evaluate(
        (host, [w, h]) => {
          host.style.cssText =
            "width:" + w + "px;height:" + (h === "auto" ? h : h + "px");
          const box = host.querySelector(".ossify-envelope");
          return [box.offsetHeight, host.scrollWidth, host.scrollHeight];
        },
        [width, height],
      );
      const expected = height === "auto" ? 16 : height;
      assert.deepEqual(actual, [expected, width, expected]);
    }
  // Check inner clipping even when an outer panel hides overflow.
  for (const width of [239, 480]) {
    const rect = await page.evaluate((w) => {
      const column = document.createElement("div");
      column.style.cssText =
        "display:flex;flex-direction:column;align-items:flex-start;width:" +
        w +
        "px";
      column.setAttribute("data-ossify", "");
      column.innerHTML =
        '<h2><span class="ossify-line ossify-fill" style="width:348px"></span><span><span class="ossify-line ossify-fill" style="width:60%"></span></span></h2>';
      document.body.append(column);
      const size = column.querySelector("span").offsetWidth;
      column.remove();
      return size;
    }, width);
    assert.equal(rect, Math.min(width, 348));
  }
  const result = await page.evaluate(async () => {
    const get = () => [
      ...document.querySelectorAll(".plugin > div[data-ossify]"),
    ];
    const kept = get().every((el, i) => el === window.before[i]);
    const states = [];
    for (const i of [-1, 3, 14, 3]) {
      if (i >= 0) {
        window.controlToggle(i);
        window.pluginToggle(i);
        await Promise.resolve();
      }
      states.push({
        calls: { ...window.calls },
        control: [...document.querySelectorAll(".control > div")].map(
          (x) => x.className,
        ),
        plugin: get().map((x) => x.className),
      });
    }
    return { kept, states };
  });
  assert.deepEqual(errors, []);
  assert(result.kept);
  for (const [i, s] of result.states.entries()) {
    assert.deepEqual(s.calls, { control: (i + 1) * n, plugin: (i + 1) * n });
    assert.equal(s.plugin.length, n);
    assert.deepEqual(s.plugin, s.control);
    if (i)
      assert.equal(
        s.plugin.filter((v, j) => v !== result.states[i - 1].plugin[j]).length,
        1,
      );
  }
  writeFileSync(
    resolve(out, "results.json"),
    JSON.stringify({ result, ir, errors }, null, 2),
  );
  console.log(
    "T03-1/2",
    ir.length,
    result.states.map((s) => s.calls),
  );
} finally {
  await browser.close();
  await new Promise((r) => vite.httpServer.close(r));
}
