import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, preview } from "vite";
import vue from "@vitejs/plugin-vue";
import { chromium } from "playwright";
import ossify, { loadingIndicators } from "../dist/vite-plugin/index.js";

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
const attrs={'aria-live':'polite'}, attr='aria-live', r='polite'
</script>
<template>
  <div v-skeleton="waiting"><span>{{ waiting }}</span></div>
  <span v-if="waiting" class="placeholder">Pending</span>
  <button :disabled="!waiting" @click="waiting=false"><i style="display:inline-block;transform:translateX(12px)" :class="{rotating:waiting}"/>Continue</button>
  <p v-if="waiting" class="message">Loading</p>
  <div role="alert">Loading</div>
  <div v-bind = "attrs"><span>Loading</span></div>
  <div :[attr]="r"><span>Loading</span></div>
  <p>Ready</p>
</template>`,
  );
  const plugin = ossify({ sourceRoot: "..", include: ["shared/**/*.vue"] });
  await build({
    root,
    configFile: false,
    logLevel: "error",
    plugins: [
      loadingIndicators({
        entry: "main.js",
        pulse: ["placeholder"],
        spin: ["rotating"],
        statuses: {
          include: ["../shared/**/*.vue"],
          match: (text) => text === "Loading",
        },
      }),
      plugin,
      vue(),
    ],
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
  const animation = (selector) =>
    page
      .locator(selector)
      .evaluate((node) => getComputedStyle(node).animationName);
  assert.equal(await animation(".placeholder"), "ossify-indicator-pulse");
  assert.equal(await animation("button i"), "ossify-indicator-spin");
  assert.equal(
    await page
      .locator('[aria-live="polite"] > span[data-ossify-status]')
      .count(),
    2,
  );
  assert.equal(
    await page.locator('[aria-live="polite"] > span[role]').count(),
    0,
  );
  assert.equal(await page.locator(".message").getAttribute("role"), "status");
  assert.equal(await page.locator('[role="alert"]').count(), 1);
  assert.equal(await page.locator("p[data-ossify-status]").count(), 1);
  assert.equal(
    await page.locator("button i").evaluate((el) => {
      const [spin] = el.getAnimations();
      spin.pause();
      spin.currentTime = 500;
      return new DOMMatrix(getComputedStyle(el).transform).m41;
    }),
    12,
    "spinner translation",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await animation(".placeholder"), "none");
  assert.equal(await animation("button i"), "none");
  await page.locator("button").click();
  assert.equal(await page.locator("[data-ossify]").count(), 0);
  assert(await page.locator("button").isDisabled());
  console.log("Workspace boundary passed");
} finally {
  await browser?.close();
  await server?.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
