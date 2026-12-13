import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { cpus } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox } from "@playwright/test";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { positions, stimuli } = await readJson(
  process.env.ASR_CORPUS ??
    new URL("../../tests/fixtures/asr-corpus.json", import.meta.url),
);
const humanManifest = process.env.ASR_HUMAN_MANIFEST;
if (humanManifest) {
  const extra = await readJson(humanManifest);
  stimuli.push(...extra.stimuli);
  Object.assign(positions, extra.positions);
}
const browserName = process.argv[2] ?? "chromium";
const browserType = { chromium, firefox }[browserName];
if (!browserType) throw new Error("Specify chromium or firefox");

const server = await createServer({
  root,
  base: "/voxchess/",
  configFile: false,
  logLevel: "silent",
  optimizeDeps: { include: ["@huggingface/transformers"] },
  server: { host: "127.0.0.1", port: 4175, hmr: false, watch: null },
});
await server.listen();
try {
  const url = new URL(
    "scripts/asr/benchmark.html",
    server.resolvedUrls.local[0],
  );
  const scoring = await loadScoring();
  const browser = await browserType.launch({
    executablePath: process.env.ASR_BROWSER_BINARY,
  });
  try {
    const report = [];
    for (const lang of ["en", "it"]) {
      const corpus = stimuli.filter((stimulus) => stimulus.lang === lang);
      const files = await Promise.all(corpus.map(prepare));
      const context = await browser.newContext({ serviceWorkers: "block" });
      try {
        const page = await context.newPage();
        const externalRequests = [];
        const failures = [];
        await page.route("**/*", (route) => {
          const target = new URL(route.request().url());
          if (target.origin === url.origin) return route.continue();
          externalRequests.push(target.href);
          return route.abort();
        });
        page.on("pageerror", (error) => failures.push(error.message));
        await page.goto(url.href);
        await page.waitForFunction(
          () => typeof window.benchmark === "function",
        );
        const result = await page.evaluate(
          ({ lang, files }) => window.benchmark(lang, files),
          { lang, files },
        );
        const rows = result.results.map((row, i) => {
          const {
            expected,
            position,
            source = "synthetic",
            transcript,
          } = corpus[i];
          return {
            ...row,
            source,
            target: transcript,
            expected,
            ...scoring?.(lang, row.text, position),
          };
        });
        report.push({
          lang,
          initMs: result.initMs,
          crossOriginIsolated: result.crossOriginIsolated,
          externalRequests,
          failures,
          metrics: summarize(rows, Boolean(scoring)),
          rows,
        });
      } finally {
        await context.close();
      }
    }
    console.log(
      JSON.stringify(
        {
          browser: browser.version(),
          browserName,
          cpu: cpus()[0]?.model,
          report,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

function run(binary, args, input) {
  const result = spawnSync(binary, args, { input, maxBuffer: 8 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${binary}: ${result.stderr}`);
  return result.stdout;
}

async function prepare(stimulus) {
  let audio;
  if (stimulus.source === "silence" || stimulus.source === "noise") {
    const samples = Buffer.alloc(16000 * 4);
    let seed = 193;
    for (let i = 0; i < samples.length && stimulus.source === "noise"; i += 4) {
      seed = (16807 * seed) % 2147483647;
      samples.writeFloatLE((seed / 2147483647 - 0.5) * 0.08, i);
    }
    return { id: stimulus.id, pcm: samples.toString("base64") };
  }
  if (stimulus.source === "jfk") {
    const url =
      "https://raw.githubusercontent.com/ggml-org/whisper.cpp/b0a11594aec50892a02cd8d129eee2dfe93a8bb8/samples/jfk.wav";
    const response = await fetch(url);
    if (!response.ok)
      throw new Error(
        `Could not download JFK benchmark sample (HTTP ${response.status})`,
      );
    audio = Buffer.from(await response.arrayBuffer());
    const checksum = createHash("sha256").update(audio).digest("hex");
    if (
      checksum !==
      "59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e"
    ) {
      throw new Error("JFK benchmark sample checksum mismatch");
    }
  } else if (stimulus.path) {
    audio = await readFile(resolve(stimulus.path));
  } else {
    audio = run("espeak-ng", [
      "--stdout",
      "-v",
      stimulus.voice ?? (stimulus.lang === "en" ? "en-us" : "it"),
      "-s",
      "150",
      stimulus.transcript,
    ]);
  }

  const decoded = run(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      "pipe:0",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-f",
      "f32le",
      "pipe:1",
    ],
    audio,
  );
  const pcm =
    stimulus.source === "jfk"
      ? decoded.subarray(2.7 * 64000, 6.7 * 64000)
      : decoded;
  if (pcm.length > 8 * 16000 * 4 || !pcm.length)
    throw new Error(`Invalid audio length for ${stimulus.id}`);
  return { id: stimulus.id, pcm: pcm.toString("base64") };
}

async function loadScoring() {
  if (
    !existsSync(resolve(root, "src/commands/index.ts")) ||
    !existsSync(resolve(root, "src/chess/index.ts"))
  ) {
    return undefined;
  }
  const { createCommandResolver } = await server.ssrLoadModule(
    "/src/commands/index.ts",
  );
  const { ChessGame } = await server.ssrLoadModule("/src/chess/index.ts");
  const resolvers = {
    en: createCommandResolver("en"),
    it: createCommandResolver("it"),
  };
  return (lang, text, position) => {
    const game = new ChessGame(positions[position]);
    const resolution = resolvers[lang].resolve(text, game.legalMoves());
    const command =
      resolution.status === "resolved" ? resolution.command : undefined;
    return {
      status: resolution.status,
      action: command?.kind === "move" ? command.uci : command?.kind,
      move: command?.kind === "move",
    };
  };
}

function words(text) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function wordErrors(expected, actual) {
  let previous = actual.map((_, index) => index + 1);
  previous.unshift(0);
  for (const [i, word] of expected.entries()) {
    const current = [i + 1];
    for (const [j, hypothesis] of actual.entries()) {
      current.push(
        Math.min(
          current[j] + 1,
          previous[j + 1] + 1,
          previous[j] + Number(word !== hypothesis),
        ),
      );
    }
    previous = current;
  }
  return previous[actual.length];
}

function summarize(rows, scored) {
  const warm = rows.filter((row) => row.inferenceMs > 0).slice(1);
  const latencies = warm.map((row) => row.inferenceMs).sort((a, b) => a - b);
  const percentile = (fraction) =>
    latencies[Math.ceil(fraction * latencies.length) - 1];
  const positives = rows.filter((row) => row.expected);
  const negatives = rows.filter((row) => !row.expected);
  const speech = rows.filter((row) => row.target);
  return {
    medianMs: percentile(0.5),
    p95Ms: percentile(0.95),
    realtimeFactor:
      warm.reduce((sum, row) => sum + row.inferenceMs, 0) /
      1000 /
      warm.reduce((sum, row) => sum + row.durationSec, 0),
    normalizedWordErrorRate:
      speech.reduce(
        (sum, row) => sum + wordErrors(words(row.target), words(row.text)),
        0,
      ) / speech.reduce((sum, row) => sum + words(row.target).length, 0),
    correctActions: scored
      ? positives.filter((row) => row.expected === row.action).length
      : null,
    positiveCases: positives.length,
    falseAcceptedMoves: scored
      ? negatives.filter((row) => row.move).length
      : null,
    negativeCases: negatives.length,
    wrongAcceptedActions: scored
      ? positives.filter((row) => row.action && row.action !== row.expected)
          .length
      : null,
  };
}
