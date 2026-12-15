import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// base "./": the same build is served by Vite, by a static host and by the Electron app:// protocol.
export default defineConfig({
  base: "./",
  plugins: [react()],
  resolve: {
    // @popuri/kit is linked from ../popuri-kit, which has its own node_modules: one React, one Mantine.
    dedupe: ["react", "react-dom", "@mantine/core", "@mantine/hooks"],
  },
  worker: { format: "es" },
  build: { target: "es2022", sourcemap: true },
  server: { host: "127.0.0.1", port: 47341, strictPort: true },
  preview: { host: "127.0.0.1", port: 47342, strictPort: true },
});
