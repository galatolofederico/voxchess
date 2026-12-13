import type { Language, SpeechRecognizer } from "../../src/contracts";
import { ChessGame } from "../../src/chess";
import { createCommandResolver } from "../../src/commands";
import {
  VoskRecognizer,
  WhisperRecognizer,
} from "../../src/speech/recognition";

interface Stimulus {
  id: string;
  pcm: string;
  fen?: string;
}

async function benchmark(
  language: Language,
  stimuli: Stimulus[],
  backend: "vosk" | "whisper",
) {
  const recognizer: SpeechRecognizer =
    backend === "vosk"
      ? new VoskRecognizer(language)
      : new WhisperRecognizer(language);
  const resolver = createCommandResolver(language);
  const started = performance.now();
  await recognizer.initialize();
  const initMs = performance.now() - started;
  try {
    const results = [];
    for (const { id, pcm, fen } of stimuli) {
      const bytes = Uint8Array.from(atob(pcm), (value) => value.charCodeAt(0));
      const samples = new Float32Array(bytes.buffer);
      const game = new ChessGame(fen);
      const legalMoves = game.legalMoves();
      const result = await recognizer.transcribe(
        { samples, sampleRate: 16000 },
        {
          legalMoves,
          positionRevision: game.position().revision,
          expectedCommands: [],
        },
      );
      const resolution = resolver.resolve(result.text, legalMoves);
      const command =
        resolution.status === "resolved" ? resolution.command : undefined;
      results.push({
        ...result,
        id,
        durationSec: samples.length / 16000,
        status: resolution.status,
        action: command?.kind === "move" ? command.uci : command?.kind,
        move: command?.kind === "move",
      });
    }
    return { initMs, crossOriginIsolated, results };
  } finally {
    recognizer.dispose();
  }
}

Object.assign(window, { benchmark });
