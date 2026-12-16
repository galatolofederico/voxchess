import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { ttsAssets } from "./tts-assets.mjs";

export const engineAssets = ["engines/stockfish.js", "engines/stockfish.wasm"];
export const vadAssets = [
  "runtime/vad/silero_vad_v5.onnx",
  "runtime/vad/vad.worklet.bundle.min.js",
  "runtime/vad/ort-wasm-simd-threaded.mjs",
  "runtime/vad/ort-wasm-simd-threaded.wasm",
];
export const sha256 = (data) => createHash("sha256").update(data).digest("hex");

export async function inspectAsset(root, path, kind) {
  const data = await readFile(join(root, path));
  if (!data.length) throw new Error(`Empty asset: ${path}`);
  return { path, kind, bytes: data.length, sha256: sha256(data) };
}

export async function listFiles(root, prefix = "") {
  const filenames = await readdir(join(root, prefix), { withFileTypes: true });
  const result = await Promise.all(
    filenames.map((entry) => {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      return entry.isDirectory() ? listFiles(root, path) : [path];
    }),
  );
  return result.flat().sort();
}

export async function readTtsAssets(root) {
  return Promise.all(
    Object.entries(ttsAssets).map(async ([path, expected]) => {
      const asset = await inspectAsset(root, path, "speech");
      if (asset.sha256 !== expected) {
        throw new Error(`TTS asset checksum mismatch: ${path}`);
      }
      return asset;
    }),
  );
}
