import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { variants } from "./project.mjs";
const read = (name) => readFileSync("docs/results/" + name, "utf8");
const rows = read("builds.jsonl")
  .trim()
  .split("\n")
  .map((s) => JSON.parse(s));
const edits = JSON.parse(read("updates.json"));
const env = JSON.parse(read("environment.json"));
const median = (array) => {
  const a = [...array].sort((a, b) => a - b);
  const i = Math.floor(a.length / 2);
  return a.length % 2 ? a[i] : (a[i - 1] + a[i]) / 2;
};
const p95 = (a) => [...a].sort((a, b) => a - b)[Math.ceil(a.length * 0.95) - 1];
const results = [];
for (const size of [50, 500, 2000])
  for (const mode of variants) {
    const match = (x) => x.size === size && x.mode === mode;
    const builds = rows.filter(match);
    const updates = edits.filter(match);
    assert.deepEqual(
      builds.map((x) => x.round).sort((a, b) => a - b),
      Array.from({ length: 13 }, (_, i) => i - 3),
      mode + size,
    );
    assert.deepEqual(
      updates.map((x) => x.i),
      Array.from({ length: 50 }, (_, i) => i),
    );
    const measured = builds.filter((x) => x.round >= 0);
    const mid = (fn) => median(measured.map(fn));
    results.push({
      size,
      mode,
      buildMs: mid((r) => r.ms),
      peakKiB: Math.max(...measured.map((r) => r.peakKiB)),
      bytes: mid((r) => r.bytes),
      gzip: mid((r) => r.gzip),
      updateP95: p95(updates.map((r) => r.own)),
      pipelineP95: p95(updates.map((r) => r.elapsed)),
      stats: Object.fromEntries(
        Object.keys(measured[0].stats ?? {}).map((k) => [
          k,
          mid((r) => r.stats[k]),
        ]),
      ),
      timings: Object.fromEntries(
        Object.keys(measured[0].timings ?? {}).map((k) => [
          k,
          mid((r) => r.timings[k]),
        ]),
      ),
    });
  }
const get = (m) => results.find((r) => r.size === 500 && r.mode === m);
const overhead = 100 * (get("explicit").buildMs / get("base").buildMs - 1);
const worst = Math.max(...results.map((x) => x.updateP95));
const pass = overhead <= 10 && worst <= 20;
const n = (x) => x.toFixed(2);
writeFileSync(
  "docs/results/summary.json",
  JSON.stringify({ overhead, worst, pass, results }, null, 2),
);
const report = [
  "# Производительность Ossify 1.0",
  "",
  "На 500 SFC изменение медианы explicit относительно base составило **" +
    n(overhead) +
    "%** при бюджете +10%. Максимальный p95 времени плагина при обновлении листового компонента составил **" +
    n(worst) +
    " мс** при бюджете 20 мс. " +
    (pass ? "Оба бюджета пройдены." : "Условия выпуска не выполнены."),
  "",
  env.cpu +
    ", " +
    env.arch +
    ", " +
    env.os +
    ", " +
    env.kernel +
    ". Память " +
    n(env.ram / 2 ** 30) +
    " ГиБ. Лимиты cgroup для CPU и памяти — " +
    env.quota +
    " и " +
    env.limit +
    ". Node " +
    env.node +
    ", Vite " +
    env.packages.vite +
    ", Vue " +
    env.packages.vue +
    ", TypeScript " +
    env.packages.typescript +
    ".",
  "",
  "| SFC | Режим | Сборка, мс | p95 плагина, мс | p95 Vite, мс | Пик RSS, МиБ | КиБ | gzip, КиБ | Попадания разбора / планов / путей / входов |",
  "|---:|---|---:|---:|---:|---:|---:|---:|---|",
  ...results.map(
    (r) =>
      "| " +
      [
        r.size,
        r.mode,
        n(r.buildMs),
        n(r.updateP95),
        n(r.pipelineP95),
        n(r.peakKiB / 1024),
        n(r.bytes / 1024),
        n(r.gzip / 1024),
        r.stats.hits === undefined
          ? "—"
          : [
              r.stats.hits,
              r.stats.planHits,
              r.stats.pathHits,
              r.stats.inputHits,
            ].join(" / "),
      ].join(" | ") +
      " |",
  ),
  "",
  "## Медианы по операциям, мс",
  "",
  "| SFC | Режим | Чтение | Разбор | Импорты | Типы | План | Генерация | Сериализация и карты |",
  "|---:|---|---:|---:|---:|---:|---:|---:|---:|",
  ...results
    .filter((r) => r.stats.parsed)
    .map(
      (r) =>
        "| " +
        [
          r.size,
          r.mode,
          ...[
            "read",
            "parse",
            "resolve",
            "types",
            "plan",
            "generate",
            "serialize",
          ].map((k) => n(r.timings[k])),
        ].join(" | ") +
        " |",
    ),
  "",
  "Показатели операций накапливаются по модулям. План включает ожидание зависимостей. В параллельных задачах Vite интервалы пересекаются и могут превышать время сборки. Складывать колонки или считать по ним доли процессорного времени нельзя.",
  "",
  "[Методика](stage-5.md) · [Среда](results/environment.json) · [Сборки](results/builds.jsonl) · [Обновления](results/updates.json) · [Итоговые данные](results/summary.json)",
  "",
].join("\n");
writeFileSync("docs/performance.md", report);
console.log(report);
if (process.argv.includes("--check") && !pass) process.exitCode = 1;
