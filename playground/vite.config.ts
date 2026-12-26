import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import ossify from "../dist/vite-plugin/index.js";
export default defineConfig({ plugins: [ossify(), vue()] });
