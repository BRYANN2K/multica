// Serves the task chat harness; nothing of it enters the desktop build.
import { resolve } from "path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default {
  root: resolve(__dirname),
  plugins: [react(), tailwindcss()],
  resolve: { dedupe: ["react", "react-dom", "@tanstack/react-query"] },
  server: { port: 5391 },
};
