import type {
  AudioSegment,
  Language,
  RecognitionContext,
  RecognitionResult,
  SpeechRecognizer,
} from "../../contracts";
import { assetUrl } from "../../contracts/assets";
import type { RecognitionRequest, RecognitionResponse } from "./protocol";

interface Pending<T> {
  resolve(value: T): void;
  reject(error: unknown): void;
}

const initializationTimeoutMs = 180_000;
const inferenceTimeoutMs = 30_000;

function aborted(): DOMException {
  return new DOMException("Speech recognition cancelled", "AbortError");
}

export class WhisperRecognizer implements SpeechRecognizer {
  private worker?: Worker;
  private started?: Promise<void>;
  private initialization?: Pending<void>;
  private inference?: Pending<RecognitionResult> & {
    id: number;
    done: Promise<void>;
  };
  private nextId = 0;
  private disposed = false;

  constructor(
    private readonly language: Language,
    private readonly onProgress?: (percent: number) => void,
    private readonly createWorker: () => Worker = () =>
      new Worker(new URL("./whisper.worker.ts", import.meta.url), {
        type: "module",
      }),
  ) {}

  initialize(): Promise<void> {
    if (this.disposed) return Promise.reject(aborted());
    if (this.started) return this.started;

    const attempt = this.startWorker();
    this.started = attempt;
    void attempt.catch((error: unknown) => {
      if (this.started === attempt) this.stopWorker(error);
    });
    return attempt;
  }

  private async startWorker(): Promise<void> {
    const worker = this.createWorker();
    this.worker = worker;
    worker.onmessage = ({ data }: MessageEvent<RecognitionResponse>) => {
      if (this.worker === worker) this.receive(data);
    };
    worker.onerror = (event) => {
      if (this.worker === worker) {
        this.stopWorker(
          new Error(event.message || "Speech recognition worker failed"),
        );
      }
    };
    worker.onmessageerror = () => {
      if (this.worker === worker) {
        this.stopWorker(
          new Error("Speech recognition worker sent an unreadable message"),
        );
      }
    };
    const timer = setTimeout(
      () =>
        this.initialization?.reject(
          new Error("Speech recognition initialization timed out"),
        ),
      initializationTimeoutMs,
    );

    try {
      await new Promise<void>((resolve, reject) => {
        this.initialization = { resolve, reject };
        this.send({
          kind: "initialize",
          modelRoot: assetUrl("models/"),
          runtimeRoot: assetUrl("runtime/asr/"),
          language: this.language,
        });
      });
    } finally {
      clearTimeout(timer);
      if (this.worker === worker) this.initialization = undefined;
    }
  }

  async transcribe(
    audio: AudioSegment,
    _context?: RecognitionContext,
    signal?: AbortSignal,
  ): Promise<RecognitionResult> {
    if (this.disposed || signal?.aborted) throw aborted();
    if (audio.sampleRate !== 16000)
      throw new Error("Speech recognition requires 16 kHz audio");
    if (audio.samples.length > 8 * audio.sampleRate)
      throw new Error("Speech segments cannot exceed 8 seconds");
    // Prevent exact silence and near-silence from reaching the decoder, particularly in push-to-talk.
    if (!audio.samples.some((sample) => Math.abs(sample) >= 0.001)) {
      return { text: "", inferenceMs: 0 };
    }

    await this.waitFor(this.initialize(), signal);
    while (this.inference && !signal?.aborted && !this.disposed) {
      await this.waitFor(this.inference.done, signal);
    }
    if (this.disposed || signal?.aborted) throw aborted();

    const id = ++this.nextId;
    const samples = audio.samples.slice();
    let pending!: Pending<RecognitionResult>;
    const promise = new Promise<RecognitionResult>((resolve, reject) => {
      pending = { resolve, reject };
    });
    const timer = setTimeout(
      () => this.stopWorker(new Error("Speech recognition timed out")),
      inferenceTimeoutMs,
    );
    const done = promise
      .then(
        () => {},
        () => {},
      )
      .finally(() => {
        clearTimeout(timer);
        if (this.inference?.id === id) this.inference = undefined;
      });
    this.inference = { id, ...pending, done };
    try {
      this.send({ kind: "transcribe", id, samples }, [samples.buffer]);
    } catch (error) {
      pending.reject(error);
    }
    return this.waitFor(promise, signal);
  }

  private async waitFor<T>(
    promise: Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (!signal) return promise;
    if (signal.aborted) throw aborted();
    let cancel!: () => void;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          cancel = () => reject(aborted());
          signal.addEventListener("abort", cancel, { once: true });
        }),
      ]);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stopWorker(aborted());
  }

  private send(
    request: RecognitionRequest,
    transfer: Transferable[] = [],
  ): void {
    if (!this.worker)
      throw new Error("Speech recognition worker is unavailable");
    this.worker.postMessage(request, transfer);
  }

  private receive(message: RecognitionResponse): void {
    if (message.kind === "progress") {
      this.onProgress?.(message.percent);
    } else if (message.kind === "ready") {
      this.onProgress?.(100);
      this.initialization?.resolve();
    } else if (message.kind === "error" && message.id === undefined) {
      this.initialization?.reject(new Error(message.message));
    } else if (this.inference && message.id === this.inference.id) {
      if (message.kind === "result") this.inference.resolve(message.result);
      else this.inference.reject(new Error(message.message));
    }
  }

  private stopWorker(error: unknown): void {
    this.worker?.terminate();
    this.worker = undefined;
    this.started = undefined;
    this.initialization?.reject(error);
    this.initialization = undefined;
    this.inference?.reject(error);
  }
}

export class MockRecognizer implements SpeechRecognizer {
  constructor(private readonly transcript: string) {}

  async initialize(): Promise<void> {}

  async transcribe(
    _audio: AudioSegment,
    _context?: RecognitionContext,
    signal?: AbortSignal,
  ): Promise<RecognitionResult> {
    if (signal?.aborted) throw aborted();
    return { text: this.transcript, inferenceMs: 0 };
  }

  dispose(): void {}
}

export { VoskRecognizer } from "./vosk";
