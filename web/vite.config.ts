import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react()],
  css: { postcss: fileURLToPath(new URL(".", import.meta.url)) },
  build: { outDir: "../dist/web", emptyOutDir: true },
  server: {
    port: 5183,
    strictPort: true,
    proxy: Object.fromEntries(["/api", "/files", "/auth", "/healthz", "/mcp"].map((p) => [p, { target: "http://localhost:8795", changeOrigin: false }])),
  },
});
