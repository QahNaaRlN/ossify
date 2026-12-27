import { mark, collect, compare } from "./origins.mjs";
import { publicReport } from "./report.mjs";
import { build } from "vite";
import vue from "@vitejs/plugin-vue";
import { chromium } from "playwright";
import { resolve } from "node:path";
import { mkdirSync, readdirSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import ossify from "../../dist/vite-plugin/index.js";
import { inspect, paired, mutations } from "./signals.mjs";
import { measure, startTransition, compareMasks } from "./measure.mjs";
const datasets = JSON.parse(readFileSync("docs/v2/datasets.json", "utf8"));
const pool = process.argv.includes("--regression")
  ? "regression"
  : process.argv.includes("--holdout")
    ? "holdout"
    : process.argv.includes("--validation")
      ? "validation"
      : "development";
const input =
  pool === "regression"
    ? process.env.OSSIFY_REGRESSION
    : pool === "holdout"
      ? process.env.OSSIFY_HOLDOUT
      : "tests/v2/validation";
const basic = pool === "development";
const dir = "artifacts/v2" + (basic ? "" : "/" + pool);
mkdirSync(dir, { recursive: true });
const save = (name, data) => writeFileSync(dir + "/" + name, data);
const cases = basic
  ? [
      [0, "card", [".product", ".photo", ".details", ".buy", ".primary"]],
      [
        1,
        "grid",
        [".catalog", ".product", ".photo", ".details", ".buy", ".primary"],
      ],
      [
        2,
        "table",
        [".users", "table", "thead", "tbody", "tbody tr", "tbody td"],
      ],
      [3, "profile", [".profile", ".banner", ".large", ".metrics", ".wide"]],
      [6, "form", [".editor", ".fieldGroup", ".field", ".wide"]],
      [
        7,
        "nested",
        [".project", ".group", ".group ul", ".group li", ".group .face"],
      ],
    ]
  : Object.keys(datasets[pool]).map((f, i) => [
      i,
      f.slice(0, -4).toLowerCase(),
      [":scope > :first-child"],
    ]);
// Remove manual geometry hints from both builds. The oracle never loads the plugin.
const root = resolve(dir, "sources");
mkdirSync(root, { recursive: true });
const marked = resolve(dir, "marked"),
  catalog = {};
mkdirSync(marked, { recursive: true });

for (const file of readdirSync("playground").filter((f) =>
  /\.(vue|ts|css)$/.test(f),
)) {
  const source = readFileSync("playground/" + file, "utf8").replace(
    /\s+skeleton-[\w-]+="[^"]*"/g,
    "",
  );
  assert(!/\bskeleton-[a-z]+\s*=/.test(source), file + " still uses hints");
  writeFileSync(resolve(root, file), source);
  writeFileSync(
    resolve(marked, file),
    file.endsWith(".vue") ? mark(file, source, catalog) : source,
  );
}
writeFileSync(
  resolve(root, "entry.js"),
  readFileSync("tests/geometry-entry.js", "utf8").replaceAll(
    "../playground/",
    "./",
  ),
);
if (!basic) {
  const files = Object.keys(datasets[pool]);
  assert(input, "Missing source directory for " + pool);
  let imports = '<script setup>defineProps(["loading","example"])\n';
  let template = "<template>";
  for (const [i, f] of files.entries()) {
    const source = readFileSync(resolve(input, f), "utf8").replaceAll(
      "\r\n",
      "\n",
    );
    assert.equal(
      createHash("sha256").update(source).digest("hex"),
      datasets[pool][f],
    );
    imports += "import Case" + i + ' from "./' + f + '"\n';
    template +=
      '<template v-if="example === ' +
      i +
      '"><Case' +
      i +
      ' v-skeleton="loading" /></template>';
    writeFileSync(resolve(root, f), source);
    writeFileSync(resolve(marked, f), mark(f, source, catalog));
  }
  for (const d of [root, marked])
    writeFileSync(
      resolve(d, "Sample.vue"),
      imports + "</script>" + template + "</template>",
    );
}
writeFileSync(
  resolve(marked, "entry.js"),
  readFileSync(resolve(root, "entry.js")),
);
async function bundle(reference, root) {
  const clean = {
    name: "lab-independent-source",
    enforce: "pre",
    transform(code, id) {
      if (reference && id.endsWith(".vue"))
        return code.replaceAll(' v-skeleton="loading"', "");
    },
  };
  const { output } = await build({
    configFile: false,
    root,
    plugins: [clean, ...(reference ? [] : [ossify()]), vue()],
    logLevel: "error",
    build: {
      write: false,
      rollupOptions: { input: resolve(root, "entry.js") },
    },
  });
  const js = output.find((x) => x.isEntry).code;
  const css = output
    .filter((x) => x.fileName.endsWith(".css"))
    .map((x) => x.source)
    .join("\n");
  return `<!doctype html><meta charset="utf-8"><style>${css}
 .lab,.lab *{font-family:"Liberation Sans",sans-serif!important;animation:none!important;transition:none!important}
 </style><main class="lab"><div class="frame"></div><div style="height:16px;background:var(--line)"></div></main><script type="module">${js.replace(/<\/script/gi, "<\\/script")}</script>`;
}
const pages = [
  await bundle(false, root),
  await bundle(true, root),
  await bundle(false, marked),
  await bundle(true, marked),
];
for (const html of pages.slice(0, 2))
  assert(!html.includes("qaorigin-"), "instrumentation leaked");
const browser = await chromium.launch({
  args: ["--disable-gpu-rasterization", "--disable-partial-raster"],
  executablePath: process.env.CHROMIUM || chromium.executablePath(),
});
const results = [],
  errors = [];
const hash = (data) => createHash("sha256").update(data).digest("hex");
const report = {
  pool,
  clock: "2026-12-26T12:00:00Z",
  timezone: "Europe/Moscow",
  commit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  node: process.version,
  browser: browser.version(),
  lock: hash(readFileSync("pnpm-lock.yaml")),
  font: "Liberation Sans",
  dpr: 1,
  results,
  errors,
};
try {
  const tabs = [];
  for (const content of pages) {
    const tab = await browser.newPage({
      timezoneId: report.timezone,
      offline: true,
      deviceScaleFactor: 1,
      reducedMotion: "reduce",
    });
    tab.setDefaultTimeout(5000);
    tab.on("pageerror", (e) => errors.push(e.message));
    await tab.clock.setFixedTime(new Date(report.clock));
    await tab.setContent(content);
    await tab.waitForFunction(() => window.showExample !== undefined);
    const fonts = process.env.OSSIFY_FONT_DIR
      ? ["Regular", "Bold"].map((style) =>
          readFileSync(
            resolve(
              process.env.OSSIFY_FONT_DIR,
              "LiberationSans-" + style + ".ttf",
            ),
          ).toString("base64"),
        )
      : [];
    await tab.evaluate(async (fonts) => {
      if (!fonts.length)
        await new FontFace("Fixed", 'local("Liberation Sans")').load();
      for (const [i, font] of fonts.entries()) {
        document.fonts.add(
          await new FontFace(
            "Liberation Sans",
            "url(data:font/ttf;base64," + font + ")",
            { weight: i ? "700" : "400" },
          ).load(),
        );
      }
    }, fonts);
    tabs.push(tab);
  }
  const [page, oracle, probe, truth] = tabs;
  report.catalog = catalog;
  for (const width of [375, 768, 1440])
    for (const theme of ["light", "dark"]) {
      for (const p of tabs) {
        await p.setViewportSize({ width, height: 900 });
        await p.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        await p.evaluate(
          (t) => (document.querySelector("main").className = "lab " + t),
          theme,
        );
      }
      for (const [id, name, selectors] of cases) {
        const key = [name, width, theme].join("-");
        async function capture(p, loading, phase) {
          await p.evaluate(
            async ({ id, loading }) => {
              await window.showExample(id, loading);
              await document.fonts.ready;
              await Promise.all(
                [...document.images].map((img) => img.decode()),
              );
              for (let i = 0; i < 3; i++)
                await new Promise((r) => requestAnimationFrame(r));
            },
            { id, loading },
          );
          const boxes = await p.evaluate(inspect, { selectors, loading });
          if (p === probe || p === truth)
            return { boxes, nodes: await p.evaluate(collect) };
          const mask = await p.evaluate(measure, ".frame");
          const png = await p.screenshot({ fullPage: true });
          save(key + "-" + phase + ".png", png);
          const repeats =
            name === "grid"
              ? await p.locator(".catalog .product").count()
              : name === "table"
                ? await p.locator("tbody tr").count()
                : null;
          return { boxes, mask, repeats, hash: hash(png) };
        }
        const refTagged = await capture(truth, false);
        const skTagged = await capture(probe, true);
        const structure = compare(skTagged.nodes, refTagged.nodes);
        assert(refTagged.nodes.length, key + " missing independent origins");
        if (basic && id === 0 && width === 375 && theme === "light") {
          assert.deepEqual(structure.missing, [], "atomic controls");

          const candidate = structure.pairs.find(
            (x) => catalog[x.path.split("/").at(-1)].tag === "img",
          );
          assert(candidate, "missing image match");
          const origin = candidate.path.split("/").at(-1);
          await probe
            .locator("." + origin)
            .first()
            .evaluate((e) => e.remove());
          const removed = compare(
            await probe.evaluate(collect),
            refTagged.nodes,
          );
          assert(
            removed.missing.includes(candidate.path),
            "lost image was not detected",
          );
          report.lostOrigin = origin;
        }
        const reference = await capture(oracle, false, "reference");
        assert.deepEqual(
          reference.boxes.missing,
          [],
          key + " missing oracle selector",
        );
        const loading = await capture(page, true, "loading");
        assert.deepEqual(
          refTagged.boxes,
          reference.boxes,
          key + " instrumentation changed oracle",
        );
        assert.deepEqual(
          skTagged.boxes,
          loading.boxes,
          key + " instrumentation changed skeleton",
        );
        if (
          process.argv.includes("--check-baseline") &&
          loading.repeats !== null
        ) {
          assert.equal(loading.repeats, 3, key + " leaked manual repeat hint");
          assert.equal(reference.repeats, 6);
        }
        await page.evaluate(startTransition);
        const ready = await capture(page, false, "ready");
        const transition = await page.evaluate(() => window.endMeasurement());
        const masks = await page.evaluate(compareMasks, {
          before: loading.mask,
          after: reference.mask,
        });
        for (const role of ["start", "end", "diff"]) {
          save(key + "-" + role + ".png", Buffer.from(masks[role], "base64"));
          delete masks[role];
        }
        results.push({
          key,
          structure,
          origins: { before: skTagged.nodes, after: refTagged.nodes },
          loading,
          ready,
          reference,
          transition,
          masks,
          geometry: paired(loading.boxes, reference.boxes),
          sameReadyPixels: ready.hash === reference.hash,
        });
        assert.deepEqual(
          ready.mask,
          reference.mask,
          key + " changed reference content",
        );
        assert.deepEqual(
          ready.boxes,
          reference.boxes,
          key + " changed loaded layout",
        );
        assert(
          loading.mask.fragments.length && reference.mask.fragments.length,
          key + " empty mask",
        );
        assert.notEqual(transition.cls, null);
      }
    }
  report.controls = await mutations(page);
  assert(
    (!basic || report.lostOrigin) &&
      results.every((r) => r.structure && r.structure.pairs.length),
  );
  console.log(
    "Source pairs",
    results.reduce((sum, r) => sum + r.structure.pairs.length, 0),
  );
  publicReport(dir, report);
  assert.equal(results.length, cases.length * 6);
  if (process.argv.includes("--check-baseline"))
    assert(
      results.every((x) => x.sameReadyPixels),
      "Reference pixels differ",
    );
  assert.deepEqual(errors, []);
  console.log(
    "E1:",
    results.length,
    "transitions,",
    results.filter((x) => x.sameReadyPixels).length,
    "identical references,",
    report.controls.results.length,
    "signals",
  );
} finally {
  save("measurements.json", JSON.stringify(report, null, 2));
  await browser.close();
}
