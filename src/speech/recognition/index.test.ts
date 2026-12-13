import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AudioSegment } from "../../contracts";
import { WhisperRecognizer } from "./index";
import type { RecognitionRequest, RecognitionResponse } from "./protocol";

const audio = (): AudioSegment => ({
  samples: Float32Array.of(0, 0.1, 0),
  sampleRate: 16000,
});

class FakeWorker {
  requests: RecognitionRequest[] = [];
  onmessage?: (event: MessageEvent<RecognitionResponse>) => void;
  onerror?: (event: ErrorEvent) => void;
  terminate = vi.fn();

  postMessage(message: RecognitionRequest) {
    this.requests.push(message);
  }

  receive(data: RecognitionResponse) {
    this.onmessage?.({ data } as MessageEvent<RecognitionResponse>);
  }
}

beforeEach(() => {
  vi.stubGlobal("document", { baseURI: "https://example.test/voxchess/" });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("WhisperRecognizer", () => {
  it("initializes one worker for the selected language using only same-origin roots", async () => {
    const worker = new FakeWorker();
    const progress = vi.fn();
    const recognizer = new WhisperRecognizer(
      "it",
      progress,
      () => worker as unknown as Worker,
    );
    const initialized = recognizer.initialize();
    expect(recognizer.initialize()).toBe(initialized);
    expect(worker.requests).toEqual([
      {
        kind: "initialize",
        language: "it",
        modelRoot: expect.stringMatching(/^https:\/\/example\.test\//),
        runtimeRoot: expect.stringMatching(/^https:\/\/example\.test\//),
      },
    ]);
    worker.receive({ kind: "progress", percent: 40 });
    worker.receive({ kind: "ready" });
    await initialized;
    expect(progress.mock.calls).toEqual([[40], [100]]);
    recognizer.dispose();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("ignores cancelled results and serializes the next inference", async () => {
    const worker = new FakeWorker();
    const recognizer = new WhisperRecognizer(
      "en",
      undefined,
      () => worker as unknown as Worker,
    );
    const initialized = recognizer.initialize();
    worker.receive({ kind: "ready" });
    await initialized;

    const controller = new AbortController();
    const first = recognizer.transcribe(audio(), undefined, controller.signal);
    await vi.waitFor(() => expect(worker.requests).toHaveLength(2));
    controller.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    const second = recognizer.transcribe(audio());
    expect(worker.requests).toHaveLength(2);

    worker.receive({
      kind: "result",
      id: 1,
      result: { text: "e4", inferenceMs: 42 },
    });
    await vi.waitFor(() => expect(worker.requests).toHaveLength(3));
    worker.receive({
      kind: "result",
      id: 1,
      result: { text: "e4", inferenceMs: 42 },
    });
    worker.receive({
      kind: "result",
      id: 2,
      result: { text: "b4", inferenceMs: 43 },
    });
    await expect(second).resolves.toEqual({ text: "b4", inferenceMs: 43 });
    recognizer.dispose();
  });

  it("rejects initial worker failure and supports retry", async () => {
    const first = new FakeWorker();
    const second = new FakeWorker();
    const factory = vi
      .fn()
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second);
    const recognizer = new WhisperRecognizer("en", undefined, factory);
    const failed = recognizer.initialize();
    first.receive({ kind: "error", message: "no model" });
    await expect(failed).rejects.toThrow("no model");
    expect(first.terminate).toHaveBeenCalledOnce();
    const retry = recognizer.initialize();
    first.receive({ kind: "error", message: "late failure" });
    second.receive({ kind: "ready" });
    await expect(retry).resolves.toBeUndefined();
    recognizer.dispose();
  });

  it("filters silence without launching the worker", async () => {
    const factory = vi.fn();
    const recognizer = new WhisperRecognizer("en", undefined, factory);
    const result = await recognizer.transcribe({
      samples: new Float32Array(16000),
      sampleRate: 16000,
    });
    expect(result).toEqual({ text: "", inferenceMs: 0 });
    expect(factory).not.toHaveBeenCalled();
  });
});
