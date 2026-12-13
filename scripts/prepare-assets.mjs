import { copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { engineAssets, vadAssets } from "./asset-inventory.mjs";

const root = new URL("..", import.meta.url);
const require = createRequire(root);
const vadRoot = dirname(require.resolve("@ricky0123/vad-web"));
const vadRequire = createRequire(join(vadRoot, "index.js"));
const ortRoot = dirname(vadRequire.resolve("onnxruntime-web"));
const stockfishRoot = dirname(require.resolve("stockfish/package.json"));
const stockfishBuild = "stockfish-17.1-lite-single-03e3232";
const publicRoot = resolve(import.meta.dirname, "../public");

async function copy(source, target) {
  const path = join(publicRoot, target);
  await mkdir(dirname(path), { recursive: true });
  await copyFile(source, path);
}

await Promise.all([
  ...engineAssets.map((target) =>
    copy(
      join(
        stockfishRoot,
        "src",
        `${stockfishBuild}.${target.split(".").at(-1)}`,
      ),
      target,
    ),
  ),
  ...vadAssets.map((target) => {
    const filename = target.split("/").at(-1);
    return copy(
      join(filename.startsWith("ort-") ? ortRoot : vadRoot, filename),
      target,
    );
  }),
  copy(join(stockfishRoot, "Copying.txt"), "engines/COPYING.txt"),
]);
if (process.argv.includes("--native-only")) process.exit(0);

const { prepareVoskAssets } = await import("./prepare-vosk.mjs");
await prepareVoskAssets();

const args = process.argv.slice(2);
if (!args.includes("--skip-audio")) {
  const python = process.env.VOXCHESS_PYTHON ?? "python3";
  const result = spawnSync(
    python,
    [
      new URL("generate_audio.py", import.meta.url).pathname,
      "--output",
      join(publicRoot, "audio"),
      ...args,
    ],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
await import("./verify-assets.mjs");
