import { build, preview, createServer } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify from "../dist/vite-plugin/index.js";
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  cpSync,
  rmSync,
} from "node:fs";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const root = mkdtempSync(process.cwd() + "/hydration-");
cpSync("tests/fixtures/ssr", root, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
const make = () => {
  const plugin = ossify({ typeAnalysis: "on-demand" });
  return {
    plugin,
    options: {
      configFile: false,
      root,
      logLevel: "error",
      plugins: [plugin, vue()],
    },
  };
};
async function run() {
  const server = make(),
    client = make();
  await build({
    ...server.options,
    build: {
      ssr: root + "/server.ts",
      outDir: "ssr",
      rollupOptions: { output: { entryFileNames: "render.mjs" } },
    },
  });
  const { render } = await import(pathToFileURL(root + "/ssr/render.mjs"));
  const html = await render();
  assert.equal(globalThis.__panels, undefined);
  assert.equal(await render(), html);
  assert(!html.includes("private"));
  assert.match(html, /data-ossify/);
  assert.match(html, /6ch/);
  assert.match(html, /--ossify-units/);
  assert.equal(html.match(/<li/g)?.length, 2);
  await build(client.options);
  const sorted = (p) => p.api.plans().sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(sorted(client.plugin), sorted(server.plugin));
  assert.equal(sorted(client.plugin).length, 3);
  assert.equal(client.plugin.api.stats.services, 1);
  const index = root + "/dist/index.html";
  writeFileSync(
    index,
    readFileSync(index, "utf8").replace("<!--ssr-->", () => html),
  );
  const previewServer = await preview({
    root,
    configFile: false,
    logLevel: "error",
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("console", (m) => {
      if (["warning", "error"].includes(m.type())) errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(previewServer.resolvedUrls.local[0]);
    await page.waitForSelector("body[data-ready]");
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => globalThis.__panels), undefined);
    async function check() {
      assert.deepEqual(
        await page
          .locator(".wide,.short,.badge")
          .evaluateAll((ns) => ns.map((n) => n.offsetWidth)),
        [128, 94, 72],
      );
      assert.equal(
        await page.locator(".wide").evaluate((el) => el.offsetHeight),
        44,
      );
      assert.equal(
        await page
          .locator(".first .fallback,.second .badge,.second .wide")
          .count(),
        0,
      );
      assert.equal(await page.locator(".second .fallback").count(), 1);
    }
    await check();
    assert.equal(await page.locator("input").count(), 0);
    await page.click("#finish");
    await page.waitForSelector("input");
    await check();
    assert.equal(await page.locator("[data-ossify]").count(), 0);
    assert.equal(await page.evaluate(() => globalThis.__panels), 2);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(
      "A13/A19 production SSR, slots, CSS, hydration and data transition passed",
    );
  } finally {
    await previewServer.close();
  }
}
async function dev() {
  const { options, plugin } = make();
  const vite = await createServer({
    ...options,
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const { render } = await vite.ssrLoadModule("/server.ts");
    const html = await render();
    assert.match(html, /6ch/);
  assert.match(html, /--ossify-units/);
    assert.equal(html.match(/<li/g)?.length, 2);
    console.log("SSR dev passed", plugin.api.stats);
  } finally {
    await vite.close();
  }
}
async function typeHmr() {
  const { options, plugin } = make();
  // This view mounts without SSR to isolate the type-only HMR path.
  writeFileSync(
    root + "/client.ts",
    readFileSync(root + "/client.ts", "utf8").replaceAll(
      "createSSRApp",
      "createApp",
    ),
  );
  const vite = await createServer(options);
  try {
    await vite.listen();
    const page = await browser.newPage();
    page.setDefaultTimeout(9000);
    page.on("pageerror", console.error);
    await page.goto(vite.resolvedUrls.local[0]);
    const list = page.locator("aside li");
    await list.first().waitFor();
    assert.equal(await list.count(), 2);
    const other = plugin.api.plans().find((p) => p.roots[0]?.tag === "article");
    assert(other);
    await page.evaluate(() => (globalThis.__intact = true));
    const typefile = root + "/types.ts";
    const original = readFileSync(typefile, "utf8");
    writeFileSync(
      typefile,
      original
        .replace("Summer", "July")
        .replace("[string, string]", "[string,string,string,string]"),
    );
    await page.waitForFunction(
      () => document.querySelectorAll("aside li").length === 4,
    );
    assert.equal(
      await page
        .locator("aside .ossify-line")
        .first()
        .evaluate((n) => n.style.width),
      "4ch",
    );
    assert(await page.evaluate(() => globalThis.__intact));
    assert(plugin.api.plans().includes(other));
    await page.close();
    console.log("Type-only HMR and sibling cache passed");
  } finally {
    await vite.close();
  }
}
try {
  await run();
  await dev();
  await typeHmr();
} finally {
  await browser.close();
  rmSync(root, { recursive: true });
}
