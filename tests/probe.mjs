import { createServer } from "vite";
import vue from "@vitejs/plugin-vue";
import { chromium } from "playwright";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { renderToString } from "vue/server-renderer";
import { h } from "vue";
import assert from "node:assert/strict";
const root = mkdtempSync(process.cwd() + "/probe-");
const put = (file, text) => writeFileSync(root + "/" + file, text);
const avatar = (w) =>
  '<template><span class="box"/></template><style scoped>.box.child{display:block;width:' +
  w +
  "px}</style>";
put("Avatar.vue", avatar(42));
put(
  "Card.vue",
  '<script setup>import Avatar from "./Avatar.vue"</script><template><article class="box"><Avatar class="child"/></article></template><style scoped>.box{width:180px}.child{height:25px}</style>',
);
put(
  "Render.js",
  `import {h} from 'vue'
import Card from './Card.vue'
import Avatar from './Avatar.vue'
export default {render(){return h('article',{class:'box',[Card.__scopeId]:''},[h('span',{class:'box child',[Card.__scopeId]:'',[Avatar.__scopeId]:''})])}}`,
);
put(
  "index.html",
  `<link rel="icon" href="data:,"><main></main><script type=module>
import {createApp,h} from 'vue'
import A from './Card.vue'
import B from './Render.js'
createApp({render:()=>[h(A),h(B)]}).mount('main')</script>`,
);
const server = await createServer({
  root,
  plugins: [vue()],
  server: { port: 5211 },
});
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  await server.listen();
  const samples = [];
  for (const file of ["Card.vue", "Render.js"]) {
    const html = await renderToString(
      h((await server.ssrLoadModule("/" + file)).default),
    );
    console.log(html);
    samples.push(html);
    assert.equal(html.match(/data-v-/g)?.length, 3);
  }
  assert.equal(samples[0], samples[1]);
  const page = await browser.newPage();
  page.on("pageerror", console.error);
  page.on("console", (m) => console.log(m.text()));
  const start = performance.now();
  await page.goto(server.resolvedUrls.local[0]);
  const check = (w) =>
    page.waitForFunction(
      (w) =>
        document.querySelectorAll("span").length === 2 &&
        [...document.querySelectorAll("span")].every(
          (x) =>
            x.offsetWidth === w &&
            x.offsetHeight === 25 &&
            x.parentNode.offsetWidth === 180,
        ),
      w,
      { timeout: 8000 },
    );
  await check(42);
  console.log("load ms", performance.now() - start);
  await page.evaluate(() => (window.persist = true));
  const t = performance.now();
  put("Avatar.vue", avatar(54));
  await check(54);
  assert(await page.evaluate(() => window.persist));
  console.log("CSS HMR ms", performance.now() - t);
} finally {
  await browser.close();
  await server.close();
  rmSync(root, { recursive: true });
}
