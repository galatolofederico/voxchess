import type { Language, SpeechOutput } from "../../contracts";
import { assetUrl } from "../../contracts/assets";
import { parseSpeechManifest } from "./manifest";

export { parseSpeechManifest } from "./manifest";
export { moveTokens, speechTokens, tokenText } from "./vocabulary";

interface SpeechOutputOptions {
  volume?: number;
  spacingMs?: number;
}

export interface PlaybackTiming {
  requestedAt: number;
  scheduledStartAt: number;
  endedAt: number;
}

let sharedContext: AudioContext | undefined;

function getContext(): AudioContext {
  if (!sharedContext || sharedContext.state === "closed") {
    sharedContext = new AudioContext();
  }
  return sharedContext;
}

function waitWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      promise.catch(() => {});
      reject(signal.reason);
      return;
    }
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", abort);
    });
  });
}

async function fetchAsset(url: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Speech asset unavailable: ${url}`);
  return response;
}

export class WebAudioSpeechOutput implements SpeechOutput {
  private readonly resources = new AbortController();
  private initialization?: Promise<void>;
  private buffers = new Map<string, AudioBuffer>();
  private active?: AbortController;
  private gain?: GainNode;
  private disposed = false;
  private readonly spacing: number;
  private readonly volume: number;
  lastTiming?: PlaybackTiming;

  constructor(
    private readonly language: Language,
    options: SpeechOutputOptions = {},
  ) {
    this.volume = Math.min(1, Math.max(0, options.volume ?? 1));
    this.spacing = Math.max(0, options.spacingMs ?? 35) / 1000;
  }

  initialize(): Promise<void> {
    if (this.disposed)
      return Promise.reject(new Error("Speech output disposed"));
    this.initialization ??= this.loadClips().catch((error: unknown) => {
      this.initialization = undefined;
      throw error;
    });
    return this.initialization;
  }

  private async loadClips(): Promise<void> {
    const context = getContext();
    const manifestUrl = assetUrl(`audio/${this.language}/manifest.json`);
    const signal = this.resources.signal;
    const response = await fetchAsset(manifestUrl, signal);
    const manifest = parseSpeechManifest(await response.json(), this.language);
    const entries = Object.entries(manifest.clips);
    const buffers = new Map<string, AudioBuffer>();
    for (let offset = 0; offset < entries.length; offset += 8) {
      signal.throwIfAborted();
      await Promise.all(
        entries.slice(offset, offset + 8).map(async ([token, clip]) => {
          const url = new URL(clip.path, manifestUrl).href;
          const file = await (await fetchAsset(url, signal)).arrayBuffer();
          if (file.byteLength !== clip.bytes) {
            throw new Error(`Incorrect speech clip size: ${url}`);
          }
          buffers.set(token, await context.decodeAudioData(file));
        }),
      );
    }
    signal.throwIfAborted();
    this.buffers = buffers;
  }

  async resume(): Promise<void> {
    if (this.disposed) throw new Error("Speech output disposed");
    const context = getContext();
    if (context.state !== "running") await context.resume();
  }

  async speak(tokens: readonly string[], signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (this.disposed) throw new Error("Speech output disposed");
    this.stop();
    if (tokens.length === 0) return;

    const active = new AbortController();
    const cancel = () => active.abort(signal?.reason);
    this.active = active;
    signal?.addEventListener("abort", cancel, { once: true });
    const requestedAt = performance.now();

    try {
      await waitWithAbort(this.initialize(), active.signal);
      active.signal.throwIfAborted();
      await waitWithAbort(this.resume(), active.signal);
      active.signal.throwIfAborted();

      const buffers = tokens.map((token) => {
        const buffer = this.buffers.get(token);
        if (!buffer) throw new Error(`Unknown speech token: ${token}`);
        return buffer;
      });
      const scheduledStartAt = await this.play(buffers, active.signal);
      this.lastTiming = {
        requestedAt,
        scheduledStartAt,
        endedAt: performance.now(),
      };
    } finally {
      signal?.removeEventListener("abort", cancel);
      if (this.active === active) this.active = undefined;
    }
  }

  private play(
    buffers: readonly AudioBuffer[],
    signal: AbortSignal,
  ): Promise<number> {
    const context = getContext();
    const gain = (this.gain ??= context.createGain());
    gain.gain.value = this.volume;
    gain.connect(context.destination);

    const sources = buffers.map((buffer) => {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      return source;
    });

    return new Promise((resolve, reject) => {
      const scheduled: AudioBufferSourceNode[] = [];
      const clean = () => {
        signal.removeEventListener("abort", abort);
        for (const source of sources) {
          source.onended = null;
          source.disconnect();
        }
        gain.disconnect();
      };
      const abort = () => {
        clean();
        reject(signal.reason);
        for (const source of scheduled) source.stop();
      };

      signal.addEventListener("abort", abort, { once: true });
      const leadSeconds = 0.015;
      const scheduledStartAt = performance.now() + leadSeconds * 1000;
      let startAt = context.currentTime + leadSeconds;
      sources.at(-1)!.onended = () => {
        clean();
        resolve(scheduledStartAt);
      };

      try {
        for (const [index, source] of sources.entries()) {
          source.start(startAt);
          scheduled.push(source);
          startAt += buffers[index].duration + this.spacing;
        }
      } catch (error) {
        clean();
        for (const source of scheduled) source.stop();
        reject(error);
      }
    });
  }

  stop(): void {
    this.active?.abort();
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.resources.abort();
    this.buffers.clear();
  }
}
