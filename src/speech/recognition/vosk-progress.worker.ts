/**
 * Vosk ships a worker that downloads its wasm runtime and model itself.
 * This wrapper imports that worker and observes its responses so the app can
 * show real download progress without duplicating a multi-megabyte request.
 */

interface StartMessage {
  action: "start";
  workerUrl: string;
}

let state: "idle" | "loading" | "ready" = "idle";
let dispatching = false;
const pending: unknown[] = [];

function send(message: unknown): void {
  self.postMessage(message);
}

function installFetchProgress(): void {
  const originalFetch = self.fetch.bind(self);
  self.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await originalFetch(input, init);
    const total = Number(response.headers.get("Content-Length")) || 0;
    if (!response.body || total <= 0) return response;

    const url =
      typeof input === "string"
        ? input
        : input instanceof Request
          ? input.url
          : input.href;
    const reader = response.body.getReader();
    let loaded = 0;
    let reported = 0;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        loaded += value.byteLength;
        if (loaded - reported >= total / 100 || loaded >= total) {
          reported = loaded;
          send({ event: "progress", url, loaded, total });
        }
        controller.enqueue(value);
      },
      cancel(reason) {
        return reader.cancel(reason);
      },
    });
    return new Response(stream, {
      headers: response.headers,
      status: response.status,
      statusText: response.statusText,
    });
  };
}

async function start(workerUrl: string): Promise<void> {
  installFetchProgress();
  try {
    await import(/* @vite-ignore */ workerUrl);
    state = "ready";
    dispatching = true;
    for (const data of pending.splice(0)) {
      self.dispatchEvent(new MessageEvent("message", { data }));
    }
  } catch (error) {
    send({
      event: "error",
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    dispatching = false;
  }
}

self.addEventListener(
  "message",
  (event: MessageEvent<StartMessage | unknown>) => {
    if (dispatching) return;
    if (state === "ready") return;
    const data = event.data as StartMessage;
    if (state === "idle" && data?.action === "start" && data.workerUrl) {
      state = "loading";
      void start(data.workerUrl);
      return;
    }
    pending.push(event.data);
  },
);
