import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, rename, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import {
  ttsAssetPaths,
  ttsRevision,
  ttsRuntime,
  ttsVoices,
} from "./tts-assets.mjs";

const root = new URL("..", import.meta.url);
const require = createRequire(root);
const publicRoot = resolve(import.meta.dirname, "../public");

async function matches(path, expected) {
  const hash = createHash("sha256");
  try {
    for await (const chunk of createReadStream(path)) hash.update(chunk);
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  return hash.digest("hex") === expected;
}

async function publish(partial, target, expected) {
  if (!(await matches(partial, expected)))
    throw new Error(`TTS asset checksum mismatch for ${target}`);
  await mkdir(dirname(target), { recursive: true });
  await rename(partial, target);
}

async function copyVerified(source, target, expected) {
  if (await matches(target, expected)) return;
  if (!(await matches(source, expected))) {
    throw new Error(`Unexpected TTS package file: ${source}`);
  }
  const partial = `${target}.${randomUUID()}.partial`;
  try {
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, partial);
    await publish(partial, target, expected);
  } finally {
    await rm(partial, { force: true });
  }
}

async function downloadVerified(url, target, expected) {
  if (await matches(target, expected)) return;
  const partial = `${target}.${randomUUID()}.partial`;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok || !response.body) {
      throw new Error(`Could not download ${url} (HTTP ${response.status})`);
    }
    await mkdir(dirname(target), { recursive: true });
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
    await publish(partial, target, expected);
  } finally {
    await rm(partial, { force: true });
  }
}

export async function prepareTtsAssets(publicDirectory = publicRoot) {
  const distRoot = dirname(require.resolve("sanotts-web"));
  for (const [name, hash] of Object.entries(ttsRuntime)) {
    await copyVerified(
      join(distRoot, name),
      join(publicDirectory, "runtime/tts", name),
      hash,
    );
  }
  for (const [voice, files] of Object.entries(ttsVoices)) {
    for (const [name, hash] of Object.entries(files)) {
      const url = `https://raw.githubusercontent.com/Ampixa/sanoTTS/${ttsRevision}/web/voices/${voice}/${name}`;
      await downloadVerified(
        url,
        join(publicDirectory, "runtime/tts/voices", voice, name),
        hash,
      );
    }
  }
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  await prepareTtsAssets();
  console.log(
    `Prepared and verified ${ttsAssetPaths.length} local TTS assets.`,
  );
}
