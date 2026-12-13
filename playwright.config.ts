import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  use: { baseURL: "http://localhost:4173/voxchess/" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
  ],
  webServer: {
    command: "npm run build -- --base /voxchess/ && npm run preview -- --base /voxchess/ --strictPort",
    url: "http://localhost:4173/voxchess/",
    timeout: 120_000,
  },
});
