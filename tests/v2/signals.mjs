import assert from "node:assert/strict";

// Fixed, independent selectors. Only compare the representative in repeated regions.
export function inspect({ selectors, loading }) {
  const root = document.querySelector(".frame");
  if (!!root.querySelector("[data-ossify]") !== loading)
    throw Error("wrong branch");
  const box = (e) => {
    const { x, y, width, height } = e.getBoundingClientRect();
    return { x, y, width, height };
  };
  const regions = {},
    missing = [];
  for (const s of selectors) {
    const e = root.querySelector(s);
    if (!e) {
      missing.push(s);
      continue;
    }
    const b = box(e),
      p = box(e.parentElement);
    regions[s] = { ...b, localX: b.x - p.x, localY: b.y - p.y };
  }
  return {
    regions,
    missing,
    root: box(root),
    sentinel: box(root.nextElementSibling),
    overflow: Math.max(
      0,
      document.documentElement.scrollWidth - innerWidth,
      root.scrollWidth - root.clientWidth,
    ),
  };
}

export function paired(before, after) {
  const deltas = {};
  for (const [role, b] of Object.entries(after.regions)) {
    const a = before.regions[role];
    if (a)
      deltas[role] = Object.fromEntries(
        Object.keys(b).map((k) => [k, a[k] - b[k]]),
      );
  }
  const pairs = Object.keys(deltas).length;
  return {
    pairs,
    expected: Object.keys(after.regions).length,
    missing: before.missing,
    heightDelta: before.root.height - after.root.height,
    sentinelShift: after.sentinel.y - before.sentinel.y,
    deltas,
  };
}

// Independent positive control. Mutate the rendered fixture, never the oracle.
export async function mutations(page) {
  await page.setContent(`<!doctype html><style>
  main{padding:10px;width:300px;display:grid;grid-template-columns:repeat(3,1fr)}
  .cell{min-width:0}.long{width:500px;max-width:100%;height:10px}
  .cell.bad{min-width:500px} i{display:block;height:16px}
  </style><main><div data-role="avatar"></div><div class="cell" data-role="body"><div class="long"></div><i></i><i></i></div><div data-role="footer"></div></main>`);
  const mutations = [
    ["missing", () => document.querySelector("[data-role=avatar]").remove()],
    ["padding", () => (document.querySelector("main").style.padding = "26px")],
    ["lines", () => document.querySelector("i").remove()],
    ["overflow", () => document.querySelector(".cell").classList.add("bad")],
    [
      "columns",
      () =>
        (document.querySelector("main").style.gridTemplateColumns =
          "repeat(2,1fr)"),
    ],
    [
      "order",
      () =>
        document
          .querySelector("main")
          .prepend(document.querySelector("[data-role=footer]")),
    ],
    [
      "extra",
      () =>
        document
          .querySelector("main")
          .insertAdjacentHTML(
            "beforeend",
            '<button data-role="action"></button>',
          ),
    ],
    [
      "lost",
      () =>
        document
          .querySelector("main")
          .replaceChildren(document.createElement("div")),
    ],
    [
      "access",
      () =>
        document
          .querySelector("main")
          .insertAdjacentHTML("beforeend", '<div data-role="secret"></div>'),
    ],
    ["stale", () => (document.querySelector("main").dataset.plan = "previous")],
  ];
  const source = await page.locator("main").evaluate((e) => e.outerHTML);
  const probe = () =>
    page.evaluate(() => {
      const e = document.querySelector("main"),
        css = getComputedStyle(e);
      return {
        plan: e.dataset.plan ?? "current",
        roles: [...e.querySelectorAll("[data-role]")].map(
          (x) => x.dataset.role,
        ),
        padding: css.paddingLeft,
        lines: e.querySelectorAll("i").length,
        overflow: e.scrollWidth > e.clientWidth,
        columns: css.gridTemplateColumns.split(" ").length,
        width: css.width,
      };
    });
  const ref = await probe(),
    results = [];
  assert.equal(ref.overflow, false);
  for (const [expected, change] of mutations) {
    await page.evaluate(
      (html) => (document.querySelector("main").outerHTML = html),
      source,
    );
    await page.evaluate(change);
    const actual = await probe();
    const flags = diagnose(ref, actual);
    assert(flags.includes(expected), expected + " missed");
    results.push({ expected, actual, flags });
  }
  assert.deepEqual(diagnose(ref, ref), []);
  return { ref, results };
}
export function diagnose(ref, actual) {
  const flags = [];
  if (ref.roles.some((k) => !actual.roles.includes(k))) flags.push("missing");
  if (actual.roles.some((k) => !ref.roles.includes(k))) flags.push("extra");
  if (actual.roles.join() != ref.roles.join()) flags.push("order");
  if (ref.roles.length && !actual.roles.length) flags.push("lost");
  if (actual.roles.includes("secret")) flags.push("access");
  if (ref.plan !== actual.plan) flags.push("stale");
  for (const k of ["padding", "lines", "columns", "overflow"])
    if (ref[k] !== actual[k]) flags.push(k);
  return flags;
}
