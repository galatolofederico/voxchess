import { afterEach, describe, expect, it, vi } from "vitest";
import { ChessGame } from "../../chess";
import { createCommandResolver } from "../../commands";
import type { AudioSegment, RecognitionContext } from "../../contracts";
import { selectVoskTranscript, VoskRecognizer } from "./vosk";

const context: RecognitionContext = {
  legalMoves: new ChessGame().legalMoves(),
  expectedCommands: [],
  positionRevision: 0,
};

const resolver = createCommandResolver("en");
const audio: AudioSegment = {
  samples: Float32Array.of(0, 0.1, 0),
  sampleRate: 16000,
};

describe("Vosk recognition selection", () => {
  it("uses an unrestricted move when both decoders agree", () => {
    expect(
      selectVoskTranscript(
        { text: "pawn to e4" },
        { text: "e four" },
        resolver,
        context,
      ),
    ).toEqual({ text: "pawn to e4", confidence: undefined });
  });

  it("asks the session for confirmation when only the chess vocabulary yields a move", () => {
    expect(
      selectVoskTranscript(
        { text: "before" },
        { text: "b four" },
        resolver,
        context,
      ),
    ).toMatchObject({ text: "b four", requiresConfirmation: true });
  });

  it("withholds the result when two different legal moves are recognized", () => {
    expect(
      selectVoskTranscript({ text: "d4" }, { text: "e4" }, resolver, context),
    ).toEqual({ text: "" });
  });

  it("rejects unknown fragments and chess-grammar-only control commands", () => {
    for (const text of ["[unk] e4", "confirm", "undo", "resign"]) {
      expect(
        selectVoskTranscript(
          { text: "background" },
          { text },
          resolver,
          context,
        ).text,
      ).toEqual("background");
    }
  });

  it("leaves a genuine ambiguous result for the session to clarify", () => {
    const ambiguous = new ChessGame("4k3/8/8/8/8/1N3N2/8/4K3 w - - 0 1");
    expect(
      selectVoskTranscript(
        { text: "Knight to d4" },
        { text: "b3 d4" },
        resolver,
        { ...context, legalMoves: ambiguous.legalMoves() },
      ).text,
    ).toEqual("Knight to d4");
  });
});

class WorkerProbe {
  onmessage?: (event: { data: unknown }) => void;
  terminate = vi.fn();
  messages: Record<string, unknown>[] = [];
  onAudioChunk?: () => void;
  partial?: string;

  constructor(private readonly replies: string[]) {}

  postMessage(message: Record<string, unknown>) {
    this.messages.push(message);
    if (message.action === "audioChunk") this.onAudioChunk?.();
    const recognizerId = message.recognizerId;
    queueMicrotask(() => {
      if (message.action === "load")
        this.onmessage?.({ data: { event: "load", result: true } });
      if (message.action === "audioChunk") {
        this.onmessage?.({
          data: {
            event: "partialresult",
            recognizerId,
            result: this.partial === undefined ? {} : { text: this.partial },
          },
        });
      }
      if (message.action === "remove") {
        this.onmessage?.({
          data: {
            event: "result",
            recognizerId,
            result: { text: this.replies.shift() ?? "" },
          },
        });
      }
    });
  }
}

function probe(replies: string[]) {
  vi.stubGlobal("document", { baseURI: "https://example.test/voxchess/" });
  const worker = new WorkerProbe(replies);
  const recognizer = new VoskRecognizer(
    "en",
    undefined,
    () => worker as unknown as Worker,
  );
  return { recognizer, worker };
}

afterEach(() => vi.unstubAllGlobals());

describe("Vosk browser worker", () => {
  it("loads local assets and runs unrestricted before constrained decoding", async () => {
    const { recognizer, worker } = probe(["before", "b four"]);
    try {
      await expect(
        recognizer.transcribe(audio, context),
      ).resolves.toMatchObject({
        text: "b four",
        requiresConfirmation: true,
      });
      expect(
        worker.messages.find(({ action }) => action === "load"),
      ).toMatchObject({
        modelUrl: expect.stringMatching(
          /^https:\/\/example\.test\/.*models\/vosk\/en\.bin$/,
        ),
        wasmUrl: expect.stringMatching(
          /^https:\/\/example\.test\/.*runtime\/asr-vosk\/vosk\.wasm$/,
        ),
      });
      const creates = worker.messages.filter(
        ({ action }) => action === "create",
      );
      expect(creates).toHaveLength(2);
      expect(creates[0].grammar).toBeUndefined();
      expect(creates[1].grammar).toContain("[unk]");
    } finally {
      recognizer.dispose();
    }
  });

  it("tries full move phrases only after the compact grammar cannot produce a move", async () => {
    const { recognizer, worker } = probe(["bad audio", "[unk]", "pawn to e4"]);
    try {
      await expect(
        recognizer.transcribe(audio, context),
      ).resolves.toMatchObject({
        text: "pawn to e4",
        requiresConfirmation: true,
      });
      const creates = worker.messages.filter(
        ({ action }) => action === "create",
      );
      expect(creates).toHaveLength(3);
      expect(String(creates[2].grammar).length).toBeGreaterThan(
        String(creates[1].grammar).length,
      );
    } finally {
      recognizer.dispose();
    }
  });

  it("does not feed silence rejected by unrestricted recognition into the chess grammar", async () => {
    const { recognizer, worker } = probe(["", "e4"]);
    try {
      await expect(
        recognizer.transcribe(audio, context),
      ).resolves.toMatchObject({ text: "" });
      expect(
        worker.messages.filter(({ action }) => action === "create"),
      ).toHaveLength(1);
    } finally {
      recognizer.dispose();
    }
  });

  it("uses unrestricted decoding alone while waiting for confirmation", async () => {
    const { recognizer, worker } = probe(["can farm", "confirm"]);
    try {
      await expect(
        recognizer.transcribe(audio, {
          ...context,
          expectedCommands: ["confirm", "cancel"],
        }),
      ).resolves.toMatchObject({ text: "can farm" });
      expect(
        worker.messages.filter(({ action }) => action === "create"),
      ).toHaveLength(1);
    } finally {
      recognizer.dispose();
    }
  });

  it("does not duplicate a partial transcript when finalizing", async () => {
    const { recognizer, worker } = probe(["cavallo in effe tre"]);
    worker.partial = "cavallo in";
    try {
      await expect(
        recognizer.transcribe(audio, {
          ...context,
          legalMoves: [],
        }),
      ).resolves.toMatchObject({ text: "cavallo in effe tre" });
    } finally {
      recognizer.dispose();
    }
  });

  it("discards a cancelled result and serializes the next utterance", async () => {
    const { recognizer, worker } = probe(["e4", "e four", "d4", "d four"]);
    try {
      const cancellation = new AbortController();
      worker.onAudioChunk = () => {
        worker.onAudioChunk = undefined;
        cancellation.abort();
      };
      await expect(
        recognizer.transcribe(audio, context, cancellation.signal),
      ).rejects.toMatchObject({ name: "AbortError" });
      await expect(
        recognizer.transcribe(audio, context),
      ).resolves.toMatchObject({ text: "d4" });
    } finally {
      recognizer.dispose();
    }
  });
});
