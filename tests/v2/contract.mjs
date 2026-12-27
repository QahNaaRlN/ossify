import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
const read = (f) => readFileSync(f, "utf8").replaceAll("\r\n", "\n");
const hash = (f) => createHash("sha256").update(read(f)).digest("hex");
const dir = "docs/v2/";
const prior = "cd32e6691d5d134d12db1bf3bdee60a1c15ccb01";
const matrix = JSON.parse(read(dir + "matrix.json"));
const audit = JSON.parse(read(dir + "audit.json"));
assert.deepEqual(matrix.qa, audit);
assert.deepEqual(
  JSON.parse(
    read(dir + "index.html")
      .split('id="db">')[1]
      .split("</script>")[0],
  ),
  matrix,
);
const unique = (rows) => {
  const ids = new Set(rows);
  assert.equal(ids.size, rows.length);
  return ids;
};
const rules = unique(audit.items.map((x) => x.id));
const cases = unique(matrix.cases.map((x) => x[0]));
assert.equal(rules.size, 35);
assert.equal(cases.size, 97);
assert.equal(unique(matrix.trace.map((x) => x[0])).size, 223);
assert.equal(matrix.stages.length, 8);
for (const [, , , , id] of matrix.trace) assert(rules.has(id), id);
for (const [key, id] of matrix.cases) assert(rules.has(id), key);
for (const id of rules)
  assert(
    matrix.cases.some((x) => x[1] === id),
    id,
  );
for (const [prefix, count] of Object.entries({ A: 20, F: 20, Q: 12, G: 10 }))
  for (let i = 1; i <= count; i++)
    assert(cases.has(prefix + String(i).padStart(2, "0")));
const oldCases = read(dir + "Spec-1.0.md")
  .split("\n")
  .filter((l) => /^\| A\d\d /.test(l));
assert.equal(oldCases.length, 20);
for (const line of oldCases) {
  const [, id, name, expected] = line.split("|").map((s) => s.trim());
  assert.deepEqual(matrix.cases.find((x) => x[0] === id).slice(2, 4), [
    name,
    expected,
  ]);
}
for (const [i, f] of matrix.files.entries()) {
  const text = read(dir + f);
  assert.equal(text.trim(), matrix.docs[i].replace(/[ \t]+$/gm, "").trim(), f);
}
const baseline = dir + "baseline.json";
if (process.argv.includes("--freeze")) {
  assert.equal(
    execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    prior,
  );
  execFileSync("git", [
    "diff",
    "--exit-code",
    "HEAD",
    "--",
    "packages",
    "playground",
    "pnpm-lock.yaml",
    "tests/matrix",
    "package.json",
  ]);
  const files = [
    "package.json",
    "pnpm-lock.yaml",
    "tests/matrix/minimum.yaml",
    "tests/matrix/vite8.yaml",
    "packages/core/index.ts",
    "packages/core/schema.ts",
    "packages/vite-plugin/index.ts",
    "tests/contract.test.ts",
    ...execFileSync("git", ["ls-files", "playground"], { encoding: "utf8" })
      .trim()
      .split("\n")
      .filter((f) => /\.(vue|ts|css)$/.test(f)),
  ];
  const meta = JSON.parse(read("package.json"));
  writeFileSync(
    baseline,
    JSON.stringify(
      {
        commit: prior,
        version: meta.version,
        engines: meta.engines,
        peers: meta.peerDependencies,
        api: Object.keys(meta.exports),
        projections: ["expanded", "references"],
        defaults: {
          mode: "explicit",
          repeat: { fallback: 3, max: 24 },
          maxDepth: 12,
          maxNodes: 1500,
          typeAnalysis: "off",
        },
        tests: [...cases],
        sources: Object.fromEntries(files.map((f) => [f, hash(f)])),
      },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
}
const b = JSON.parse(read(baseline));
assert.equal(b.commit, prior);
assert.deepEqual([...cases], b.tests);
if (process.argv.includes("--check-baseline"))
  for (const [f, digest] of Object.entries(b.sources))
    assert.equal(hash(f), digest, f);
console.log(
  "E0: 223 references, 35 requirements, 97 checks, 20 original cases verified",
);

const datasets = JSON.parse(read(dir + "datasets.json"));
const digests = Object.values(datasets).flatMap((pool) => Object.values(pool));
assert.equal(
  new Set(digests).size,
  digests.length,
  "duplicate fixtures across pools",
);
for (const [pool, root] of [
  ["development", "playground"],
  ["validation", "tests/v2/validation"],
]) {
  for (const [file, digest] of Object.entries(datasets[pool])) {
    if (pool === "validation" || process.argv.includes("--check-baseline"))
      assert.equal(hash(root + "/" + file), digest, file);
  }
}
assert.equal(Object.keys(datasets.holdout).length, 12);
console.log(
  "Frozen pools",
  Object.entries(datasets).map(([k, v]) => [k, Object.keys(v).length]),
);
