import type { Language } from "../../src/contracts";
import { WhisperRecognizer } from "../../src/speech/recognition";

async function benchmark(
  language: Language,
  stimuli: { id: string; pcm: string }[],
) {
  const recognizer = new WhisperRecognizer(language);
  const started = performance.now();
  await recognizer.initialize();
  const initMs = performance.now() - started;
  try {
    const results = [];
    for (const { id, pcm } of stimuli) {
      const bytes = Uint8Array.from(atob(pcm), (value) => value.charCodeAt(0));
      const samples = new Float32Array(bytes.buffer);
      const result = await recognizer.transcribe({
        samples,
        sampleRate: 16000,
      });
      results.push({ ...result, id, durationSec: samples.length / 16000 });
    }
    return {
      initMs,
      crossOriginIsolated,
      results,
    };
  } finally {
    recognizer.dispose();
  }
}

Object.assign(window, { benchmark });
