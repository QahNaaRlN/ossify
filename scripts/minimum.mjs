// Run only in a disposable CI checkout.
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
Object.assign(pkg.devDependencies, {
  vue: "3.5.13",
  "@vue/compiler-dom": "3.5.13",
  "@vitejs/plugin-vue": "6.0.0",
  vite: "7.0.0",
  typescript: "5.8.3",
});
writeFileSync("package.json", JSON.stringify(pkg, null, 2));
copyFileSync("tests/matrix/minimum.yaml", "pnpm-lock.yaml");
