import { afterEach, describe, expect, it, vi } from "vitest";
import { ChessGame } from "../../chess";
import type { ChessMove, Language } from "../../contracts";
import {
  moveTokens,
  parseSpeechManifest,
  speechTokens,
  tokenText,
  WebAudioSpeechOutput,
} from "./index";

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

function manifest(language: Language) {
  return {
    version: 1,
    language,
    voice: "test",
    sampleRate: 24000,
    clips: Object.fromEntries(
      speechTokens(language).map((token) => [
        token,
        {
          path: `${token}.wav`,
          durationMs: 200,
          bytes: 100,
          sha256: "ab".repeat(32),
        },
      ]),
    ),
  };
}

describe("speech vocabulary", () => {
  it.each(["en", "it"] as const)("has all 64 coordinates in %s", (language) => {
    const vocabulary = speechTokens(language);
    expect(new Set(vocabulary).size).toBe(vocabulary.length);
    expect(
      vocabulary.filter((token) => /^[a-h][1-8]$/.test(token)),
    ).toHaveLength(64);
    expect(() =>
      parseSpeechManifest(manifest(language), language),
    ).not.toThrow();
  });

  it("uses explicit origin and destination with language-independent move tokens", () => {
    const tokens = moveTokens(move);
    expect(tokens).toEqual(["pawn", "from", "e2", "to", "e4"]);
    expect(tokenText("en", tokens)).toBe("Pawn from e2 to e4");
    expect(tokenText("it", tokens)).toBe("Pedone da e2 a e4");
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

  it("rejects foreign clip URLs, wrong languages, invalid hashes, and missing clips", () => {
    const external = manifest("en");
    external.clips.e4.path = "https://example.test/clip.wav";
    expect(() => parseSpeechManifest(external, "en")).toThrow(
      "Invalid speech clip en/e4",
    );
    expect(() => parseSpeechManifest(manifest("it"), "en")).toThrow(
      "Invalid speech manifest",
    );
    const wrongHash = manifest("en");
    wrongHash.clips.e4.sha256 = "";
    expect(() => parseSpeechManifest(wrongHash, "en")).toThrow(
      "Invalid speech clip en/e4",
    );
    const incomplete = manifest("en");
    delete incomplete.clips.e4;
    expect(() => parseSpeechManifest(incomplete, "en")).toThrow(
      "Unexpected speech clip count",
    );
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
  start = vi.fn();
  stop = vi.fn();
  connect = vi.fn();
  disconnect = vi.fn();
}

class FakeAudioContext {
  static sources: FakeSource[] = [];
  state = "suspended";
  currentTime = 3;
  destination = {};
  async resume() {
    this.state = "running";
  }
  async decodeAudioData() {
    return { duration: 0.2 };
  }
  createGain() {
    return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  }
  createBufferSource() {
    const source = new FakeSource();
    FakeAudioContext.sources.push(source);
    return source;
  }
}

function audioOutput() {
  FakeAudioContext.sources = [];
  vi.stubEnv("BASE_URL", "/voxchess/");
  vi.stubGlobal("document", { baseURI: "https://example.test/voxchess/" });
  vi.stubGlobal("AudioContext", FakeAudioContext);
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith("/manifest.json")) return Response.json(manifest("en"));
    expect(url).toMatch(/^https:\/\/example\.test\/voxchess\/audio\/en\//);
    return new Response(new ArrayBuffer(100));
  });
  vi.stubGlobal("fetch", fetch);
  return { fetch, output: new WebAudioSpeechOutput("en", { spacingMs: 50 }) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Web Audio output", () => {
  it("preloads once and resolves only after the final clip ends", async () => {
    const { fetch, output } = audioOutput();
    await output.initialize();
    expect(fetch).toHaveBeenCalledTimes(speechTokens("en").length + 1);
    fetch.mockClear();

    const complete = vi.fn();
    const playback = output.speak(["pawn", "e4"]).then(complete);
    await vi.waitFor(() => expect(FakeAudioContext.sources).toHaveLength(2));
    const [first, last] = FakeAudioContext.sources;
    expect(first.start).toHaveBeenCalledWith(3.015);
    expect(last.start).toHaveBeenCalledWith(3.265);
    expect(complete).not.toHaveBeenCalled();

    last.onended?.();
    await playback;
    expect(complete).toHaveBeenCalledOnce();
    expect(output.lastTiming?.endedAt).toBeGreaterThanOrEqual(
      output.lastTiming!.requestedAt,
    );
    expect(fetch).not.toHaveBeenCalled();
    output.dispose();
  });

  it("stops every scheduled clip when interrupted", async () => {
    const { output } = audioOutput();
    await output.initialize();
    const signal = new AbortController();
    const playback = output.speak(["pawn", "e4"], signal.signal);
    const rejected = expect(playback).rejects.toMatchObject({
      name: "AbortError",
    });
    await vi.waitFor(() => expect(FakeAudioContext.sources).toHaveLength(2));

    signal.abort();
    await rejected;
    for (const source of FakeAudioContext.sources) {
      expect(source.stop).toHaveBeenCalledOnce();
      expect(source.onended).toBeNull();
    }
    output.dispose();
  });
});
