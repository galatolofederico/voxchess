import { describe, expect, it, vi } from "vitest";
import { ChessGame } from "../chess";
import { randomMoveProbability, StockfishEngine } from "./index";

class ScriptedWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly commands: string[] = [];
  closed = false;

  postMessage(command: string): void {
    this.commands.push(command);
    if (command === "uci")
      queueMicrotask(() => this.emit("id name Stockfish\nuciok"));
    if (command === "isready") queueMicrotask(() => this.emit("readyok"));
  }

  emit(data: string): void {
    this.onmessage?.(new MessageEvent("message", { data }));
  }

  crash(message: string): void {
    const event = new Event("error");
    this.onerror?.(Object.assign(event, { message }) as ErrorEvent);
  }

  terminate(): void {
    this.closed = true;
  }
}

function createEngine(random: () => number = Math.random) {
  const workers: ScriptedWorker[] = [];
  const engine = new StockfishEngine(() => {
    const worker = new ScriptedWorker();
    workers.push(worker);
    return worker;
  }, random);
  return { engine, workers };
}

describe("StockfishEngine", () => {
  it("initializes once, serializes searches, and sends the full initial FEN and history", async () => {
    const { engine, workers } = createEngine();
    const game = new ChessGame();
    game.apply("e2e4");
    const position = game.position();
    await Promise.all([engine.initialize(), engine.initialize()]);
    expect(workers).toHaveLength(1);
    const [worker] = workers;
    expect(worker.commands).toEqual(["uci", "ucinewgame", "isready"]);

    const first = engine.bestMove(position, { moveTimeMs: 180, elo: 1600 });
    const second = engine.bestMove(position, { depth: 2 });
    await vi.waitFor(() => {
      expect(worker.commands).toContain("go movetime 180");
    });
    expect(worker.commands).toContain(
      "setoption name UCI_LimitStrength value true",
    );
    expect(worker.commands).toContain("setoption name UCI_Elo value 1600");
    expect(worker.commands).not.toContain("go depth 2");
    expect(worker.commands).toContain(
      `position fen ${position.initialFen} moves e2e4`,
    );

    worker.emit("info depth 2\nbestmove e7e5 ponder g1f3");
    await expect(first).resolves.toBe("e7e5");
    await vi.waitFor(() => expect(worker.commands).toContain("go depth 2"));
    expect(worker.commands).toContain(
      "setoption name UCI_LimitStrength value false",
    );
    worker.emit("bestmove c7c5");
    await expect(second).resolves.toBe("c7c5");
    engine.dispose();
  });

  it("validates the estimated Elo range", async () => {
    const { engine } = createEngine();
    const position = new ChessGame().position();
    await expect(
      engine.bestMove(position, { depth: 1, elo: 399 }),
    ).rejects.toThrow(RangeError);
    await expect(
      engine.bestMove(position, { depth: 1, elo: 3191 }),
    ).rejects.toThrow(RangeError);
    await expect(
      engine.bestMove(position, { depth: 1, elo: 1600.5 }),
    ).rejects.toThrow(RangeError);
    engine.dispose();
  });

  it("mixes random legal moves below Stockfish's native Elo floor", async () => {
    const position = new ChessGame().position();
    const randomEngine = createEngine(() => 0);
    const randomMove = await randomEngine.engine.bestMove(position, {
      depth: 1,
      elo: 400,
    });
    expect(
      new ChessGame(position.fen).legalMoves().map((move) => move.uci),
    ).toContain(randomMove);
    expect(randomEngine.workers).toHaveLength(0);
    randomEngine.engine.dispose();

    const limited = createEngine(() => 0.99);
    const search = limited.engine.bestMove(position, { depth: 1, elo: 1200 });
    await vi.waitFor(() =>
      expect(limited.workers[0].commands).toContain("go depth 1"),
    );
    expect(limited.workers[0].commands).toContain(
      "setoption name UCI_Elo value 1320",
    );
    limited.workers[0].emit("bestmove e2e4");
    await expect(search).resolves.toBe("e2e4");

    const finished = new ChessGame("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    await expect(
      limited.engine.bestMove(finished.position(), { depth: 1, elo: 400 }),
    ).resolves.toBeNull();
    limited.engine.dispose();
  });

  it("maps lower Elo targets to higher random-move probabilities", () => {
    expect(randomMoveProbability(1320)).toBe(0);
    expect(randomMoveProbability(1600)).toBe(0);
    expect(randomMoveProbability(400)).toBeCloseTo(0.99, 2);
    expect(randomMoveProbability(800)).toBeGreaterThan(
      randomMoveProbability(1000),
    );
    expect(randomMoveProbability(1000)).toBeGreaterThan(
      randomMoveProbability(1200),
    );
  });

  it("cancels the active search and cannot consume an old worker's late reply", async () => {
    const { engine, workers } = createEngine();
    const position = new ChessGame().position();
    const abort = new AbortController();
    const searching = engine.bestMove(position, {}, abort.signal);
    await vi.waitFor(() =>
      expect(workers[0].commands).toContain("go movetime 300"),
    );
    const next = engine.bestMove(position, { depth: 1 });
    const cancelled = expect(searching).rejects.toMatchObject({
      name: "AbortError",
    });
    abort.abort();
    await cancelled;
    expect(workers[0].closed).toBe(true);
    expect(workers[0].commands.at(-1)).toBe("stop");
    await vi.waitFor(() => expect(workers[1].commands).toContain("go depth 1"));
    workers[0].emit("bestmove d2d4");
    workers[1].emit("bestmove e2e4");
    await expect(next).resolves.toBe("e2e4");
    engine.dispose();
  });

  it("rejects queued cancellation promptly and validates the engine move", async () => {
    const { engine, workers } = createEngine();
    const position = new ChessGame().position();
    const first = engine.bestMove(position, { depth: 1 });
    const abort = new AbortController();
    const queued = engine.bestMove(position, { depth: 5 }, abort.signal);
    const cancelled = expect(queued).rejects.toMatchObject({
      name: "AbortError",
    });
    abort.abort();
    await cancelled;
    await vi.waitFor(() => expect(workers[0].commands).toContain("go depth 1"));

    const invalid = expect(first).rejects.toThrow("illegal move");
    workers[0].emit("bestmove e2e5");
    await invalid;
    expect(workers[0].commands).not.toContain("go depth 5");
    engine.dispose();
  });

  it("recovers from a worker crash and reads the no-move response", async () => {
    const { engine, workers } = createEngine();
    const first = engine.bestMove(new ChessGame().position(), {});
    const crash = expect(first).rejects.toThrow("worker crash");
    await vi.waitFor(() =>
      expect(workers[0].commands).toContain("go movetime 300"),
    );
    workers[0].crash("worker crash");
    await crash;
    expect(workers[0].closed).toBe(true);

    const game = new ChessGame("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    const next = engine.bestMove(game.position(), {});
    await vi.waitFor(() =>
      expect(workers[1].commands).toContain("go movetime 300"),
    );
    workers[1].emit("bestmove (none)");
    await expect(next).resolves.toBeNull();
    engine.dispose();
  });

  it("times out and disconnects a worker that never finishes initialization", async () => {
    const worker = new ScriptedWorker();
    vi.spyOn(worker, "postMessage").mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      const engine = new StockfishEngine(() => worker);
      const initialization = expect(engine.initialize()).rejects.toThrow(
        "timed out waiting for uci",
      );
      await vi.advanceTimersByTimeAsync(60_000);
      await initialization;
      expect(worker.closed).toBe(true);
      engine.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
