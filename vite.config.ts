import { readFileSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** Cloudflare gives Workers a compiled module for .wasm imports. This does the same under Vitest. */
const wasmModule: Plugin = {
  name: "wasm-module",
  enforce: "pre",
  load(id) {
    if (!id.endsWith(".wasm")) return null;
    return `export default new WebAssembly.Module(Buffer.from("${readFileSync(id).toString("base64")}", "base64"));`;
  },
};

export default defineConfig({
  plugins: process.env.VITEST ? [wasmModule] : [react(), tailwindcss()],
  // Inlined files would be data: URLs, which the content security policy blocks for fonts.
  build: { target: "es2022", sourcemap: false, assetsInlineLimit: 0, chunkSizeWarningLimit: 600 },
  server: { host: "0.0.0.0", port: 5173, allowedHosts: true, proxy: { "/api": "http://127.0.0.1:8788", "/media": "http://127.0.0.1:8788" } },
  test: { include: ["tests/**/*.test.ts"], environment: "node", testTimeout: 30_000, hookTimeout: 60_000, server: { deps: { inline: ["argon2id"] } } },
});
