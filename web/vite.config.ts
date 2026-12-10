import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const api = `http://127.0.0.1:${process.env.ABI_PORT ?? 4317}`;
export default defineConfig({
  root: path.resolve(__dirname),
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: { "/api": api, "/ws": { target: api.replace("http", "ws"), ws: true } },
  },
  build: { outDir: path.resolve(__dirname, "../dist"), emptyOutDir: true, chunkSizeWarningLimit: 2000 },
});
