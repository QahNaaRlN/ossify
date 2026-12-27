import { expect, it, afterEach } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
  renameSync,
  symlinkSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { configure, type Node } from "../packages/core/index.js";
import { Graph } from "../packages/vite-plugin/graph.js";
const dirs: string[] = [];
function fixture() {
  const root = mkdtempSync(process.cwd() + "/reliability-");
  dirs.push(root);
  const put = (name: string, text: string) =>
    writeFileSync(root + "/" + name, text);
  put(
    "Page.vue",
    '<script setup lang="ts">import Card from "./Card.vue";const busy=true</script><template><Card v-skeleton="busy"/></template>',
  );
  put(
    "Card.vue",
    '<script setup lang="ts">import type {Data} from "./data"; const props=defineProps<Data>()</script><template><div><p>{{props.label}}</p><ul><li v-for="i in list">{{i}}</li></ul></div></template>',
  );
  put("data.ts", 'export type Data={label:"Example",list:[1,2]}');
  const page = root + "/Page.vue";
  const server = new Graph(root, configure({ typeAnalysis: "on-demand" }));
  const resolver = async (spec: string, file: string) =>
    resolve(dirname(file), spec);
  async function compile(graph = server, ssr = false) {
    const f = await graph.get(page);
    return (
      await graph.compile(
        page,
        0,
        graph.id(page, f.boundaries[0]),
        ssr,
        resolver,
        () => {},
      )
    ).tree;
  }
  return { root, put, server, compile, page };
}
afterEach(() => {
  for (const root of dirs.splice(0)) rmSync(root, { recursive: true });
});
it("shares simultaneous work, separates targets and refreshes imported types", async () => {
  const { server, compile, root, put } = fixture();
  const [a, b] = await Promise.all([compile(), compile()]);
  expect(a).toBe(b);
  expect(a.dependencies).toContain("data.ts");
  expect(server.stats.planHits).toBe(1);
  const ssr = await compile(server, true);
  expect(server.stats.fieldHits).toBeGreaterThan(0);
  expect(ssr).toEqual(a);
  expect(ssr).not.toBe(a);
  const width = (n: Node) => n.children[0].children[0].style.width;
  expect(width(a.roots[0])).toBe("7ch");
  put("data.ts", 'export type Data={label:"Tiny",list:[1,2,3,4]}');
  expect(server.invalidate(root + "/data.ts").has(a.id)).toBe(true);
  const next = await compile();
  expect(width(next.roots[0])).toBe("4ch");
  expect(next.roots[0].children[1].children[0].count).toBe(4);
  expect(server.stats.services).toBe(1);
  const off = new Graph(root, configure({}));
  expect(width((await compile(off)).roots[0])).toBe("60%");
  expect(off.stats.services).toBe(0);
});
it("recovers after parse errors and renames without reusing stale plans", async () => {
  const { server, compile, root, put, page } = fixture();
  await compile();
  const card = root + "/Card.vue";
  put("Card.vue", "<template><p></template>");
  server.invalidate(card);
  await expect(server.get(card)).rejects.toThrow("OSS009");
  const fallback = await compile();
  expect(fallback.roots[0].ruleId).toBe("unknown");
  expect(server.invalidate(card).has(fallback.id)).toBe(true);
  put("Card.vue", "<template><section/></template>");
  server.invalidate(card);
  expect((await compile()).roots[0].tag).toBe("section");
  renameSync(card, root + "/Renamed.vue");
  server.invalidate(card);
  expect(server.plans()).toHaveLength(0);
  put(
    "Page.vue",
    readFileSync(page, "utf8").replace("Card.vue", "Renamed.vue"),
  );
  server.invalidate(page);
  expect((await compile()).dependencies).toContain("Renamed.vue");
});
it("ignores a stale request while resolving a component", async () => {
  const { server, root, put, page } = fixture();
  const f = await server.get(page);
  const id = server.id(page, f.boundaries[0]);
  let resume!: () => void, signal!: () => void;
  const pause = new Promise<void>((r) => (resume = r));
  const started = new Promise<void>((r) => (signal = r));
  const job = server.compile(
    page,
    0,
    id,
    false,
    async (spec) => {
      signal();
      await pause;
      return resolve(root, spec);
    },
    () => {},
  );
  await started;
  put("Page.vue", readFileSync(page, "utf8").replace("Card.vue", "Fresh.vue"));
  put("Fresh.vue", "<template><article/></template>");
  server.invalidate(page);
  resume();
  expect((await job).tree.roots[0].tag).toBe("article");
});
it("resolves default and forwarded slots, uses fallback, refuses scoped slots", async () => {
  const { server, put, compile } = fixture();
  put(
    "Page.vue",
    '<script setup>import Card from "./Card.vue"; const busy=true</script><template><Card v-skeleton="busy"><strong>Title</strong><template #extra="{ row }">{{row.secret}}</template></Card></template>',
  );
  put(
    "Card.vue",
    '<script setup>import Inner from "./Inner.vue"</script><template><Inner><slot/></Inner><slot name="missing"><small>default</small></slot><slot name="extra"/></template>',
  );
  put("Inner.vue", "<template><slot/></template>");
  const plan = await compile();
  expect(plan.roots.map((n) => n.tag)).toEqual(["strong", "small", "span"]);
  expect(plan.roots[2].ruleId).toBe("dynamic-slot");
  expect(JSON.stringify(plan)).not.toContain("secret");
});
it("CLI analyzes unreferenced files, reports fallback totals before repeats, preserves sources", () => {
  const { root, put, page } = fixture();
  put(
    "vite.config.js",
    'import ossify from "../dist/vite-plugin/index.js";export default {plugins:[ossify()]}',
  );
  const source =
    '<script setup>const busy=true</script><template><div v-skeleton="busy"><Unknown v-for="i in list" :url="secret"/><p v-for="i in 3">x</p></div></template>';
  put("Unused.vue", source);
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, ["../dist/cli/index.js", ...args], {
      cwd: root,
      encoding: "utf8",
    });
  const run = cli("analyze", "--format", "json", "--out", "report.json");
  expect(run.status, run.stderr).toBe(0);
  const json = readFileSync(root + "/report.json", "utf8");
  const report = JSON.parse(json);
  expect(report.versions.ossify).toBe(
    JSON.parse(readFileSync("package.json", "utf8")).version,
  );
  expect(report.counts).toEqual({
    created: 2,
    found: 2,
    skipped: 0,
    uniqueModules: 2,
    fallbacks: 1,
  });
  expect(json).not.toContain("secret");
  expect(json).not.toContain(root);
  expect(report.explanations).toBeUndefined();
  const details = cli("analyze", "--explain", "--format", "json");
  expect(details.status, details.stderr).toBe(0);
  expect(details.stdout).not.toContain("secret");
  expect(JSON.parse(details.stdout).explanations).toContainEqual(
    expect.objectContaining({
      origin: expect.objectContaining({ file: "Unused.vue" }),
      ruleId: "unknown",
      evidence: "fallback",
      reason: expect.any(String),
    }),
  );
  expect(JSON.parse(details.stdout).explanations).toContainEqual(
    expect.objectContaining({
      ruleId: "repeat-literal",
      reason: expect.stringContaining("range"),
    }),
  );
  expect(report.diagnostics[0]).toMatchObject({
    severity: "warning",
    code: "OSS002",
    file: "Unused.vue",
    line: 1,
  });
  expect(cli("check", "--max-fallbacks", "0").status).toBe(1);
  expect(cli("check", "--max-fallbacks", "1").status).toBe(0);
  expect(cli("analyze", "--format", "json", "--out", page).status).toBe(2);
  expect(cli("check", "--max-fallbacks", "-1").status).toBe(2);
  put(
    "Bad.vue",
    '<script setup>const busy=true</script>\n<template><div v-skeleton="fetch()"/></template>',
  );
  const invalid = cli("check", "--format", "json");
  expect(invalid.status).toBe(1);
  expect(JSON.parse(invalid.stdout).diagnostics[0]).toMatchObject({
    file: "Bad.vue",
    code: "OSS001",
    line: 2,
  });
}, 30000);
it("preserves HMR edges when the 513th plan evicts the first", async () => {
  const { root, put } = fixture();
  const graph = new Graph(root, configure({}), true);
  const first = root + "/First.vue";
  put("Leaf.vue", "<template><p/></template>");
  let id = "";
  for (let i = 0; i < 513; i++) {
    const file = i ? root + "/Page" + i + ".vue" : first;
    const body = i ? '<p v-skeleton="busy"/>' : '<Leaf v-skeleton="busy"/>';
    const f = await graph.fromCode(
      file,
      '<script setup>import Leaf from "./Leaf.vue";const busy=true</script><template>' +
        body +
        "</template>",
    );
    const key = graph.id(file, f.boundaries[0]);
    if (!i) id = key;
    await graph.compile(
      file,
      0,
      key,
      false,
      async (spec) => resolve(root, spec),
      () => {},
    );
  }
  expect(graph.plans()).toHaveLength(512);
  expect(graph.plans().some((p) => p.id === id)).toBe(false);
  expect(graph.invalidate(root + "/Leaf.vue")).toEqual(new Set([id]));
  graph.dispose();
});

it("reuses unmarked build input only until the dependency changes", async () => {
  const { root, server, compile, put } = fixture();
  const file = root + "/Card.vue";
  server.rememberInput(file, "<template><article>Cached</article></template>");
  expect((await compile()).roots[0].tag).toBe("article");
  expect(server.stats.inputHits).toBe(1);
  await compile(server, true);
  expect(server.stats.pathHits).toBeGreaterThan(0);
  server.invalidate(file);
  put("Card.vue", "<template><section>Changed</section></template>");
  expect((await compile()).roots[0].tag).toBe("section");
});

it("resolves physical dependencies of an aliased root without following external links", async () => {
  const { root, compile } = fixture();
  const dir = mkdtempSync(process.cwd() + "/alias-");
  dirs.push(dir);
  const alias = dir + "/project";
  symlinkSync(root, alias, "junction");
  const graph = new Graph(alias, configure({}));
  expect(graph.inside(root + "/Card.vue")).toBe(true);
  expect(graph.inside(dir + "/Other.vue")).toBe(false);
  expect((await compile(graph)).roots[0].tag).toBe("div");
});
it("follows renamed local re-exports and invalidates their chain", async () => {
  const { put, compile, server, root } = fixture();
  put(
    "Card.vue",
    '<script setup>import { Tile as LocalTile } from "./index.ts"</script><template><local-tile/></template>',
  );
  put("index.ts", 'export { Badge as Tile } from "./ui.ts"');
  put("ui.ts", 'export { default as Badge } from "./Badge.vue"');
  put(
    "Badge.vue",
    '<template><article class="tile"><p>{{ label }}</p></article></template>',
  );
  const first = await compile();
  expect(first.roots[0].tag).toBe("article");
  expect(server.invalidate(root + "/index.ts").size).toBeGreaterThan(0);
  await compile();
  put("ui.ts", 'export { Tile as Badge } from "./index.ts"');
  server.invalidate(root + "/ui.ts");
  expect((await compile()).roots[0].ruleId).toBe("unknown");
});

import ossify from "../packages/vite-plugin/index.js";
it("checks TypeScript metadata only when enabled without importing its implementation", () => {
  const { root, put } = fixture();
  mkdirSync(root + "/node_modules/typescript", { recursive: true });
  put(
    "node_modules/typescript/package.json",
    JSON.stringify({ name: "typescript", version: "6.0.0" }),
  );
  put("node_modules/typescript/index.js", 'throw Error("should not load")');
  const initialize = (typeAnalysis: "off" | "on-demand") =>
    (ossify({ typeAnalysis }).configResolved as Function)({
      root,
      command: "build",
      resolve: { alias: [] },
      build: { outDir: "dist" },
    });
  expect(() => initialize("off")).not.toThrow();
  expect(() => initialize("on-demand")).toThrow(
    /OSS008 Unsupported TypeScript/,
  );
});

it("gives explicit line counts precedence over literal type widths", async () => {
  const { compile, put } = fixture();
  put(
    "Card.vue",
    '<script setup lang="ts">const props=defineProps<{label:"Hello"}>()</script><template><p skeleton-lines="3">{{props.label}}</p></template>',
  );
  const root = (await compile()).roots[0];
  const lines = root.children.filter((n) => n.kind === "text");
  expect(lines.map((n) => n.style.width)).toEqual(["100%", "100%", "65%"]);
  expect(lines[0].evidence).toBe("explicit");
});
it("invalidates unresolved local imports on recreation without touching siblings", async () => {
  const { root, page, put } = fixture();
  const graph = new Graph(root, configure({}), true);
  const owner = await graph.get(page);
  const id = graph.id(page, owner.boundaries[0]);
  const child = root + "/Card.vue";
  const observed: string[] = [];
  let present = true;
  const compile = () =>
    graph.compile(
      page,
      0,
      id,
      false,
      async () => (present ? child : undefined),
      (target) => observed.push(target),
    );
  await compile();
  rmSync(child);
  present = false;
  expect(observed).toEqual([child.replaceAll("\\", "/")]);
  observed.length = 0;
  expect(graph.invalidate(child).has(id)).toBe(true);
  expect((await compile()).tree.roots[0].ruleId).toBe("unknown");
  expect(observed).toEqual([]);
  expect(graph.invalidate(root + "/Other.vue").size).toBe(0);
  put("Card.vue", "<template><article/></template>");
  present = true;
  expect(graph.invalidate(child).has(id)).toBe(true);
  expect((await compile()).tree.roots[0].tag).toBe("article");
});
it("does not resurrect a disposed graph after asynchronous resolution", async () => {
  const { root, page } = fixture();
  const graph = new Graph(root, configure({}), true);
  const owner = await graph.get(page);
  let closed = false;
  const pending = graph.compile(
    page,
    0,
    graph.id(page, owner.boundaries[0]),
    false,
    async () => {
      if (!closed) {
        closed = true;
        graph.dispose();
      }
      return root + "/Card.vue";
    },
    () => {},
  );
  await expect(pending).rejects.toThrow(/disposed/);
  expect(graph.plans()).toHaveLength(0);
  expect(graph.sources.size).toBe(0);
});
it("retries a stale lookup before committing an edge and tracks only the winning file", async () => {
  const { root, put, page } = fixture();
  put("Winner.vue", "<template><article/></template>");
  const graph = new Graph(root, configure({}), true);
  const owner = await graph.get(page);
  let calls = 0;
  const result = await graph.compile(
    page,
    0,
    graph.id(page, owner.boundaries[0]),
    false,
    async () => {
      if (++calls === 1) {
        await Promise.resolve();
        graph.invalidate(root + "/Card.vue");
        return root + "/Card.vue";
      }
      return root + "/Winner.vue";
    },
    () => {},
  );
  expect(result.tree.roots[0].tag).toBe("article");
  expect(graph.invalidate(root + "/Card.vue").size).toBe(0);
  expect(graph.invalidate(root + "/Winner.vue").size).toBe(1);
  graph.dispose();
  expect(Object.values(graph.sizes()).every((n) => n === 0)).toBe(true);
});
it("tracks creation, remapping and removal of TypeScript path aliases", async () => {
  const { server, root, put, compile } = fixture();
  put(
    "Card.vue",
    '<script setup lang="ts">import type {Data} from "@fields";const props=defineProps<Data>()</script><template><div><p>{{props.label}}</p></div></template>',
  );
  put("short.ts", 'export type Data={label:"Tiny"}');
  const width = async () =>
    (await compile()).roots[0].children[0].children[0].style.width;
  expect(await width()).toBe("60%");
  for (const [name, value] of [
    ["data.ts", "7ch"],
    ["short.ts", "4ch"],
  ]) {
    put(
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: { paths: { "@fields": ["./" + name] } },
      }),
    );
    expect(server.invalidate(root + "/tsconfig.json").size).toBe(1);
    expect(await width()).toBe(value);
  }
  rmSync(root + "/tsconfig.json");
  server.invalidate(root + "/tsconfig.json");
  expect(await width()).toBe("60%");
  server.dispose();
});
it("recovers inferred width after an initially missing type file appears", async () => {
  const { server, root, put, compile } = fixture();
  rmSync(root + "/data.ts");
  const width = async () =>
    (await compile()).roots[0].children[0].children[0].style.width;
  expect(await width()).toBe("60%");
  // Changing only the template reuses negative resolutions. Every new
  // plan must still subscribe to the missing type before it is created.
  const source = readFileSync(root + "/Card.vue", "utf8");
  for (let i = 0; i < 3; i++) {
    put("Card.vue", source.replace("<p>", `<p class="rev${i}">`));
    server.invalidate(root + "/Card.vue");
    expect(await width()).toBe("60%");
  }
  put("data.ts", 'export type Data={label:"Ready"}');
  expect(server.invalidate(root + "/data.ts").size).toBe(1);
  expect(await width()).toBe("5ch");
  server.dispose();
});

it("isolates same-target Vite environments and keeps live edges across a cache reset", async () => {
  const { root, put, page } = fixture();
  put("Worker.vue", "<template><article/></template>");
  const graph = new Graph(root, configure({}), true);
  const id = graph.id(page, (await graph.get(page)).boundaries[0]);
  const browser = {},
    worker = {};
  const compile = (env: object) =>
    graph.compile(
      page,
      0,
      id,
      false,
      async () => root + (env === browser ? "/Card.vue" : "/Worker.vue"),
      () => {},
      env,
    );
  const [client, other] = await Promise.all([
    compile(browser),
    compile(worker),
  ]);
  expect(client.tree.roots[0].tag).toBe("div");
  expect(other.tree.roots[0].tag).toBe("article");
  expect(await compile(browser)).toBe(client);
  graph.clearCache();
  expect(graph.plans()).toHaveLength(0);
  expect(graph.invalidate(root + "/Worker.vue")).toEqual(new Set([id]));
  const reset = await compile(browser);
  expect(reset).not.toBe(client);
  expect(reset).toEqual(client);
  graph.dispose();
});
it("tracks imported map receivers without executing callbacks or serializing their values", async () => {
  const { root, put, compile } = fixture();
  const graph = new Graph(root, configure({}), true);
  put(
    "Card.vue",
    '<script setup>import {stories as feed} from "./stories.ts"</script><template><section><p v-for="story in feed">{{story}}</p></section></template>',
  );
  put(
    "stories.ts",
    'export const stories=["private value","another"].map(()=>{throw Error("forbidden")})',
  );
  const first = await compile(graph);
  expect(first.roots[0].children[0]).toMatchObject({
    count: 2,
    ruleId: "repeat-map",
  });
  expect(JSON.stringify(first)).not.toMatch(/private value|forbidden/);
  expect(graph.invalidate(root + "/stories.ts").has(first.id)).toBe(true);
  put("stories.ts", "export const stories=[1,2,3,4]");
  expect((await compile(graph)).roots[0].children[0].count).toBe(4);
  graph.invalidate(root + "/stories.ts");
  put("stories.ts", "export const stories=[1,2,3,4];stories.pop()");
  expect((await compile(graph)).roots[0].children[0].count).toBe(1);
  graph.dispose();
});

it("T04-4 renders only the proven open, supported modal as an inert panel", async () => {
  const { root, put, compile } = fixture();
  const dir = root + "/node_modules/vue-final-modal";
  mkdirSync(dir + "/dist", { recursive: true });
  put(
    "node_modules/vue-final-modal/dist/index.es.mjs",
    'throw Error("do not import")',
  );
  const manifest = "node_modules/vue-final-modal/package.json";
  const version = (v: string) =>
    put(
      manifest,
      JSON.stringify({
        name: "vue-final-modal",
        version: v,
        module: "./dist/index.es.mjs",
      }),
    );
  version("4.5.5");
  const graph = new Graph(root, configure({}), true);
  const page = root + "/Page.vue";
  const render = async (
    model: string,
    setup = "",
    versionOverride?: string,
  ) => {
    if (versionOverride) {
      version(versionOverride);
      graph.invalidate(root + "/" + manifest);
    }
    put(
      "Card.vue",
      `<script setup>import {VueFinalModal as Dialog} from "vue-final-modal";import {ref} from "vue";${setup}</script><template><Dialog ${model} :lock-scroll="true" @closed="bad()"><template #default="controls"><div class="panel-info"><p>{{ privateValue }}</p></div></template></Dialog></template>`,
    );
    graph.invalidate(root + "/Card.vue");
    const id = graph.id(page, (await graph.get(page)).boundaries[0]);
    const result = await graph.compile(
      page,
      0,
      id,
      false,
      async (spec) =>
        spec === "vue-final-modal"
          ? dir + "/dist/index.es.mjs"
          : root + "/Card.vue",
      () => {},
    );
    return JSON.stringify(result.tree);
  };
  const open = await render(':model-value="true"');
  expect(open).toContain("panel-info");
  expect(open).toContain("modal-panel");
  expect(open).not.toMatch(/lock-scroll|controls|privateValue|bad\(|teleport/i);
  expect(
    await render('v-model="visible"', "const visible=ref(true)"),
  ).toContain("modal-panel");
  for (const closed of [
    await render(
      'v-model="visible" :content-class="hide ()"',
      "const visible=ref(true);function hide(){visible.value=false}",
    ),
    await render(
      'v-model="visible"',
      "const visible=ref(true);function hide(){visible.value=false}function run(){hide()}run()",
    ),
    await render(':model-value="false"'),
    await render(
      'v-model="visible"',
      "const visible=ref(true);visible.value=false",
    ),
    await render(':model-value="check()"'),
    await render(':model-value="true" v-bind="unknown"'),
    await render(':model-value="true"', "", "5.0.0"),
  ]) {
    expect(closed).not.toMatch(/modal-panel|panel-info/);
  }
  graph.dispose();
});
it("tracks the origin of a scoped Field without evaluating useForm or the slot", async () => {
  const { root, put, page } = fixture();
  const dir = root + "/node_modules/@tanstack/vue-form";
  mkdirSync(dir + "/dist/esm", { recursive: true });
  put(
    "node_modules/@tanstack/vue-form/package.json",
    JSON.stringify({
      name: "@tanstack/vue-form",
      version: "0.40.4",
      module: "dist/esm/index.js",
    }),
  );
  put(
    "node_modules/@tanstack/vue-form/dist/esm/index.js",
    'throw Error("no load")',
  );
  const graph = new Graph(root, configure({}), true);
  const id = graph.id(page, (await graph.get(page)).boundaries[0]);
  const render = async (source: string, template: string) => {
    put(
      "Card.vue",
      `<script setup>import {useForm as makeForm} from "${source}";const model=makeForm({})</script><template>${template}</template>`,
    );
    graph.invalidate(root + "/Card.vue");
    return JSON.stringify(
      (
        await graph.compile(
          page,
          0,
          id,
          false,
          async (spec) =>
            spec === "./Card.vue"
              ? root + "/Card.vue"
              : dir + "/dist/esm/index.js",
          () => {},
        )
      ).tree,
    );
  };
  const field =
    '<model.Field v-slot="{ field }"><div class="field-row"><label>{{ field.secret }}</label><input @click="bad()"/></div></model.Field>';
  const positive = await render("@tanstack/vue-form", field);
  expect(positive).toContain("field-row");
  expect(positive).not.toMatch(/secret|bad\(/);
  expect(await render("different", field)).not.toContain("field-row");
  expect(
    await render(
      "@tanstack/vue-form",
      '<div v-for="model in models">' + field + "</div>",
    ),
  ).not.toContain("field-row");
  graph.dispose();
});

it("T03 separates identical boundaries when a loop shadows setup type facts", async () => {
  const { server, root, put, page } = fixture();
  const row = '<p v-skeleton="busy">{{label}}</p>';
  put(
    "Page.vue",
    `<script setup lang="ts">const busy=true;const label="Ready" as const;const rows=["long"]</script><template>${row}<section v-for="label in rows">${row}</section>${row}</template>`,
  );
  const owner = await server.get(page);
  const ids = owner.boundaries.map((n) => server.id(page, n));
  const widths = [];
  for (const [i, id] of ids.entries()) {
    const { tree } = await server.compile(
      page,
      i,
      id,
      false,
      async () => undefined,
      () => {},
    );
    widths.push(tree.roots[0].children[0].style.width);
  }
  expect(widths).toEqual(["5ch", "60%", "5ch"]);
  expect(ids[0]).toBe(ids[2]);
  expect(ids[0]).not.toBe(ids[1]);
  server.dispose();
});
it("F20 explains generated table structure and the nested fallback", async () => {
  const { root, put } = fixture();
  put(
    "vite.config.js",
    'import ossify from "../dist/vite-plugin/index.js";export default {plugins:[ossify()]}',
  );
  put(
    "Table.vue",
    '<script setup>const busy=true</script>\n<template><section v-skeleton="busy"><table><Unknown/></table></section></template>',
  );
  const run = spawnSync(
    process.execPath,
    ["../dist/cli/index.js", "analyze", "--explain", "--format", "json"],
    { cwd: root, encoding: "utf8" },
  );
  expect(run.status, run.stderr).toBe(0);
  const report = JSON.parse(run.stdout);
  expect(report.diagnostics).toContainEqual(
    expect.objectContaining({ code: "OSS002", file: "Table.vue", line: 2 }),
  );
  for (const [ruleId, reason] of [
    ["table-fallback", "table structure"],
    ["unknown", "local component"],
  ]) {
    expect(report.explanations).toContainEqual(
      expect.objectContaining({
        origin: expect.objectContaining({ file: "Table.vue" }),
        ruleId,
        evidence: "fallback",
        reason: expect.stringContaining(reason),
      }),
    );
  }
}, 30000);
it("only skips source maps for builds with sourcemap disabled", async () => {
  const { root, page } = fixture();
  const code = readFileSync(page, "utf8");
  const outputs = new Set<string>();
  for (const [command, sourcemap] of [
    ["serve", false],
    ["build", true],
    ["build", "inline"],
    ["build", "hidden"],
    ["build", false],
  ] as const) {
    const plugin = ossify();
    (plugin.configResolved as Function)({
      root,
      command,
      resolve: { alias: [] },
      build: { outDir: "dist", sourcemap },
    });
    const transform =
      typeof plugin.transform === "function"
        ? plugin.transform
        : plugin.transform!.handler;
    const result = await (transform as Function).call({}, code, page);
    outputs.add(result.code);
    if (command === "build" && !sourcemap) expect(result.map).toBeNull();
    else {
      expect(result.map.sourcesContent).toEqual([code]);
      expect(result.map.mappings.length).toBeGreaterThan(0);
    }
  }
  expect(outputs.size).toBe(1);
});
it("shares production CSS and reuses a resolved default scope import", async () => {
  const { root, put, page } = fixture();
  put(
    "Card.vue",
    "<template><p>Item</p></template><style scoped>p{margin:0}</style>",
  );
  const plugin = ossify();
  (plugin.configResolved as Function)({
    root,
    command: "build",
    resolve: { alias: [] },
    build: { outDir: "dist", sourcemap: false },
  });
  const transform =
    typeof plugin.transform === "function"
      ? plugin.transform
      : plugin.transform!.handler;
  const context = {
    environment: {},
    resolve: async () => ({ id: resolve(root, "Card.vue") }),
    addWatchFile() {},
    warn() {},
  };
  const { code } = await (transform as Function).call(
    context,
    readFileSync(page, "utf8"),
    page,
  );
  const warm = await (transform as Function).call(
    context,
    readFileSync(page, "utf8"),
    page,
  );
  expect(warm.code).toBe(code);
  expect(code).toContain("Card.__scopeId");
  expect(code).not.toContain("virtual:ossify-source/");
  expect(code).not.toContain("virtual:ossify.css");
});
