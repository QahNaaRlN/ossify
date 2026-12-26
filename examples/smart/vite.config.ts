import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify, { vueQueryAdapter } from "../../dist/vite-plugin/index.js";
export default defineConfig({
  plugins: [ossify({ mode: "smart", adapters: [vueQueryAdapter()] }), vue()],
});
