import { SanoTTS } from "sanotts-web";
import type { Language, ProgressCallback } from "../../contracts";
import { assetUrl } from "../../contracts/assets";

export interface SynthesizedSpeech {
  samples: Float32Array;
  sampleRate: number;
}

export interface SpeechSynthesizer {
  initialize(progress?: ProgressCallback): Promise<void>;
  synthesize(text: string, signal?: AbortSignal): Promise<SynthesizedSpeech>;
  dispose(): void;
}

const voices: Record<Language, string> = {
  en: "amy",
  it: "italian",
};

/**
 * Self-hosted sanoTTS voice. The runtime and voice weights are served from
 * public/runtime/tts and cached by the offline worker.
 */
export class SanoTtsSynthesizer implements SpeechSynthesizer {
  private tts?: SanoTTS;
  private base?: string;
  private initialization?: Promise<void>;
  private disposed = false;

  constructor(private readonly language: Language) {}

  initialize(progress?: ProgressCallback): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new Error("Speech output disposed"));
    }
    this.initialization ??= this.load(progress).catch((error: unknown) => {
      this.initialization = undefined;
      throw error;
    });
    return this.initialization;
  }

  private async load(progress?: ProgressCallback): Promise<void> {
    progress?.(0);
    const base = assetUrl("runtime/tts/");
    const tts = await SanoTTS.load({ assetBase: base });
    if (this.disposed) throw new Error("Speech output disposed");
    progress?.(0.5);
    await tts.loadVoice(voices[this.language], { voiceBase: base });
    if (this.disposed) throw new Error("Speech output disposed");
    this.tts = tts;
    this.base = base;
    progress?.(1);
  }

  async synthesize(
    text: string,
    signal?: AbortSignal,
  ): Promise<SynthesizedSpeech> {
    signal?.throwIfAborted();
    const tts = this.tts;
    const base = this.base;
    if (!tts || !base) throw new Error("Speech synthesizer is not initialized");
    const result = await tts.synthesize(text, {
      voice: voices[this.language],
      voiceBase: base,
    });
    signal?.throwIfAborted();
    return { samples: result.samples, sampleRate: result.sampleRate };
  }

  dispose(): void {
    this.disposed = true;
    this.tts = undefined;
  }
}
