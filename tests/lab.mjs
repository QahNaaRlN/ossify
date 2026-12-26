import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const b = await chromium.launch({
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const p = await b.newPage({
    offline: true,
    viewport: { width: 1360, height: 890 },
  });
  p.setDefaultTimeout(3000);
  const errors = [];
  p.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  p.on("request", (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  await p.setContent(readFileSync("playground/dist/Ossify.html", "utf8"));
  await p.waitForSelector("[data-ossify]");
  const settle = () =>
    p.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(() => r(true))),
          ),
        ),
    );
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  for (const screen of [1360, 390]) {
    await p.setViewportSize({ width: screen, height: 890 });
    for (let i = 0; i < 8; i++) {
      if (screen === 1360) await p.locator("nav button").nth(i).click();
      else await p.selectOption(".mobile select", String(i));
      await settle();
      if (process.env.SHOTS)
        await p.screenshot({ path: "/tmp/lab" + screen + "-" + i + ".png" });
      const dims = await p
        .locator(".frame")
        .evaluateAll((fs) =>
          fs.map((f) => [
            f.clientWidth,
            f.clientHeight,
            f.scrollWidth - f.clientWidth,
            f.querySelectorAll(".ossify-fill").length,
          ]),
        );
      console.log(i, dims);
      assert(Math.abs(dims[0][1] - dims[1][1]) <= 2);
      assert(dims[0][3] > 0 && dims[1][3] === 0);
      assert.equal(
        await p
          .locator("[data-ossify] :is(button,input,img,select,textarea,a)")
          .count(),
        0,
      );
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth === innerWidth,
        ),
      );
    }
  }
  await p.setViewportSize({ width: 1360, height: 890 });
  await click("Тёмная тема");
  await click("Карточка товара");
  await click("Код");
  assert((await p.locator("dialog").innerText()).includes("props.item.image"));
  await click("Закрыть");
  for (const [mode, anim] of [
    ["shine", "lab-shine"],
    ["still", "none"],
    ["pulse", "ossify-pulse"],
  ]) {
    await p.getByLabel("Анимация").selectOption(mode);
    assert.equal(
      await p
        .locator(".ossify-fill")
        .first()
        .evaluate((e) => getComputedStyle(e).animationName),
      anim,
    );
  }
  await p.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await p
      .locator(".ossify-fill")
      .first()
      .evaluate((e) => getComputedStyle(e).animationName),
    "none",
  );
  for (const w of [375, 768, 1440]) {
    await p.getByLabel("Ширина области").selectOption(String(w));
    for (let i = 0; i < 8; i++) {
      await p.locator("nav button").nth(i).click();
      await settle();
      const [a, b] = await p
        .locator(".frame")
        .evaluateAll((fs) =>
          fs.map((f) => [f.clientWidth, f.clientHeight, f.scrollWidth]),
        );
      assert.equal(a[0], w);
      assert(
        Math.abs(a[1] - b[1]) <= 2,
        "Height mismatch at " + w + " for " + i,
      );
      assert.equal(b[0], w);
      assert.equal(a[2], w);
      assert.equal(b[2], w);
      console.log("width", w, "example", i, "height delta", a[1] - b[1]);
      if (process.env.SHOTS && i === 5 && w === 375)
        await p.screenshot({ path: "/tmp/night.png" });
    }
  }
  await click("Ошибка");
  await p.getByText("Ошибка загрузки").waitFor();
  await click("Пустой ответ");
  await p.getByText("Нет данных").waitFor();
  await click("Повторить");
  await p.locator("[data-ossify]").waitFor();
  await p.locator("input.tick").first().waitFor({ timeout: 5000 });
  await click("Загрузка");
  assert.equal(await p.locator(".frame").count(), 1);
  await click("Результат");
  assert.equal(await p.locator(".ossify-fill").count(), 0);
  assert.deepEqual(errors, []);
} finally {
  await b.close();
}
