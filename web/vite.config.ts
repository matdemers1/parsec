import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react()],
  // Which build a browser error or problem report came from (PARSEC-T-21.2): PARSEC_BUILD if the deploy sets it, else the build time.
  define: { __PARSEC_BUILD__: JSON.stringify(process.env.PARSEC_BUILD ?? new Date().toISOString().slice(0, 16).replace("T", " ")) },
  css: { postcss: fileURLToPath(new URL(".", import.meta.url)) },
  build: { outDir: "../dist/web", emptyOutDir: true },
  // WEB_PORT / API_PORT let a second checkout (e.g. a git worktree) run its own dev stack beside the usual one.
  server: {
    port: Number(process.env.WEB_PORT ?? 5183),
    strictPort: true,
    proxy: Object.fromEntries(["/api", "/files", "/auth", "/healthz", "/mcp"].map((p) => [p, { target: `http://localhost:${process.env.API_PORT ?? 8795}`, changeOrigin: false, ws: p === "/api" }])),
  },
});
