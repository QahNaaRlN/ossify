import {
  cpSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
const read = (file) => readFileSync(file, "utf8");
const pkg = JSON.parse(read("package.json"));
const demo = mkdtempSync(join(tmpdir(), "Ossify install "));
const command = (cwd, ...args) => {
  const cli = process.env.npm_execpath;
  const options = { cwd, stdio: "inherit" };
  if (cli && /[\\/]pnpm\.[cm]?js$/i.test(cli))
    return execFileSync(process.execPath, [cli, ...args], options);
  if (process.platform !== "win32") return execFileSync("pnpm", args, options);
  // Standalone CI invocation can see only the pnpm.cmd shim. Accept literal flags only.
  if (!args.every((x) => /^[a-zA-Z0-9./_-]+$/.test(x)))
    throw Error("Unexpected pnpm argument");
  return execFileSync("cmd.exe", ["/d", "/c", "pnpm", ...args], options);
};
try {
  command(process.cwd(), "pack");
  cpSync("playground", demo, {
    recursive: true,
    filter: (f) => !/(^|[\\/])(dist|node_modules)$/.test(f),
  });
  cpSync(pkg.name + "-" + pkg.version + ".tgz", join(demo, "ossify.tgz"));
  const config = join(demo, "vite.config.ts");
  writeFileSync(
    config,
    read(config).replace("../dist/vite-plugin/index.js", pkg.name),
  );
  const devDependencies = { [pkg.name]: "file:./ossify.tgz" };
  for (const name of [
    "vue",
    "vite",
    "@vitejs/plugin-vue",
    "typescript",
    "vue-tsc",
    "@types/node",
  ]) {
    devDependencies[name] = JSON.parse(
      read("node_modules/" + name + "/package.json"),
    ).version;
  }
  writeFileSync(
    join(demo, "package.json"),
    JSON.stringify({ type: "module", private: true, devDependencies }),
  );
  writeFileSync(
    join(demo, "pnpm-workspace.yaml"),
    "allowBuilds: {esbuild: true}\n",
  );
  command(demo, "install", "--no-frozen-lockfile");
  command(demo, "exec", "vue-tsc", "--noEmit");
  command(demo, "exec", "vite", "build");
  command(
    demo,
    "exec",
    "ossify",
    "check",
    "--fail-on",
    "warning",
    "--max-fallbacks",
    "0",
  );
  command(
    demo,
    "exec",
    "ossify",
    "analyze",
    "--format",
    "json",
    "--out",
    "analysis.json",
  );
  if (
    JSON.parse(read(join(demo, "analysis.json"))).versions.ossify !==
    pkg.version
  )
    throw Error("Wrong packaged CLI version");
  writeFileSync(
    join(demo, "dev.mjs"),
    `
 import {createServer} from 'vite'
 import {readFileSync,realpathSync} from 'node:fs'
 if(!readFileSync(new URL(import.meta.resolve('vite-plugin-ossify/style.css')),'utf8').includes('.ossify-fill'))throw Error('Missing stylesheet')
 import {vueQueryAdapter} from 'vite-plugin-ossify/vue-query'
 if(!vueQueryAdapter().matchQuery) throw Error('Missing Vue Query adapter')
 const server=await createServer({root:realpathSync.native(process.cwd()),optimizeDeps:{noDiscovery:true,include:[]},server:{preTransformRequests:false}})
 try{
  await server.listen()
  const code=await server.transformRequest('/App.vue')
  if(!code?.code.includes('virtual:ossify'))throw Error('Missing transformed boundary')
  console.log('Packed plugin dev transform passed')
 }finally{await server.close()}
 `,
  );
  execFileSync(process.execPath, ["dev.mjs"], { cwd: demo, stdio: "inherit" });
} finally {
  rmSync(demo, { recursive: true, force: true, maxRetries: 3 });
}
