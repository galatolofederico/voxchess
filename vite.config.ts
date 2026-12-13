import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import offlineBuild from "./scripts/offline-build.mjs";

export default defineConfig({
  base: "./",
  worker: { format: "es" },
  plugins: [react(), offlineBuild()],
  test: { include: ["src/**/*.test.ts", "tests/integration/**/*.test.ts"] },
});
