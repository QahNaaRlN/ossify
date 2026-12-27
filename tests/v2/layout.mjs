import { createServer } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify from "../../dist/vite-plugin/index.js";
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const out = resolve("artifacts/v2/layout");
mkdirSync(out, { recursive: true });
const root = mkdtempSync(resolve(out, "fixture-"));
const put = (name, data) => writeFileSync(resolve(root, name), data);
put(
  "index.html",
  '<!doctype html><link rel="icon" href="data:,"><main></main><script type="module" src="/entry.js"></script>',
);
put(
  "entry.js",
  `import {createApp} from "vue"; import App from "./App.vue";createApp(App).mount("main")`,
);
put(
  "App.vue",
  `<script setup>
import {ref} from "vue"
const busy=ref(true)
window.toggle=()=>busy.value=!busy.value
</script>
<template>
 <article v-skeleton="busy" class="fixture" style="box-sizing:border-box;padding:9px 13px 15px 17px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px 11px">
  <div class="band" style="grid-column:span 2;display:flex;align-items:center;gap:6px;height:60px">
   <div class="fixed" style="flex:0 0 42px;height:42px;order:2"></div>
   <div class="grow" style="flex:1 1 0%;min-width:0;height:24px"></div>
  </div>
  <div class="end" style="height:60px"></div>
  <div class="adaptive" style="grid-column:1 / -1"><div class="a"></div><div class="b"></div></div>
  <div class="wrapped" style="grid-column:1 / -1;display:flex;flex-wrap:wrap;row-gap:5px;column-gap:9px">
   <div class="one" style="height:20px;flex:0 0 160px"></div>
   <div class="two" style="height:20px;flex:0 0 160px"></div>
  </div>
  <table class="table" style="table-layout:fixed;border-spacing:0;grid-column:1 / -1;width:100%">
   <colgroup><col span="2" style="width:25%"><col></colgroup>
   <tbody><tr><td class="left"></td><td class="right" colspan="2"></td></tr></tbody>
  </table>
  <ul class="chain"><li></li><li></li><li></li></ul>
  <div class="matrix" style="grid-column:1 / -1;display:grid;grid-template-columns:subgrid"><div></div><div></div><div></div></div>
  <div class="tiles" style="grid-column:1 / -1;display:grid;grid-template-columns:repeat(auto-fill,minmax(80px,1fr));gap:4px"><div></div><div></div></div>
  <div class="tiles" style="grid-column:1 / -1;display:grid;grid-template-columns:repeat(auto-fit,minmax(80px,1fr));gap:4px"><div></div><div></div></div>
  <section class="line" style="grid-column:1 / -1;display:flex;gap:8px"><div class="avatar" style="flex:0 0 42px;height:40px"></div><div class="copy" style="flex:1 1 0%;min-width:0;line-height:24px;white-space:nowrap">Short text</div></section>
  <table class="spans" style="grid-column:1 / -1;table-layout:fixed;width:100%"><tbody><tr><td rowspan="2"></td><td colspan="2"></td></tr><tr><td></td><td></td></tr></tbody></table>
  <div class="clipping"><div class="pin"></div></div>
  <div class="carousel"><div></div><div></div><div></div></div>
  <div class="stick"><div></div></div>
 </article>
 <footer>End</footer>
</template>
<style>body{margin:0}*{animation:none!important;transition:none!important}</style>
<style scoped>
.chain{margin:0;padding:0;list-style:none}
.chain>li:first-child{height:20px}
.chain>li+li{height:10px;margin-top:4px}
.matrix>div,.tiles>div{height:12px}
.clipping{position:relative;overflow:hidden;height:20px}
.pin{position:absolute;inset:2px 6px}
.stick{height:26px;overflow:auto}
.stick>div{position:sticky;top:0;height:12px}
.carousel{display:flex;overflow-x:auto}
.carousel>div{flex:0 0 80%;height:28px}
.fixture{container-type:inline-size}
.fixture>div,td{background:#dedede}
.adaptive{display:grid;grid-template-columns:1fr;gap:4px}
.a,.b,td{height:20px}
@container (min-width:360px){.adaptive{grid-template-columns:1fr 1fr}}
@media(min-width:640px){.end{margin-inline:8px}}
@media(prefers-color-scheme:dark){.end{margin-left:3px}}
</style>`,
);
const server = await createServer({
  root,
  configFile: false,
  plugins: [ossify(), vue()],
  logLevel: "error",
  server: { host: "127.0.0.1", port: 0 },
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || chromium.executablePath(),
});
const experiment = [];
const rows = [],
  errors = [];
try {
  await server.listen();
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(5000);
  async function snap(path) {
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r(true))),
        ),
    );
    await page.screenshot({ path: resolve(out, path + ".png") });
    return page.evaluate(() => {
      const root = document.querySelector(".fixture"),
        origin = root.getBoundingClientRect();
      const nodes = [
        ...document.querySelectorAll(".fixture,.fixture *,footer"),
      ].filter((n) => !n.classList.contains("ossify-fill"));
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        nodes: nodes.map((n) => {
          const r = n.getBoundingClientRect(),
            p = n.parentElement.getBoundingClientRect(),
            s = getComputedStyle(n);
          const gaps = [s.rowGap, s.columnGap].map(
            (x) => Number.parseFloat(x) || 0,
          );
          return {
            tag: n.tagName,
            key: n.className,
            order: s.order,
            rowSpan: n.rowSpan,
            columnSpan: n.colSpan,
            position: s.position,
            scrollWidth: n.scrollWidth,
            clientWidth: n.clientWidth,
            overflowX: s.overflowX,
            span: n.getAttribute("span"),
            columns:
              s.gridTemplateColumns === "none"
                ? 0
                : s.gridTemplateColumns.split(" ").length,
            box: [
              r.width,
              r.height,
              r.x - origin.x,
              r.y - origin.y,
              r.x - p.x,
              r.y - p.y,
              ...[
                s.paddingTop,
                s.paddingRight,
                s.paddingBottom,
                s.paddingLeft,
              ].map(Number.parseFloat),
              ...gaps,
            ],
          };
        }),
      };
    });
  }
  for (const theme of ["light", "dark"])
    for (const width of [358, 359, 360, 389, 390, 391, 639, 640, 641]) {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 520 });
      await page.goto(server.resolvedUrls.local[0]);
      assert.equal(
        await page.evaluate(() => document.compatMode),
        "CSS1Compat",
      );
      await page.locator("[data-ossify]").waitFor();
      const key = theme + "-" + width;
      const before = await snap(key + "-loading");
      await page.evaluate(() => {
        window.shifts = [];
        window.monitor = new PerformanceObserver((l) =>
          window.shifts.push(...l.getEntries().map((e) => e.value)),
        );
        window.monitor.observe({ type: "layout-shift" });
        window.toggle();
      });
      await page.locator("[data-ossify]").waitFor({ state: "detached" });
      const after = await snap(key + "-ready");
      const carousel = before.nodes.find((n) => n.key === "carousel");
      assert(carousel.scrollWidth > carousel.clientWidth);
      assert(before.nodes.some((n) => n.position === "sticky"));
      assert(before.nodes.some((n) => n.position === "absolute"));
      assert(before.nodes.some((n) => n.rowSpan === 2));
      const shifts = await page.evaluate(() => {
        window.shifts.push(...window.monitor.takeRecords().map((e) => e.value));
        window.monitor.disconnect();
        return window.shifts;
      });
      const differences = after.nodes
        .filter(({ box, ...info }, i) => {
          const actual = before.nodes[i];
          return (
            !actual ||
            Object.entries(info).some(([k, v]) => actual[k] !== v) ||
            box.some((v, j) => Math.abs(v - actual.box[j]) > 1)
          );
        })
        .map((n) => n.key || n.tag);
      rows.push({ key, before, after, shifts, differences });
    }
  // T01-4: isolated CSS experiment only, with an existing size container.
  // Never create a containment context or clone content in the plugin.
  await page.setContent(`<style>
    body{margin:0}.host{container-type:inline-size}
    .list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
    .list>div{height:40px}
    .list>div:not(:first-child){display:none}
    @container (min-width:256px){.row>div:not(:first-child){display:block}}
    .unknown{grid-template-columns:repeat(auto-fit,minmax(80px,1fr))}
    </style><section class="host">
    <div class="list"><div></div></div>
    <div class="list row"><div></div><div></div><div></div></div>
    <div class="list unknown"><div></div></div></section>`);
  for (const width of [320, 257, 256, 255, 160]) {
    await page.setViewportSize({ width, height: 520 });
    const result = await page.locator(".list").evaluateAll((nodes) =>
      nodes.map((el) => ({
        height: el.clientHeight,
        visible: [...el.children].filter((c) => c.getClientRects().length)
          .length,
        overflow: el.scrollWidth - el.clientWidth,
      })),
    );
    experiment.push({ width, result });
    assert.deepEqual(
      result.map((r) => r.visible),
      [1, width >= 256 ? 3 : 1, 1],
    );
    assert(result.every((r) => r.height === 40 && !r.overflow));
  }
  const failed = rows.filter(
    (x) =>
      x.differences.length ||
      x.before.nodes.length !== x.after.nodes.length ||
      x.before.overflow ||
      x.after.overflow ||
      x.shifts.some((v) => v > 0),
  );
  console.log(
    "G01-G10",
    rows.length,
    "failed",
    failed.length,
    failed[0]?.differences ?? [],
  );
  assert.equal(failed.length, 0);
  assert.deepEqual(errors, []);
} finally {
  writeFileSync(
    resolve(out, "results.json"),
    JSON.stringify({ rows, errors, experiment }, null, 2),
  );
  await browser.close();
  await server.close();
}
