import { build, preview } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify from "../../dist/vite-plugin/index.js";
import { chromium } from "playwright";
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const out = resolve("artifacts/v2/tabs");
mkdirSync(out, { recursive: true });
const root = mkdtempSync(resolve(out, "fixture-"));
const put = (file, data) => writeFileSync(resolve(root, file), data);
put(
  "index.html",
  '<main></main><script type="module" src="/client.js"></script>',
);
put(
  "client.js",
  'import App from "./App.vue";import {createApp} from "vue";window.calls=0;createApp(App).mount("main")',
);
put(
  "Tabs.vue",
  `<script setup>defineProps(["activeTab"]);defineEmits(["update:activeTab"])</script>
<template><article><button @click="$emit('update:activeTab','other')">switch</button><slot :name="String(activeTab)"/></article></template>`,
);
const setup =
  'import Tabs from "./Tabs.vue";import {ref} from "vue";const tab=ref("basic");const read=()=>++window.calls;';
const content =
  '<template #basic><p class="basic-view" style="height:80px">{{read()}}</p></template><template #other><p class="other-view" style="height:40px">{{read()}}</p></template>';
put(
  "Panel.vue",
  `<script setup>${setup}</script><template><Tabs v-model:active-tab="tab">${content}</Tabs></template>`,
);
put(
  "App.vue",
  `<script setup>${setup}import Panel from "./Panel.vue";const busy=ref(true);window.waitForData=value=>busy.value=value</script>
<template><div id="fresh"><Panel v-skeleton="busy"/></div><div id="persistent"><Tabs v-model:active-tab="tab" v-skeleton="busy">${content}</Tabs></div></template>`,
);
await build({
  root,
  configFile: false,
  plugins: [ossify(), vue()],
  logLevel: "error",
});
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
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(server.resolvedUrls.local[0]);
  const snapshot = () =>
    page.evaluate(() =>
      ["fresh", "persistent"].map((id) => {
        const root = document.getElementById(id);
        return [
          !!root.querySelector("[data-ossify]"),
          root.querySelector(".basic-view,.other-view")?.className ?? null,
        ];
      }),
    );
  const loading = [
    [true, "basic-view"],
    [true, null],
  ];
  assert.deepEqual(await snapshot(), loading);
  assert.equal(await page.evaluate(() => window.calls), 0);
  await page.evaluate(() => window.waitForData(false));
  assert.deepEqual(await snapshot(), [
    [false, "basic-view"],
    [false, "basic-view"],
  ]);
  for (const id of ["fresh", "persistent"])
    await page.click("#" + id + " button");
  assert.deepEqual(await snapshot(), [
    [false, "other-view"],
    [false, "other-view"],
  ]);
  const calls = await page.evaluate(() => window.calls);
  await page.evaluate(() => window.waitForData(true));
  assert.deepEqual(await snapshot(), loading);
  assert.equal(await page.evaluate(() => window.calls), calls);
  await page.evaluate(() => window.waitForData(false));
  assert.deepEqual(await snapshot(), [
    [false, "basic-view"],
    [false, "other-view"],
  ]);
  assert.deepEqual(errors, []);
  console.log(
    "Tab selection, remount, persistent model and inert slots passed",
  );
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
