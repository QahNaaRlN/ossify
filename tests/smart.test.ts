import ossify from "../packages/vite-plugin/index.js";
import { it, expect } from "vitest";
import { resolve } from "node:path";
import { read } from "../packages/vue/source.js";
import { plan } from "../packages/vue/plan.js";
import { configure } from "../packages/core/index.js";
import { vueQueryAdapter } from "../packages/adapters/vue-query/index.js";

const file = resolve("examples/smart/Test.vue");
const config = configure({ mode: "smart", adapters: [vueQueryAdapter()] });
const query = "const {data:user,isLoading:busy,isError:failed}=load(options)";
const card = '<Card v-if="user" :profile="user"/>';
function sfc(script = query, template = card) {
  return `<script setup lang="ts">
 import Card from './Card.vue'
 import {useQuery as load} from '@tanstack/vue-query'
 ${script}
 </script><template>${template}</template>`;
}
it("binds all flags to the same call including renamed imports", () => {
  const f = read(file, sfc(), config);
  expect(f.skipped).toEqual([]);
  expect(f.inferred.get(f.boundaries[0])).toMatchObject({
    condition: "busy && user === undefined && !failed",
    insert: "",
    prop: "profile",
  });
});
it("reserves fresh aliases only for missing flags", () => {
  const code = sfc("const ossifyIsLoading=0; const {data:user}=load(options)");
  const f = read(file, code, config);
  const auto = f.inferred.get(f.boundaries[0])!;
  expect(auto.insert).toBe(
    "isLoading: ossifyIsLoadingX, isError: ossifyIsError, ",
  );
  expect(code.slice(auto.offset)).toMatch(/^data:user}/);
});
it.each([
  sfc().replace("@tanstack/vue-query", "impostor"),
  sfc(query.replace("load(options)", "useUser(options)")),
  sfc("const {data:user,...rest}=load(options)"),
  sfc('const {["data"]:user}=load(options)'),
  sfc("const {data:user=null}=load(options)"),
  sfc(query + ";const {data:other}=load(otherOptions)"),
  sfc(query + ";load(otherOptions)"),
  sfc(query, card + card),
  sfc(query, card.replace(":profile", 'v-show="ok" :profile')),
  sfc(query, card.replace(':profile="user"', ':profile="other"')),
  ...["user", "busy", "failed", "Card"].map((id) =>
    sfc(query, `<div v-for="${id} in rows">${card}</div>`),
  ),
  sfc(query, `<Layout #default="{busy}">${card}</Layout>`),
  sfc(query + ";const undefined=1"),
])("declines ambiguous input %#", (code) => {
  const f = read(file, code, config);
  expect(f.boundaries).toHaveLength(0);
  expect(f.skipped.length).toBeGreaterThan(0);
});
it("requires a supported stable version and an unredirected module", () => {
  for (const packageVersion of ["4.1.1", "5.1.2-beta", "6.0.0", undefined]) {
    expect(
      vueQueryAdapter().matchQuery!({
        packageVersion,
        source: "@tanstack/vue-query",
        exportName: "useQuery",
        bindings: { data: { local: "user", field: "data", present: true } },
        options: {},
      }),
    ).toBeUndefined();
  }
  expect(read(file, sfc(), config, true).skipped).toHaveLength(1);
  expect(read(file, sfc(), configure({ mode: "smart" })).skipped).toHaveLength(
    1,
  );
});
it("honours explicit mode and manual boundaries", () => {
  const f = read(file, sfc(), configure({}));
  expect(f.boundaries).toEqual([]);
  expect(f.skipped).toEqual([]);
  for (const template of [
    '<section v-skeleton="wait">' + card + "</section>",
    '<Card v-skeleton="wait" :profile="user"/>',
  ]) {
    const result = read(file, sfc(query, template), config);
    expect(result.boundaries).toHaveLength(1);
    expect(result.inferred.size).toBe(0);
    expect(result.skipped).toEqual([]);
  }
});
it("rejects fabricated references", () => {
  const c = configure({
    mode: "smart",
    adapters: [
      {
        name: "bad",
        version: "1",
        matchQuery: (f) => ({
          ...vueQueryAdapter().matchQuery!(f)!,
          loading: { ...f.bindings.isLoading, local: "go()" },
        }),
      },
    ],
  });
  expect(read(file, sfc(), c).skipped[0].reason).toMatch(/binding/);
});
it("uses static facts and applies a page size to the matching prop only", async () => {
  const c = configure({
    mode: "smart",
    adapters: [
      {
        name: "test",
        version: "1",
        matchQuery(f) {
          expect(f.options).toEqual({ limit: 4 });
          return {
            ...vueQueryAdapter().matchQuery!(f)!,
            pageSize: Number(f.options.limit),
          };
        },
        matchComponent(f) {
          if (f.module !== "/ui") return;
          expect(f.exportName).toBe("Avatar");
          expect(f.props).toEqual({ size: 36 });
          expect(f.slots).toContain("default");
          return { shape: "circle", sizeFromProp: "size" };
        },
      },
    ],
  });
  const f = read(
    file,
    sfc(query.replace("options", "{limit:4,queryFn:unknown()}")),
    c,
  );
  const child = read(
    resolve("Card.vue"),
    `<script setup>import {Avatar as Pic} from 'ui'</script><template><div v-for="row in profile"><Pic :size="36" :other="dynamic()">{{row}}</Pic></div></template>`,
    c,
  );
  const result = await plan(f, f.boundaries[0], {
    id: "p",
    config: c,
    relative: (x) => x,
    warn: () => {},
    resolve: async () => child,
    resolveModule: async (id) => "/" + id,
  });
  expect(JSON.stringify(result)).toContain('"count":4');
  expect(JSON.stringify(result)).toContain("36px");
});
it("preserves options, guards and the full original fallback chain", async () => {
  const plugin = ossify({ mode: "smart", adapters: [vueQueryAdapter()] });
  const notices: string[] = [];
  const context = { info: (message: string) => notices.push(message) };
  (plugin.configResolved as Function)({
    root: process.cwd(),
    command: "build",
    resolve: { alias: [] },
    build: { outDir: "dist" },
  });
  const transform = async (source: string) =>
    (
      await (
        (typeof plugin.transform === "function"
          ? plugin.transform
          : plugin.transform!.handler) as Function
      ).call(context, source, file)
    )?.code ?? source;
  const fallback = '<p v-else-if="failed">Error</p><p v-else>Empty</p>';
  const call = query.replace(
    "options",
    '{queryKey:["user"], queryFn: getUser}',
  );
  const source = sfc(
    call,
    '<section v-if="allowed">' + card + fallback + "</section>",
  );
  const output = await transform(source);
  expect(output).toContain(call);
  expect(output.match(/load\(/g)).toHaveLength(1);
  expect(output).toContain(
    '<section v-if="allowed"><OssifySkeleton0 v-if="busy &amp;&amp; user === undefined &amp;&amp; !failed" />' +
      card.replace("v-if", "v-else-if") +
      fallback +
      "</section>",
  );
  expect(notices).toEqual([]);
  const skipped = source.replace("@tanstack/vue-query", "unknown");
  expect(await transform(skipped)).toBe(skipped);
  expect(notices[0]).toMatch(/^OSS007 /);
});
