import { describe, expect, it, vi } from "vitest";
import { ChessGame } from "../../src/chess";
import { createCommandResolver } from "../../src/commands";
import type {
  AudioSegment,
  ChessEngine,
  SpeechOutput,
} from "../../src/contracts";
import { ChessSession, defaultSettings } from "../../src/session";
import type { SessionDependencies, VoiceCallbacks } from "../../src/session";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function fixture(
  overrides: Partial<SessionDependencies> = {},
  settings = defaultSettings,
) {
  const bestMove = vi.fn<ChessEngine["bestMove"]>().mockResolvedValue("e7e5");
  const speak = vi.fn<SpeechOutput["speak"]>().mockResolvedValue(undefined);
  const engine = {
    initialize: vi.fn().mockResolvedValue(undefined),
    bestMove,
    dispose: vi.fn(),
  };
  const output = {
    initialize: vi.fn().mockResolvedValue(undefined),
    speak,
    stop: vi.fn(),
    dispose: vi.fn(),
  };
  const session = new ChessSession(settings, {
    engine,
    output,
    resolver: createCommandResolver(settings.language),
    guardMs: 0,
    ...overrides,
  });
  return { session, bestMove, speak, engine, output };
}

describe("voice-safe game session", () => {
  it("tracks engine and speech loading progress", async () => {
    const engineReady = deferred<void>();
    const speechReady = deferred<void>();
    const { session, engine, output } = fixture();
    engine.initialize.mockImplementation(
      async (progress?: (fraction: number) => void) => {
        progress?.(0.25);
        await engineReady.promise;
        progress?.(1);
      },
    );
    output.initialize.mockImplementation(
      async (progress?: (fraction: number) => void) => {
        progress?.(0.5);
        await speechReady.promise;
        progress?.(1);
      },
    );

    const started = session.start();
    await vi.waitFor(() => {
      const { loading } = session.getSnapshot();
      expect(loading.engine).toBeCloseTo(0.25);
      expect(loading.speech).toBeCloseTo(0.5);
      expect(loading.percent).toBeGreaterThan(0);
    });

    engineReady.resolve();
    speechReady.resolve();
    await started;
    expect(session.getSnapshot().loading).toMatchObject({
      engine: 1,
      speech: 1,
      percent: 100,
    });
  });

  it("waits for the physical-board announcement to finish before accepting input", async () => {
    const { session, speak } = fixture();
    await session.start();
    const playback = deferred<void>();
    speak.mockImplementationOnce(() => playback.promise);
    const turn = session.submitText("pawn to e4");
    await vi.waitFor(() =>
      expect(session.getSnapshot().state).toBe("speaking"),
    );
    await session.submitText("knight f3");
    expect(session.getSnapshot().moves.map(({ uci }) => uci)).toEqual([
      "e2e4",
      "e7e5",
    ]);
    expect(speak).toHaveBeenLastCalledWith(
      ["pawn", "from", "e7", "to", "e5"],
      expect.any(AbortSignal),
    );
    playback.resolve();
    await turn;
    expect(session.getSnapshot().state).toBe("listening");
  });

  it("rejects illegal and ambiguous commands without mutating the position", async () => {
    const game = new ChessGame("4k3/8/8/8/8/1N3N2/8/4K3 w - - 0 1");
    const { session, speak, bestMove } = fixture({ game });
    await session.start();
    await session.submitText("knight to d4");
    expect(speak).toHaveBeenLastCalledWith(
      ["which_piece", "b3", "f3"],
      expect.any(AbortSignal),
    );
    await session.submitText("queen to e4");
    expect(speak).toHaveBeenLastCalledWith(
      ["illegal_move"],
      expect.any(AbortSignal),
    );
    expect(bestMove).not.toHaveBeenCalled();
    expect(session.getSnapshot().moves).toHaveLength(0);
  });

  it("accepts a different legal move after an ambiguous prompt", async () => {
    const game = new ChessGame("4k3/8/8/8/8/1N3N2/4P3/4K3 w - - 0 1");
    const { session, speak, bestMove } = fixture({ game });
    await session.start();
    await session.submitText("knight to d4");
    expect(speak).toHaveBeenLastCalledWith(
      ["which_piece", "b3", "f3"],
      expect.any(AbortSignal),
    );
    bestMove.mockResolvedValueOnce("e8d8");
    await session.submitText("pawn to e4");
    expect(session.getSnapshot().moves.map(({ uci }) => uci)).toEqual([
      "e2e4",
      "e8d8",
    ]);
  });

  it("announces the undo-specific message when there is nothing to take back", async () => {
    const { session, speak } = fixture();
    await session.start();
    await session.submitText("undo");
    expect(speak).toHaveBeenLastCalledWith(
      ["nothing_to_undo"],
      expect.any(AbortSignal),
    );
  });

  it("invalidates an old engine response on new game", async () => {
    const { session, bestMove } = fixture();
    await session.start();
    const search = deferred<string>();
    bestMove.mockImplementationOnce(() => search.promise);
    const turn = session.submitText("e4");
    await vi.waitFor(() => expect(bestMove).toHaveBeenCalled());
    await session.submitText("new game");
    expect(session.getSnapshot().state).toBe("awaiting-confirmation");
    await session.submitText("confirm");
    search.resolve("e7e5");
    await turn;
    expect(session.getSnapshot().moves).toHaveLength(0);
    expect(session.getSnapshot().state).toBe("listening");
  });

  it("undoes both half moves and invalidates playback completion", async () => {
    const { session, speak } = fixture();
    await session.start();
    const playback = deferred<void>();
    speak.mockImplementationOnce(() => playback.promise);
    const turn = session.submitText("e4");
    await vi.waitFor(() => expect(session.getSnapshot().moves).toHaveLength(2));
    await session.submitText("undo");
    playback.resolve();
    await turn;
    expect(session.getSnapshot().moves).toEqual([]);
    expect(session.getSnapshot().state).toBe("listening");
  });

  it("requires a recognized Italian confirmation", async () => {
    const { session, bestMove } = fixture(
      { resolver: createCommandResolver("it") },
      {
        ...defaultSettings,
        language: "it",
        confirmMoves: true,
      },
    );
    await session.start();
    await session.submitText("pedone in e quattro");
    expect(session.getSnapshot().state).toBe("awaiting-confirmation");
    expect(bestMove).not.toHaveBeenCalled();
    await session.submitText("conferma");
    expect(session.getSnapshot().moves).toHaveLength(2);
    expect(session.getSnapshot().state).toBe("listening");
  });

  it("turns move confirmation on and off during the game", async () => {
    const { session } = fixture();
    await session.start();
    await session.submitText("e4");
    expect(session.getSnapshot().moves).toHaveLength(2);

    session.setConfirmMoves(true);
    await session.submitText("undo");
    await session.submitText("e4");
    expect(session.getSnapshot().state).toBe("awaiting-confirmation");
    expect(session.getSnapshot().moves).toHaveLength(0);
    await session.submitText("confirm");
    expect(session.getSnapshot().moves).toHaveLength(2);

    session.setConfirmMoves(false);
    await session.submitText("undo");
    await session.submitText("e4");
    expect(session.getSnapshot().state).toBe("listening");
    expect(session.getSnapshot().moves).toHaveLength(2);
  });

  it("drops a pending move confirmation when confirmation is turned off", async () => {
    const { session } = fixture(undefined, {
      ...defaultSettings,
      confirmMoves: true,
    });
    await session.start();
    await session.submitText("e4");
    expect(session.getSnapshot().state).toBe("awaiting-confirmation");
    session.setConfirmMoves(false);
    expect(session.getSnapshot().state).toBe("listening");
    expect(session.getSnapshot().moves).toHaveLength(0);
  });

  it("drops double VAD callbacks and an obsolete recognition after mute", async () => {
    let callbacks!: VoiceCallbacks;
    const pending = deferred<{ text: string; inferenceMs: number }>();
    const transcribe = vi.fn(() => pending.promise);
    const { session, bestMove } = fixture({
      voice: (sink) => {
        callbacks = sink;
        return {
          input: {
            initialize: vi.fn().mockResolvedValue(undefined),
            resume: vi.fn().mockResolvedValue(undefined),
            pause: vi.fn().mockResolvedValue(undefined),
            startPushToTalk: vi.fn(),
            stopPushToTalk: vi.fn(),
            dispose: vi.fn(),
          },
          recognizer: {
            initialize: vi.fn().mockResolvedValue(undefined),
            transcribe,
            dispose: vi.fn(),
          },
        };
      },
    });
    await session.start();
    const segment: AudioSegment = {
      samples: new Float32Array(4000),
      sampleRate: 16000,
    };
    callbacks.segment(segment);
    callbacks.segment(segment);
    await vi.waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
    session.setMuted(true);
    pending.resolve({ text: "e4", inferenceMs: 1 });
    await vi.waitFor(() =>
      expect(session.getSnapshot().state).toBe("listening"),
    );
    expect(bestMove).not.toHaveBeenCalled();
    expect(session.getSnapshot().moves).toHaveLength(0);
  });

  it("only executes a grammar-assisted move after independent confirmation", async () => {
    let sink!: VoiceCallbacks;
    const transcribe = vi
      .fn()
      .mockResolvedValueOnce({
        text: "e4",
        inferenceMs: 1,
        requiresConfirmation: true,
      })
      .mockResolvedValueOnce({
        text: "confirm",
        inferenceMs: 1,
        requiresConfirmation: true,
      })
      .mockResolvedValueOnce({ text: "confirm", inferenceMs: 1 });
    const { session, bestMove } = fixture({
      voice: (callbacks) => {
        sink = callbacks;
        return {
          input: {
            initialize: vi.fn().mockResolvedValue(undefined),
            resume: vi.fn().mockResolvedValue(undefined),
            pause: vi.fn().mockResolvedValue(undefined),
            startPushToTalk: vi.fn(),
            stopPushToTalk: vi.fn(),
            dispose: vi.fn(),
          },
          recognizer: {
            initialize: vi.fn().mockResolvedValue(undefined),
            transcribe,
            dispose: vi.fn(),
          },
        };
      },
    });
    await session.start();
    const segment: AudioSegment = {
      samples: new Float32Array(4000),
      sampleRate: 16000,
    };
    sink.segment(segment);
    await vi.waitFor(() =>
      expect(session.getSnapshot().state).toBe("awaiting-confirmation"),
    );
    sink.segment(segment);
    await vi.waitFor(() =>
      expect(session.getSnapshot().state).toBe("awaiting-confirmation"),
    );
    expect(bestMove).not.toHaveBeenCalled();
    sink.segment(segment);
    await vi.waitFor(() =>
      expect(session.getSnapshot().state).toBe("listening"),
    );
    expect(session.getSnapshot().moves).toHaveLength(2);
  });

  it("keeps typed play available after microphone denial", async () => {
    const { session } = fixture({
      voice: () => {
        throw new DOMException("Permission denied", "NotAllowedError");
      },
    });
    await session.start();
    expect(session.getSnapshot().voice).toBe("failed");
    await session.submitText("e4");
    expect(session.getSnapshot().moves).toHaveLength(2);
  });

  it("reports worker errors and never applies an illegal engine response", async () => {
    const { session, bestMove, speak } = fixture();
    await session.start();
    bestMove.mockResolvedValueOnce("a1a8");
    await session.submitText("e4");
    expect(session.getSnapshot().state).toBe("error");
    expect(session.getSnapshot().moves.map(({ uci }) => uci)).toEqual(["e2e4"]);
    expect(speak).toHaveBeenLastCalledWith(["error"], expect.any(AbortSignal));
  });

  it("announces checkmate with the correct side and exports the final result", async () => {
    const { session, speak } = fixture({
      game: new ChessGame("7k/8/5KQ1/8/8/8/8/8 w - - 0 1"),
    });
    await session.start();
    await session.submitText("g6g7");
    expect(session.getSnapshot().state).toBe("game-over");
    expect(speak).toHaveBeenLastCalledWith(
      ["game_over", "you_win"],
      expect.any(AbortSignal),
    );
    expect(session.pgn()).toMatch(/1-0/);
  });
});
