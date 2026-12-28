import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

// The API listens where server/.env says.
const { PORT = "4000" } = loadEnv("development", fileURLToPath(new URL("../server", import.meta.url)), "PORT");

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": `http://127.0.0.1:${PORT}` } },
  // "/assets" is a page in this app, so built files go somewhere else.
  build: { assetsDir: "static" },
});
