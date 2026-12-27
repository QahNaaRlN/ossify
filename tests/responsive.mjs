import { build, preview } from "vite";
import vue from "@vitejs/plugin-vue";
import { chromium } from "playwright";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import ossify from "../dist/vite-plugin/index.js";

const root = mkdtempSync(join(process.cwd(), "fixture-"));
const put = (file, source) => writeFileSync(join(root, file), source);
let server, browser;
try {
  put(
    "index.html",
    '<div id="app"></div><script type="module" src="/main.js"></script>',
  );
  put(
    "main.js",
    'import {createApp} from "vue"; import App from "./App.vue";createApp(App).mount("#app")',
  );
  put(
    "Details.vue",
    `<script setup>defineProps(["code","detail"]);window.mounted=true</script>
  <template><div class="row"><span>{{ code }}</span></div><span>{{ detail }}</span></template>`,
  );
  put(
    "App.vue",
    `<script setup>
  import {ref} from "vue"
  import Details from "./Details.vue"
  const loading=ref(true), items=["One","Two","Three"]
  </script>
  <template>
    <div class="row pair" v-skeleton="loading"><span>{{ label }}</span><span>{{ amount }}</span></div>
    <div class="row outer"><div class="column"><div class="column target">
      <Details v-skeleton="loading" code="Ready" detail="Done" />
    </div></div><span class="sibling">Total</span></div>
    <div class="hint" v-skeleton="loading"><span skeleton-shape="text" skeleton-width="47px"/></div>
    <div class="row" style="width:100px"><div class="column ossify-reserve" style="width:100px">
      <div v-if="loading" class="column"><Details v-skeleton="true" code="" detail="" /></div>
      <div v-else class="column">
        <div>Heading<br />Subtitle</div>
        <span>Line 1<br />Line 2<br />Line 3<br />Line 4<br />Line 5<br />Line 6</span>
      </div>
    </div></div>
    <div class="frame"><div class="chips" v-skeleton="loading">
      <button v-for="item in items" class="chip">{{ item }}</button>
    </div></div>
    <div class="frame"><div class="wide" v-skeleton="loading">
      <div class="row"><button class="fixed" v-for="item in items">{{ item }}</button></div>
    </div></div>
    <div v-skeleton="loading" class="empty"><p v-if="unknown">{{ value }}</p></div>
    <div class="frame"><div class="flex split" v-skeleton="loading">
      <div class="flex flex-col flex-1"><span>{{ label }}</span></div>
      <div class="flex flex-col shrink-0 panel"><div class="flex">
        <div v-for="i in items" class="flex flex-col shrink-0 amount"><span>{{ amount }}</span></div>
      </div></div>
    </div></div>
    <div class="frame"><div class="tabs" v-skeleton="loading">
      <div class="flex w-fit"><button class="shrink-0 fixed">A</button><button class="shrink-0 fixed">B</button><button class="shrink-0 fixed">C</button></div>
    </div></div>
    <button @click="loading=false">Ready</button>
  </template>
  <style>
  .row{display:flex}.column{display:flex;flex-direction:column;gap:4px;line-height:20px}
  .pair{justify-content:space-between}.pair>span:first-child{min-width:0}.pair>span:last-child,.sibling{flex-shrink:0}
  .sibling{width:64px}
  .flex{display:flex}.flex-col{flex-direction:column}.flex-1{flex:1}
  .shrink-0{flex-shrink:0}.panel{width:380px}.amount{width:140px}
  .empty{display:flex;min-height:0;overflow:hidden}
  .frame{width:335px}.w-fit{width:fit-content}
  .wide{width:100%}.fixed{width:140px;flex-shrink:0}
  .chips{display:flex;flex-wrap:wrap;gap:8px}
  .chip{box-sizing:border-box;font:14px/20px sans-serif;padding:6px 12px;border:1px solid}
  </style>`,
  );
  const config = {
    root,
    configFile: false,
    plugins: [ossify(), vue()],
    logLevel: "error",
  };
  await build(config);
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
  assert.equal(
    await page
      .locator(".frame")
      .nth(1)
      .evaluate((el) => el.scrollWidth),
    335,
  );
  assert.equal(
    await page.locator(".chips").evaluate((el) => el.offsetHeight),
    34,
  );
  assert(
    await page.locator(".empty").evaluate((el) => el.offsetHeight > 0),
    "collapsed guarded flex",
  );
  assert(
    await page.locator(".split").evaluate((el) => {
      const lead = el.firstElementChild.getBoundingClientRect();
      const panel = el.lastElementChild.getBoundingClientRect();
      return (
        lead.width > 0 &&
        lead.bottom <= panel.top &&
        el.scrollWidth <= el.clientWidth
      );
    }),
    "collapsed or clipped split columns",
  );
  const sizes = await page
    .locator(".pair .ossify-line")
    .evaluateAll((nodes) => nodes.map((n) => n.offsetWidth));
  assert.equal(sizes.length, 2);
  assert(
    sizes.every((w) => w > 0),
    "collapsed flex label: " + sizes,
  );
  for (const [width, lines] of [
    [240, 2],
    [120, 4],
    [40, 5],
    [240, 2],
  ]) {
    const value = await page.evaluate((w) => {
      const row = document.querySelector(".outer");
      row.style.width = w + 64 + "px";
      const bars = [...row.querySelectorAll(".ossify-line")].filter(
        (n) => n.offsetWidth,
      );
      return [
        bars.length,
        row.scrollWidth <= row.clientWidth,
        bars.every(
          (n) =>
            n.getBoundingClientRect().right <=
            row.getBoundingClientRect().right - 64 + 0.5,
        ),
        document.querySelector(".hint .ossify-line").offsetWidth,
        !!window.mounted,
        row.querySelector(".target").offsetHeight,
      ];
    }, width);
    assert.deepEqual(
      value,
      [lines, true, true, 47, false, lines * 20 + (lines > 2 ? 8 : 4)],
      "available width " + width,
    );
  }
  const region = page.locator(".ossify-reserve");
  const height = () => region.evaluate((el) => el.offsetHeight);
  assert.deepEqual(
    await page.locator(".tabs .w-fit").evaluate((el) => [
      el.scrollWidth,
      el.clientWidth,
      el.children.length,
    ]),
    [335, 335, 3],
  );
  const placeholderHeight = await height();
  assert.equal(placeholderHeight, 188);
  await page.locator("button").click();
  assert.equal(
    await height(),
    placeholderHeight,
    "long text changes card height",
  );
  await region.locator("span").evaluate((text) => {
    text.append(document.createElement("br"), "Extra");
    text.append(document.createElement("br"), "More");
  });
  assert((await height()) > placeholderHeight, "overflow must remain readable");
  assert.equal(await page.locator(".ossify-line").count(), 0);
  assert.equal(await page.locator(".target").textContent(), "ReadyDone");
  console.log("Responsive text passed");
} finally {
  await browser?.close();
  await server?.close();
  rmSync(root, { recursive: true });
}
