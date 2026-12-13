import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const revision = "f9512ef9aff391026813a56855dd086cb72a2d58";
const expected =
  "53a1eb6b34fc5b48965bed53b7d249f414f167a9f3ac94bf1b139eee47ab68a6";
const archiveUrl = `https://codeload.github.com/nmrugg/stockfish.js/tar.gz/${revision}`;
const output = resolve(import.meta.dirname, "../public/engines");
const temporary = await mkdtemp(join(tmpdir(), "voxchess-stockfish-"));

function tar(args) {
  const operation = spawnSync("tar", args, { stdio: "inherit" });
  if (operation.error) throw operation.error;
  if (operation.status !== 0)
    throw new Error(`tar exited with status ${operation.status}`);
}

try {
  let archive = process.argv[2];
  if (!archive) {
    archive = join(temporary, "upstream.tar.gz");
    const response = await fetch(archiveUrl, {
      signal: AbortSignal.timeout(240_000),
    });
    if (!response.ok || !response.body)
      throw new Error(`Stockfish source HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(archive));
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  if (hash.digest("hex") !== expected)
    throw new Error("Stockfish source checksum mismatch");

  tar(["-xf", archive, "-C", temporary]);
  const source = `stockfish.js-${revision}`;
  await mkdir(output, { recursive: true });
  tar([
    "--exclude=*.wasm",
    "--exclude=src/stockfish*.js",
    "--exclude=*/src/stockfish*.js",
    "-czf",
    join(output, "stockfish-17.1-source.tar.gz"),
    "-C",
    temporary,
    source,
  ]);
  console.log(
    "Prepared Stockfish GPL corresponding source with build scripts and NNUE files.",
  );
} finally {
  await rm(temporary, { recursive: true, force: true });
}
