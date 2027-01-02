/* eslint-disable import-x/no-extraneous-dependencies -- a dev page, never bundled into the app */
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react(), tailwindcss()],
  resolve: { dedupe: ["react", "react-dom"] },
  server: { port: 5207, fs: { allow: [fileURLToPath(new URL("../../../..", import.meta.url))] } },
});
