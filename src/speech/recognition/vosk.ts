import type {
  AudioSegment,
  CommandResolver,
  Language,
  RecognitionContext,
  RecognitionResult,
  SpeechRecognizer,
} from "../../contracts";
import { assetUrl } from "../../contracts/assets";
import { createCommandResolver } from "../../commands";
import { voskChessGrammar } from "./vosk-grammar";

interface VoskWord {
  word: string;
  conf: number;
}

export interface VoskTranscript {
  text?: string;
  result?: VoskWord[];
}

type WorkerReply =
  | { event: "load"; result: boolean }
  | { event: "progress"; url: string; loaded: number; total: number }
  | { event: "result"; recognizerId: string; result: VoskTranscript }
  | {
      event: "partialresult";
      recognizerId: string;
      result?: VoskTranscript;
    }
  | { event: "error"; recognizerId?: string; error: string };

type WorkerAction =
  | { action: "set"; key: "logLevel"; value: number }
  | { action: "set"; key: "words"; value: boolean; recognizerId: string }
  | { action: "load"; wasmUrl: string; modelUrl: string }
  | {
      action: "create";
      recognizerId: string;
      sampleRate: number;
      grammar?: string;
    }
  | {
      action: "audioChunk";
      recognizerId: string;
      data: Float32Array;
      sampleRate: number;
    }
  | { action: "remove"; recognizerId: string };

interface WorkerExchange {
  resolve(reply: WorkerReply): void;
  reject(error: Error): void;
  accepts(reply: WorkerReply): boolean;
}

const cancelled = () =>
  new DOMException("Speech recognition cancelled", "AbortError");

async function untilAborted<T>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) return promise;
  signal.throwIfAborted();
  let cancel!: () => void;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        cancel = () => reject(cancelled());
        signal.addEventListener("abort", cancel, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

function defaultWorker(): Worker {
  const worker = new Worker(
    new URL("./vosk-progress.worker.ts", import.meta.url),
    { type: "module" },
  );
  worker.postMessage({
    action: "start",
    workerUrl: assetUrl("runtime/asr-vosk/vosk.worker.js"),
  });
  return worker;
}

class VoskWorker {
  private exchange?: WorkerExchange;
  private sequence = 0;
  private failure?: Error;

  constructor(
    private readonly worker: Worker,
    private readonly onProgress?: (
      url: string,
      loaded: number,
      total: number,
    ) => void,
  ) {
    worker.onmessage = ({ data }: MessageEvent<WorkerReply | undefined>) => {
      if (!data) return;
      if (data.event === "error") this.dispose(new Error(data.error));
      else if (data.event === "progress")
        this.onProgress?.(data.url, data.loaded, data.total);
      else if (this.exchange?.accepts(data)) this.exchange.resolve(data);
    };
    worker.onerror = (error) =>
      this.dispose(new Error(error.message || "Vosk worker failed"));
    worker.onmessageerror = () =>
      this.dispose(new Error("Vosk worker sent an unreadable message"));
  }

  async load(language: Language): Promise<void> {
    this.worker.postMessage({
      action: "set",
      key: "logLevel",
      value: -2,
    } satisfies WorkerAction);
    const reply = await this.request(
      {
        action: "load",
        wasmUrl: assetUrl("runtime/asr-vosk/vosk.wasm"),
        modelUrl: assetUrl(`models/vosk/${language}.bin`),
      },
      (message) => message.event === "load",
      180_000,
    );
    if (reply.event !== "load" || !reply.result)
      throw new Error("Vosk model failed to load");
  }

  async transcribe(
    audio: AudioSegment,
    grammar?: string,
  ): Promise<VoskTranscript> {
    const recognizerId = `segment-${++this.sequence}`;
    const { sampleRate } = audio;
    const data = audio.samples.map((sample) => sample * 32768);
    this.worker.postMessage({
      action: "create",
      recognizerId,
      sampleRate,
      grammar,
    } satisfies WorkerAction);
    this.worker.postMessage({
      action: "set",
      key: "words",
      value: true,
      recognizerId,
    } satisfies WorkerAction);
    const interim = await this.request(
      { action: "audioChunk", recognizerId, data, sampleRate },
      (message) =>
        (message.event === "partialresult" || message.event === "result") &&
        message.recognizerId === recognizerId,
      30_000,
      [data.buffer],
    );
    const final = await this.request(
      { action: "remove", recognizerId },
      (message) =>
        message.event === "result" && message.recognizerId === recognizerId,
      30_000,
    );
    if (final.event !== "result")
      throw new Error("Vosk returned an invalid final result");
    if (interim.event === "result") {
      return {
        text: [interim.result.text, final.result.text]
          .filter(Boolean)
          .join(" "),
        result: [
          ...(interim.result.result ?? []),
          ...(final.result.result ?? []),
        ],
      };
    }
    // A partial belongs to the utterance finalized by remove; keeping both
    // would duplicate words. FinalResult is authoritative when it has text.
    if (
      interim.event === "partialresult" &&
      interim.result?.text &&
      !final.result.text
    )
      return { ...interim.result, text: interim.result.text };
    return { ...final.result, text: final.result.text ?? "" };
  }

  dispose(error: Error = cancelled()): void {
    this.failure = error;
    this.worker.terminate();
    this.exchange?.reject(error);
  }

  private async request(
    action: WorkerAction,
    accepts: WorkerExchange["accepts"],
    timeout: number,
    transfer: Transferable[] = [],
  ): Promise<WorkerReply> {
    if (this.failure) throw this.failure;
    const timer = setTimeout(
      () => this.dispose(new Error(`Vosk ${action.action} timed out`)),
      timeout,
    );
    try {
      return await new Promise<WorkerReply>((resolve, reject) => {
        this.exchange = { resolve, reject, accepts };
        this.worker.postMessage(action, transfer);
      });
    } finally {
      clearTimeout(timer);
      this.exchange = undefined;
    }
  }
}

function confidence(transcript: VoskTranscript): number | undefined {
  return transcript.result?.length
    ? Math.min(...transcript.result.map(({ conf }) => conf))
    : undefined;
}

export function selectVoskTranscript(
  direct: VoskTranscript,
  constrained: VoskTranscript,
  resolver: CommandResolver,
  context?: RecognitionContext,
): Pick<RecognitionResult, "text" | "confidence" | "requiresConfirmation"> {
  const directText = direct.text ?? "";
  const constrainedText = constrained.text ?? "";
  const unchanged = { text: directText, confidence: confidence(direct) };
  if (!context?.legalMoves.length || constrainedText.includes("[unk]"))
    return unchanged;

  const original = resolver.resolve(directText, context.legalMoves);
  const hint = resolver.resolve(constrainedText, context.legalMoves);
  if (hint.status !== "resolved" || hint.command.kind !== "move")
    return unchanged;
  if (original.status === "resolved") {
    return original.command.kind === "move" &&
      original.command.uci !== hint.command.uci
      ? { text: "" }
      : unchanged;
  }
  if (original.status === "ambiguous") return unchanged;
  return {
    text: constrainedText,
    confidence: confidence(constrained),
    requiresConfirmation: true,
  };
}

export class VoskRecognizer implements SpeechRecognizer {
  private worker?: VoskWorker;
  private initialized?: Promise<void>;
  private active?: Promise<RecognitionResult>;
  private disposed = false;
  private readonly grammar: string;
  private readonly explicitGrammar: string;
  private readonly resolver: CommandResolver;

  constructor(
    private readonly language: Language,
    private readonly onProgress?: (percent: number) => void,
    private readonly createWorker: () => Worker = defaultWorker,
  ) {
    this.grammar = voskChessGrammar(language);
    this.explicitGrammar = voskChessGrammar(language, true);
    this.resolver = createCommandResolver(language);
  }

  initialize(): Promise<void> {
    if (this.disposed) return Promise.reject(cancelled());
    if (this.initialized) return this.initialized;
    const startup = this.load();
    this.initialized = startup;
    void startup.catch(() => {
      if (this.initialized === startup) this.reset();
    });
    return startup;
  }

  private async load(): Promise<void> {
    const worker = new VoskWorker(this.createWorker(), (url, loaded, total) => {
      // The model dominates the download. The wasm runtime is small and its
      // bytes would make the bar jump backwards when the model starts.
      if (!url.includes("/models/vosk/") || total <= 0) return;
      this.onProgress?.(Math.min(99, (loaded / total) * 100));
    });
    this.worker = worker;
    this.onProgress?.(0);
    await worker.load(this.language);
    this.onProgress?.(100);
  }

  async transcribe(
    audio: AudioSegment,
    context?: RecognitionContext,
    signal?: AbortSignal,
  ): Promise<RecognitionResult> {
    if (this.disposed || signal?.aborted) throw cancelled();
    if (audio.sampleRate !== 16000)
      throw new Error("Speech recognition requires 16 kHz audio");
    if (audio.samples.length > 8 * audio.sampleRate)
      throw new Error("Speech segments cannot exceed 8 seconds");
    if (!audio.samples.some((sample) => Math.abs(sample) >= 0.001)) {
      return { text: "", inferenceMs: 0 };
    }

    while (this.active) {
      await untilAborted(
        this.active.then(
          () => {},
          () => {},
        ),
        signal,
      );
    }
    await untilAborted(this.initialize(), signal);
    if (this.active) return this.transcribe(audio, context, signal);
    const worker = this.worker;
    if (!worker || this.disposed || signal?.aborted) throw cancelled();
    const active = this.run(worker, audio, context);
    this.active = active;
    const complete = () => {
      if (this.active === active) this.active = undefined;
    };
    void active.then(complete, () => {
      complete();
      if (this.worker === worker) this.reset();
    });
    return untilAborted(active, signal);
  }

  private async run(
    worker: VoskWorker,
    audio: AudioSegment,
    context?: RecognitionContext,
  ): Promise<RecognitionResult> {
    const started = performance.now();
    const direct = await worker.transcribe(audio);
    const directText = direct.text ?? "";
    const resolved = this.resolver.resolve(
      directText,
      context?.legalMoves ?? [],
    );
    const usingConstrained =
      context?.legalMoves.length &&
      !context.expectedCommands.length &&
      resolved.status !== "ambiguous" &&
      !(resolved.status === "resolved" && resolved.command.kind !== "move");
    let result: Omit<RecognitionResult, "inferenceMs"> = {
      text: directText,
      confidence: confidence(direct),
    };
    if (usingConstrained && directText.trim()) {
      result = selectVoskTranscript(
        direct,
        await worker.transcribe(audio, this.grammar),
        this.resolver,
        context,
      );
      if (resolved.status !== "resolved" && !result.requiresConfirmation) {
        result = selectVoskTranscript(
          direct,
          await worker.transcribe(audio, this.explicitGrammar),
          this.resolver,
          context,
        );
      }
    }
    return { ...result, inferenceMs: performance.now() - started };
  }

  dispose(): void {
    this.disposed = true;
    this.reset();
  }

  private reset(): void {
    this.initialized = undefined;
    this.worker?.dispose();
    this.worker = undefined;
  }
}
