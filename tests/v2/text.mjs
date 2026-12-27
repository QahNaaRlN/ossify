import { build, preview } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify from "../../dist/vite-plugin/index.js";
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import assert from "node:assert/strict";
const out = resolve("artifacts/v2/text");
mkdirSync(out, { recursive: true });
const root = mkdtempSync(resolve(out, "fixture-"));
function put(file, data) {
  const path = resolve(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}
put(
  "index.html",
  '<!doctype html><link rel="icon" href="data:,"><button id="outside">Focus</button><main style="font-size:16px"></main><script type="module" src="/entry.js"></script>',
);
put(
  "entry.js",
  `import {createApp} from "vue"; import App from "./App.vue";
window.count={mounted:0,slot:0,called:0}
document.querySelector("#outside").focus()
createApp(App).mount("main")`,
);
put(
  "App.vue",
  `<script setup>
import TextCases from "./TextCases.vue"
import {ref} from "vue"
const busy=ref(true)
window.finish=()=>busy.value=false
</script><template><TextCases v-skeleton="busy"/></template>`,
);
const sizes = [12, 14, 16, 20, 24, 32];
const cases = sizes.flatMap((size) =>
  ["ltr", "rtl"].map(
    (dir) =>
      `<div dir="${dir}" style="font-size:${size}px;line-height:1.5;letter-spacing:1px;text-align:start;white-space:nowrap">{{description}}</div>`,
  ),
);
const tokens = [0, 1, 2, 3].map((cap) => {
  const clamp = cap
    ? `display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${cap};overflow:hidden`
    : "";
  return `<section style="line-height:24px;overflow-wrap:anywhere;${clamp}">${"x".repeat(300)}</section>`;
});
put(
  "TextCases.vue",
  `<script setup>const description="value"</script>
<template><article>${cases.join("")}<div style="height:5px">{{null}}</div>${tokens.join("")}<header style="display:flex;align-items:center;font:16px/28px sans-serif">Preview</header><aside style="display:flex;flex-wrap:wrap"><label>Search <input class="query"/></label><input type="text" style="width:60px;height:24px;box-sizing:border-box"/></aside></article></template>`,
);
const plugin = ossify();
const options = {
  root,
  configFile: false,
  logLevel: "error",
  preview: { host: "127.0.0.1", port: 0 },
};
await build({ ...options, plugins: [plugin, vue()] });
const server = await preview(options);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || chromium.executablePath(),
});
try {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.setDefaultTimeout(5000);
  await page.goto(server.resolvedUrls.local[0]);
  assert.equal(await page.evaluate(() => document.compatMode), "CSS1Compat");

  await page.locator("article[data-ossify]").waitFor();
  const results = [];
  for (const family of ["monospace", "serif"]) {
    await page.evaluate((f) => (document.body.style.fontFamily = f), family);
    for (const width of [80, 120, 240, 600]) {
      await page.evaluate(
        (w) => (document.querySelector("main").style.width = w + "px"),
        width,
      );
      const data = await page.locator("article > div").evaluateAll((nodes) =>
        nodes.map((el) => {
          const css = getComputedStyle(el);
          return [
            el.offsetHeight,
            css.direction,
            css.fontSize,
            css.letterSpacing,
            el.scrollWidth - el.clientWidth,
            el.children.length,
            el.textContent,
          ];
        }),
      );
      assert.equal(data.length, 13);
      assert.deepEqual(data.pop(), [5, "ltr", "16px", "normal", 0, 0, ""]);
      for (const [i, row] of data.entries()) {
        const n = sizes[Math.floor(i / 2)];
        assert.deepEqual(row, [
          1.5 * n,
          i % 2 ? "rtl" : "ltr",
          n + "px",
          "1px",
          0,
          1,
          "",
        ]);
      }
      results.push({ family, width, data });
    }
  }
  const measure = async (width, fontFamily) =>
    page.evaluate(
      ([w, family]) => {
        Object.assign(document.querySelector("main").style, {
          width: w + "px",
          fontFamily: family,
        });
        return [...document.querySelectorAll("article > section")].map((e) => [
          e.offsetHeight,
          e.scrollWidth - e.clientWidth,
        ]);
      },
      [width, fontFamily],
    );
  const tokensBefore = [];
  for (const width of [80, 120, 240, 600]) {
    const mono = await measure(width, "monospace");
    assert.equal(mono.length, 4);
    tokensBefore.push(mono);
    const serif = await measure(width, "serif");
    for (const [i, [height, overflow]] of serif.entries()) {
      assert.equal(overflow, 0);
      assert(height >= 24 && (!i || height <= i * 24));
    }
  }
  assert.equal(await page.locator("article").textContent(), "");
  assert.equal(await page.evaluate(() => window.find("0000000")), false);
  assert(!(await page.locator("article").ariaSnapshot()).includes("0000000"));
  await page.evaluate(() => {
    const control = document.createElement("span");
    control.textContent = "copy-control";
    document.body.append(control);
    getSelection().selectAllChildren(document.body);
    document.execCommand("copy");
    control.remove();
  });
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(copied.trim().replace(/\s+/g, " "), "Focus copy-control");
  assert(!JSON.stringify(plugin.api.plans()).includes("x".repeat(30)));
  const form = () =>
    page.locator("aside").evaluate((el) => {
      const field = el.querySelector(".query");
      const box = field.getBoundingClientRect();
      const label = field.parentElement.getBoundingClientRect();
      const fixed = el.lastElementChild.getBoundingClientRect();
      return {
        width: box.width,
        height: label.height,
        fixed: [fixed.width, fixed.height],
        overflow: el.scrollWidth - el.clientWidth,
      };
    });
  assert.equal(await page.locator("input").count(), 0);
  const lineHeight = () =>
    page
      .locator("article > header")
      .evaluate((el) => el.getBoundingClientRect().height);
  const height = await lineHeight();
  const placeholder = await form();
  await page.evaluate(() => window.finish());
  await page.locator("article:not([data-ossify])").waitFor();
  assert.deepEqual(
    await page
      .locator("article > div")
      .evaluateAll((ns) => ns.map((n) => n.offsetHeight)),
    [...results[0].data.map((r) => r[0]), 5],
  );
  for (const [i, width] of [80, 120, 240, 600].entries())
    assert.deepEqual(tokensBefore[i], await measure(width, "monospace"));
  await measure(600, "serif");
  assert.equal(height, await lineHeight());
  const actual = await form();
  console.log({ placeholder, actual });
  assert(Math.abs(placeholder.height - actual.height) <= 1);
  assert(
    placeholder.width >= actual.width * 0.8 &&
      placeholder.width <= actual.width * 1.2,
  );
  assert.deepEqual(placeholder.fixed, actual.fixed);
  assert.equal(placeholder.overflow, 0);
  assert.deepEqual(errors, []);
  writeFileSync(resolve(out, "results.json"), JSON.stringify(results, null, 2));
  console.log("T05 typography", results.length * 12);
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
