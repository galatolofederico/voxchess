import type { Language, ProgressCallback, SpeechOutput } from "../../contracts";
import { assetUrl } from "../../contracts/assets";
import { parseSpeechManifest } from "./manifest";

export { parseSpeechManifest } from "./manifest";
export { moveTokens, speechTokens, tokenText } from "./vocabulary";

interface SpeechOutputOptions {
  volume?: number;
  spacingMs?: number;
  resumeTimeoutMs?: number;
  endGraceMs?: number;
}

export interface PlaybackTiming {
  requestedAt: number;
  scheduledStartAt: number;
  endedAt: number;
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
  private context?: AudioContext;
  private buffers = new Map<string, AudioBuffer>();
  private active?: AbortController;
  private gain?: GainNode;
  private disposed = false;
  private readonly spacing: number;
  private readonly volume: number;
  private readonly resumeTimeout: number;
  private readonly endGrace: number;
  lastTiming?: PlaybackTiming;

  constructor(
    private readonly language: Language,
    options: SpeechOutputOptions = {},
  ) {
    this.volume = Math.min(1, Math.max(0, options.volume ?? 1));
    this.spacing = Math.max(0, options.spacingMs ?? 35) / 1000;
    this.resumeTimeout = Math.max(0, options.resumeTimeoutMs ?? 1500);
    this.endGrace = Math.max(0, options.endGraceMs ?? 1000);
  }

  private getContext(): AudioContext {
    if (!this.context || this.context.state === "closed") {
      this.context = new AudioContext();
    }
    return this.context;
  }

  initialize(progress?: ProgressCallback): Promise<void> {
    if (this.disposed)
      return Promise.reject(new Error("Speech output disposed"));
    this.initialization ??= this.loadClips(progress).catch((error: unknown) => {
      this.initialization = undefined;
      throw error;
    });
    return this.initialization;
  }

  private async loadClips(progress?: ProgressCallback): Promise<void> {
    progress?.(0);
    const context = this.getContext();
    const manifestUrl = assetUrl(`audio/${this.language}/manifest.json`);
    const signal = this.resources.signal;
    const response = await fetchAsset(manifestUrl, signal);
    const manifest = parseSpeechManifest(await response.json(), this.language);
    const entries = Object.entries(manifest.clips);
    const total = entries.reduce((sum, [, clip]) => sum + clip.bytes, 0);
    let loaded = 0;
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
          loaded += clip.bytes;
        }),
      );
      progress?.(total ? Math.min(1, loaded / total) : 1);
    }
    signal.throwIfAborted();
    this.buffers = buffers;
    progress?.(1);
  }

  async resume(): Promise<void> {
    if (this.disposed) throw new Error("Speech output disposed");
    const context = this.getContext();
    if (context.state === "running" || context.state === "closed") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // Firefox keeps the context suspended and never settles resume() when
      // no audio device is available. Do not let that stall the whole game.
      await Promise.race([
        context.resume().catch(() => undefined),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, this.resumeTimeout);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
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

      const context = this.getContext();
      if (context.state !== "running") {
        // Playback would never advance without an audio device, so report a
        // silent announcement and let the session continue.
        this.lastTiming = {
          requestedAt,
          scheduledStartAt: performance.now(),
          endedAt: performance.now(),
        };
        return;
      }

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
    const context = this.getContext();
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
      let settled = false;
      const leadSeconds = 0.015;
      const scheduledStartAt = performance.now() + leadSeconds * 1000;
      const durationSeconds =
        buffers.reduce((total, buffer) => total + buffer.duration, 0) +
        this.spacing * Math.max(0, buffers.length - 1);
      let startAt = context.currentTime + leadSeconds;
      const clean = () => {
        signal.removeEventListener("abort", abort);
        clearTimeout(timer);
        for (const source of sources) {
          source.onended = null;
          source.disconnect();
        }
        gain.disconnect();
      };
      const succeed = () => {
        if (settled) return;
        settled = true;
        clean();
        resolve(scheduledStartAt);
      };
      const abort = () => {
        if (settled) return;
        settled = true;
        clean();
        reject(signal.reason);
        for (const source of scheduled) source.stop();
      };
      // Some browsers suspend the context mid-playback and then never emit
      // `ended`. Release the session once the clips could not possibly last.
      const timer = setTimeout(
        succeed,
        (leadSeconds + durationSeconds) * 1000 + this.endGrace,
      );

      signal.addEventListener("abort", abort, { once: true });
      sources.at(-1)!.onended = succeed;

      try {
        for (const [index, source] of sources.entries()) {
          source.start(startAt);
          scheduled.push(source);
          startAt += buffers[index].duration + this.spacing;
        }
      } catch (error) {
        if (!settled) {
          settled = true;
          clean();
          for (const source of scheduled) source.stop();
          reject(error);
        }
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
    if (this.context) {
      const context = this.context;
      this.context = undefined;
      void context.close().catch(() => undefined);
    }
  }
}
