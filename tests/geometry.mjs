import { build } from "vite";
import { chromium } from "playwright";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const dir = "docs/results";
mkdirSync(dir, { recursive: true });
const { output } = await build({
  root: "playground",
  logLevel: "error",
  build: {
    write: false,
    rollupOptions: { input: resolve("tests/geometry-entry.js") },
  },
});
const js = output.find((x) => x.isEntry).code;
const css = output
  .filter((x) => x.fileName.endsWith(".css"))
  .map((x) => x.source)
  .join("\n");
const cases = [
  [0, "card", [".product", ".photo", ".details", ".buy", ".primary"]],
  [
    1,
    "grid",
    [".catalog", ".product", ".photo", ".details", ".buy", ".primary"],
  ],
  [2, "table", [".users", "table", "thead", "tbody", "tbody tr", "tbody td"]],
  [3, "profile", [".profile", ".banner", ".large", ".metrics", ".wide"]],
  [6, "form", [".editor", ".fieldGroup", ".field", ".wide"]],
  [
    7,
    "nested",
    [".project", ".group", ".group ul", ".group li", ".group .face"],
  ],
];
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
const results = [];
try {
  const p = await browser.newPage({
    offline: true,
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
  });
  p.setDefaultTimeout(5000);
  const errors = [];
  await p.goto("about:blank");
  // Allow offline Windows workers to supply the same fonts without installing them.
  const fontDir = process.env.OSSIFY_FONT_DIR;
  const fonts = fontDir
    ? ["Regular", "Bold"].map((style) =>
        readFileSync(
          resolve(fontDir, "LiberationSans-" + style + ".ttf"),
        ).toString("base64"),
      )
    : [];
  await p.evaluate(async (data) => {
    if (!data.length) {
      await new FontFace("Fixed", 'local("Liberation Sans")').load();
      return;
    }
    for (const [i, font] of data.entries()) {
      const face = new FontFace(
        "Liberation Sans",
        "url(data:font/ttf;base64," + font + ")",
        { weight: i ? "700" : "400" },
      );
      document.fonts.add(await face.load());
    }
  }, fonts);
  p.on("pageerror", (e) => errors.push(e.message));
  for (const width of [375, 768, 1440])
    for (const theme of ["light", "dark"]) {
      await p.setViewportSize({ width, height: 900 });
      await p.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await p.setContent(`<!doctype html><meta charset="utf-8"><style>${css}
.lab,.lab *{font-family:"Liberation Sans",sans-serif!important;animation:none!important;transition:none!important}
</style><main class="lab ${theme}"><div class="frame"></div><div style="height:16px;background:var(--line)"></div></main><script type="module">${js.replace(/<\/script/gi, "<\\/script")}</script>`);
      await p.waitForFunction(() => window.showExample !== undefined);
      for (const [id, name, selectors] of cases) {
        const capture = async (loading) =>
          p.evaluate(
            async ({ loading, id, selectors }) => {
              await window.showExample(id, loading);
              await document.fonts.ready;
              await Promise.all(
                [...document.images].map((img) => img.decode()),
              );
              for (let i = 0; i < 3; i++)
                await new Promise((r) => requestAnimationFrame(r));
              const boxes = {},
                missing = [];
              const frame = document.querySelector(".frame");
              if (!!frame.querySelector("[data-ossify]") !== loading)
                throw Error("wrong branch");
              let overflow = Math.max(
                document.documentElement.scrollWidth - innerWidth,
                frame.scrollWidth - frame.clientWidth,
              );
              for (const selector of selectors) {
                const nodes = [...frame.querySelectorAll(selector)];
                if (!nodes.length) missing.push(selector);
                nodes.forEach((node, i) => {
                  const { left, top, right, bottom, width, height } =
                    node.getBoundingClientRect();
                  boxes[selector + "#" + i] = {
                    left,
                    top,
                    right,
                    bottom,
                    width,
                    height,
                  };
                  overflow = Math.max(
                    overflow,
                    right - innerWidth,
                    -left,
                    node.scrollWidth - node.clientWidth,
                  );
                });
              }
              const line = parseFloat(
                getComputedStyle(frame.querySelector("h2") || frame).lineHeight,
              );
              return { boxes, overflow, line, missing };
            },
            { id, loading, selectors },
          );
        const before = await capture(true);
        const first = await p.screenshot({ fullPage: true });
        await p.evaluate(() => {
          if (!PerformanceObserver.supportedEntryTypes.includes("layout-shift"))
            throw Error("Layout Instability API unavailable");
          window.shifts = [];
          window.observer = new PerformanceObserver((list) =>
            window.shifts.push(...list.getEntries()),
          );
          window.observer.observe({ type: "layout-shift" });
        });
        const after = await capture(false);
        const shifts = await p.evaluate(() => {
          const entries = window.shifts.concat(window.observer.takeRecords());
          window.observer.disconnect();
          return entries.map(({ startTime, value, hadRecentInput }) => ({
            startTime,
            value,
            hadRecentInput,
          }));
        });
        const cls = shifts
          .filter((s) => !s.hadRecentInput)
          .reduce((a, b) => a + b.value, 0);
        const deviations = [
          ...new Set([...before.missing, ...after.missing]),
        ].map((key) => ({ key, missing: true }));
        for (const key of new Set([
          ...Object.keys(before.boxes),
          ...Object.keys(after.boxes),
        ])) {
          const a = before.boxes[key],
            b = after.boxes[key];
          if (!a || !b) {
            deviations.push({ key, missing: true });
            continue;
          }
          for (const field of Object.keys(a)) {
            const delta = b[field] - a[field];
            const tolerance =
              key.startsWith(".product#") &&
              ["bottom", "height"].includes(field)
                ? after.line
                : 2;
            if (delta) deviations.push({ key, field, delta, tolerance });
          }
        }
        const failed =
          before.overflow > 0 ||
          after.overflow > 0 ||
          deviations.some((x) => x.missing || Math.abs(x.delta) > x.tolerance);
        const row = {
          name,
          width,
          theme,
          before,
          after,
          shifts,
          cls,
          deviations,
          failed,
        };
        results.push(row);
        if (failed) {
          const stem = dir + "/" + name + "-" + width + "-" + theme;
          writeFileSync(stem + "-loading.png", first);
          await p.screenshot({ path: stem + "-ready.png", fullPage: true });
          writeFileSync(stem + ".json", JSON.stringify(row, null, 2));
          console.error(
            stem,
            before.overflow,
            after.overflow,
            deviations.slice(0, 2),
          );
        }
      }
      await p.goto("about:blank");
    }
  assert.deepEqual(errors, []);
  assert.equal(results.length, 36);
  const summary = [
    "# Геометрия интерфейса",
    "",
    "Chromium " +
      browser.version() +
      ", Liberation Sans, масштаб 1. Каждая строка охватывает обе темы и три ширины.",
    "",
    "| Пример | Сравнений контейнеров | Макс. отклонение, px | Макс. CLS | Нарушений |",
    "| --- | ---: | ---: | ---: | ---: |",
  ];
  for (const [, name] of cases) {
    const rows = results.filter((r) => r.name === name);
    summary.push(
      "| " +
        [
          name,
          rows.reduce((n, r) => n + Object.keys(r.before.boxes).length, 0),
          Math.max(
            0,
            ...rows.flatMap((r) =>
              r.deviations.map((x) => Math.abs(x.delta ?? 0)),
            ),
          ),
          Math.max(...rows.map((r) => r.cls)),
          rows.filter((r) => r.failed).length,
        ].join(" | ") +
        " |",
    );
  }
  summary.push(
    "",
    "[Исходные координаты и сдвиги](results/geometry.json) · [Методика](stage-5.md)",
    "",
  );
  writeFileSync("docs/geometry.md", summary.join("\n"));
  console.log(
    results.length,
    "cases, max CLS",
    Math.max(...results.map((x) => x.cls)),
  );
  assert(!results.some((x) => x.failed), "Geometry mismatch, see docs/results");
} finally {
  writeFileSync(
    dir + "/geometry.json",
    JSON.stringify(
      {
        chromium: browser.version(),
        font: "Liberation Sans",
        scale: 1,
        results,
      },
      null,
      1,
    ),
  );
  await browser.close();
}
