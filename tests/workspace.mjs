import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, preview } from "vite";
import vue from "@vitejs/plugin-vue";
import { chromium } from "playwright";
import ossify from "../dist/vite-plugin/index.js";

const dir = mkdtempSync(join(process.cwd(), "fixture-"));
const root = join(dir, "app");
let server, browser;
try {
  mkdirSync(root);
  mkdirSync(join(dir, "shared"));
  writeFileSync(
    join(root, "index.html"),
    '<div id="app"></div><script type="module" src="/main.js"></script>',
  );
  writeFileSync(
    join(root, "main.js"),
    'import {createApp} from "vue"; import Card from "../shared/Card.vue"; createApp(Card).mount("#app")',
  );
  writeFileSync(
    join(dir, "shared/Card.vue"),
    `<script setup>
import { ref } from 'vue'
const waiting=ref(true)
</script>
<template>
  <div v-skeleton="waiting"><span>{{ waiting }}</span></div>
  <span v-if="waiting" class="placeholder">Pending</span>
  <button :disabled="!waiting" @click="waiting=false"><i :class="{rotating:waiting}"/>Continue</button>
  <p v-if="waiting" class="message" role="status">Loading</p>
</template>`,
  );
  const plugin = ossify({ sourceRoot: "..", include: ["shared/**/*.vue"] });
  await build({
    root,
    configFile: false,
    logLevel: "error",
    plugins: [plugin, vue()],
  });
  assert.equal(plugin.api.plans().length, 1);
  server = await preview({
    root,
    configFile: false,
    preview: { host: "127.0.0.1" },
  });
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  });
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0]);
  assert.equal(await page.locator("[data-ossify]").count(), 1);
  await page.locator("button").click();
  assert.equal(await page.locator("[data-ossify]").count(), 0);
  assert(await page.locator("button").isDisabled());
  console.log("Workspace boundary passed");
} finally {
  await browser?.close();
  await server?.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
