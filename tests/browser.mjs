import { createServer, build, preview } from "vite";
import { chromium } from "playwright";
import {
  mkdtempSync,
  cpSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import assert from "node:assert/strict";
const root = mkdtempSync(process.cwd() + "/fixture-");
cpSync("playground", root, {
  recursive: true,
  filter: (f) => !/(dist|node_modules)$/.test(f),
});
// A second independent plan exercises native boundaries, resource removal and cache isolation.
const app = root + "/App.vue";
writeFileSync(
  app,
  readFileSync(app, "utf8").replace(
    "</main>",
    `
<aside v-skeleton="true" class="extra">
<table><tbody><tr v-for="i in [1,2]"><td colspan="2">{{i}}</td></tr></tbody></table>
<form><input name="secret"><a href="/unused">link</a><iframe src="/trap"/></form>
<div class="column-tests">
${["136px", "135px", "39px", "0px", "auto"].map((height) => `<div style="display:flex;flex-direction:column;gap:8px;height:${height}"><div v-for="row in rows" :key="row.id" style="height:40px">{{row.title}}</div></div>`).join("")}
</div></aside>
</main>`,
  ),
);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
async function run(dev) {
  const options = { root, logLevel: "error" };
  if (!dev) await build(options);
  const server = dev ? await createServer(options) : await preview(options);
  try {
    if (dev) await server.listen();
    const page = await browser.newPage({ reducedMotion: "reduce" });
    page.setDefaultTimeout(6000);
    const errors = [],
      requests = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e);
    });
    page.on("request", (r) => {
      if (/control.svg|trap/.test(r.url())) requests.push(r.url());
    });
    await page.goto(server.resolvedUrls.local[0] + "?classic");
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const count = async (n) =>
      assert.equal(await page.locator("code").textContent(), "setup() × " + n);
    const sk = page.locator("section [data-ossify][aria-hidden=true]");
    await sk.waitFor();
    const extra = page.locator("aside[data-ossify]");
    assert.equal(
      await extra.locator('table > tbody > tr > td[colspan="2"]').count(),
      2,
    );
    assert.equal(
      await extra.locator("form,input,a,iframe,[src],[href]").count(),
      0,
    );
    for (const width of [375, 768]) {
      await page.setViewportSize({ width, height: 900 });
      const measured = await extra
        .locator(".column-tests > div")
        .evaluateAll((nodes) =>
          nodes.map((el) => ({
            rows: el.children.length,
            overflow: el.scrollHeight > el.clientHeight,
            offsets: [...el.children].map(
              (c) =>
                c.getBoundingClientRect().top - el.getBoundingClientRect().top,
            ),
          })),
        );
      assert.deepEqual(
        measured.map((x) => x.rows),
        [3, 2, 0, 0, 1],
      );
      assert.deepEqual(measured[0].offsets, [0, 48, 96]);
      assert(!measured.some((x) => x.overflow));
    }
    await count(0);
    assert.equal(
      await sk.locator("img,button,input,[href],[tabindex],[src],[id]").count(),
      0,
    );
    assert.equal(await sk.locator("li").count(), 1);
    assert.equal(
      await sk
        .locator(".avatar")
        .evaluate((x) => getComputedStyle(x).animationName),
      "none",
    );
    assert.deepEqual(
      await sk.evaluate((x) => [
        getComputedStyle(x).display,
        x.querySelector(".avatar").offsetWidth,
        getComputedStyle(x.querySelector(".avatar")).marginTop,
      ]),
      ["grid", 72, "4px"],
    );
    await page.locator("footer input").uncheck();
    assert.equal(await page.locator("section").count(), 0);
    await page.locator("footer input").check();
    if (dev) {
      const api = server.config.plugins.find((p) => p.name === "ossify").api;
      const sibling = api.plans().find((p) => p.roots[0]?.tag === "aside");
      assert(sibling);
      await page.evaluate(() => (window.persist = true));
      const file = root + "/Avatar.vue";
      const src = readFileSync(file, "utf8");
      await page.waitForTimeout(180);
      writeFileSync(file, src.replace("width: 72px", "width:66px"));
      await page.waitForFunction(
        () => document.querySelector(".avatar")?.offsetWidth === 66,
      );
      await page.waitForTimeout(180);
      writeFileSync(file, src.replace("box avatar", "box avatar changed"));
      await sk.locator(".changed").waitFor();
      assert(await page.evaluate(() => window.persist));
      assert(api.plans().includes(sibling));
      await page.waitForTimeout(180);
      writeFileSync(file, src);
      await sk.locator(".changed").waitFor({ state: "detached" });
    }
    await click("Ошибка");
    await page.getByText("Не удалось загрузить профиль").waitFor();
    await click("Повторить");
    await click("Пусто");
    await page.getByText("Профиль отсутствует").waitFor();
    await click("Повторить");
    await count(0);
    assert.equal(requests.length, 0);
    await click("Успех");
    await page.locator("img").waitFor();
    assert.equal(await sk.count(), 0);
    await count(1);
    await click("Нравится · 0");
    await page.getByText("Нравится · 1").waitFor();
    assert(requests.length > 0);
    await click("Повторить");
    await sk.waitFor();
    await count(1);
    await click("Успех");
    await count(2);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(dev ? "dev + HMR passed" : "production passed");
  } finally {
    await server.close();
  }
}
try {
  await run(true);
  await run(false);
} finally {
  await browser.close();
  rmSync(root, { recursive: true });
}
