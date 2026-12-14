import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

/**
 * Open the app and wait past the first-launch asset download, which keeps
 * the setup screen hidden until every runtime asset is cached.
 */
export async function openApp(page: Page): Promise<void> {
  await page.goto("./");
  await expect(page.locator(".vx-setup")).toBeVisible({ timeout: 150_000 });
}
