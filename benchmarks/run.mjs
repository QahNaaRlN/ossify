import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
  existsSync,
} from "node:fs";
import os from "node:os";
import { seed, variants } from "./project.mjs";
const folder = "docs/results";
mkdirSync(folder, { recursive: true });
const file = folder + "/builds.jsonl";
const resume = process.argv.includes("--resume") && existsSync(file);
const rows = resume
  ? readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((x) => JSON.parse(x))
  : [];
if (!resume) {
  writeFileSync(file, "");
  const read = (path) =>
    existsSync(path) ? readFileSync(path, "utf8").trim() : null;
  const pkg = JSON.parse(read("package.json"));
  writeFileSync(
    folder + "/environment.json",
    JSON.stringify(
      {
        seed,
        cpu: os.cpus()[0].model,
        logical: os.cpus().length,
        quota: read("/sys/fs/cgroup/cpu.max"),
        ram: os.totalmem(),
        limit: read("/sys/fs/cgroup/memory.max"),
        os: os.version(),
        kernel: os.release(),
        arch: os.arch(),
        node: process.version,
        packages: Object.fromEntries(
          Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).map(
            (k) => [
              k,
              JSON.parse(read("node_modules/" + k + "/package.json")).version,
            ],
          ),
        ),
        command: "pnpm run bench",
        date: new Date(),
      },
      null,
      2,
    ),
  );
}
for (const size of [500, 50, 2000]) {
  for (let round = -3; round < 10; round++) {
    for (let j = 0; j < variants.length; j++) {
      const mode = variants[(j + round + variants.length) % variants.length];
      if (
        rows.some(
          (r) => r.size === size && r.round === round && r.mode === mode,
        )
      )
        continue;
      const result = JSON.parse(
        execFileSync(process.execPath, ["benchmarks/build.mjs", size, mode], {
          encoding: "utf8",
        }),
      );
      appendFileSync(
        file,
        JSON.stringify({ size, round, mode, ...result }) + "\n",
      );
      console.log(size, round, mode, Math.round(result.ms));
    }
  }
}
