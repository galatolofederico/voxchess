import { assetUrl } from "../contracts/assets";

export interface OfflineSnapshot {
  state:
    | "checking"
    | "shell"
    | "downloading"
    | "ready"
    | "development"
    | "unavailable"
    | "error";
  available: boolean;
  bytes: number;
  total: number;
  error?: string;
}

type WorkerMessage = {
  type: "progress" | "complete" | "error";
  ready?: boolean;
  shellCached?: boolean;
  available?: boolean;
  bytes?: number;
  total?: number;
  error?: string;
};

let snapshot: OfflineSnapshot = {
  state: "checking",
  available: false,
  bytes: 0,
  total: 0,
};
let registration: Promise<ServiceWorkerRegistration> | undefined;
let listening = false;
let developmentCleanup: Promise<void> | undefined;
const devReloadKey = "voxchess:dev-service-worker-reset";
const listeners = new Set<() => void>();

export function getOfflineSnapshot(): OfflineSnapshot {
  return snapshot;
}

/**
 * Whether the app can be used. Assets download on first launch, and the app
 * stays behind a loading screen until they are cached. When the browser has
 * no service worker, the build has no runtime assets, or the dev server is
 * running, there is nothing to wait for.
 */
export function offlineSettled(status: OfflineSnapshot): boolean {
  return (
    status.state === "ready" ||
    status.state === "development" ||
    status.state === "unavailable" ||
    (status.state === "shell" && !status.available)
  );
}

export function subscribeOffline(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function update(patch: Partial<OfflineSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener();
}

async function activeOfflineWorker(): Promise<ServiceWorker> {
  const registered = await registration;
  if (!registered) throw new Error("Offline worker is unavailable");
  if (registered.active) return registered.active;
  let timeout: ReturnType<typeof setTimeout>;
  try {
    const ready = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error("Offline installation did not finish")),
          30_000,
        );
      }),
    ]);
    if (!ready.active) throw new Error("The offline worker did not activate");
    return ready.active;
  } finally {
    clearTimeout(timeout!);
  }
}

async function send(command: "status" | "download"): Promise<void> {
  try {
    const active = await activeOfflineWorker();
    const channel = new MessageChannel();
    let timeout: ReturnType<typeof setTimeout>;
    const armTimeout = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        channel.port1.close();
        update({
          state: "error",
          error: "The offline worker stopped responding",
        });
      }, 120_000);
    };
    armTimeout();
    channel.port1.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
      if (data.type === "progress") armTimeout();
      else {
        clearTimeout(timeout);
        channel.port1.close();
      }
      update({
        state:
          data.type === "progress"
            ? "downloading"
            : data.type === "error"
              ? "error"
              : data.ready
                ? "ready"
                : data.shellCached
                  ? "shell"
                  : "unavailable",
        bytes: data.bytes ?? snapshot.bytes,
        total: data.total ?? snapshot.total,
        available: data.available ?? snapshot.available,
        error: data.error,
      });
      if (
        command === "status" &&
        snapshot.state === "shell" &&
        snapshot.available
      )
        downloadOffline();
    };
    active.postMessage(command, [channel.port2]);
  } catch (error) {
    update({ state: "error", error: String(error) });
  }
}

export function initializeOffline(): void {
  if (registration) return;
  startOffline();
}

/**
 * A production preview served on the same origin can leave its service worker
 * behind when the origin later runs `vite`. That worker then serves stale
 * shell and engine files, which makes development fail in confusing ways.
 * Remove it, and reload once so the current page stops being controlled.
 */
async function clearDevelopmentServiceWorker(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const controlled = Boolean(navigator.serviceWorker.controller);
  let removed = false;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    const results = await Promise.all(
      registrations.map((candidate) => candidate.unregister()),
    );
    removed = results.some(Boolean);
  } catch {
    // Development cleanup is best-effort.
  }
  if (removed && "caches" in window) {
    try {
      const names = await caches.keys();
      await Promise.all(names.map((name) => caches.delete(name)));
    } catch {
      // Stale caches must not break development.
    }
  }
  if (controlled) {
    try {
      if (!sessionStorage.getItem(devReloadKey)) {
        sessionStorage.setItem(devReloadKey, "1");
        location.reload();
        return;
      }
    } catch {
      // Private browsing can reject sessionStorage; do not reload in a loop.
    }
  } else {
    try {
      sessionStorage.removeItem(devReloadKey);
    } catch {
      // Ignore unavailable sessionStorage.
    }
  }
}

function startOffline(): void {
  if (import.meta.env.DEV) {
    // Service workers are intentionally not registered by the dev server.
    // Say so plainly instead of reporting a missing production feature as an
    // error in the header.
    update({ state: "development" });
    developmentCleanup ??= clearDevelopmentServiceWorker().catch(
      () => undefined,
    );
    return;
  }
  if (!("serviceWorker" in navigator)) {
    update({ state: "unavailable" });
    return;
  }
  let attempt: Promise<ServiceWorkerRegistration>;
  try {
    attempt = navigator.serviceWorker.register(assetUrl("sw.js"));
  } catch (error) {
    update({ state: "error", error: String(error) });
    return;
  }
  registration = attempt;
  void attempt.catch(() => {
    if (registration === attempt) registration = undefined;
  });
  if (!listening) {
    listening = true;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (snapshot.state !== "downloading") void send("status");
    });
  }
  void send("status");
}

/** Retry registration and the asset download after a failure. */
export function retryOffline(): void {
  if (snapshot.state === "downloading") return;
  registration = undefined;
  update({
    state: "checking",
    available: false,
    bytes: 0,
    total: 0,
    error: undefined,
  });
  startOffline();
}

export function downloadOffline(): void {
  if (!snapshot.available || snapshot.state === "downloading") return;
  update({ state: "downloading", error: undefined });
  void send("download");
}
