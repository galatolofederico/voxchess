const manifest = self.voxChessManifest;
const scope = self.registration.scope;
const cacheName = `voxchess:${scope}:${manifest.version}`;
const indexUrl = new URL("index.html", scope).href;
const shell = manifest.assets.filter(({ kind }) => kind === "shell");
const runtime = manifest.assets.filter(({ kind }) => kind !== "shell");
const assetUrls = new Set(
  manifest.assets.map(({ path }) => new URL(path, scope).href),
);
let download;
const observers = new Set();

async function cacheVerified(cache, asset) {
  const url = new URL(asset.path, scope).href;
  if (await cache.match(url)) return;
  const response = await fetch(url, { cache: "reload", redirect: "error" });
  if (!response.ok)
    throw new Error(`${asset.path} returned HTTP ${response.status}`);
  const data = await response.clone().arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const digest = Array.from(hash, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  if (data.byteLength !== asset.bytes || digest !== asset.sha256) {
    throw new Error(`Verification failed for ${asset.path}`);
  }
  await cache.put(url, response);
}

async function cacheStatus(cache) {
  const matches = await Promise.all(
    manifest.assets.map(async (asset) => ({
      asset,
      cached: !!(await cache.match(new URL(asset.path, scope).href)),
    })),
  );
  const shellCached = matches.every(
    ({ asset, cached }) => asset.kind !== "shell" || cached,
  );
  const bytes = matches.reduce(
    (total, { asset, cached }) =>
      total + (asset.kind !== "shell" && cached ? asset.bytes : 0),
    0,
  );
  const total = runtime.reduce((sum, asset) => sum + asset.bytes, 0);
  return {
    shellCached,
    ready:
      manifest.complete && shellCached && matches.every(({ cached }) => cached),
    available: manifest.complete,
    bytes,
    total,
  };
}

function publish(message) {
  for (const port of observers) port.postMessage(message);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      for (const asset of shell) await cacheVerified(cache, asset);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter(
            (name) =>
              name.startsWith(`voxchess:${scope}:`) && name !== cacheName,
          )
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const isHome =
    request.mode === "navigate" &&
    [scope, indexUrl].includes(request.url.split(/[?#]/)[0]);
  const key = isHome ? indexUrl : request.url;
  if (!assetUrls.has(key)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName);
      return (await cache.match(key)) ?? fetch(request);
    })(),
  );
});

self.addEventListener("message", (event) => {
  const [port] = event.ports;
  if (!port) return;
  if (event.data === "status") {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(cacheName);
        port.postMessage({ type: "complete", ...(await cacheStatus(cache)) });
      })(),
    );
  }
  if (event.data !== "download") return;
  observers.add(port);
  download ??= (async () => {
    let cache;
    try {
      if (!manifest.complete)
        throw new Error("Runtime assets are missing from this build");
      cache = await caches.open(cacheName);
      let bytes = (await cacheStatus(cache)).bytes;
      const total = runtime.reduce((sum, asset) => sum + asset.bytes, 0);
      publish({ type: "progress", bytes, total });
      for (const asset of runtime) {
        if (await cache.match(new URL(asset.path, scope).href)) continue;
        await cacheVerified(cache, asset);
        bytes += asset.bytes;
        publish({ type: "progress", bytes, total, kind: asset.kind });
      }
      publish({ type: "complete", ...(await cacheStatus(cache)) });
    } catch (error) {
      publish({
        type: "error",
        ...(cache ? await cacheStatus(cache) : {}),
        error: String(error),
      });
    } finally {
      observers.clear();
      download = undefined;
    }
  })();
  event.waitUntil(download);
});
