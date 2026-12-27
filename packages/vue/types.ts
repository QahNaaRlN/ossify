import type ts from "typescript";
import { createRequire } from "node:module";
import path from "node:path";
import { existsSync, realpathSync } from "node:fs";
import type { Source } from "./source.js";

// These are the only type facts exposed to the layout rules.
export interface FieldFacts {
  literalWidth?: number;
  tupleLength?: number;
  dependencies: string[];
}
export function createProvider(root: string) {
  let t: typeof ts;
  try {
    t = createRequire(path.join(root, "package.json"))("typescript");
  } catch {
    return;
  }
  const scripts = new Map<string, string>();

  const versions = new Map<string, number>();
  let revision = 0;
  function bump(key: string) {
    versions.delete(key);
    versions.set(key, ++revision);
    if (versions.size > 1024) versions.delete(versions.keys().next().value!);
  }
  const allowed = (file: string) => {
    try {
      const rel = path.relative(root, realpathSync(file));
      return (
        !path.isAbsolute(rel) &&
        !rel.startsWith("..") &&
        !rel.split(path.sep).includes("node_modules")
      );
    } catch {
      return false;
    }
  };
  const disk = {
    fileExists: (f: string) => t.sys.fileExists(f) && allowed(f),
    readFile: (f: string) => (allowed(f) ? t.sys.readFile(f) : undefined),
  };
  const config = path.join(root, "tsconfig.json");
  const raw = disk.fileExists(config)
    ? t.readConfigFile(config, disk.readFile).config?.compilerOptions
    : undefined;
  const options: ts.CompilerOptions = {
    target: t.ScriptTarget.ESNext,
    module: t.ModuleKind.ESNext,
    moduleResolution: t.ModuleResolutionKind.Bundler,
    noLib: true,
    types: [],
    strict: true,
    baseUrl: raw?.baseUrl ? path.resolve(root, raw.baseUrl) : root,
    paths: raw?.paths,
  };
  const host: ts.LanguageServiceHost = {
    ...disk,
    getCompilationSettings: () => options,
    getCurrentDirectory: () => root,
    getDefaultLibFileName: () => "",
    getScriptFileNames: () => [...scripts.keys()],
    getProjectVersion: () => String(revision),
    getScriptVersion: (key) => String(versions.get(key) ?? 0),
    getScriptSnapshot(file) {
      const text = scripts.get(file) ?? disk.readFile(file);
      if (text !== undefined) return t.ScriptSnapshot.fromString(text);
    },
  };
  const service = t.createLanguageService(host);
  function invalidate(file: string) {
    const key = file.endsWith(".vue") ? file + ".ts" : file;

    bump(key);
    scripts.delete(key);
    // TypeScript may otherwise reuse a negative module lookup from the program.
    if (!file.endsWith(".vue")) service.cleanupSemanticCache();
  }
  function facts(
    f: Source,
    expression: string,
    watchMissing: (file: string) => void,
  ): FieldFacts | undefined {
    if (f.setup?.lang !== "ts") return;
    const key = f.file + ".ts";
    if (!scripts.has(key)) {
      if (scripts.size >= 256) invalidate(scripts.keys().next().value!);
      scripts.set(
        key,
        f.setup.content + "\n;declare function defineProps<T>():T; export {}",
      );
      bump(key);
    }
    const program = service.getProgram();
    const file = program?.getSourceFile(key);
    if (!program || !file) return;
    const checker = program.getTypeChecker();
    const deps = new Set<string>();
    if (disk.fileExists(config)) deps.add(config);
    else if (!existsSync(config)) watchMissing(config);
    // Trace only the imports reachable from this SFC, not every open script.
    function trace(sf: ts.SourceFile) {
      for (const stmt of sf.statements) {
        if (!t.isImportDeclaration(stmt) && !t.isExportDeclaration(stmt))
          continue;
        const m = stmt.moduleSpecifier;
        if (!m || !t.isStringLiteral(m)) continue;
        const target = checker
          .getSymbolAtLocation(m)
          ?.declarations?.[0]?.getSourceFile();
        if (!target) {
          // Ask the same resolver for candidates, without putting absent
          // files in the public dependency list or watching external paths.
          t.resolveModuleName(m.text, sf.fileName, options, {
            fileExists(candidate) {
              if (disk.fileExists(candidate)) return true;
              const rel = path.relative(root, candidate);
              if (
                !path.isAbsolute(rel) &&
                !rel.startsWith("..") &&
                !rel.split(path.sep).includes("node_modules") &&
                /\.[cm]?[jt]sx?$/.test(candidate) &&
                !existsSync(candidate)
              ) {
                let parent = path.dirname(candidate);
                while (!existsSync(parent) && parent !== path.dirname(parent))
                  parent = path.dirname(parent);
                if (allowed(parent)) watchMissing(candidate);
              }
              return false;
            },
            readFile: disk.readFile,
          });
        }
        if (
          target &&
          !deps.has(target.fileName) &&
          !scripts.has(target.fileName)
        ) {
          deps.add(target.fileName);
          trace(target);
        }
      }
    }
    trace(file);
    const result: FieldFacts = { dependencies: [...deps] };
    const parts = expression.replaceAll("?.", ".").split(".");
    const first = parts[0];
    let type: ts.Type | undefined;
    const local = checker.resolveName(
      first,
      file,
      t.SymbolFlags.Value | t.SymbolFlags.Alias,
      false,
    );
    if (local) {
      type = checker.getTypeOfSymbolAtLocation(local, file);
      parts.shift();
    } else {
      function find(n: ts.Node) {
        if (
          t.isCallExpression(n) &&
          t.isIdentifier(n.expression) &&
          n.expression.text === "defineProps" &&
          n.typeArguments?.[0]
        )
          type = checker.getTypeFromTypeNode(n.typeArguments[0]);
        else t.forEachChild(n, find);
      }
      find(file);
    }
    for (const name of parts) {
      if (!type) return result;
      const prop = checker.getNonNullableType(type).getProperty(name);
      type = prop ? checker.getTypeOfSymbolAtLocation(prop, file) : undefined;
    }
    if (!type) return result;
    type = checker.getNonNullableType(type);
    const values = type.isUnion() ? type.types : [type];
    if (values.every((x) => x.isStringLiteral() || x.isNumberLiteral())) {
      result.literalWidth = Math.max(
        ...values.map((x) => String((x as ts.LiteralType).value).length),
      );
    }
    if (checker.isTupleType(type)) {
      const len = type.getProperty("length");
      const value = len && checker.getTypeOfSymbolAtLocation(len, file);
      if (value?.isNumberLiteral()) result.tupleLength = value.value;
    }
    return result;
  }
  return {
    version: t.version,
    facts,
    invalidate,
    dispose: () => service.dispose(),
  };
}
