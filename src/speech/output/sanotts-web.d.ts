declare module "sanotts-web" {
  export interface SanoTtsSynthesisOptions {
    voice?: string;
    voiceBase?: string;
    lengthScale?: number;
    maxSeconds?: number;
  }

  export interface SanoTtsSynthesisResult {
    samples: Float32Array;
    sampleRate: number;
    phonemeCount: number;
    elapsedMs: number;
  }

  export interface SanoTtsLoadOptions {
    assetBase?: string;
  }

  export class SanoTTS {
    static load(options?: SanoTtsLoadOptions): Promise<SanoTTS>;
    loadVoice(
      key: string,
      options?: { voiceBase?: string },
    ): Promise<{ meta: unknown; front: Uint8Array; dec: Uint8Array }>;
    synthesize(
      text: string,
      options?: SanoTtsSynthesisOptions,
    ): Promise<SanoTtsSynthesisResult>;
  }

  export const KNOWN_VOICES: readonly {
    key: string;
    label: string;
    language: string;
    flag: string;
  }[];
  export const DEFAULT_ASSET_BASE: string;
}
