import { build, preview } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify from "../../dist/vite-plugin/index.js";
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import assert from "node:assert/strict";
const out = resolve("artifacts/v2/panel");
mkdirSync(out, { recursive: true });
const root = mkdtempSync(resolve(out, "fixture-"));
function put(file, data) {
  const path = resolve(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}
put(
  "index.html",
  '<!doctype html><link rel="icon" href="data:,"><button id="outside">Focus</button><main></main><script type="module" src="/entry.js"></script>',
);
put(
  "entry.js",
  `import {createApp} from "vue"; import App from "./App.vue";
window.count={mounted:0,slot:0,called:0}
document.querySelector("#outside").focus()
createApp(App).mount("main")`,
);
// A synthetic package with the supported metadata. Mounting or invoking
// application code in the loading branch changes the counters and fails.
put(
  "node_modules/vue-final-modal/package.json",
  JSON.stringify({
    name: "vue-final-modal",
    version: "4.5.5",
    type: "module",
    module: "./dist/index.es.mjs",
    exports: { ".": "./dist/index.es.mjs" },
  }),
);
put(
  "node_modules/vue-final-modal/dist/index.es.mjs",
  `import {h} from "vue"
export const VueFinalModal={props:["modelValue","contentClass"],setup(props,{slots}){
 window.count.mounted++
 return ()=>props.modelValue?h("div",{class:props.contentClass},slots.default({})):null
}}`,
);
put(
  "App.vue",
  `<script setup>
import Dialog from "./Dialog.vue"
import {ref} from "vue"
const busy=ref(true)
function secret(){window.count.called++;return "ready"}
window.finish=()=>busy.value=false
</script>
<template>
 <Dialog v-skeleton="busy" size="wide"><template #footer><div class="foot"></div></template><template #header><div class="head">{{secret()}}</div></template></Dialog>
 <Dialog v-skeleton="busy" size="small"><template #header><div class="small-head"></div></template></Dialog>
</template>
<style>.wide{width:360px}.small{width:200px}.head,.foot,.small-head{height:40px}.pad{padding:10px}</style>`,
);
put(
  "Dialog.vue",
  `<script setup lang="ts">
 import {ref,computed} from "vue"
 import {VueFinalModal} from "vue-final-modal"
 interface Props{size?:string;panelClass?:string}
 const props=withDefaults(defineProps<Props>(),{size:"small",panelClass:undefined})
 const visible=ref(true)
 const sizes={wide:"wide",small:"small"}
 const width=computed(()=>sizes[props.size??"small"])
 const classes=computed(()=>\`wrap \${width.value}\`)
 function close(){visible.value=false}
 function mark(){window.count.slot++}
</script>
<template>
 <VueFinalModal v-model="visible" :content-class="classes" :lock-scroll="true" @closed="close">
 <template #default="controls"><div :class="props.panelClass ?? 'pad'">
 <slot v-if="$slots.header" name="header"/>
 <slot v-if="$slots.footer" name="footer"/>
 {{mark()}}
 </div></template>
 </VueFinalModal>
</template>`,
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
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.setDefaultTimeout(5000);
  await page.goto(server.resolvedUrls.local[0]);
  assert.equal(await page.evaluate(() => document.compatMode), "CSS1Compat");
  await page.locator(".ossify-modal-panel").nth(1).waitFor();
  const state = () =>
    page.evaluate(() => ({
      active: document.activeElement.id,
      overflow: document.body.style.overflow,
      count: window.count,
      panels: [...document.querySelectorAll("main .wrap")].map((e) => [
        e.clientWidth,
        e.clientHeight,
        [...e.querySelectorAll(".head,.small-head,.foot")].map(
          (c) => c.className,
        ),
      ]),
      extras: document.querySelectorAll(
        "main :is(button,input,[role=dialog],a,[tabindex])",
      ).length,
    }));
  const loading = await state();
  assert.deepEqual(loading.count, { mounted: 0, slot: 0, called: 0 });
  assert.equal(loading.active, "outside");
  assert.equal(loading.overflow, "");
  assert.equal(loading.extras, 0);
  assert.deepEqual(
    loading.panels.map(([w, , classes]) => [w, classes]),
    [
      [360, ["head", "foot"]],
      [200, ["small-head"]],
    ],
  );
  await page.screenshot({ path: resolve(out, "loading.png") });
  await page.evaluate(() => window.finish());
  await page
    .locator(".ossify-modal-panel")
    .first()
    .waitFor({ state: "detached" });
  const ready = await state();
  assert.deepEqual(ready.count, { mounted: 2, slot: 2, called: 1 });
  assert.deepEqual(
    ready.panels.map(([w, , classes]) => [w, classes]),
    loading.panels.map(([w, , classes]) => [w, classes]),
  );
  assert.deepEqual(errors, []);
  await page.screenshot({ path: resolve(out, "ready.png") });
  writeFileSync(
    resolve(out, "results.json"),
    JSON.stringify({ loading, ready }, null, 2),
  );
  console.log("T04-4", JSON.stringify({ loading, ready }));
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
