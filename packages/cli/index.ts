#!/usr/bin/env node
import { build } from "vite";
import { parseArgs } from "node:util";
import { readFile, writeFile, rename, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { Resolve } from "../vite-plugin/graph.js";
import type { Report } from "../vite-plugin/report.js";
async function save(file: string, data: string) {
  if (!file.endsWith(".json")) throw Error("Use a .json report path.");
  try {
    const previous = JSON.parse(await readFile(file, "utf8"));
    if (
      !previous?.versions?.ossify ||
      !previous?.schemaVersion ||
      !Array.isArray(previous.diagnostics)
    )
      throw Error("The output path contains a different file.");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT")
      throw Error("Refusing to overwrite an unrelated file.");
  }
  const tmp = file + "." + randomUUID();
  await writeFile(tmp, data, { flag: "wx" });
  try {
    await rename(tmp, file);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
async function run() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      format: { type: "string", default: "text" },
      explain: { type: "boolean" },
      out: { type: "string" },
      "fail-on": { type: "string", default: "error" },
      "max-fallbacks": { type: "string" },
    },
  });
  const limit = values["max-fallbacks"];
  if (
    positionals.length !== 1 ||
    !["check", "analyze"].includes(positionals[0]) ||
    !["error", "warning"].includes(values["fail-on"]) ||
    !["json", "text"].includes(values.format) ||
    (values.out !== undefined && (!values.out || values.format !== "json")) ||
    (limit !== undefined &&
      (!/^\d+$/.test(limit) || !Number.isSafeInteger(Number(limit))))
  ) {
    throw Error(
      "Usage: ossify analyze|check [--format json [--out report.json]] [--explain] [--max-fallbacks N] [--fail-on error|warning]",
    );
  }
  let plugin:
    | {
        api: {
          inspect: (resolve: Resolve, explain?: boolean) => Promise<Report>;
        };
      }
    | undefined;
  let report: Report | undefined;
  const entry = "virtual:ossify-analysis";
  // Only the synthetic entry is loaded. this.resolve uses the project's Vite plugins.
  await build({
    logLevel: "silent",
    publicDir: false,
    build: {
      write: false,
      emptyOutDir: false,
      watch: null,
      rollupOptions: { input: entry },
    },
    plugins: [
      {
        name: "ossify-check",
        enforce: "post",
        configResolved(c) {
          plugin = c.plugins.find(
            (p) => p.name === "ossify",
          ) as unknown as typeof plugin;
          if (!plugin?.api?.inspect)
            throw Error("OSS008 Add ossify() to vite.config.");
        },
        resolveId(id) {
          if (id === entry) return "\0" + entry;
        },
        async load(id) {
          if (id !== "\0" + entry) return;
          report = await plugin!.api.inspect(
            async (spec: string, file: string) => {
              const dep = await this.resolve(spec, file, { skipSelf: true });
              return dep?.external ? undefined : dep?.id;
            },
            values.explain,
          );
          return "export default 0";
        },
      },
    ],
  });
  if (!report)
    throw Error(
      "OSS008 Analysis entry was not loaded. Check Vite configuration.",
    );
  const c = report.counts;
  if (values.format === "json") {
    const t = performance.now();
    JSON.stringify(report);
    report.timingsMs.serialize = performance.now() - t;
    report.timingsMs.total += report.timingsMs.serialize;
    const json = JSON.stringify(report, null, 2) + "\n";
    if (values.out) await save(values.out, json);
    else process.stdout.write(json);
  } else {
    for (const d of report.explanations ?? [])
      console.log(
        d.origin.file + "@" + d.origin.start + "-" + d.origin.end,
        d.ruleId,
        d.evidence,
        d.reason,
      );
    for (const d of report.diagnostics)
      console.error(
        d.code,
        d.file + ":" + d.line + ":" + d.column,
        d.severity,
        d.message,
        d.suggestion,
      );
    console.log(
      "Ossify",
      c.found,
      "boundaries,",
      c.created,
      "created,",
      c.skipped,
      "skipped,",
      c.uniqueModules,
      "modules,",
      c.fallbacks,
      "fallbacks",
    );
  }
  const exceeded = limit !== undefined && c.fallbacks > Number(limit);
  if (exceeded)
    console.error("Fallback limit exceeded:", c.fallbacks, ">", limit);
  return exceeded ||
    report.diagnostics.some(
      (d) =>
        d.severity === "error" ||
        (d.severity === "warning" && values["fail-on"] === "warning"),
    )
    ? 1
    : 0;
}
try {
  process.exitCode = await run();
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 2;
}
