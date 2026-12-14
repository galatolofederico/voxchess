import { readFile } from "node:fs/promises";
import type { Download } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { openApp } from "./app";

test("plays, hides the digital board, repeats, and exports PGN", async ({
  page,
}) => {
  const unrelatedRequests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.protocol.startsWith("http") &&
      url.origin !== "http://localhost:4173"
    ) {
      unrelatedRequests.push(url.href);
    }
  });
  await openApp(page);
  await page.getByLabel("Input mode").selectOption("text");
  await page.getByRole("button", { name: "Start game" }).click();
  const status = page.getByTestId("session-status");
  await expect(status).toHaveAttribute("data-state", "listening", {
    timeout: 20_000,
  });
  await page.getByLabel("Text command").fill("pawn to e4");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByTestId("move-history")).toContainText("e4");
  await expect(page.getByTestId("latest-announcement")).toContainText(
    /from [a-h][1-8]/,
  );
  await expect(status).toHaveAttribute("data-state", "listening", {
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Hide chessboard" }).click();
  await page.getByRole("button", { name: "Repeat move" }).click();
  await expect(status).toHaveAttribute("data-state", "speaking");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export PGN" }).click();
  expect(await pgn(await download)).toMatch(/1\. e4 [a-z]/i);
  expect(unrelatedRequests).toEqual([]);
});

test("browses earlier positions with the history arrows", async ({ page }) => {
  await openApp(page);
  await page.getByLabel("Input mode").selectOption("text");
  await page.getByRole("button", { name: "Start game" }).click();
  const status = page.getByTestId("session-status");
  await expect(status).toHaveAttribute("data-state", "listening", {
    timeout: 20_000,
  });
  const input = page.getByLabel("Text command");
  await input.fill("e2e4");
  await input.press("Enter");
  const history = page.getByTestId("move-history").getByRole("listitem");
  await expect(history).toHaveCount(2, { timeout: 15_000 });
  await expect(status).toHaveAttribute("data-state", "listening", {
    timeout: 15_000,
  });

  const caption = page.getByTestId("board-caption");
  const e4 = page.getByRole("cell", { name: /^e4 · pawn · White$/ });
  const e2 = page.getByRole("cell", { name: /^e2 · pawn · White$/ });
  const next = page.getByRole("button", { name: "Next move" });
  await expect(next).toBeDisabled();
  await page.getByRole("button", { name: "Start position" }).click();
  await expect(e2).toBeVisible();
  await expect(caption).toHaveText("Start position");

  await next.click();
  await expect(e4).toBeVisible();
  await expect(caption).toHaveText("Viewing move 1. e4");

  await page.keyboard.press("ArrowLeft");
  await expect(e2).toBeVisible();
  await history.first().getByRole("button").click();
  await expect(e4).toBeVisible();
  await page.getByRole("button", { name: "Current position" }).click();
  await expect(caption).toHaveText("White to move");
});

test("turns move confirmation on and off during play", async ({ page }) => {
  await openApp(page);
  await page.getByLabel("Input mode").selectOption("text");
  await page.getByRole("button", { name: "Start game" }).click();
  const status = page.getByTestId("session-status");
  const input = page.getByLabel("Text command");
  const history = page.getByTestId("move-history");
  await expect(status).toHaveAttribute("data-state", "listening", {
    timeout: 20_000,
  });

  const confirmation = page.getByLabel("Confirm my moves");
  await confirmation.check();
  await input.fill("e2e4");
  await input.press("Enter");
  await expect(status).toHaveAttribute("data-state", "awaiting-confirmation", {
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(history).toContainText("e4", { timeout: 15_000 });
  await expect(status).toHaveAttribute("data-state", "listening", {
    timeout: 15_000,
  });

  await confirmation.uncheck();
  await input.fill("g1f3");
  await input.press("Enter");
  await expect(history).toContainText("Nf3", { timeout: 15_000 });
  await expect(status).toHaveAttribute("data-state", "listening", {
    timeout: 15_000,
  });
});

test("downloads verified assets and completes a game after offline reload", async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  await openApp(page);
  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".vx-setup")).toBeVisible();
  await page.getByLabel("Input mode").selectOption("text");
  await page.getByRole("button", { name: "Start game" }).click();
  const status = page.getByTestId("session-status");
  const input = page.getByLabel("Text command");
  await expect(status).toHaveAttribute("data-state", "listening", {
    timeout: 20_000,
  });
  for (const command of ["e2e4", "g1f3", "resign", "confirm"]) {
    await input.fill(command);
    await input.press("Enter");
    await expect(status).toHaveAttribute(
      "data-state",
      command === "resign"
        ? "awaiting-confirmation"
        : command === "confirm"
          ? "game-over"
          : "listening",
      { timeout: 15_000 },
    );
  }

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export PGN" }).click();
  expect(await pgn(await download)).toMatch(/1\. e4 .+ 2\. Nf3 .+ 0-1/);
});

test("saves a PGN archive in the browser", async ({ page }) => {
  await openApp(page);
  await page.getByLabel("Input mode").selectOption("text");
  await page.getByRole("button", { name: "Start game" }).click();
  const status = page.getByTestId("session-status");
  const history = page.getByTestId("move-history");
  const input = page.getByLabel("Text command");
  await expect(status).toHaveAttribute("data-state", "listening", {
    timeout: 20_000,
  });
  await input.fill("e2e4");
  await input.press("Enter");
  await expect(history).toContainText("e4", { timeout: 15_000 });
  await expect(status).toHaveAttribute("data-state", "listening", {
    timeout: 15_000,
  });

  await page.getByRole("button", { name: "Save game" }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();
  await page.reload();
  const summary = page.getByText("Saved games (1)");
  await expect(summary).toBeVisible({ timeout: 15_000 });
  await summary.click();

  const download = page.waitForEvent("download");
  await page
    .locator(".vx-saved")
    .getByRole("button", { name: /^Download / })
    .click();
  expect(await pgn(await download)).toMatch(/1\. e4/);
});

async function pgn(download: Download): Promise<string> {
  const path = await download.path();
  if (!path) throw new Error("Missing PGN download");
  return readFile(path, "utf8");
}
