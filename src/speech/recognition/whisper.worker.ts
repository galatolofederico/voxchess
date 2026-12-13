import { env, pipeline } from "@huggingface/transformers";
import type { AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import type { Language } from "../../contracts";
import type { RecognitionRequest, RecognitionResponse } from "./protocol";

const model = "Xenova/whisper-tiny";
const modelBytes = 43_622_127;
const languages: Record<Language, string> = { en: "english", it: "italian" };
let recognizer: AutomaticSpeechRecognitionPipeline | undefined;
let language = languages.en;

function send(message: RecognitionResponse): void {
  self.postMessage(message);
}

self.onmessage = async ({ data }: MessageEvent<RecognitionRequest>) => {
  try {
    if (data.kind === "initialize") {
      const modelRoot = new URL(data.modelRoot);
      const runtimeRoot = new URL(data.runtimeRoot);
      if (
        modelRoot.origin !== self.location.origin ||
        runtimeRoot.origin !== self.location.origin
      ) {
        throw new Error("ASR assets must use the VoxChess origin");
      }

      language = languages[data.language];
      env.allowRemoteModels = false;
      env.allowLocalModels = true;
      env.localModelPath = modelRoot.href;
      env.useBrowserCache = false;
      const wasm = env.backends.onnx.wasm;
      if (!wasm) throw new Error("ONNX Runtime WebAssembly is unavailable");
      wasm.wasmPaths = runtimeRoot.href;
      wasm.numThreads = 1;
      wasm.proxy = false;

      const loaded = new Map<string, number>();
      recognizer = await pipeline<"automatic-speech-recognition">(
        "automatic-speech-recognition",
        model,
        {
          local_files_only: true,
          device: "wasm",
          dtype: "q8",
          progress_callback(progress) {
            if (progress.status === "progress") {
              loaded.set(progress.file, progress.loaded);
              const bytes = [...loaded.values()].reduce(
                (total, size) => total + size,
                0,
              );
              send({
                kind: "progress",
                percent: Math.min(99, (bytes / modelBytes) * 100),
              });
            }
          },
        },
      );
      send({ kind: "ready" });
      return;
    }

    if (!recognizer) throw new Error("Speech recognition has not initialized");
    const start = performance.now();
    const result = await recognizer(data.samples, {
      language,
      task: "transcribe",
      max_new_tokens: 32,
    });
    if (Array.isArray(result)) throw new Error("Expected one transcription");
    send({
      kind: "result",
      id: data.id,
      result: {
        text: result.text.trim(),
        inferenceMs: performance.now() - start,
      },
    });
  } catch (error) {
    send({
      kind: "error",
      id: data.kind === "transcribe" ? data.id : undefined,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
