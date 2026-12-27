import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const dir = "artifacts/v2/flow";
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || chromium.executablePath(),
});
try {
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  await page.route("https://fixture.invalid/**", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><meta charset="utf-8"><style>
section{font:16px/24px monospace;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden}
i{display:inline-block;background:gray;max-width:100%;height:.8em;vertical-align:middle}
.mask{color:transparent;background:repeating-linear-gradient(transparent 0 5px,gray 5px 18px,transparent 18px 24px);user-select:none}
</style><main></main>`,
    }),
  );
  await page.goto("https://fixture.invalid/");
  const results = await page.evaluate(() => {
    const main = document.querySelector("main");
    const cases = [
      [
        "latin",
        "delivery date will be confirmed after the next update "
          .repeat(5)
          .trim(),
      ],
      ["rtl", "الطلب التالي جاهز للتسليم ".repeat(6).trim()],
      ["cjk", "配送予定日変更確認".repeat(12)],
      ["token", "x".repeat(96)],
      ["empty", ""],
    ];
    const results = [];
    for (const [kind, str] of cases)
      for (const width of [80, 120, 240, 600])
        for (const clamp of [1, 2, 3, 0]) {
          const row = { kind, width, clamp };
          for (const mode of ["reference", "bars", "mask", "bounded", "wide"]) {
            const el = document.createElement("section");
            el.dir = kind === "rtl" ? "rtl" : "ltr";
            el.style.width = width + "px";
            if (clamp) el.style.webkitLineClamp = clamp;
            if (mode === "reference") el.textContent = str;
            else {
              el.setAttribute("aria-hidden", "true");
              el.inert = true;
              if (mode === "mask" || mode === "wide") {
                el.className = "mask";
                el.textContent = str.replace(/\S/gu, (c) =>
                  mode === "wide" &&
                  /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}]/u.test(
                    c,
                  )
                    ? "田"
                    : "Z",
                );
              } else {
                const words = str.split(" ").filter(Boolean);
                for (const [j, word] of words.entries()) {
                  const bar = document.createElement("i");
                  bar.style.width = word.length + "ch";
                  if (j) bar.style.marginInlineStart = "1ch";
                  if (mode === "bounded")
                    bar.style.maxWidth = `max(0px, calc(100% - ${(j ? 1 : 0) + (clamp ? 1 : 0)}ch))`;
                  el.append(bar);
                }
              }
            }
            main.replaceChildren(el);
            row[mode] = {
              height: el.offsetHeight,
              overflow: el.scrollWidth - el.clientWidth,
              nodes: 1 + el.childNodes.length,
            };
          }
          results.push(row);
        }
    return results;
  });
  const cdp = await context.newCDPSession(page);
  const checks = {};
  for (const mode of ["control", "mask", "bars"]) {
    await page.evaluate((mode) => {
      document.querySelector("main").innerHTML =
        "Alpha" +
        (mode === "control"
          ? "ZZZZZ"
          : mode === "mask"
            ? '<span class="mask" inert aria-hidden="true">ZZZZZ</span>'
            : '<i aria-hidden="true" inert style="width:5ch"></i>') +
        "Beta";
    }, mode);
    const tree = await cdp.send("Accessibility.getFullAXTree");
    const found = await page.evaluate(() =>
      window.find("ZZZZZ", false, false, true),
    );
    await page.evaluate(() => {
      const s = getSelection();
      s.removeAllRanges();
      s.selectAllChildren(document.querySelector("main"));
    });
    await page.keyboard.press("Control+c");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    checks[mode] = {
      found,
      accessible: tree.nodes.some(
        (n) => !n.ignored && n.name?.value?.includes("ZZZZZ"),
      ),
      copied,
    };
  }
  const summary = {};
  for (const key of ["bars", "mask", "bounded", "wide"])
    summary[key] = {
      mismatch: results.filter((x) => x[key].height !== x.reference.height)
        .length,
      overflow: results.filter((x) => x[key].overflow > 0).length,
      maxNodes: Math.max(...results.map((x) => x[key].nodes)),
    };
  const report = { summary, checks, results };
  writeFileSync(dir + "/results.json", JSON.stringify(report, null, 2));
  console.log(summary, checks);
  assert.equal(summary.bounded.overflow, 0);
  assert.equal(summary.wide.overflow, 0);
  assert(summary.wide.mismatch <= summary.mask.mismatch);
  assert.deepEqual(checks.mask, {
    found: false,
    accessible: false,
    copied: "AlphaBeta",
  });
  assert(
    checks.control.found &&
      checks.control.accessible &&
      checks.control.copied.includes("ZZZZZ"),
  );
  assert.deepEqual(checks.bars, {
    found: false,
    accessible: false,
    copied: "AlphaBeta",
  });
} finally {
  await browser.close();
}
