import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import offlineBuild from "./scripts/offline-build.mjs";

// An older build may have registered a dev service worker that now serves
// stale shell and engine files. Serve an inert worker that clears its caches
// and never intercepts requests, so the next update check removes the poison.
function developmentServiceWorker(): Plugin {
  const source = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      const names = await caches.keys();
      await Promise.all(names.map((name) => caches.delete(name)));
    })(),
  );
});
`;
  return {
    name: "voxchess-development-service-worker",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.split("?")[0] !== "/sw.js") return next();
        response.setHeader("Content-Type", "text/javascript");
        response.setHeader("Cache-Control", "no-store");
        response.end(source);
      });
    },
  };
}

export default defineConfig({
  base: "./",
  worker: { format: "es" },
  plugins: [react(), offlineBuild(), developmentServiceWorker()],
  test: { include: ["src/**/*.test.ts", "tests/integration/**/*.test.ts"] },
});
