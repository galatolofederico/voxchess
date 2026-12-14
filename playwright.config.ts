import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  workers: 2,
  // Each fresh browser downloads every runtime asset before the app opens.
  timeout: 240_000,
  testDir: "tests/e2e",
  use: {
    baseURL: "http://localhost:4173/voxchess/",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
        },
      },
    },
    {
      name: "firefox",
      use: {
        ...devices["Desktop Firefox"],
        launchOptions: {
          executablePath: process.env.PLAYWRIGHT_FIREFOX_EXECUTABLE,
        },
      },
    },
  ],
  webServer: {
    command:
      "npm run build -- --base /voxchess/ && npm run preview -- --base /voxchess/ --strictPort",
    url: "http://localhost:4173/voxchess/",
    timeout: 120_000,
  },
});
