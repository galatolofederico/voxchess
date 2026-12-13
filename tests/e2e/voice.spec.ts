import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

declare global {
  interface Window {
    voxChessTestMicrophone: {
      context: AudioContext;
      destination: MediaStreamAudioDestinationNode;
    };
  }
}

async function emulateInput(page: Page) {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const destination = context.createMediaStreamDestination();
      window.voxChessTestMicrophone = {
        context,
        destination,
      };
      await context.resume();
      return destination.stream;
    };
  });
}

async function playIntoMicrophone(page: Page, name: string) {
  const clip = await readFile(
    new URL(`../fixtures/voice/${name}.wav`, import.meta.url),
  );
  await page.evaluate(async (data) => {
    const { context, destination } = window.voxChessTestMicrophone;
    const bytes = Uint8Array.from(atob(data), (character) =>
      character.charCodeAt(0),
    );
    const buffer = await context.decodeAudioData(bytes.buffer);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(destination);
    await new Promise<void>((resolve) => {
      source.onended = () => resolve();
      source.start();
    });
  }, clip.toString("base64"));
}

async function playVoiceMove(
  page: Page,
  language: "en" | "it",
  fixture: string,
  san: string,
  play: (name: string) => Promise<void>,
) {
  const status = page.getByTestId("session-status");
  const history = page.getByTestId("move-history");
  await play(fixture);
  await expect
    .poll(
      async () => {
        const state = await status.getAttribute("data-state");
        return (
          state === "awaiting-confirmation" ||
          (await history.innerText()).includes(san)
        );
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  if ((await status.getAttribute("data-state")) === "awaiting-confirmation") {
    await play(`${language}-confirm`);
  }
  await expect(history).toContainText(san, { timeout: 15_000 });
  await expect(status).toHaveAttribute("data-state", "listening", {
    timeout: 15_000,
  });
}

test("recognizes English commands through the hands-free pipeline", async ({
  page,
}) => {
  test.setTimeout(100_000);
  await emulateInput(page);
  await page.goto("./");
  await page.getByRole("button", { name: "Start game" }).click();
  const status = page.getByTestId("session-status");
  // Starting the game now waits for the voice model so the loading progress
  // can report every asset before play begins.
  await expect(status).toHaveAttribute("data-state", "listening", {
    timeout: 60_000,
  });
  await expect(status).toHaveAttribute("data-voice", "ready", {
    timeout: 60_000,
  });
  const play = (fixture: string) => playIntoMicrophone(page, fixture);
  await playVoiceMove(page, "en", "en-e2e4", "e4", play);
  await playVoiceMove(page, "en", "en-g1f3", "Nf3", play);
  await expect(page.getByTestId("latest-announcement")).toContainText(
    /from [a-h][1-8]/,
  );
});

test("plays Italian push-to-talk turns after an offline reload", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await emulateInput(page);
  await page.goto("./");
  await page.getByRole("button", { name: "Download offline assets" }).click();
  await expect(
    page.getByText("Offline ready", { exact: true }).first(),
  ).toBeVisible({
    timeout: 60_000,
  });
  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByLabel("Language").selectOption("it");
  await page.getByLabel("Modalità di input").selectOption("push-to-talk");
  await page.getByRole("button", { name: "Inizia partita" }).click();
  const status = page.getByTestId("session-status");
  await expect(status).toHaveAttribute("data-state", "listening", {
    timeout: 60_000,
  });
  await expect(status).toHaveAttribute("data-voice", "ready", {
    timeout: 60_000,
  });
  const button = page.getByRole("button", {
    name: "Premi per parlare",
  });
  const play = async (fixture: string) => {
    await button.hover();
    await page.mouse.down();
    await playIntoMicrophone(page, fixture);
    await page.mouse.up();
  };
  await playVoiceMove(page, "it", "it-d2d4", "d4", play);
  await playVoiceMove(page, "it", "it-g1f3", "Nf3", play);
  await expect(page.getByTestId("latest-announcement")).toContainText(
    /da [a-h][1-8]/,
  );
});

test("summarizes microphone levels, VAD events and finalized segments", async ({
  page,
}) => {
  test.setTimeout(80_000);
  await emulateInput(page);
  await page.goto("?mic=1");
  await expect(
    page.getByRole("heading", { name: "Microphone diagnostics" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Start microphone" }).click();
  const status = page.getByTestId("mic-status");
  await expect(status).toHaveAttribute("data-state", "listening", {
    timeout: 60_000,
  });
  await playIntoMicrophone(page, "en-e2e4");
  await expect(page.getByTestId("mic-events")).toContainText("speech_end", {
    timeout: 15_000,
  });
  await expect(page.getByTestId("mic-events")).toContainText(
    "vad_segment_ready",
  );
  await expect(page.getByTestId("mic-segments")).toContainText("Segment 1");
  await expect(page.getByTestId("mic-segments")).toContainText("Duration:");
  await expect(page.getByTestId("mic-asr-status")).toHaveAttribute(
    "data-state",
    "ready",
    { timeout: 60_000 },
  );
  const transcript = page.getByTestId("mic-transcript-1");
  await expect(transcript).toHaveAttribute("data-state", "done", {
    timeout: 45_000,
  });
  const transcriptText = page.getByTestId("mic-transcript-text-1");
  await expect(transcriptText).not.toBeEmpty();
  await expect(transcriptText).not.toHaveText("(no speech recognized)");
});
