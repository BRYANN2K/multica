/* eslint-disable import-x/no-extraneous-dependencies -- a dev page, never bundled into the app */
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: at("."),
  plugins: [react(), tailwindcss()],
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: [
      { find: /^@\//, replacement: `${at("../../src/renderer/src")}/` },
      { find: /^@shared\//, replacement: `${at("../../src/shared")}/` },
    ],
  },
  server: { port: 5206, fs: { allow: [at("../../../..")] } },
});
