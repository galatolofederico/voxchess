import { assetUrl } from "../contracts/assets";

export interface OfflineSnapshot {
  state:
    | "checking"
    | "shell"
    | "downloading"
    | "ready"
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
const listeners = new Set<() => void>();

export function getOfflineSnapshot(): OfflineSnapshot {
  return snapshot;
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

function startOffline(): void {
  if (import.meta.env.DEV || !("serviceWorker" in navigator)) {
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

/** Retry service-worker registration after a failed or blocked install. */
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
