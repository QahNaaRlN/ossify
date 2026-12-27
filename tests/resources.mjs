import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { build } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify from "../dist/vite-plugin/index.js";
import { css } from "../dist/core/index.js";
import { runtime } from "../dist/vue/plan.js";
const root = mkdtempSync(join(process.cwd(), "assets-"));
const put = (file, data) => writeFileSync(join(root, file), data);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  put(
    "index.html",
    '<main></main><script type="module" src="/main.js"></script>',
  );
  put(
    "main.js",
    `import {createApp} from 'vue'
 import Active from './Active.vue'
 import Unused from './Unused.vue'
 createApp(Active).mount('main')`,
  );
  put(
    "Active.vue",
    `<script setup>
 import Card from './Card.vue'
 import Twin from './Twin.vue'
 import {ref,nextTick} from 'vue'
 const wait=ref(true)
 window.advance=()=>{wait.value=!wait.value;return nextTick()}
 </script><template><Card v-skeleton="wait"/><Twin v-skeleton="wait"/></template>`,
  );
  put(
    "Card.vue",
    '<script setup>const text="Content"</script><template><article class="card"><p>{{text}}</p></article></template><style scoped>.card{padding:10px}</style>',
  );
  put(
    "Twin.vue",
    '<script setup>const text="Twin"</script><template><article class="card"><p>{{text}}</p></article></template><style scoped>.card{padding:24px}</style>',
  );
  put(
    "Unused.vue",
    '<script setup>const wait=true</script><template><aside class="never-in-bundle" v-skeleton="wait">Unused</aside></template>',
  );
  const plugin = ossify();
  const { output } = await build({
    root,
    configFile: false,
    plugins: [plugin, vue()],
    logLevel: "error",
    build: { write: false },
  });
  const chunks = output.filter((x) => x.type === "chunk");
  const code = chunks.map((x) => x.code).join("\n");
  const styles = output
    .filter((x) => x.fileName.endsWith(".css"))
    .map((x) => x.source)
    .join("\n");
  const unused = plugin.api
    .plans()
    .find((p) => p.dependencies.includes("Unused.vue"));
  assert(unused, "Control boundary must reach Rollup before tree shaking");
  const unusedViews = (code.match(/never-in-bundle/g) || []).length;
  assert.equal(unusedViews, 0);
  assert.equal((styles.match(/:where\(\.ossify-fill\)/g) || []).length, 1);
  const modules = chunks.flatMap((x) =>
    Object.entries(x.modules)
      .filter(([, m]) => m.renderedLength > 0)
      .map(([k]) => k),
  );
  assert.equal(
    modules.filter((k) => k.includes("virtual:ossify/")).length,
    0,
    "unscoped production owners should bind shared views directly",
  );
  assert.equal(
    modules.filter((k) => k.includes("virtual:ossify-view/")).length,
    1,
  );
  assert.equal(
    modules.filter((k) => k.includes("virtual:ossify-runtime")).length,
    1,
  );
  const p = await browser.newPage({ offline: true });
  await p.setContent("<style>" + styles + "</style><main></main>");
  const calls = await p.evaluate(async (code) => {
    const calls = [];
    for (const [proto, names] of [
      [
        Element.prototype,
        [
          "getBoundingClientRect",
          "getClientRects",
          "clientWidth",
          "clientHeight",
          "scrollWidth",
          "scrollHeight",
        ],
      ],
      [
        HTMLElement.prototype,
        ["offsetWidth", "offsetHeight", "offsetLeft", "offsetTop"],
      ],
      [window, ["getComputedStyle", "ResizeObserver", "IntersectionObserver"]],
    ]) {
      for (const name of names) {
        const d = Object.getOwnPropertyDescriptor(proto, name);
        if (!d) throw Error("Missing API " + name);
        const key = d.get ? "get" : "value";
        Object.defineProperty(proto, name, {
          ...d,
          [key]: new Proxy(d[key], {
            apply(fn, that, args) {
              calls.push(name);
              return Reflect.apply(fn, that, args);
            },
            construct(fn, args) {
              calls.push(name);
              return Reflect.construct(fn, args);
            },
          }),
        });
      }
    }
    // Two frames alone can precede module evaluation on a busy runner.
    // Delay the fixture for three frames to exercise that ordering in CI.
    const source = new Blob(
      [
        "await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))));\n",
        code,
      ],
      { type: "text/javascript" },
    );
    const url = URL.createObjectURL(source);
    try {
      await import(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    let originalScopes;
    for (const [step, expected] of [2, 0, 2].entries()) {
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)),
      );
      const actual = document.querySelectorAll("[data-ossify]").length;
      if (actual !== expected)
        throw Error(
          "Unexpected render at step " +
            step +
            ": expected " +
            expected +
            ", got " +
            actual,
        );
      const scopes = [...document.querySelectorAll(".card")].map((x) =>
        x.getAttributeNames().find((k) => k.startsWith("data-v-")),
      );
      if (
        scopes.length !== 2 ||
        scopes.some((x) => !x) ||
        scopes[0] === scopes[1]
      )
        throw Error("Missing or shared scope");
      if (originalScopes && originalScopes.join() !== scopes.join())
        throw Error("Scope changed between branches");
      originalScopes = scopes;
      if (step < 2) await window.advance();
    }
    return calls;
  }, code);
  assert.deepEqual(calls, []);
  const gzip = { js: gzipSync(runtime).length };
  for (const motion of ["none", "pulse", "shimmer"])
    gzip[motion] = gzipSync(css(motion)).length;
  const sharedBytes = gzip.js + Math.max(gzip.none, gzip.pulse, gzip.shimmer);
  assert(sharedBytes <= 3072);
  mkdirSync("docs/results", { recursive: true });
  const report = {
    gzip,
    sharedBytes,
    unusedViews,
    geometryCalls: calls.length,
    rendered: 2,
    uniqueViews: 1,
  };
  writeFileSync("docs/results/resources.json", JSON.stringify(report, null, 2));
  console.log(report);
} finally {
  await browser.close();
  rmSync(root, { recursive: true });
}
