import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const { name, version } = JSON.parse(readFileSync("package.json", "utf8"));
const archive = name + "-" + version + ".tgz";
const args = process.argv.slice(2);
if (args.length > 1 || args.some((a) => a !== "--publish"))
  throw Error("Use --publish only for a public release");
if (args.includes("--publish")) {
  execFileSync(process.execPath, ["benchmarks/report.mjs", "--check"], {
    stdio: "inherit",
  });
  const response = await fetch(
    "https://registry.npmjs.org/" + encodeURIComponent(name),
  );
  if (response.ok) {
    const metadata = await response.json();
    if (Object.hasOwn(metadata.versions, version))
      throw Error("This version has already been published.");
    const user = execFileSync(
      "npm",
      ["whoami", "--registry=https://registry.npmjs.org"],
      { encoding: "utf8", shell: process.platform === "win32" },
    ).trim();
    if (!metadata.maintainers.some((owner) => owner.name === user))
      throw Error("The current npm user does not maintain this package.");
  } else if (response.status !== 404) {
    throw Error("Registry check failed: " + response.status);
  }
}
execFileSync(
  "npm",
  [
    "publish",
    archive,
    "--registry=https://registry.npmjs.org",
    "--access=public",
    ...(args.length ? [] : ["--dry-run"]),
  ],
  { stdio: "inherit", shell: process.platform === "win32" },
);
