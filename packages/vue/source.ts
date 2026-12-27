import { layoutFacts } from "./class-facts.js";
import { initialRef } from "./modal.js";
import { localCollections } from "./array-facts.js";
import { propKeys, recipes, type Scalar } from "./visibility.js";
import {
  infer,
  type Consumer,
  type ImportInfo,
  type Skip,
  type Inferred,
} from "./smart.js";
import type { Program } from "@babel/types";
import { parse } from "vue/compiler-sfc";
import { parse as script } from "@babel/parser";
import type { ElementNode, RootNode, SourceLocation } from "@vue/compiler-dom";
import { size, type Config } from "../core/index.js";
export type El = ElementNode;
export const directive = (n: El, name: string) =>
  n.props.find((p) => p.type === 7 && p.name === name);
export const expr = (n: El, name: string) => {
  const p = directive(n, name);
  return p?.type === 7
    ? (p.exp?.type === 4 ? p.exp.content : p.exp?.loc.source)?.trim()
    : undefined;
};
export const attr = (n: El, k: string) => {
  const p = n.props.find((p) => p.type === 6 && p.name === k);
  return p?.type === 6 ? (p.value?.content ?? "") : undefined;
};
export const pascal = (s: string) =>
  s.replace(/(^|-)(\w)/g, (_, a, b) => b.toUpperCase());
export function issue(
  file: string,
  loc: SourceLocation,
  code: string,
  message: string,
) {
  return (
    code +
    " " +
    file +
    ":" +
    loc.start.line +
    ":" +
    loc.start.column +
    " " +
    message
  );
}
// Only accept a direct length comparison. Do not invoke composables or getters.
function listChecks(
  program: Program | undefined,
  origins: Map<string, ImportInfo>,
) {
  const checks = new Map<string, string>();
  for (const node of program?.body ?? []) {
    if (node.type !== "VariableDeclaration" || node.kind !== "const") continue;
    for (const { id, init } of node.declarations) {
      if (
        id.type !== "Identifier" ||
        init?.type !== "CallExpression" ||
        init.callee.type !== "Identifier"
      )
        continue;
      const origin = origins.get(init.callee.name);
      const getter = init.arguments[0];
      if (
        origin?.source !== "vue" ||
        origin.exportName !== "computed" ||
        getter?.type !== "ArrowFunctionExpression" ||
        getter.params.length ||
        getter.async
      )
        continue;
      const test = getter.body;
      if (
        test.type !== "BinaryExpression" ||
        test.operator !== ">" ||
        test.right.type !== "NumericLiteral" ||
        test.right.value !== 0
      )
        continue;
      const length = test.left;
      if (
        length.type !== "MemberExpression" ||
        length.computed ||
        length.property.type !== "Identifier" ||
        length.property.name !== "length"
      )
        continue;
      const ref = length.object;
      if (
        ref.type === "MemberExpression" &&
        !ref.computed &&
        ref.property.type === "Identifier" &&
        ref.property.name === "value" &&
        ref.object.type === "Identifier"
      )
        checks.set(id.name, ref.object.name);
    }
  }
  return checks;
}
// Only nullable object props with an actual field read can justify a data branch.
function dataPaths(program?: Program) {
  const paths = new Set<string>();
  if (!program) return paths;
  const shadowed = new Set<string>();
  for (const node of program.body) {
    if (node.type === "ImportDeclaration")
      for (const spec of node.specifiers) shadowed.add(spec.local.name);
    if (node.type === "VariableDeclaration")
      for (const decl of node.declarations)
        if (decl.id.type === "Identifier") shadowed.add(decl.id.name);
    if (node.type === "FunctionDeclaration" && node.id)
      shadowed.add(node.id.name);
  }
  for (const node of program.body) {
    if (node.type !== "VariableDeclaration" || node.kind !== "const") continue;
    for (const decl of node.declarations) {
      if (decl.id.type !== "Identifier") continue;
      let call = decl.init;
      if (
        call?.type === "CallExpression" &&
        call.callee.type === "Identifier" &&
        call.callee.name === "withDefaults" &&
        call.arguments[0]?.type === "CallExpression"
      )
        call = call.arguments[0];
      if (
        call?.type !== "CallExpression" ||
        call.callee.type !== "Identifier" ||
        call.callee.name !== "defineProps" ||
        call.typeArguments?.type !== "TSTypeParameterInstantiation"
      )
        continue;
      const shape = call.typeArguments.params[0];
      const ref =
        shape?.type === "TSTypeReference" &&
        shape.typeName.type === "Identifier"
          ? shape.typeName.name
          : undefined;
      const local = program.body.find(
        (x) => x.type === "TSInterfaceDeclaration" && x.id.name === ref,
      );
      const fields =
        shape?.type === "TSTypeLiteral"
          ? shape.members
          : local?.type === "TSInterfaceDeclaration"
            ? local.body.body
            : [];
      for (const field of fields) {
        if (
          field.type !== "TSPropertySignature" ||
          field.computed ||
          field.key.type !== "Identifier"
        )
          continue;
        const t = field.typeAnnotation?.typeAnnotation;
        if (
          t?.type !== "TSUnionType" ||
          t.types.length !== 2 ||
          !t.types.some((v) => v.type === "TSNullKeyword") ||
          !t.types.some(
            (v) => v.type === "TSTypeLiteral" || v.type === "TSTypeReference",
          )
        )
          continue;
        paths.add(decl.id.name + "." + field.key.name);
        if (!shadowed.has(field.key.name)) paths.add(field.key.name);
      }
    }
  }
  return paths;
}
// A native host with a single flow child can delegate percentage
// resolution to CSS. A fragment, component or slot owns no such box.
const hosts = new Set([
  "div",
  "article",
  "main",
  "section",
  "aside",
  "header",
  "footer",
  "nav",
]);
function dedicatedChild(parent: El | undefined, child: El) {
  return (
    parent &&
    hosts.has(parent.tag) &&
    !directive(child, "for") &&
    !parent.children.some(
      (n) =>
        n !== child && n.type !== 3 && (n.type !== 2 || !!n.content.trim()),
    )
  );
}

export function read(
  file: string,
  code: string,
  c: Config,
  redirected = false,
) {
  const { descriptor: d, errors } = parse(code, {
    filename: file,
    sourceMap: false,
    // Separate cache key from plugin-vue, which mutates its AST during compile.
    pad: false,
  });
  if (errors.length) {
    const e = errors[0] as { loc?: SourceLocation };
    throw Error(
      e.loc
        ? issue(file, e.loc, "OSS009", String(errors[0]))
        : "OSS009 " + file + ":1:1 " + errors[0],
    );
  }
  const root = d.template?.ast as RootNode | undefined;
  const imports = new Map<string, string>();
  const setup = d.scriptSetup;
  const origins = new Map<string, ImportInfo>();
  const consumers: Consumer[] = [];
  let program: Program | undefined;
  if (setup && ["ts", "js", undefined].includes(setup.lang)) {
    try {
      program = script(setup.content, {
        sourceType: "module",
        plugins: setup.lang === "ts" ? ["typescript"] : [],
      }).program;
      for (const s of program.body) {
        if (s.type === "ImportDeclaration" && s.importKind !== "type")
          for (const i of s.specifiers) {
            if (i.type === "ImportSpecifier" && i.importKind === "type")
              continue;
            if (i.type !== "ImportNamespaceSpecifier") {
              origins.set(i.local.name, {
                source: s.source.value,
                exportName:
                  i.type === "ImportDefaultSpecifier"
                    ? "default"
                    : i.imported.type === "Identifier"
                      ? i.imported.name
                      : i.imported.value,
              });
            }
            if (
              i.type === "ImportDefaultSpecifier" ||
              (i.type === "ImportSpecifier" &&
                i.imported.type === "Identifier" &&
                i.imported.name === "default")
            )
              imports.set(i.local.name, s.source.value);
          }
      }
    } catch (e) {
      const pos = (e as { loc?: { line: number; column: number } }).loc;
      const line = setup.loc.start.line + (pos?.line ?? 1) - 1;
      const column =
        (pos?.column ?? 0) + (pos?.line === 1 ? setup.loc.start.column : 1);
      throw Error("OSS009 " + file + ":" + line + ":" + column + " " + e);
    }
  }
  const hints: SourceLocation[] = [];
  const boundaries: El[] = [];
  const shadowed = new WeakSet<El>();
  let dedicated: WeakSet<El> | undefined;
  const localsAt = new WeakMap<El, string[]>();
  function visit(
    nodes: RootNode["children"],
    blocked = false,
    locals: string[] = [],
    explicit = false,
    parent?: El,
  ) {
    for (const n of nodes) {
      if (n.type !== 1) continue;
      let boundary = false;
      const scope =
        directive(n, "for") || directive(n, "slot")
          ? [
              ...locals,
              ...[
                expr(n, "for")?.split(/\s+(?:of|in)\s+/)[0],
                expr(n, "slot"),
              ].flatMap(
                (x) =>
                  x?.match(
                    /[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*/gu,
                  ) ?? [],
              ),
            ]
          : locals;
      localsAt.set(n, scope);
      if (scope.includes(pascal(n.tag)) || scope.includes(n.tag))
        shadowed.add(n);
      const special =
        blocked ||
        [
          "Teleport",
          "Transition",
          "TransitionGroup",
          "Suspense",
          "KeepAlive",
        ].includes(pascal(n.tag));
      for (const p of n.props) {
        if (p.type === 7 && p.name === "skeleton") {
          if (
            special ||
            p.arg ||
            p.modifiers.length ||
            !setup ||
            !["ts", "js", undefined].includes(setup.lang) ||
            (d.template?.lang && d.template.lang !== "html")
          )
            throw Error(
              issue(
                file,
                p.loc,
                "OSS003",
                "Move v-skeleton to a plain container in an HTML SFC with script setup.",
              ),
            );
          boundaries.push(n);
          boundary = true;
        }
        const key =
          p.type === 6
            ? p.name
            : p.name === "bind"
              ? p.arg?.loc.source
              : undefined;
        if (!key?.startsWith("skeleton-")) continue;
        const v = p.type === 6 ? p.value?.content : "";
        const valid =
          p.type === 6 &&
          (key === "skeleton-ignore"
            ? v === undefined
            : key === "skeleton-count" || key === "skeleton-lines"
              ? !!v &&
                /^[1-9]\d*$/.test(v) &&
                Number(v) <= (key === "skeleton-count" ? c.repeat.max : 12) &&
                (key === "skeleton-lines" || !!directive(n, "for"))
              : key === "skeleton-shape"
                ? ["text", "circle", "rect"].includes(v ?? "")
                : ["skeleton-width", "skeleton-height"].includes(key) &&
                  size.test(v ?? ""));
        if (!valid)
          throw Error(
            issue(
              file,
              p.loc,
              "OSS001",
              "Invalid " +
                key +
                ". Use static sizes, text/rect/circle, 1–12 lines, or a count on v-for within repeat.max.",
            ),
          );
        hints.push(p.loc);
      }
      const marked = explicit || boundary;
      const candidate = c.mode === "smart" && (marked || !!directive(n, "if"));
      if (candidate)
        consumers.push({ node: n, blocked: special, explicit: marked });
      if ((boundary || candidate) && dedicatedChild(parent, n))
        (dedicated ??= new WeakSet()).add(n);
      visit(n.children, special, scope, marked, n);
    }
  }
  if (root) visit(root.children);
  const { inferred, skipped } =
    c.mode === "smart" && program && setup && root
      ? infer({
          config: c,
          file,
          code,
          program,
          offset: setup.loc.start.offset,
          startLine: setup.loc.start.line,
          startColumn: setup.loc.start.column,
          imports: origins,
          consumers,
          localsAt,
          redirected,
        })
      : { inferred: new Map<El, Inferred>(), skipped: [] as Skip[] };
  boundaries.push(...inferred.keys());
  boundaries.sort((a, b) => a.loc.start.offset - b.loc.start.offset);
  let collections: ReturnType<typeof localCollections> | undefined;
  const defaults = new Map<string, Scalar>();
  const initialModels = new WeakMap<El, string>();
  let expressions: ReturnType<typeof recipes> | undefined;
  let props: ReturnType<typeof propKeys> | undefined;
  let paths: ReturnType<typeof dataPaths> | undefined,
    checks: ReturnType<typeof listChecks> | undefined;
  return {
    file,
    origins,
    layoutFacts(
      node: El,
    ):
      | ((expression: string, locals: readonly string[]) => string | undefined)
      | undefined {
      return layoutFacts(program, this, node);
    },
    isForm(name: string): boolean {
      return !!program?.body.some(
        (statement) =>
          statement.type === "VariableDeclaration" &&
          statement.kind === "const" &&
          statement.declarations.some((decl) => {
            if (
              decl.id.type !== "Identifier" ||
              decl.id.name !== name ||
              decl.init?.type !== "CallExpression" ||
              decl.init.callee.type !== "Identifier"
            )
              return false;
            const origin = origins.get(decl.init.callee.name);
            return (
              origin?.source === "@tanstack/vue-form" &&
              origin.exportName === "useForm"
            );
          }),
      );
    },
    initialRef(name: string): boolean | undefined {
      return initialRef(program, this, name);
    },
    get collections() {
      return (collections ??= localCollections(program, setup?.content ?? ""));
    },
    get propKeys() {
      return (props ??= propKeys(d.script ? undefined : program, defaults));
    },
    get defaults() {
      void this.propKeys;
      return defaults;
    },
    get recipes(): ReturnType<typeof recipes> {
      return (expressions ??= recipes(
        d.script ? undefined : program,
        this,
        initialModels,
      ));
    },
    get initialModels() {
      void this.recipes;
      return initialModels;
    },
    shadowsBuiltin(name: string): boolean {
      if (d.script || !program || origins.has(name) || this.propKeys.has(name))
        return true;
      return program.body.some((node) => {
        if (node.type === "ImportDeclaration")
          return node.specifiers.some((spec) => spec.local.name === name);
        if (node.type === "VariableDeclaration")
          return node.declarations.some(
            (decl) => decl.id.type !== "Identifier" || decl.id.name === name,
          );
        return (
          (node.type === "ClassDeclaration" ||
            node.type === "FunctionDeclaration" ||
            node.type === "TSEnumDeclaration") &&
          node.id?.name === name
        );
      });
    },
    modelBinding(prop: string): string | undefined {
      if (d.script || !program || this.shadowsBuiltin("defineModel")) return;
      for (const statement of program.body) {
        if (
          statement.type !== "VariableDeclaration" ||
          statement.kind !== "const"
        )
          continue;
        for (const { id, init } of statement.declarations) {
          if (
            id.type !== "Identifier" ||
            init?.type !== "CallExpression" ||
            init.callee.type !== "Identifier" ||
            init.callee.name !== "defineModel"
          )
            continue;
          const [name] = init.arguments;
          if (
            (!init.arguments.length && prop === "modelValue") ||
            (init.arguments.length === 1 &&
              name.type === "StringLiteral" &&
              name.value === prop)
          )
            return id.name;
        }
      }
    },
    get dataPaths() {
      return (paths ??= dataPaths(program));
    },
    get listChecks() {
      return (checks ??= listChecks(program, origins));
    },
    inferred,
    skipped,
    root,
    shadowed,
    dedicated,
    localsAt,
    imports,
    hints,
    boundaries,
    setup,
    styles: d.styles,
    scoped: d.styles.some((s) => s.scoped),
  };
}
export type Source = ReturnType<typeof read>;
