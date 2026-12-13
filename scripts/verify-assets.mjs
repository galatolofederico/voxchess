import { resolve } from "node:path";
import {
  engineAssets,
  inspectAsset,
  languages,
  readAudioAssets,
  vadAssets,
} from "./asset-inventory.mjs";
import { voskAssetPaths } from "./prepare-vosk.mjs";

export async function runtimeInventory(root) {
  const groups = await Promise.all([
    ...languages.map((language) => readAudioAssets(root, language)),
    Promise.all(engineAssets.map((path) => inspectAsset(root, path, "engine"))),
    Promise.all(vadAssets.map((path) => inspectAsset(root, path, "model"))),
    Promise.all(
      voskAssetPaths.map((path) => inspectAsset(root, path, "model")),
    ),
  ]);
  return groups
    .flat()
    .sort((first, second) => first.path.localeCompare(second.path, "en"));
}

if (
  (process.argv[1] &&
    resolve(process.argv[1]) === new URL(import.meta.url).pathname) ||
  process.argv[1]?.endsWith("prepare-assets.mjs")
) {
  const assets = await runtimeInventory(
    resolve(import.meta.dirname, "../public"),
  );
  const bytes = assets.reduce((total, asset) => total + asset.bytes, 0);
  console.log(
    `Verified ${assets.length} runtime assets (${(bytes / 1e6).toFixed(1)} MB)`,
  );
}
