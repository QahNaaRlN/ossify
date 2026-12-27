import { createRequire } from "node:module";
import { join } from "node:path";

// Mirror the stable peer ranges without importing the optional language service.
export function checkVersions(vite: string, vue: string, typescript?: string) {
  function check(
    name: string,
    value: string,
    supported: (major: number, minor: number, patch: number) => boolean,
  ) {
    const match =
      /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[\w.-]+)?$/.exec(value);
    if (
      !match ||
      !supported(Number(match[1]), Number(match[2]), Number(match[3]))
    )
      throw Error(
        "OSS008 Unsupported " +
          name +
          " " +
          value +
          ". Install a version compatible with vite-plugin-ossify peerDependencies.",
      );
  }
  check("Vite", vite, (major) => major === 7 || major === 8);
  check("Vue", vue, (major, minor) => major === 3 && minor >= 5);
  if (typescript !== undefined)
    check(
      "TypeScript",
      typescript,
      (major, minor, patch) =>
        major === 5 && (minor > 8 || (minor === 8 && patch >= 3)),
    );
}
export function localTypeVersion(root: string): string | undefined {
  try {
    return createRequire(join(root, "package.json"))("typescript/package.json")
      .version;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "MODULE_NOT_FOUND") return;
    throw error;
  }
}
