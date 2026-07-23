import { defineConfig } from "vite";

export default defineConfig({
  build: {
    outDir: "dist",
    target: "es2020",
  },
  // API base is injected at build/runtime. Defaults to same-origin (Pages ->
  // Worker route). Override with VITE_API_BASE for local dev.
  define: {
    "import.meta.env.VITE_API_BASE": JSON.stringify(
      process.env.VITE_API_BASE || ""
    ),
  },
});
