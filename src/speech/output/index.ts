import type { Language, ProgressCallback, SpeechOutput } from "../../contracts";
import { SanoTtsSynthesizer } from "./tts";
import type { SpeechSynthesizer } from "./tts";
import { speechText } from "./vocabulary";

export { moveTokens, speechText, speechTokens, tokenText } from "./vocabulary";
export type { SpeechSynthesizer, SynthesizedSpeech } from "./tts";

export interface WebAudioSpeechOutputOptions {
  volume?: number;
  resumeTimeoutMs?: number;
  endGraceMs?: number;
  synthesizer?: SpeechSynthesizer;
}

export interface PlaybackTiming {
  requestedAt: number;
  scheduledStartAt: number;
  endedAt: number;
}

const MAX_CACHED_UTTERANCES = 64;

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

export class WebAudioSpeechOutput implements SpeechOutput {
  private readonly resources = new AbortController();
  private readonly synthesizer: SpeechSynthesizer;
  private initialization?: Promise<void>;
  private context?: AudioContext;
  private buffers = new Map<string, AudioBuffer>();
  private pending = new Map<string, Promise<AudioBuffer>>();
  private active?: AbortController;
  private gain?: GainNode;
  private disposed = false;
  private readonly volume: number;
  private readonly resumeTimeout: number;
  private readonly endGrace: number;
  lastTiming?: PlaybackTiming;

  constructor(
    private readonly language: Language,
    options: WebAudioSpeechOutputOptions = {},
  ) {
    this.volume = Math.min(1, Math.max(0, options.volume ?? 1));
    this.resumeTimeout = Math.max(0, options.resumeTimeoutMs ?? 1500);
    this.endGrace = Math.max(0, options.endGraceMs ?? 1000);
    this.synthesizer =
      options.synthesizer ?? new SanoTtsSynthesizer(this.language);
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
    this.initialization ??= waitWithAbort(
      this.synthesizer.initialize(progress),
      this.resources.signal,
    ).catch((error: unknown) => {
      this.initialization = undefined;
      throw error;
    });
    return this.initialization;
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

      const text = speechText(this.language, tokens);
      const buffer = await this.bufferFor(text, active.signal);
      active.signal.throwIfAborted();
      const scheduledStartAt = await this.play(buffer, active.signal);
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

  private remember(text: string, buffer: AudioBuffer): void {
    this.buffers.set(text, buffer);
    if (this.buffers.size > MAX_CACHED_UTTERANCES) {
      const oldest = this.buffers.keys().next().value;
      if (oldest !== undefined) this.buffers.delete(oldest);
    }
  }

  private bufferFor(text: string, signal: AbortSignal): Promise<AudioBuffer> {
    const cached = this.buffers.get(text);
    if (cached) {
      this.buffers.delete(text);
      this.buffers.set(text, cached);
      return Promise.resolve(cached);
    }
    let pending = this.pending.get(text);
    if (!pending) {
      pending = (async () => {
        const speech = await this.synthesizer.synthesize(text);
        if (this.disposed) throw new Error("Speech output disposed");
        const context = this.getContext();
        const buffer = context.createBuffer(
          1,
          speech.samples.length,
          speech.sampleRate,
        );
        buffer.getChannelData(0).set(speech.samples);
        if (this.disposed) throw new Error("Speech output disposed");
        this.remember(text, buffer);
        return buffer;
      })().finally(() => {
        if (this.pending.get(text) === pending) this.pending.delete(text);
      });
      this.pending.set(text, pending);
    }
    return waitWithAbort(pending, signal);
  }

  private play(buffer: AudioBuffer, signal: AbortSignal): Promise<number> {
    const context = this.getContext();
    const gain = (this.gain ??= context.createGain());
    gain.gain.value = this.volume;
    gain.connect(context.destination);

    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);

    return new Promise((resolve, reject) => {
      let settled = false;
      let started = false;
      const leadSeconds = 0.015;
      const scheduledStartAt = performance.now() + leadSeconds * 1000;
      const durationSeconds = buffer.duration;
      const clean = () => {
        signal.removeEventListener("abort", abort);
        clearTimeout(timer);
        source.onended = null;
        source.disconnect();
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
        if (started) source.stop();
        reject(signal.reason);
      };
      // Some browsers suspend the context mid-playback and then never emit
      // `ended`. Release the session once the audio could not possibly last.
      const timer = setTimeout(
        succeed,
        (leadSeconds + durationSeconds) * 1000 + this.endGrace,
      );

      signal.addEventListener("abort", abort, { once: true });
      source.onended = succeed;

      try {
        source.start(context.currentTime + leadSeconds);
        started = true;
      } catch (error) {
        if (!settled) {
          settled = true;
          clean();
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
    this.pending.clear();
    this.synthesizer.dispose();
    if (this.context) {
      const context = this.context;
      this.context = undefined;
      void context.close().catch(() => undefined);
    }
  }
}
