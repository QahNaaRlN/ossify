import { readFileSync, writeFileSync } from "node:fs";
const read = (key) =>
  JSON.parse(readFileSync("docs/results/" + key + ".json", "utf8"));
const summary = read("summary"),
  resources = read("resources"),
  geometry = read("geometry"),
  environment = read("environment");
const data = JSON.stringify({
  summary,
  resources,
  geometry,
  environment,
}).replaceAll("<", "\\u003c");
writeFileSync(
  "docs/Ossify-Report.html",
  readFileSync("scripts/results.html", "utf8").replace(
    "/*DATA*/null",
    () => data,
  ),
);
