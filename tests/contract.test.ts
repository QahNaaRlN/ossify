import { it, expect } from "vitest";
import { configure, type Options } from "../packages/core/index.js";
import { read } from "../packages/vue/source.js";
import { plan } from "../packages/vue/plan.js";

async function render(
  template: string,
  options: Options = {},
  child = "<template><article></template>",
) {
  const config = configure(options);
  const source = read(
    "Card.vue",
    '<script setup>import Child from "./Child.vue";const busy=true</script><template><div v-skeleton="busy">' +
      template +
      "</div></template>",
    config,
  );
  const warnings: string[] = [];
  const tree = await plan(source, source.boundaries[0], {
    id: "one",
    relative: (x) => x,
    config,
    warn: (w) => warnings.push(w),
    resolve: async (file) => read(file, child, config),
  });
  return { tree, warnings, root: tree.roots[0] };
}
it.each([
  { repeat: null },
  { repeat: 42 },
  { diagnostics: 1 },
  { components: null },
  { components: { Badge: { shape: "rect", widht: "2px" } } },
  { components: { Badge: { shape: "rect", width: null } } },
  { typeAnalysis: null },
  { adapters: null },
])("rejects malformed option %j", (options) => {
  expect(() => configure(options as unknown as Options)).toThrow(/OSS008/);
});
it("overrides shape without erasing independently configured dimensions", async () => {
  const { root } = await render(
    '<Chart skeleton-shape="rect" skeleton-width="24px"/>',
    {
      components: { Chart: { shape: "circle", width: "55px", height: "55px" } },
    },
  );
  expect(root.children[0].style).toEqual({ width: "24px", height: "55px" });
});
it("retains a bounded placeholder when the child exhausts the last node", async () => {
  const { root, warnings } = await render(
    "<span>Hello</span><p>{{title}}</p>",
    { maxNodes: 2 },
  );
  expect(warnings.join()).toContain("OSS005");
  expect(root.children).toHaveLength(1);
  expect(root.children[0]).toMatchObject({
    kind: "shape",
    ruleId: "budget",
    evidence: "fallback",
    children: [],
  });
});
it("diagnoses malformed dependencies at the import site and respects strict mode", async () => {
  const { root, warnings } = await render("<Child/>");
  expect(root.children[0].ruleId).toBe("unknown");
  expect(warnings.join()).toContain("OSS002");
  await expect(
    render("<Child/>", { unknownComponent: "error" }),
  ).rejects.toThrow(/OSS002/);
});

import * as schema from "../packages/vite-plugin/index.js";
it("serializes §5 layouts, grouped lines and repeat items without retaining data", async () => {
  const { tree } = await render(
    '<p skeleton-lines="3">{{secretField}}</p><div v-for="i in [1,2]"><img skeleton-shape="circle" width="32" src="private.png"/></div>',
  );
  const result = schema.toSkeletonPlan(tree);
  expect(JSON.stringify(result)).not.toMatch(
    /secretField|private.png|scopes|attrs/,
  );
  expect(result.roots[0]).toMatchObject({
    kind: "container",
    layout: { classes: [] },
    children: [
      {
        kind: "container",
        children: [
          {
            kind: "text",
            lines: 3,
            widths: [
              expect.any(String),
              expect.any(String),
              expect.any(String),
            ],
          },
        ],
      },
      {
        kind: "repeat",
        count: 2,
        item: {
          kind: "container",
          children: [
            {
              kind: "shape",
              shape: "circle",
              layout: { width: "32px", radius: "50%" },
            },
          ],
        },
      },
    ],
  });
});
it("retains static slot ownership separately from the expanded render tree", async () => {
  const { tree } = await render(
    "<Child><template #title><b>Private title</b></template></Child>",
    {},
    '<template><article><slot name="title"/></article><aside/></template>',
  );
  const view = schema.toSkeletonPlan(tree, "references");
  expect(view.roots[0]).toMatchObject({
    children: [
      {
        kind: "component",
        ref: "./Child.vue",
        slots: { title: [{ kind: "container", tag: "b" }] },
      },
    ],
  });
  expect(JSON.stringify(view)).not.toContain("Private title");
  expect(schema.toSkeletonPlan(tree).roots[0]).toMatchObject({
    children: [{ tag: "article" }, { tag: "aside" }],
  });
});

it("folds strict literal comparisons without evaluating calls", async () => {
  const { root } = await render(
    '<p v-if="1 === 2">no</p><article v-else-if="1 === 1">yes</article><b v-else>no</b><em v-if="read()">dynamic</em>',
  );
  expect(root.children.map((n) => n.tag)).toEqual(["article"]);
});
it("resolves a literal is target while rejecting expressions", async () => {
  const { root } = await render(
    `<component :is="'Child'"/><component :is="lookup()"/>`,
    {},
    "<template><section/></template>",
  );
  expect(root.children.map((n) => n.tag)).toEqual(["section", "span"]);
});
it("marks layout inferred after replacing an element with a tag selector", async () => {
  const { root, warnings } = await render(
    "<Child/>",
    {},
    "<template><button>ok</button></template><style scoped>button{padding:9px}</style>",
  );
  expect(warnings.join()).toContain("OSS006");
  expect(root.children[0].evidence).toBe("inferred");
});

import * as compatibility from "../packages/vite-plugin/compatibility.js";
it.each([
  ["6.9.9", "3.5.13", undefined],
  ["9.0.0", "3.5.13", undefined],
  ["7.0.0", "3.4.99", undefined],
  ["8.0.1", "3.5.11", "5.8.2"],
  ["8.2.0", "3.5.11", "6.0.0"],
  ["8.0.0-beta.3", "3.5.13", undefined],
])(
  "rejects incompatible versions with OSS008 (%s, %s, %s)",
  (vite, vue, ts) => {
    expect(() => compatibility.checkVersions(vite, vue, ts)).toThrow(/OSS008/);
  },
);
it("accepts supported tools without requiring TypeScript", () => {
  compatibility.checkVersions("7.0.0", "3.5.0", "5.8.3");
  compatibility.checkVersions("8.2.1", "3.6.1");
});

it("distinguishes known fields, defaults, headings and static repeats", async () => {
  const { root } = await render(
    '<p>{{price}}</p><p>{{other}}</p><h2>{{other}}</h2><i v-for="i in [1,2]">{{i}}</i>',
  );
  expect(root.children.slice(0, 3).map((n) => n.children[0].ruleId)).toEqual([
    "field-width",
    "default-text",
    "default-heading",
  ]);
  expect(root.children[3]).toMatchObject({
    evidence: "static",
    ruleId: "repeat-literal",
  });
});
