import { afterEach, describe, expect, it, vi } from "vitest";
import { ChessGame } from "../../chess";
import type { ChessMove } from "../../contracts";
import {
  moveTokens,
  speechText,
  speechTokens,
  tokenText,
  WebAudioSpeechOutput,
} from "./index";
import type { SpeechSynthesizer } from "./index";

const move: ChessMove = {
  from: "e2",
  to: "e4",
  piece: "p",
  color: "w",
  san: "e4",
  uci: "e2e4",
  enPassant: false,
  check: false,
  checkmate: false,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe("speech vocabulary", () => {
  it.each(["en", "it"] as const)("has all 64 coordinates in %s", (language) => {
    const vocabulary = speechTokens(language);
    expect(new Set(vocabulary).size).toBe(vocabulary.length);
    expect(
      vocabulary.filter((token) => /^[a-h][1-8]$/.test(token)),
    ).toHaveLength(64);
  });

  it("uses explicit origin and destination with language-independent move tokens", () => {
    const tokens = moveTokens(move);
    expect(tokens).toEqual(["pawn", "from", "e2", "to", "e4"]);
    expect(tokenText("en", tokens)).toBe("Pawn from e2 to e4");
    expect(tokenText("it", tokens)).toBe("Pedone da e2 a e4");
    expect(speechText("en", tokens)).toBe("Pawn from e2 to e4.");
    expect(speechText("it", tokens)).toBe("Pedone da e2 a e4.");
    expect(speechText("en", ["game_over", "you_lose"])).toBe(
      "Game over. You lose.",
    );
  });

  it("announces capture, promotion, en passant, and check from move metadata", () => {
    expect(
      moveTokens({
        ...move,
        from: "e7",
        to: "f8",
        captured: "r",
        promotion: "n",
        check: true,
        checkmate: true,
      }),
    ).toEqual([
      "pawn",
      "from",
      "e7",
      "takes",
      "f8",
      "promotes_to",
      "knight",
      "checkmate",
    ]);
    expect(moveTokens({ ...move, enPassant: true, captured: "p" })).toContain(
      "en_passant",
    );
    expect(moveTokens({ ...move, castle: "queenside", check: true })).toEqual([
      "castle_queenside",
      "check",
    ]);
  });

  it.each(["en", "it"] as const)(
    "can announce every generated move with %s tokens",
    (language) => {
      const vocabulary = new Set(speechTokens(language));
      const positions = [
        new ChessGame(
          "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4",
        ),
        new ChessGame("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1"),
        new ChessGame("4k3/P7/8/8/8/8/8/4K3 w - - 0 1"),
      ];
      for (const game of positions) {
        for (const candidate of game.legalMoves()) {
          for (const token of moveTokens(candidate)) {
            expect(vocabulary.has(token), `${candidate.uci}/${token}`).toBe(
              true,
            );
          }
        }
      }
      // En passant is legal only after a double pawn push.
      const enPassant = new ChessGame("4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1");
      enPassant.apply("d7d5");
      const capture = enPassant
        .legalMoves()
        .find((candidate) => candidate.uci === "e5d6");
      expect(capture).toBeDefined();
      for (const token of moveTokens(capture!))
        expect(vocabulary.has(token), token).toBe(true);
    },
  );
});

class FakeSource {
  onended: (() => void) | null = null;
  buffer: unknown;
  start = vi.fn();
  stop = vi.fn();
  connect = vi.fn();
  disconnect = vi.fn();
}

class FakeAudioBuffer {
  readonly duration: number;
  readonly samples: Float32Array;

  constructor(_channels: number, length: number, sampleRate: number) {
    this.duration = length / sampleRate;
    this.samples = new Float32Array(length);
  }

  getChannelData() {
    return this.samples;
  }
}

class FakeAudioContext {
  static sources: FakeSource[] = [];
  state = "suspended";
  currentTime = 3;
  destination = {};
  async resume() {
    this.state = "running";
  }
  async close() {
    this.state = "closed";
  }
  createBuffer(channels: number, length: number, sampleRate: number) {
    return new FakeAudioBuffer(channels, length, sampleRate);
  }
  createGain() {
    return {
      gain: { value: 1 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }
  createBufferSource() {
    const source = new FakeSource();
    FakeAudioContext.sources.push(source);
    return source;
  }
}

function fakeSynthesizer(
  synthesize: SpeechSynthesizer["synthesize"] = async () => ({
    samples: new Float32Array(4410),
    sampleRate: 22050,
  }),
) {
  const initialize = vi.fn(async (progress?: (fraction: number) => void) => {
    progress?.(0);
    progress?.(1);
  });
  const dispose = vi.fn();
  const synth: SpeechSynthesizer = {
    initialize,
    synthesize: vi.fn(synthesize),
    dispose,
  };
  return {
    synth,
    initialize,
    synthesize: vi.mocked(synth.synthesize),
    dispose,
  };
}

function audioOutput(
  context: typeof FakeAudioContext = FakeAudioContext,
  synth: SpeechSynthesizer = fakeSynthesizer().synth,
  options: {
    resumeTimeoutMs?: number;
    endGraceMs?: number;
  } = {},
) {
  FakeAudioContext.sources = [];
  vi.stubGlobal("AudioContext", context);
  return new WebAudioSpeechOutput("en", {
    synthesizer: synth,
    ...options,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("synthesized Web Audio output", () => {
  it("initializes the synthesizer once and forwards progress", async () => {
    const fake = fakeSynthesizer();
    const progress = vi.fn();
    const output = audioOutput(FakeAudioContext, fake.synth);
    await output.initialize(progress);
    await output.initialize(progress);
    expect(fake.initialize).toHaveBeenCalledOnce();
    expect(progress).toHaveBeenCalledWith(0);
    expect(progress).toHaveBeenCalledWith(1);
    output.dispose();
    expect(fake.dispose).toHaveBeenCalledOnce();
  });

  it("synthesizes speech once, caches it, and resolves after playback ends", async () => {
    const fake = fakeSynthesizer();
    const output = audioOutput(FakeAudioContext, fake.synth);
    await output.initialize();

    const complete = vi.fn();
    const playback = output
      .speak(["pawn", "from", "e2", "to", "e4"])
      .then(complete);
    await vi.waitFor(() => expect(FakeAudioContext.sources).toHaveLength(1));
    expect(fake.synthesize).toHaveBeenCalledWith("Pawn from e2 to e4.");
    expect(FakeAudioContext.sources[0].start).toHaveBeenCalledWith(3.015);
    expect(complete).not.toHaveBeenCalled();

    FakeAudioContext.sources[0].onended?.();
    await playback;
    expect(complete).toHaveBeenCalledOnce();
    expect(output.lastTiming?.endedAt).toBeGreaterThanOrEqual(
      output.lastTiming!.requestedAt,
    );

    const repeat = output.speak(["pawn", "from", "e2", "to", "e4"]);
    await vi.waitFor(() => expect(FakeAudioContext.sources).toHaveLength(2));
    expect(fake.synthesize).toHaveBeenCalledOnce();
    FakeAudioContext.sources[1].onended?.();
    await repeat;
    output.dispose();
  });

  it("synthesizes Italian announcements from language vocabulary", async () => {
    FakeAudioContext.sources = [];
    vi.stubGlobal("AudioContext", FakeAudioContext);
    const fake = fakeSynthesizer();
    const output = new WebAudioSpeechOutput("it", {
      synthesizer: fake.synth,
    });
    await output.initialize();
    const playback = output.speak(["pawn", "from", "e2", "to", "e4"]);
    await vi.waitFor(() => expect(FakeAudioContext.sources).toHaveLength(1));
    expect(fake.synthesize).toHaveBeenCalledWith("Pedone da e2 a e4.");
    FakeAudioContext.sources[0].onended?.();
    await playback;
    output.dispose();
  });

  it("stops scheduled audio when interrupted", async () => {
    const fake = fakeSynthesizer();
    const output = audioOutput(FakeAudioContext, fake.synth);
    await output.initialize();
    const signal = new AbortController();
    const playback = output.speak(
      ["pawn", "from", "e2", "to", "e4"],
      signal.signal,
    );
    const rejected = expect(playback).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.waitFor(() => expect(FakeAudioContext.sources).toHaveLength(1));
    signal.abort();
    await rejected;
    for (const source of FakeAudioContext.sources) {
      expect(source.stop).toHaveBeenCalledOnce();
      expect(source.onended).toBeNull();
    }
    output.dispose();
  });

  it("aborts while speech is still synthesizing", async () => {
    const pending = deferred<{ samples: Float32Array; sampleRate: number }>();
    const fake = fakeSynthesizer(() => pending.promise);
    const output = audioOutput(FakeAudioContext, fake.synth);
    await output.initialize();
    const signal = new AbortController();
    const playback = output.speak(["game_started"], signal.signal);
    const rejected = expect(playback).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.waitFor(() => expect(fake.synthesize).toHaveBeenCalledOnce());
    signal.abort();
    await rejected;
    expect(FakeAudioContext.sources).toHaveLength(0);
    pending.resolve({ samples: new Float32Array(4410), sampleRate: 22050 });
    output.dispose();
  });

  it("continues silently when no audio device can start the context", async () => {
    class SuspendedAudioContext extends FakeAudioContext {
      override resume(): Promise<void> {
        return new Promise(() => {});
      }
    }

    const fake = fakeSynthesizer();
    const output = audioOutput(SuspendedAudioContext, fake.synth, {
      resumeTimeoutMs: 5,
    });
    await output.initialize();
    await output.speak(["pawn", "from", "e2", "to", "e4"]);
    expect(fake.synthesize).not.toHaveBeenCalled();
    expect(FakeAudioContext.sources).toHaveLength(0);
    expect(output.lastTiming?.endedAt).toBeGreaterThanOrEqual(
      output.lastTiming!.requestedAt,
    );
    output.dispose();
  });

  it("releases playback when the audio source never reports ended", async () => {
    const fake = fakeSynthesizer(async () => ({
      samples: new Float32Array(220),
      sampleRate: 22050,
    }));
    const output = audioOutput(FakeAudioContext, fake.synth, {
      endGraceMs: 5,
    });
    await output.initialize();
    await output.speak(["pawn", "from", "e2", "to", "e4"]);
    expect(FakeAudioContext.sources).toHaveLength(1);
    expect(output.lastTiming?.endedAt).toBeGreaterThanOrEqual(
      output.lastTiming!.requestedAt,
    );
    output.dispose();
  });
});
