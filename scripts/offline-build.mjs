import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { inspectAsset, listFiles, sha256 } from "./asset-inventory.mjs";

export default function offlineBuild() {
  let directory;
  return {
    name: "voxchess-offline",
    apply: "build",
    configResolved(config) {
      directory = resolve(config.root, config.build.outDir);
    },
    transformIndexHtml() {
      return [
        {
          tag: "meta",
          attrs: {
            "http-equiv": "Content-Security-Policy",
            content:
              "default-src 'self'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'",
          },
          injectTo: "head-prepend",
        },
      ];
    },
    async closeBundle() {
      const all = await listFiles(directory);
      const shellPaths = all.filter(
        (path) =>
          !/^(audio|engines|models|runtime)\//.test(path) && path !== "sw.js",
      );
      const shell = await Promise.all(
        shellPaths.map((path) => inspectAsset(directory, path, "shell")),
      );
      let runtime = [];
      let complete = false;
      try {
        const { runtimeInventory } = await import("./verify-assets.mjs");
        runtime = await runtimeInventory(directory);
        complete = true;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        this.warn(
          "Runtime assets are incomplete. Run npm run assets before building a release.",
        );
      }
      const assets = [...shell, ...runtime];
      const worker = await readFile(
        new URL("offline-worker.js", import.meta.url),
        "utf8",
      );
      const version = sha256(JSON.stringify(assets) + worker).slice(0, 20);
      const manifest = JSON.stringify({ version, complete, assets });
      await writeFile(
        join(directory, "sw.js"),
        `self.voxChessManifest = ${manifest};\n${worker}`,
      );
    },
  };
}
