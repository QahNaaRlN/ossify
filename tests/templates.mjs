import { parse, compileScript } from "vue/compiler-sfc";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { build, preview } from "vite";
import vue from "@vitejs/plugin-vue";
import { chromium } from "playwright";
import ossify, { skeletonTemplates } from "../dist/vite-plugin/index.js";
const root = mkdtempSync(join(process.cwd(), "fixture-"));
let server, browser;
try {
  mkdirSync(join(root, "src"));
  const source = join(root, "src/Card.vue");
  writeFileSync(
    source,
    `<script setup>throw Error('must not mount')</script>
<template><aside>secret</aside><section class="grid"><button v-for="i in 4" @click="submit">{{secret}}</button><Row/></section></template>`,
  );
  writeFileSync(
    join(root, "src/Row.vue"),
    '<template><div class="row"><span>{{ label }}</span><span>{{ value }}</span></div></template>',
  );
  const owner =
    '<script setup lang="ts"></script><template><div role="status" aria-busy="true" aria-label="Loading">old</div></template>';
  writeFileSync(join(root, "src/Fallback.vue"), owner);
  writeFileSync(
    join(root, "index.html"),
    '<div id="app"></div><script type="module" src="/main.js"></script>',
  );
  writeFileSync(
    join(root, "main.js"),
    `import {createApp} from "vue"; import Fallback from "./src/Fallback.vue";import "./style.css"; createApp(Fallback).mount("#app")`,
  );
  writeFileSync(
    join(root, "style.css"),
    "@layer base,utilities;@layer utilities{.grid{display:grid;grid-template-columns:repeat(2,1fr)}.row{display:flex;width:80px}.control{width:90px;height:40px}}",
  );
  const templates = skeletonTemplates({
    "src/Fallback.vue": {
      source,
      components: { Row: { source: "src/Row.vue", select: (n) => n.root } },
      render: (project) =>
        project({
          select: (n) => n.tag === "section",
          shape: (n) => (n.tag === "button" ? "control" : undefined),
        }),
    },
  });
  templates.configResolved({ root });
  for (const script of [
    '<script lang="ts">export default {}</script>',
    '<script setup lang="ts"/>',
    "",
  ]) {
    const res = await templates.transform.call(
      { addWatchFile() {} },
      script + "<template><p/></template>",
      join(root, "src/Fallback.vue").replaceAll("\\", "/"),
    );
    const sfc = parse(res.code);
    assert.ok(sfc.descriptor.scriptSetup);
    compileScript(sfc.descriptor, { id: "test" });
  }
  await build({
    root,
    configFile: false,
    plugins: [templates, ossify(), vue()],
    logLevel: "error",
  });
  server = await preview({
    root,
    configFile: false,
    preview: { host: "127.0.0.1", port: 0 },
  });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0]);
  const bars = page.locator("[data-ossify] .ossify-fill");
  assert.equal(
    await page
      .locator(
        "[role=status][aria-label=Loading][aria-busy=true] [data-ossify]",
      )
      .count(),
    1,
  );
  assert.equal(await bars.count(), 6);
  assert.deepEqual(
    await bars.first().evaluate((el) => [el.offsetWidth, el.offsetHeight]),
    [90, 40],
  );
  assert.equal(await page.locator("button").count(), 0);
  assert.equal(await page.locator("body").innerText(), "");
  assert.equal(
    await page.locator(".row").evaluate((n) => n.scrollWidth <= n.clientWidth),
    true,
  );
  console.log("Template projection passed");
} finally {
  await browser?.close();
  await server?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
