import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { createGunzip } from "node:zlib";

const execute = promisify(execFile);
const packageUrl =
  "https://registry.npmjs.org/@lichess-org/vosk-browser/-/vosk-browser-0.0.3.tgz";
const packageHash =
  "4ffa35538ce5f0ab1d9ddad12553405f475e97c1fe734f8b4a5cfad2fec58fa4";
const runtime = {
  "vosk.worker.js":
    "24c215a4e2ab2288541596f43c8fd789b4c23c9a1ebe8e09e16da871176a82eb",
  "vosk.wasm":
    "e2a33196eacd6cd7d863392f877b9360664d7614ce97cddf9de5b5e637e2ccf9",
};
const models = {
  en: {
    id: "vosk-model-small-en-us-0.15",
    source: "30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498",
    tar: "545660a4816a82391cdfc9b29e9b4570873cf358ffe60b9f5688c24f56c2f894",
  },
  it: {
    id: "vosk-model-small-it-0.22",
    source: "9ec65e75861d1c6c2e457cccd932705340dcdf233f5b239f00733b4de0bf3267",
    tar: "35273b809ef29144209bc1158d5739a5ae92134a86882675481d06f2d0714ba7",
  },
};

export const voskAssetPaths = [
  ...Object.keys(runtime).map((name) => `runtime/asr-vosk/${name}`),
  ...Object.keys(models).map((language) => `models/vosk/${language}.bin`),
];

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

async function matchesArchive(path, expected) {
  const hash = createHash("sha256");
  try {
    await pipeline(createReadStream(path), createGunzip(), async (source) => {
      for await (const chunk of source) hash.update(chunk);
    });
  } catch (error) {
    if (
      error.code === "ENOENT" ||
      error.code === "Z_DATA_ERROR" ||
      error.code === "Z_BUF_ERROR"
    ) {
      return false;
    }
    throw error;
  }
  return hash.digest("hex") === expected;
}

async function download(url, path, hash) {
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok || !response.body) {
    throw new Error(`Could not download ${url} (HTTP ${response.status})`);
  }
  await pipeline(Readable.fromWeb(response.body), createWriteStream(path));
  if (!(await matches(path, hash)))
    throw new Error(`Vosk download checksum mismatch for ${url}`);
}

async function publish(source, path, expected, verify = matches) {
  if (!(await verify(source, expected)))
    throw new Error(`Vosk asset checksum mismatch for ${path}`);
  const partial = `${path}.${randomUUID()}.partial`;
  await mkdir(dirname(path), { recursive: true });
  try {
    await copyFile(source, partial);
    await rename(partial, path);
  } finally {
    await rm(partial, { force: true });
  }
}

export async function prepareVoskAssets(
  publicDirectory = resolve(import.meta.dirname, "../public"),
) {
  const temporary = await mkdtemp(join(tmpdir(), "voxchess-vosk-assets-"));
  const runtimeDirectory = join(publicDirectory, "runtime/asr-vosk");
  const modelDirectory = join(publicDirectory, "models/vosk");
  const python = process.env.VOXCHESS_PYTHON ?? "python3";
  try {
    const runtimeFiles = Object.entries(runtime);
    if (
      !(
        await Promise.all(
          runtimeFiles.map(([name, hash]) =>
            matches(join(runtimeDirectory, name), hash),
          ),
        )
      ).every(Boolean)
    ) {
      const archive = join(temporary, "worker.tgz");
      await download(packageUrl, archive, packageHash);
      await execute("tar", [
        "-xzf",
        archive,
        "-C",
        temporary,
        ...runtimeFiles.map(([name]) => `package/dist/${name}`),
      ]);
      await Promise.all(
        runtimeFiles.map(([name, hash]) =>
          publish(
            join(temporary, "package/dist", name),
            join(runtimeDirectory, name),
            hash,
          ),
        ),
      );
    }

    for (const [language, model] of Object.entries(models)) {
      // Keep compressed model bytes intact across hosts that mark .gz as transfer encoding.
      const path = join(modelDirectory, `${language}.bin`);
      if (await matchesArchive(path, model.tar)) continue;
      const archive = join(temporary, `${language}.zip`);
      const packed = join(temporary, `${language}.tar.gz`);
      await download(
        `https://alphacephei.com/vosk/models/${model.id}.zip`,
        archive,
        model.source,
      );
      await execute(python, [
        join(import.meta.dirname, "repack-vosk.py"),
        archive,
        packed,
      ]);
      await publish(packed, path, model.tar, matchesArchive);
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  await prepareVoskAssets();
  console.log(
    `Prepared and verified ${voskAssetPaths.length} local Vosk assets.`,
  );
}
