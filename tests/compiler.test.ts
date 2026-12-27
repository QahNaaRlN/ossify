import { describe, it, expect } from "vitest";
import { read } from "../packages/vue/source.js";
import { plan, generate } from "../packages/vue/plan.js";
import { configure, safeWait } from "../packages/core/index.js";
import ossify from "../packages/vite-plugin/index.js";
import vue from "@vitejs/plugin-vue";
import { build } from "vite";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
const config = configure({});
const sfc = (html: string, script = "const busy=true") =>
  "<script setup>" + script + "</script><template>" + html + "</template>";
async function compile(html: string, extra: Record<string, string> = {}) {
  const main = read(
    "App.vue",
    sfc('<Card v-skeleton="busy"/>', 'import Card from "Card.vue"'),
    config,
  );
  const files: Record<string, string> = { "Card.vue": html, ...extra };
  const warnings: string[] = [];
  const tree = await plan(main, main.boundaries[0], {
    id: "one",
    relative: (x) => x,
    config,
    warn: (x) => warnings.push(x),
    resolve: async (x) => (files[x] ? read(x, files[x], config) : undefined),
  });
  return { tree, warnings, code: generate(tree) };
}
describe("explicit boundaries", () => {
  it("A03 limits expressions", () => {
    for (const bad of [
      "x()",
      "a++",
      "user.fetch()",
      "a=b",
      "a[call()]",
      "new Date()",
      "a; b",
    ])
      expect(safeWait(bad)).toBe(false);
    expect(safeWait("state.busy && !user && x !== undefined")).toBe(true);
  });
  it("A07 limits recursion and nested lists", async () => {
    const { warnings, code } = await compile(
      sfc(
        '<Other/><ul v-for="i in list" skeleton-count="24"><li v-for="j in xs" skeleton-count="24"><span v-for="k in ys" skeleton-count="24"/></li></ul>',
        'import Other from "Other.vue"',
      ),
      { "Other.vue": sfc("<Card/>", 'import Card from "Card.vue"') },
    );
    expect(
      warnings.filter((s) => s.includes("OSS005")).length,
    ).toBeGreaterThanOrEqual(2);
    expect(code.length).toBeLessThan(4000);
  });
  it("A10 table, lists, multiple roots and static lengths", async () => {
    const { tree, code } = await compile(
      sfc(
        '<table><tbody><tr v-for="x in [1,2]"><td colspan="2">{{x}}</td></tr></tbody></table><ul><li v-for="x in []">{{x}}</li></ul>',
      ),
    );
    expect(tree.roots.map((n) => n.tag)).toEqual(["table", "ul"]);
    expect(code).toContain("length:2");
    expect(code).toContain('"colspan":"2"');
    expect(code).not.toContain('h("div"');
    expect(tree.roots[1].children).toHaveLength(0);
  });
  it("A11 discards resources, text, controls and permissions", async () => {
    const { tree, code, warnings } = await compile(
      sfc(
        '<div><a href="/secret">secret</a><input value="secret"/><iframe src="/secret"/><img src="/secret"/><div v-html="secret"/><button @click="secret">secret</button><div v-if="canRead" class="secret"/><aside skeleton-ignore class="secret"/></div>',
      ),
    );
    expect(code + JSON.stringify(tree)).not.toMatch(
      /secret|canRead|href|src|click/,
    );
    expect(warnings.join()).toContain("OSS004");
  });
  it("rejects invalid limits and hints", () => {
    expect(() => configure({ repeat: { max: 1, fallback: 3 } })).toThrow(
      "OSS008",
    );
    for (const hint of [
      'skeleton-lines="13"',
      'skeleton-count="1"',
      ':skeleton-width="x"',
      'skeleton-height="url(foo)"',
    ])
      expect(() => read("Card.vue", sfc("<p " + hint + "/>"), config)).toThrow(
        "OSS001",
      );
  });
  it("follows static conditions without exposing dynamic alternatives", async () => {
    const { code } = await compile(
      sfc(
        '<p v-if="false" class="hidden"/><div v-else class="visible"/><p v-if="canRead" class="hidden"/><p v-else class="hidden"/>',
      ),
    );
    expect(code).toContain("visible");
    expect(code).not.toContain('"class":"hidden"');
  });
  it("uses field estimates and local overrides", async () => {
    const { code } = await compile(
      sfc(
        '<p>{{x.email}}</p><p skeleton-width="14ch">{{x.email}}</p><h1>{{x.title}}</h1>',
      ),
    );
    for (const width of ["24ch", "14ch", "70%"]) expect(code).toContain(width);
  });
});
async function bundle(html: string, ssr = false) {
  const root = mkdtempSync(process.cwd() + "/case-");
  try {
    writeFileSync(root + "/Test.vue", sfc(html));
    const plugin = ossify();
    const result = await build({
      root,
      configFile: false,
      plugins: [plugin, vue()],
      logLevel: "silent",
      build: {
        ssr,
        write: false,
        rollupOptions: {
          input: root + "/Test.vue",
          external: ["vue", "vue/server-renderer"],
          preserveEntrySignatures: "strict",
        },
      },
    });
    return { plans: plugin.api.plans(), output: JSON.stringify(result) };
  } finally {
    rmSync(root, { recursive: true });
  }
}
it("A12 drops all runtime assets without markers", async () => {
  expect((await bundle("<main>Hello</main>")).output).not.toMatch(
    /virtual:ossify|ossify-fill|data-ossify|OssifySkeleton/i,
  );
});
it("A16 plans stay identical across directories", async () => {
  const input = '<article v-skeleton="busy"><span>{{name}}</span></article>';
  const a = await bundle(input);
  expect(a.plans.length).toBe(1);
  expect((await bundle(input)).plans).toEqual(a.plans);
});
it("rejects unsupported branches and accepts SSR", async () => {
  for (const html of [
    '<p v-skeleton="busy" v-if="canRead"/>',
    '<p v-skeleton="busy" v-for="x in xs"/>',
    '<Suspense><p v-skeleton="busy"/></Suspense>',
  ])
    await expect(bundle(html)).rejects.toThrow("OSS003");
  expect((await bundle('<p v-skeleton="busy"/>', true)).plans).toHaveLength(1);
});
it("A17 strict CLI returns positions and failure codes", () => {
  const cwd = mkdtempSync(process.cwd() + "/check-");
  try {
    writeFileSync(
      cwd + "/index.html",
      '<script type="module" src="/Test.vue"></script>',
    );
    writeFileSync(
      cwd + "/vite.config.js",
      'import vue from "@vitejs/plugin-vue";import ossify from "../dist/vite-plugin/index.js";export default {plugins:[ossify(),vue()]}',
    );
    for (const [html, code] of [
      ['<p skeleton-lines="20"/>', "OSS001"],
      ['<Unknown v-skeleton="busy"/>', "OSS002"],
    ]) {
      writeFileSync(cwd + "/Test.vue", sfc(html));
      let status = 0,
        stderr = "";
      try {
        execFileSync(
          process.execPath,
          ["../dist/cli/index.js", "check", "--fail-on", "warning"],
          { cwd, stdio: "pipe" },
        );
      } catch (e: any) {
        status = e.status;
        stderr = e.stderr.toString();
      }
      expect(stderr).toContain(code);
      expect(stderr).toMatch(/Test.vue:1:\d+/);
      expect(status).toBe(1);
    }
  } finally {
    rmSync(cwd, { recursive: true });
  }
}, 20000);

describe("automatic layout without a profile", () => {
  it("keeps a neutral placeholder when guards remove all detail", async () => {
    for (const html of [
      '<p v-if="allowed" class="secret">{{ name }}</p>',
      '<section><p v-if="allowed" class="secret">{{ name }}</p></section>',
    ]) {
      const { warnings, code } = await compile(sfc(html));
      expect(warnings.join()).toContain("OSS004");
      expect(code).not.toMatch(/secret|allowed/);
      expect(code).toContain("ossify-fill");
    }
  });
  it("preserves unconditional layout literals in class arrays", async () => {
    const { code } = await compile(
      sfc(
        `<div :class="['flex flex-wrap gap-2', extra, admin && 'private']"><button>Label</button></div>`,
      ),
    );
    expect(code).toContain("flex flex-wrap gap-2");
    expect(code).not.toMatch(/extra|private/);
  });
  it("bounds the product of inferred repeat estimates", async () => {
    const { tree } = await compile(
      sfc(
        '<div v-for="group in groups"><button v-for="item in group.items">Item</button></div>',
      ),
    );
    const outer = tree.roots[0];
    const inner = outer.children[0].children[0];
    expect(outer.count).toBe(1);
    expect(outer.count! * inner.count!).toBe(1);
  });
});
it("keeps a nullable object branch inside Transition without opening access guards", async () => {
  const { code, warnings } = await compile(`<script setup lang="ts">
    interface Props { item: { title: string } | null; allowed: boolean }
    const props = defineProps<Props>()
  </script>
  <template><Transition>
    <div v-if="busy && !props.item" class="wait"/>
    <section v-else-if="props.item" class="detail">
      <p>{{ props.item.title }}</p>
      <aside class="private" v-if="allowed"/>
    </section>
  </Transition></template>`);
  expect(code).toContain("detail");
  expect(code).not.toMatch(/private|allowed|wait/);
  expect(warnings.join()).toContain("OSS004");
});
it("unwraps Vue transitions around local content", async () => {
  const { code } = await compile(
    sfc(
      '<Transition><header class="heading">{{ title }}</header></Transition>',
    ),
  );
  expect(code).toContain("heading");
});
it("keeps lists guarded by a computed length of the same source", async () => {
  const { code } = await compile(
    sfc(
      '<div v-if="hasRows"><p v-for="row in rows" class="entries">{{ row.title }}</p></div><div v-if="hasRights"><i v-for="row in rows" class="private"/></div>',
      'import {computed} from "vue";const hasRows=computed(()=>rows.value.length>0),hasRights=computed(()=>rights.value.length>0)',
    ),
  );
  expect(code).toContain("entries");
  expect(code).not.toContain("private");
});
it("does not bypass an unrelated prior guard or evaluate a dynamic expression", async () => {
  const { code, warnings } =
    await compile(`<script setup lang="ts">const props=defineProps<{item:{title:string}|null}>()</script>
  <template><div v-if="denied"/><p class="private" v-else-if="props.item">{{props.item.title}}</p>
  <p v-if="check(props.item)" class="private">{{props.item.title}}</p></template>`);
  expect(code).not.toContain("private");
  expect(warnings.join()).toContain("OSS004");
});
it("T02-1 folds short-circuits and excludes both alternatives for unknown visibility", async () => {
  const { code } = await compile(
    sfc(`<article>
 <p v-if="false && denied()" class="never"/> <p v-else class="fallback-ok"/>
 <p v-if="true || denied()" class="visible-ok"/>
 <p v-if="flag && false" class="never"/><p v-else-if="!false" class="second-ok"/>
 <p v-if="!hasPermission" class="hidden-branch"/><p v-else class="hidden-else"/>
 <p v-show="!(0 !== 0)" class="shown-ok"/>
 <p v-if="hasPermission && order" class="protected"/>
 </article>`),
  );
  for (const name of ["fallback-ok", "visible-ok", "second-ok", "shown-ok"])
    expect(code).toContain(name);
  expect(code).not.toMatch(
    /never|hidden-branch|hidden-else|denied|protected|hasPermission/,
  );
});
it("T02-1 forwards proven booleans across two components, respecting lexical scope", async () => {
  const { code } = await compile(
    sfc(
      '<section><Shell :open="true"/><Shell :open="false"/></section>',
      'import Shell from "./Shell.vue"',
    ),
    {
      "./Shell.vue": sfc(
        '<Child :expanded="props.open"/>',
        'import Child from "./Child.vue";const props=defineProps({open:Boolean})',
      ),
      "./Child.vue": sfc(
        `<article>
 <p v-if="expanded" class="expanded-row"/><p v-else class="collapsed-row"/>
 <div v-for="expanded in rows"><span v-if="expanded" class="ambiguous-local"/></div>
 </article>`,
        "defineProps({expanded:Boolean})",
      ),
    },
  );
  expect(code.match(/expanded-row/g)).toHaveLength(1);
  expect(code.match(/collapsed-row/g)).toHaveLength(1);
  expect(code).not.toContain("ambiguous-local");
});
it("does not promote undeclared attributes, spread bindings or shadowed props", async () => {
  const { code } = await compile(
    sfc(
      '<section><Panel :open="true" v-bind="bag"/><Label :open="true"/><Local :open="true"/></section>',
      'import Panel from "./Panel.vue";import Label from "./Label.vue";import Local from "./Local.vue"',
    ),
    {
      "./Panel.vue": sfc(
        '<div><p v-if="open" class="spread-secret"/></div>',
        "defineProps({open:Boolean})",
      ),
      "./Label.vue": sfc(
        '<div><p v-if="open" class="undeclared-secret"/></div>',
      ),
      "./Local.vue": sfc(
        '<div><p v-if="open" class="local-secret"/></div>',
        "defineProps({open:Boolean});const open=getValue()",
      ),
    },
  );
  expect(code).not.toMatch(/spread-secret|undeclared-secret|local-secret/);
});
it("T02-2 projects only the complete explicit wait in the same scope", async () => {
  const src = read(
    "App.vue",
    sfc(`<article v-skeleton="loading && enabled">
 <div v-if="loading && enabled" class="wait-only"/>
 <h1 v-else class="success-title">Test</h1>
 <p v-if="!(loading && enabled)" class="success-body"/>
 <aside v-if="!loading" class="operand-leak"/>
 <aside v-if="order && canEdit" class="closed"/>
 <section v-for="loading in rows"><i v-if="!(loading && enabled)" class="local-leak"/></section>
 </article>`),
    config,
  );
  const result = await plan(src, src.boundaries[0], {
    id: "one",
    relative: (x) => x,
    config,
    warn: () => {},
    resolve: async () => undefined,
  });
  const code = generate(result);
  expect(code).toContain("success-title");
  expect(code).toContain("success-body");
  expect(code).not.toMatch(/operand-leak|local-leak|wait-only|closed|canEdit/);
});
it("does not mistake a falsy unknown operand for the boolean false", async () => {
  const { code } = await compile(
    sfc(
      '<article><aside v-if="(x && false) === false" class="identity-leak"/><p v-else class="wrong-else"/></article>',
    ),
  );
  expect(code).not.toMatch(/identity-leak|wrong-else/);
});
it("T01 uses one unknown row, keeps explicit legacy estimates and fills only a proven independent column", async () => {
  const rows = async (height: string, opts = {}) => {
    const cfg = configure(opts);
    const main = read(
      "App.vue",
      sfc(
        `<div v-skeleton="busy" style="display:flex;flex-direction:column;height:${height};gap:8px"><div style="height:40px" v-for="row in rows">{{row}}</div></div>`,
      ),
      cfg,
    );
    const result = await plan(main, main.boundaries[0], {
      id: "one",
      relative: (x) => x,
      config: cfg,
      warn: () => {},
      resolve: async () => undefined,
    });
    return result.roots[0].children[0]?.count ?? 0;
  };
  expect(await rows("auto")).toBe(1);
  expect(await rows("auto", { repeat: { fallback: 3 } })).toBe(3);
  expect(await rows("136px")).toBe(3);
  expect(await rows("135px")).toBe(2);
  expect(await rows("0px")).toBe(0);
  expect(await rows("39px")).toBe(0);
});
it("T01 bounds 24 by 24 literal repeats across the whole chain", async () => {
  const list = JSON.stringify(Array(24).fill(1));
  const { tree, warnings } = await compile(
    sfc(`<div v-for="a in ${list}"><div v-for="b in ${list}">x</div></div>`),
  );
  const outer = tree.roots[0];
  expect(outer.count).toBe(24);
  expect(outer.children[0].children[0].count).toBe(1);
  expect(warnings.join()).toContain("OSS005");
});

it("T01 respects exact lengths including zero, explicit overrides and truncation", async () => {
  for (const size of [0, 2, 25]) {
    const list = JSON.stringify(Array(size).fill(1));
    const { tree, warnings } = await compile(
      sfc(`<div><p v-for="row in ${list}">x</p></div>`),
    );
    expect(tree.roots[0].children[0]?.count ?? 0).toBe(Math.min(24, size));
    expect(warnings.join().includes("OSS005")).toBe(size > 24);
  }
  const { tree } = await compile(
    sfc('<p v-for="row in []" skeleton-count="2">x</p>'),
  );
  expect(tree.roots[0].count).toBe(2);
});
it("propagates only common nested lengths to a declared loop item prop", async () => {
  for (const size of [2, 3]) {
    const list = JSON.stringify([
      { items: [1, 2] },
      { items: Array(size).fill(1) },
    ]);
    const { tree } = await compile(
      sfc(
        '<Group v-for="group in groups" :group="group"/>',
        'import Group from "./Group.vue";const groups=' + list,
      ),
      {
        "./Group.vue": sfc(
          '<div><p v-for="item in group.items">{{item}}</p></div>',
          'defineProps(["group"])',
        ),
      },
    );
    const group = tree.roots[0];
    expect(group.count).toBe(2);
    expect(group.children[0].children[0].count).toBe(size === 2 ? 2 : 1);
  }
});

it("keeps safe inline tracks without resources, active effects or global positioning", async () => {
  const { tree, code } = await compile(
    sfc(
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(80px,1fr));position:fixed;animation:spin 1s;background:url(/trap);width:expression(trap);--payload:secret;gap:4px 8px"><p style="flex:1 0 var(--size);order:-1">x</p></div>',
    ),
  );
  expect(tree.roots[0].style).toEqual({
    display: "grid",
    "grid-template-columns": "repeat(auto-fit,minmax(80px,1fr))",
    gap: "4px 8px",
  });
  expect(tree.roots[0].children[0].style).toEqual({
    flex: "1 0 var(--size)",
    order: "-1",
  });
  expect(code).not.toMatch(/trap|spin|secret|fixed|animation/);
});
it("keeps static scoped slot structure and excludes unknown alternatives without invoking expressions", async () => {
  const { code } = await compile(
    sfc(
      `<Shelf><template #footer><small class="fine"/></template><template #entry="{row}"><p class="row-shape">{{row.secret}}</p><div v-if="row.visible" class="denied"/></template></Shelf>`,
      'import Shelf from "./Shelf.vue"',
    ),
    {
      "./Shelf.vue": sfc(
        `<section><slot name="entry" :row="getRow()"/><slot name="footer"/><div v-if="$slots.footer === true" class="not-a-boolean"/></section>`,
      ),
    },
  );
  expect(code).toContain("row-shape");
  expect(code.indexOf("row-shape")).toBeLessThan(code.indexOf("fine"));
  expect(code).not.toMatch(/secret|getRow|denied|not-a-boolean/);
});

it("T05-4 keeps empty boxes without synthetic content and never evaluates unknowns", async () => {
  const { tree, code } = await compile(
    sfc(
      '<p style="height:16px">{{null}}{{ "" }}</p><p>{{false}}</p><p>{{ secret() }}</p><p>{{ "zQ7dE9" }}</p>',
    ),
  );
  expect(tree.roots[0].style.height).toBe("16px");
  expect(tree.roots.map((x) => x.children.length)).toEqual([0, 1, 1, 1]);
  expect(tree.roots[1].children[0].style.width).toBe("5ch");
  expect(tree.roots[3].children[0].style.width).toBe("6ch");
  expect(code).not.toMatch(/zQ7dE9|secret/);
});
it("T05-2 includes the static prefix without disclosing it", async () => {
  const { code } = await compile(sfc("<p>Code: {{ row.email }}</p>"));
  expect(code).toContain("30ch");
  expect(code).not.toContain("Code:");
});
it("T05-1/3 retains bounded typography and obeys single line and clamp", async () => {
  const { tree } = await compile(
    sfc(
      '<p dir="rtl" style="font-size:20px;line-height:1.5;text-align:end;white-space:nowrap;letter-spacing:1px">{{description}}</p><p class="line-clamp-2">{{description}}</p><p class="truncate">{{description}}</p><p style="font-size:url(/trap);direction:evil">{{x}}</p>',
    ),
  );
  expect(tree.roots[0].attrs.dir).toBe("rtl");
  expect(tree.roots[0].style).toMatchObject({
    "font-size": "20px",
    "line-height": "1.5",
    "text-align": "end",
    "white-space": "nowrap",
    "letter-spacing": "1px",
  });
  expect(
    tree.roots.map((x) => x.children.filter((c) => c.kind === "text").length),
  ).toEqual([1, 2, 1, 1]);
  expect(tree.roots[3].style).toEqual({});
});

it("T08-2 keeps unknown cells and repeated rows inside the table", async () => {
  const { tree } = await compile(
    sfc(
      '<table><tbody><tr><td>before</td><Unknown class="h-64"/><td>after</td></tr><UnknownRow v-for="row in rows"/></tbody></table><ul><UnknownItem/></ul>',
    ),
  );
  const [row, repeat] = tree.roots[0].children[0].children;
  expect(row.children.map((c) => c.tag)).toEqual(["td", "td", "td"]);
  expect(row.children[1].classes).toContain("h-64");
  expect(repeat.children[0].tag).toBe("tr");
  expect(repeat.children[0].children[0].tag).toBe("td");
  expect(tree.roots[1].children[0].tag).toBe("li");
});
it("T01 bounds numeric Vue ranges without evaluating expressions", async () => {
  for (const [source, length] of [
    ["100", 100],
    ["0", 0],
    ["(3)", 3],
    ["1e6", 1000000],
    ["0xff", 255],
    ["3 + call()", 1],
    ["2.5", 1],
    ["'100'", 1],
  ] as const) {
    const { tree, warnings } = await compile(
      sfc(`<div><p v-for="i in ${source}">x</p></div>`),
    );
    const repeat = tree.roots[0].children[0];
    expect(repeat?.count ?? 0, source).toBe(Math.min(24, length));
    expect(warnings.join().includes("OSS005")).toBe(length > 24);
    if (length > 1) expect(repeat.ruleId).toBe("repeat-literal");
  }
  const { tree } = await compile(
    sfc('<p v-for="i in 100" skeleton-count="2">x</p>'),
  );
  expect(tree.roots[0].count).toBe(2);
});
it("bounds text flow and preserves single-line, unknown and explicit cases", async () => {
  for (const [body, extra, expected] of [
    ["z".repeat(512), "", true],
    ["z".repeat(513), "", false],
    ["{{ read() }}", "", false],
    ["visible", 'class="truncate"', false],
    ["visible", 'skeleton-width="5ch"', false],
    ["visible", 'skeleton-lines="2"', false],
  ] as const) {
    const { tree, code } = await compile(
      sfc(`<p style="overflow-wrap:anywhere" ${extra}>${body}</p>`),
    );
    expect(code.includes("--ossify-units")).toBe(expected);
    expect(code).not.toContain(body);
    expect(JSON.stringify(tree)).not.toContain(body);
  }
});
describe("shared conditional height", () => {
  it("keeps only the common box across an imported root and a native branch", async () => {
    const { code } = await compile(
      sfc(
        '<Pane v-if="flag"/><div v-else class="flex h-full private-other"/>',
        'import Pane from "./Pane.vue"',
      ),
      { "./Pane.vue": sfc('<section class="h-full min-h-0 private-marker"/>') },
    );
    expect(code).toContain("ossify-envelope");
    expect(code).not.toContain("private-");
  });
  it("requires exhaustive, compatible evidence", async () => {
    const a = '<div v-if="flag" style="height:100%"/>';
    for (const tail of [
      "",
      "<div v-else/>",
      '<div v-else class="h-full md:h-auto"/>',
      '<div v-else class="h-full" :style="size"/>',
      '<div v-else-if="other"/><div v-else class="h-full"/>',
    ])
      expect((await compile(sfc(a + tail))).code).not.toContain(
        "ossify-envelope",
      );
    expect(
      (await compile(sfc(a + '<article v-else style="height: 100%"/>'))).code,
    ).toContain("ossify-envelope");
  });
});
describe("per-instance Vue scalar facts", () => {
  const child = (script: string) =>
    sfc(
      '<p v-if="ok" class="selected">x</p><p v-else class="alternative">y</p>',
      script,
    );
  const card = (props = "") =>
    sfc("<Leaf " + props + "/>", 'import Leaf from "./Leaf.vue"');
  const vue = 'import {ref as box,computed as derive} from "vue";';
  const macros =
    vue +
    'const props=withDefaults(defineProps(),{size:"md"});const ok=derive(()=>props.size==="md")';
  const leaf = child(macros)
    .replace("<script setup>", '<script setup lang="ts">')
    .replace("defineProps()", "defineProps<{size?:string}>()");
  it("uses a primitive default only for an omitted input", async () => {
    for (const [args, expected] of [
      ["", "selected"],
      ['size="lg"', "alternative"],
      [':size="input"', ""],
      ['v-bind="attrs"', ""],
      [':[key]="input"', ""],
      ['v-model="input"', ""],
    ]) {
      const { code } = await compile(card(args), { "./Leaf.vue": leaf });
      expect(code.includes("selected")).toBe(expected === "selected");
      expect(code.includes("alternative")).toBe(expected === "alternative");
    }
  });
  it("propagates read-only Vue refs and computed scalars to instances independently", async () => {
    const parent = sfc(
      '<Leaf :size="size"/><Leaf size="sm"/>',
      vue +
        'import Leaf from "./Leaf.vue";const flag=box(true);const size=derive(()=>flag.value?"md":"sm")',
    );
    const { code } = await compile(parent, { "./Leaf.vue": leaf });
    expect(code).toContain("selected");
    expect(code).toContain("alternative");
  });
  it("supports runtime primitive defaults and computed chains", async () => {
    const script =
      vue +
      "const props=defineProps({count:{type:Number,default:2}});const pair=derive(()=>props.count===2);const ok=derive(()=>pair.value)";
    expect(
      (await compile(card(), { "./Leaf.vue": child(script) })).code,
    ).toContain("selected");
  });
  it("rejects escaping, mutable, shadowed, cyclic and executable facts", async () => {
    for (const script of [
      vue + "const ok=box(true);ok.value=false",
      vue + "const ok=box(true);leak(ok)",
      vue + "const ok=derive(()=>other.value);const other=derive(()=>ok.value)",
      "const box=()=>true;const ok=box(true)",
      vue + "const ok=derive(()=>{throw Error()})",
      vue + "const props=defineProps({ok:{default:()=>true}})",
      vue + "const ok=box(true);const alias=ok",
      vue + "const ok=box(true);const alias=flag?ok:null;alias.value=false",
    ]) {
      expect((await compile(child(script))).code).not.toMatch(
        /selected|alternative/,
      );
    }
    for (const attr of ['@click="ok=false"', 'v-model="ok"', 'ref="ok"']) {
      expect(
        (
          await compile(
            child(vue + "const ok=box(true)").replace(
              "<template>",
              "<template><input " + attr + "/>",
            ),
          )
        ).code,
      ).not.toMatch(/selected|alternative/);
    }
    expect(
      (
        await compile(
          sfc(
            '<div v-for="ok in rows"><p v-if="ok" class="selected"/></div>',
            vue + "const ok=box(true)",
          ),
        )
      ).code,
    ).not.toContain("selected");
  });
});
describe("resolved states and unknown collections", () => {
  it("propagates the loading predicate as falsy, without inventing strict equality", async () => {
    const app = read(
      "App.vue",
      sfc(
        '<Child v-skeleton="wait" :pending="wait" :error="false"/>',
        'import Child from "./Child.vue";defineProps(["wait"])',
      ),
      config,
    );
    const child = read(
      "Child.vue",
      sfc(
        '<div v-if="pending" class="wait-state"/><div v-else-if="error" class="error-state"/><div v-else class="ready-state"><i v-if="pending === false" class="strict-state"/></div>',
        'defineProps(["pending","error"])',
      ),
      config,
    );
    const tree = await plan(app, app.boundaries[0], {
      id: "one",
      relative: (x) => x,
      config,
      warn: () => {},
      resolve: async () => child,
    });
    expect(generate(tree)).toContain("ready-state");
    expect(generate(tree)).not.toMatch(/wait-state|error-state|strict-state/);
  });
  it("distinguishes known empty, populated and failed states in order", async () => {
    const leaf = sfc(
      '<p v-if="error" class="failed-state"/><p v-else-if="rows.length === 0" class="empty-state"/><p v-else class="list-state"/>',
      'defineProps(["error","rows"])',
    );
    for (const [attrs, chosen] of [
      [':rows="[]" :error="false"', "empty"],
      [':rows="[1]" :error="false"', "list"],
      [':rows="[]" :error="true"', "failed"],
      [':rows="[]" :error="unknown"', ""],
    ]) {
      const { code } = await compile(
        sfc("<Child " + attrs + "/>", 'import Child from "./Child.vue"'),
        { "./Child.vue": leaf },
      );
      for (const name of ["failed", "empty", "list"])
        expect(code.includes(name + "-state")).toBe(name === chosen);
    }
  });
  it("reserves one anonymous list area without revealing guarded branches", async () => {
    const { code } = await compile(
      sfc(
        '<main><h1>Title</h1><Busy v-if="busy"/><div v-else-if="rows.length > 0" class="private-list"><Row v-for="row in rows"/></div><div v-else class="private-empty">empty</div></main>',
        "defineProps(['busy','rows'])",
      ),
    );
    expect(code).toContain("ossify-collection-state");
    expect(code).not.toContain("private-");
  });
});
it("preserves root geometry for an opaque collection switch", async () => {
  for (const size of ["", "h-full"]) {
    const { code } = await compile(
      sfc(
        '<div v-if="rows.length" class="' +
          size +
          '">data</div><div v-else class="' +
          size +
          '">empty</div>',
      ),
    );
    expect(code).toContain(size ? "ossify-envelope" : "ossify-conditional");
    expect(code).not.toContain("ossify-collection-state");
  }
});
describe("named model slots", () => {
  const panel = (
    expr = "String(activeTab)",
    script = "defineProps(['activeTab'])",
  ) => sfc('<section><slot :name="' + expr + '"/></section>', script);
  const caller = (extra = "", arg = 'v-model:active-tab="tab"') =>
    sfc(
      "<Tabs " +
        arg +
        '><template #basic><p class="basic-view">x</p></template><template #other><p class="other-view">y</p></template></Tabs>',
      'import {ref} from "vue"; import Tabs from "./Tabs.vue"; const tab=ref("basic");' +
        extra,
    );
  it("traces the initial key of a remounted child, including defineModel", async () => {
    for (const tabs of [
      panel(),
      panel("activeTab"),
      panel("String(activeTab)", "defineProps({activeTab:String})"),
      panel("selected", "const selected=defineModel('activeTab')"),
    ]) {
      const { code } = await compile(caller(), { "./Tabs.vue": tabs });
      expect(code).toContain("basic-view");
      expect(code).not.toContain("other-view");
    }
  });
  it("resolves literal and forwarded names, never calls expressions", async () => {
    for (const key of ["'other'", "String(activeTab)"]) {
      const { code } = await compile(caller("", 'active-tab="other"'), {
        "./Tabs.vue": panel(key),
      });
      expect(code).toContain("other-view");
      expect(code).not.toContain("basic-view");
    }
  });
  it("refuses ambiguous, mutated or shadowed keys", async () => {
    for (const [html, tabs] of [
      [caller('tab.value="other"'), panel()],
      [caller("leak(tab)"), panel()],
      [caller(), panel("load(activeTab)")],
      [
        caller(),
        panel(
          "String(activeTab)",
          "defineProps(['activeTab']);const String=()=>{throw Error()}",
        ),
      ],
      [caller("", 'v-model:active-tab="tab" v-bind="unknown"'), panel()],
      [
        caller(),
        sfc(
          '<div v-for="activeTab in list"><slot :name="activeTab"/></div>',
          "defineProps(['activeTab'])",
        ),
      ],
    ]) {
      const { code } = await compile(html, { "./Tabs.vue": tabs });
      expect(code).not.toMatch(/basic-view|other-view/);
    }
  });
});
describe("separate layout and content", () => {
  it("reserves the public panel across loading and error branches without selecting either", async () => {
    const panel = sfc(
      '<Spinner v-if="pending"/><div v-else-if="error" class="private-error"/><div v-else-if="items.length" class="h-full private-list"/><div v-else class="h-full min-h-screen private-empty"/>',
    );
    const { code } = await compile(panel);
    expect(code).toContain("ossify-envelope");
    expect(code).not.toContain("private-");
  });
  it("does not promote a card on evidence from only one state", async () => {
    const { code } = await compile(
      sfc(
        '<div v-if="pending"/><div v-else-if="items.length" class="h-full"/><article v-else class="h-auto"/>',
      ),
    );
    expect(code).not.toContain("ossify-envelope");
  });
});
it("does not compute setup facts for an unconditional subtree", async () => {
  const app = read(
    "App.vue",
    sfc(
      '<Child v-skeleton="wait" :amount="total"/>',
      'import Child from "./Child.vue";defineProps(["wait","total"])',
    ),
    config,
  );
  const child = read(
    "Child.vue",
    sfc("<article>{{amount}}</article>", 'defineProps(["amount"])'),
    config,
  );
  let reads = 0;
  for (const source of [app, child]) {
    const getter = Object.getOwnPropertyDescriptor(source, "recipes")!.get!;
    Object.defineProperty(source, "recipes", {
      get() {
        reads++;
        return getter.call(source);
      },
    });
  }
  const tree = await plan(app, app.boundaries[0], {
    id: "one",
    relative: (x) => x,
    config,
    warn: () => {},
    resolve: async () => child,
  });
  expect(tree.roots[0].tag).toBe("article");
  expect(reads).toBe(0);
});
