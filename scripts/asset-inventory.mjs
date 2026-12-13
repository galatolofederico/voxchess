import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

export const engineAssets = ["engines/stockfish.js", "engines/stockfish.wasm"];
export const vadAssets = [
  "runtime/vad/silero_vad_v5.onnx",
  "runtime/vad/vad.worklet.bundle.min.js",
  "runtime/vad/ort-wasm-simd-threaded.mjs",
  "runtime/vad/ort-wasm-simd-threaded.wasm",
];
export const languages = ["en", "it"];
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

export async function readAudioAssets(root, language) {
  const base = `audio/${language}`;
  const manifestPath = `${base}/manifest.json`;
  const manifest = JSON.parse(await readFile(join(root, manifestPath), "utf8"));
  if (
    manifest.version !== 1 ||
    manifest.language !== language ||
    !manifest.clips
  ) {
    throw new Error(`Invalid audio manifest: ${manifestPath}`);
  }
  const required = Array.from("abcdefgh", (file) =>
    Array.from({ length: 8 }, (_, rank) => `${file}${rank + 1}`),
  ).flat();
  required.push(
    "pawn",
    "knight",
    "bishop",
    "rook",
    "queen",
    "king",
    "from",
    "to",
    "takes",
    "promotes_to",
    "check",
    "checkmate",
    "castle_kingside",
    "castle_queenside",
    "en_passant",
    "your_turn",
    "illegal_move",
    "please_repeat",
    "which_piece",
    "which_promotion",
    "move_confirmed",
    "game_over",
    "you_win",
    "you_lose",
    "draw",
    "ready",
    "game_started",
    "move_undone",
    "confirm",
    "cancelled",
    "say_ready",
    "no_move",
    "help",
    "error",
    "confirm_new_game",
    "confirm_resign",
  );
  for (const token of required) {
    if (!Object.hasOwn(manifest.clips, token))
      throw new Error(`Missing ${language} token: ${token}`);
  }
  const assets = await Promise.all(
    Object.entries(manifest.clips).map(async ([token, clip]) => {
      if (
        !/^[a-z0-9_]+$/.test(token) ||
        clip.path !== `${token}.wav` ||
        !(clip.durationMs > 0)
      ) {
        throw new Error(`Invalid clip: ${language}/${token}`);
      }
      const asset = await inspectAsset(root, `${base}/${clip.path}`, "speech");
      if (asset.bytes !== clip.bytes || asset.sha256 !== clip.sha256) {
        throw new Error(`Clip checksum mismatch: ${asset.path}`);
      }
      return asset;
    }),
  );
  return [await inspectAsset(root, manifestPath, "speech"), ...assets];
}
