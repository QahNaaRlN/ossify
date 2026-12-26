import type { OssifyAdapter } from "../../core/adapters.js";
export function vueQueryAdapter(): OssifyAdapter {
  return {
    name: "@tanstack/vue-query",
    version: "1.0.0",
    matchQuery({ source, exportName, packageVersion, bindings }) {
      // v5 isLoading means pending AND fetching, unlike isPending/isFetching.
      if (
        source !== "@tanstack/vue-query" ||
        exportName !== "useQuery" ||
        !/^5\.\d+\.\d+$/.test(packageVersion ?? "")
      )
        return;
      if (!bindings.data?.present) return;
      return {
        data: bindings.data,
        loading: bindings.isLoading,
        error: bindings.isError,
        missing: "undefined",
      };
    },
  };
}
export default vueQueryAdapter;
