import type { Language } from "../../contracts";
import { speechTokens } from "./vocabulary";

export interface SpeechClip {
  path: string;
  durationMs: number;
  bytes: number;
  sha256: string;
}

export interface SpeechManifest {
  version: 1;
  language: Language;
  voice: string;
  sampleRate: 24000;
  clips: Record<string, SpeechClip>;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseSpeechManifest(
  data: unknown,
  language: Language,
): SpeechManifest {
  if (
    !record(data) ||
    data.version !== 1 ||
    data.language !== language ||
    data.sampleRate !== 24000 ||
    typeof data.voice !== "string" ||
    data.voice.length === 0 ||
    !record(data.clips)
  ) {
    throw new Error(`Invalid speech manifest for ${language}`);
  }

  const clips: Record<string, SpeechClip> = {};
  const required = speechTokens(language);
  if (Object.keys(data.clips).length !== required.length) {
    throw new Error(`Unexpected speech clip count for ${language}`);
  }

  for (const token of required) {
    const clip = data.clips[token];
    if (
      !record(clip) ||
      clip.path !== `${token}.wav` ||
      typeof clip.durationMs !== "number" ||
      !Number.isFinite(clip.durationMs) ||
      clip.durationMs <= 0 ||
      typeof clip.bytes !== "number" ||
      !Number.isSafeInteger(clip.bytes) ||
      clip.bytes <= 44 ||
      typeof clip.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(clip.sha256)
    ) {
      throw new Error(`Invalid speech clip ${language}/${token}`);
    }

    clips[token] = {
      path: clip.path,
      durationMs: clip.durationMs,
      bytes: clip.bytes,
      sha256: clip.sha256,
    };
  }
  return { version: 1, language, voice: data.voice, sampleRate: 24000, clips };
}
