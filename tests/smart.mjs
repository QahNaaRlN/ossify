import { build, createServer, preview } from "vite";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import vue from "@vitejs/plugin-vue";
import ossify, { vueQueryAdapter } from "../dist/vite-plugin/index.js";
const root = resolve("examples/smart");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
const errors = [];
async function open(url, offline = false) {
  const page = await browser.newPage({ offline });
  page.setDefaultTimeout(7500);
  page.on("pageerror", (err) => errors.push(err.message));
  if (offline) {
    page.on("request", (r) => {
      if (/^https?:/.test(r.url())) errors.push(r.url());
    });
    await page.setContent(
      readFileSync(root + "/dist/Ossify-Smart.html", "utf8"),
    );
  } else await page.goto(url);
  return page;
}
async function run(url, offline = false) {
  const p = await open(url, offline);
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  const counts = async (requests, mounts, skeletons) => {
    await p.waitForFunction(
      ([a, b, c]) =>
        document.querySelector("#calls")?.textContent === String(a) &&
        document.querySelector("#mounts")?.textContent === String(b) &&
        document.querySelectorAll("[data-ossify]").length === c,
      [requests, mounts, skeletons],
    );
  };
  await counts(1, 0, 1);
  await click("Успех");
  await counts(1, 1, 0);
  const input = p.locator(".input");
  await input.fill("Не потерять");
  await input.evaluate((n) => (window.original = n));
  async function preserved() {
    assert.equal(await input.inputValue(), "Не потерять");
    assert(
      await input.evaluate(
        (n) => n === window.original && document.activeElement === n,
      ),
    );
  }
  await click("Обновить");
  await counts(2, 1, 0);
  await preserved();
  await click("Ошибка");
  await p.getByText("Ошибка обновления", { exact: true }).waitFor();
  await counts(2, 1, 0);
  await preserved();
  await click("Обновить");
  await counts(3, 1, 0);
  await click("Пусто");
  await p.getByText("В команде пока никого нет").waitFor();
  await counts(3, 1, 0);
  await preserved();
  await click("Сначала");
  await counts(1, 0, 1);
  await click("Ошибка");
  await p.getByText("Не удалось загрузить команду").waitFor();
  await counts(1, 0, 0);
  await click("Повторить");
  await counts(2, 0, 1);
  await click("Успех");
  await counts(2, 1, 0);
  await p.getByRole("combobox").selectOption("?cached");
  await counts(1, 1, 0);
  await click("Успех");
  await counts(1, 1, 0);
  for (const [key, name] of [
    ["disabled", "Запрос включён"],
    ["paused", "В сети"],
  ]) {
    await p.getByRole("combobox").selectOption("?" + key);
    await p.getByText("Нет данных", { exact: true }).waitFor();
    await counts(0, 0, 0);
    await p.getByRole("checkbox", { name }).check();
    await counts(1, 0, 1);
    await click("Успех");
    await counts(1, 1, 0);
  }
  await p.close();
}
async function independent() {
  const dir = mkdtempSync(process.cwd() + "/queries-");
  const put = (name, body) => writeFileSync(dir + "/" + name, body);
  put(
    "index.html",
    '<main></main><script type="module" src="/main.js"></script>',
  );
  put(
    "main.js",
    `import {createApp,h} from 'vue'
 import {VueQueryPlugin} from '@tanstack/vue-query'
 import A from './A.vue'
 import B from './B.vue'
 window.calls=[]
 createApp({render:()=>[h(A),h(B)]}).use(VueQueryPlugin).mount('main')`,
  );
  put(
    "Card.vue",
    '<script setup>defineProps(["person"])</script><template><strong>{{person}}</strong></template>',
  );
  for (const key of ["A", "B"])
    put(
      key + ".vue",
      `<script setup>
 import Card from './Card.vue'
 import {useQuery as request} from '@tanstack/vue-query'
 const {data:person}=request({queryKey:['${key}'],queryFn:()=>new Promise(resolve=>{window.calls.push('${key}');window.resolve${key}=resolve})})
 </script><template><section id="${key}"><Card v-if="person" :person="person"/></section></template>`,
    );
  const server = await createServer({
    root: dir,
    configFile: false,
    plugins: [ossify({ mode: "smart", adapters: [vueQueryAdapter()] }), vue()],
    logLevel: "error",
  });
  try {
    await server.listen();
    const page = await open(server.resolvedUrls.local[0]);
    await page.waitForSelector("#A [data-ossify]");
    await page.waitForSelector("#B [data-ossify]");
    await page.evaluate(() => window.resolveB("second"));
    await page.getByText("second").waitFor();
    assert.equal(await page.locator("#A [data-ossify]").count(), 1);
    await page.evaluate(() => window.resolveA("first"));
    await page.getByText("first").waitFor();
    assert.equal(await page.locator("[data-ossify]").count(), 0);
    assert.deepEqual(await page.evaluate(() => window.calls), ["A", "B"]);
    await page.close();
  } finally {
    await server.close();
    rmSync(dir, { recursive: true });
  }
}
try {
  const opts = { root, logLevel: "error" };
  await build(opts);
  execFileSync(process.execPath, ["scripts/offline.mjs", "--smart"]);
  const report = JSON.parse(
    execFileSync(
      process.execPath,
      [
        resolve("dist/cli/index.js"),
        "check",
        "--format",
        "json",
        "--fail-on",
        "warning",
        "--max-fallbacks",
        "0",
      ],
      { cwd: root, encoding: "utf8" },
    ),
  );
  assert.deepEqual(report.counts, {
    found: 3,
    created: 1,
    skipped: 2,
    uniqueModules: 1,
    fallbacks: 0,
  });
  assert.equal(report.diagnostics.length, 2);
  assert(
    report.diagnostics.every(
      (d) =>
        d.code === "OSS007" &&
        d.severity === "info" &&
        d.file === "Ambiguous.vue",
    ),
  );
  for (const dev of [true, false]) {
    const server = dev ? await createServer(opts) : await preview(opts);
    try {
      if (dev) await server.listen();
      await run(server.resolvedUrls.local[0]);
      console.log("A05/A20 passed", dev ? "dev" : "production");
    } finally {
      await server.close();
    }
  }
  await run("", true);
  await independent();
  assert.deepEqual(errors, []);
  console.log(
    "Offline demo, CLI skips and A14 independent query instances passed",
  );
} finally {
  await browser.close();
}
