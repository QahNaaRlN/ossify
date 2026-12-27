import { expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeReport } from "./report.mjs";

it("escapes the actual suite name in the report tab", () => {
  const dir = mkdtempSync(join(tmpdir(), "ossify-report-"));
  try {
    writeReport(dir, { title: "E9 & </title>", items: [] });
    expect(readFileSync(join(dir, "index.html"), "utf8")).toContain(
      "<title>E9 &amp; &lt;/title&gt;</title>",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
