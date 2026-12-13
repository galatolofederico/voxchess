import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const model = "Xenova/whisper-tiny";
const revision = "5332fcc35e32a33b86612b9a57a89be7906102b1";
const modelHashes = {
  "config.json":
    "2b2e4e519084e0ea028b19b153f95202735a971870d6844aa26e559edd292e94",
  "generation_config.json":
    "68ac791fcb4999461a313472125042934656240ba1cba7d1c2627fcbb19ac24c",
  "preprocessor_config.json":
    "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
  "tokenizer.json":
    "27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566",
  "tokenizer_config.json":
    "2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce",
  "onnx/encoder_model_quantized.onnx":
    "fd9d995b9dcb0520f0dbf6cf68651af639fc385f594d9d876e69ca2802dc438e",
  "onnx/decoder_model_merged_quantized.onnx":
    "6c0c125986b007d2e3734bec84c18bda0152071b90b87fadac6d7764499927a0",
};
const runtimeHashes = {
  "ort-wasm-simd-threaded.jsep.mjs":
    "08fb86ec433c78bfb032c5d84a68b8e8e5a8d81268fa39e24314179a5767a5b9",
  "ort-wasm-simd-threaded.jsep.wasm":
    "c46655e8a94afc45338d4cb2b840475f88e5012d524509916e505079c00bfa39",
};

const modelAssets = Object.entries(modelHashes).map(([name, hash]) => ({
  path: `models/${model}/${name}`,
  hash,
  source: async () => {
    const url = `https://huggingface.co/${model}/resolve/${revision}/${name}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok || !response.body) {
      throw new Error(`Could not download ${url} (HTTP ${response.status})`);
    }
    return Readable.fromWeb(response.body);
  },
}));

const runtimeAssets = Object.entries(runtimeHashes).map(([name, hash]) => ({
  path: `runtime/asr/${name}`,
  hash,
  source: () =>
    createReadStream(
      join(projectRoot, "node_modules/@huggingface/transformers/dist", name),
    ),
}));

const assets = [...modelAssets, ...runtimeAssets];
export const asrAssetPaths = assets.map(({ path }) => path);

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

export async function prepareAsrAssets(
  publicDirectory = join(projectRoot, "public"),
) {
  for (const asset of assets) {
    const destination = join(publicDirectory, asset.path);
    if (await matches(destination, asset.hash)) continue;

    const partial = `${destination}.${randomUUID()}.partial`;
    await mkdir(dirname(destination), { recursive: true });
    try {
      await pipeline(
        await asset.source(),
        createWriteStream(partial, { flags: "wx" }),
      );
      if (!(await matches(partial, asset.hash))) {
        throw new Error(`ASR asset checksum mismatch for ${asset.path}`);
      }
      await rename(partial, destination);
    } finally {
      await rm(partial, { force: true });
    }
  }
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  await prepareAsrAssets(
    process.argv[2] ? resolve(process.argv[2]) : undefined,
  );
  console.log(`Prepared and verified ${assets.length} local ASR assets.`);
}
