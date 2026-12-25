import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  plugins: [vue()],
  // The page may only load files of its own server, so none is written inside another.
  build: { outDir: "../dist", emptyOutDir: true, assetsInlineLimit: 0 },
});
