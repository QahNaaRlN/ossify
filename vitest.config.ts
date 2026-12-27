import { configDefaults, defineConfig } from "vitest/config";

// Benchmark worktrees under artifacts may include complete test suites.
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, "artifacts/**"] },
});
