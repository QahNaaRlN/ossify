import { readFileSync, writeFileSync } from "node:fs";
const smart = process.argv.includes("--smart");
const root = smart ? "examples/smart/dist/" : "playground/dist/";
const read = (p) => readFileSync(root + p, "utf8");
const avatar = smart
  ? ""
  : "data:image/svg+xml;base64," +
    readFileSync(root + "control.svg").toString("base64");
const page = read("index.html")
  .replace(
    /<script type="module" crossorigin src="\/(.*?)"><\/script>/,
    (_, path) =>
      '<script type="module">' +
      read(path)
        .replaceAll("/control.svg", avatar)
        .replace(/<\/script/gi, "<\\/script") +
      "</script>",
  )
  .replace(
    /<link rel="stylesheet" crossorigin href="\/(.*?)">/,
    (_, path) => "<style>" + read(path) + "</style>",
  );
if (page.includes("/assets/")) throw Error("Unexpected external assets");
writeFileSync(root + (smart ? "Ossify-Smart.html" : "Ossify.html"), page);
