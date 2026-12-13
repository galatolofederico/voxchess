import type { Language, RecognitionResult } from "../../contracts";

export type RecognitionRequest =
  | {
      kind: "initialize";
      modelRoot: string;
      runtimeRoot: string;
      language: Language;
    }
  | { kind: "transcribe"; id: number; samples: Float32Array };

export type RecognitionResponse =
  | { kind: "progress"; percent: number }
  | { kind: "ready" }
  | { kind: "result"; id: number; result: RecognitionResult }
  | { kind: "error"; id?: number; message: string };
