import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const p = await browser.newPage({ offline: true });
  const errors = [];
  p.on("pageerror", (error) => errors.push(error.message));
  p.on("request", (r) => errors.push(r.url()));
  p.setDefaultTimeout(5000);
  await p.setContent(readFileSync("docs/Ossify-Report.html", "utf8"));
  for (const width of [375, 1280]) {
    await p.setViewportSize({ width, height: 900 });
    for (const size of [50, 500, 2000]) {
      await p.selectOption("#size", String(size));
      assert.equal(await p.locator("#builds tr").count(), 5);
    }
    for (const example of [
      "card",
      "grid",
      "table",
      "form",
      "profile",
      "nested",
    ]) {
      await p.selectOption("#example", example);
      await p.selectOption("#theme", "dark");
      await p.selectOption("#width", "1440");
      assert.equal(await p.locator("svg").count(), 2);
      assert.equal(
        await p.locator("rect").count(),
        2 * (await p.locator("#dims tr").count()),
      );
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth === innerWidth,
        ),
      );
    }
  }
  assert.deepEqual(errors, []);
  console.log("Interactive release report passed offline");
} finally {
  await browser.close();
}
