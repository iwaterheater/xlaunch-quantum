import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
// checks its own list of addresses: a half-filled one stops the build
import "./src/config/contracts";

// One page app. While developing, the API, its live WebSocket, token images, uploads and share cards come from the
// backend (VITE_API_ORIGIN, by default the local one in api/); in production that same backend serves the built site.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const backend = env.VITE_API_ORIGIN || "http://127.0.0.1:8890";
  const secure = backend.startsWith("https:");
  const to = { target: backend, changeOrigin: true, secure };
  const proxy = { "/api": { ...to, ws: true }, "/img": to, "/uploads": to, "/og": to };
  return {
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    server: { port: 3000, proxy },
    preview: { port: 3000, proxy },
    build: { target: "es2022", chunkSizeWarningLimit: 1500 },
  };
});
