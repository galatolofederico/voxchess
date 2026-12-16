import { ChessGame } from "../chess";
import {
  ENGINE_ELO_MAX,
  ENGINE_ELO_MIN,
  STOCKFISH_ELO_MIN,
} from "../contracts";
import type {
  ChessEngine,
  Position,
  ProgressCallback,
  SearchOptions,
} from "../contracts";
import { assetUrl } from "../contracts/assets";

type UciWorker = Pick<
  Worker,
  "onmessage" | "onmessageerror" | "onerror" | "postMessage" | "terminate"
>;

interface ResponseWaiter {
  match: (line: string) => boolean;
  receive: (line: string) => void;
  reject: (error: unknown) => void;
}

interface Connection {
  worker: UciWorker;
  waiter?: ResponseWaiter;
  ready?: Promise<void>;
  elo?: number;
  lastPosition?: Position;
  progress?: ProgressCallback;
}

interface EngineProgress {
  voxChessEngineProgress: number;
  total: number;
}

/**
 * Chance of playing a uniformly random legal move below Stockfish's native
 * Elo floor. The target expected score against the floor engine is mapped to
 * a blend of full-strength (1320) moves and random moves, which score near 0.
 */
export function randomMoveProbability(elo: number): number {
  if (elo >= STOCKFISH_ELO_MIN) return 0;
  const expectedScore = 1 / (1 + 10 ** ((STOCKFISH_ELO_MIN - elo) / 400));
  return Math.min(1, Math.max(0, 1 - 2 * expectedScore));
}

const responseTimeoutMs = 10_000;
// The handshake fetches and compiles the wasm engine, which can be slow on a
// mobile connection. Search replies keep the shorter timeout.
const initializationTimeoutMs = 60_000;

function isEngineProgress(data: unknown): data is EngineProgress {
  return (
    typeof data === "object" &&
    data !== null &&
    "voxChessEngineProgress" in data &&
    typeof data.voxChessEngineProgress === "number" &&
    "total" in data &&
    typeof data.total === "number"
  );
}

/**
 * Stockfish downloads its wasm runtime from inside its own worker. Wrap the
 * script in a blob worker that counts those bytes, then let Stockfish locate
 * the real wasm file through its own location hash.
 */
function createStockfishWorker(): UciWorker {
  const script = assetUrl("engines/stockfish.js");
  const wasm = assetUrl("engines/stockfish.wasm");
  const source = `
const originalFetch = self.fetch.bind(self);
self.fetch = async (input, init) => {
  const response = await originalFetch(input, init);
  const total = Number(response.headers.get("Content-Length")) || 0;
  if (!response.body || total <= 0) return response;
  const reader = response.body.getReader();
  let loaded = 0;
  let reported = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      loaded += value.byteLength;
      if (loaded - reported >= total / 100 || loaded >= total) {
        reported = loaded;
        self.postMessage({ voxChessEngineProgress: loaded, total });
      }
      controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return new Response(stream, {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  });
};
importScripts(${JSON.stringify(script)});
`;
  const url = URL.createObjectURL(
    new Blob([source], { type: "text/javascript" }),
  );
  return new Worker(`${url}#${encodeURIComponent(wasm)}`);
}

function abortable<T>(task: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return task;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });

    void task
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

function goCommand(options: SearchOptions): string {
  const { depth, moveTimeMs } = options;
  if (depth !== undefined && (!Number.isSafeInteger(depth) || depth < 1)) {
    throw new RangeError("Search depth must be a positive integer.");
  }
  if (
    moveTimeMs !== undefined &&
    (!Number.isSafeInteger(moveTimeMs) || moveTimeMs < 1)
  ) {
    throw new RangeError("Search time must be a positive integer.");
  }
  if (depth === undefined && moveTimeMs === undefined) return "go movetime 300";

  const limits = [];
  if (depth !== undefined) limits.push(`depth ${depth}`);
  if (moveTimeMs !== undefined) limits.push(`movetime ${moveTimeMs}`);
  return `go ${limits.join(" ")}`;
}

export class StockfishEngine implements ChessEngine {
  private connection?: Connection;
  private queue = Promise.resolve();
  private disposed = false;

  constructor(
    private readonly createWorker: () => UciWorker = createStockfishWorker,
    private readonly random: () => number = Math.random,
  ) {}

  async initialize(progress?: ProgressCallback): Promise<void> {
    progress?.(0.01);
    const connection = this.connect(progress);
    connection.progress = progress;
    await connection.ready;
    progress?.(1);
  }

  bestMove(
    position: Position,
    options: SearchOptions,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const snapshot = { ...position, history: [...position.history] };
    const limits = { ...options };
    const search = this.queue.then(() => this.search(snapshot, limits, signal));
    this.queue = search.then(
      () => undefined,
      () => undefined,
    );
    return abortable(search, signal);
  }

  dispose(): void {
    this.disposed = true;
    if (this.connection) {
      this.disconnect(
        this.connection,
        new DOMException("Engine disposed.", "AbortError"),
      );
    }
  }

  private connect(progress?: ProgressCallback): Connection {
    if (this.disposed) throw new DOMException("Engine disposed.", "AbortError");
    if (this.connection) return this.connection;

    const worker = this.createWorker();
    const connection: Connection = { worker, progress };
    this.connection = connection;
    worker.onmessage = ({ data }) => {
      if (connection !== this.connection) return;
      if (isEngineProgress(data)) {
        const fraction =
          data.total > 0 ? data.voxChessEngineProgress / data.total : 0;
        connection.progress?.(0.02 + Math.min(1, fraction) * 0.93);
        return;
      }
      if (typeof data !== "string") return;
      for (const rawLine of data.split(/\r?\n/)) {
        const line = rawLine.trim();
        const waiter = connection.waiter;
        if (waiter?.match(line)) waiter.receive(line);
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      this.disconnect(
        connection,
        new Error(event.message || "Stockfish worker crashed."),
      );
    };
    worker.onmessageerror = () => {
      this.disconnect(
        connection,
        new Error("Stockfish sent an unreadable response."),
      );
    };
    connection.ready = this.handshake(connection);
    return connection;
  }

  private async handshake(connection: Connection): Promise<void> {
    await this.request(
      connection,
      ["uci"],
      (line) => line === "uciok",
      initializationTimeoutMs,
    );
    await this.request(
      connection,
      ["ucinewgame", "isready"],
      (line) => line === "readyok",
      initializationTimeoutMs,
    );
  }

  private async search(
    position: Position,
    options: SearchOptions,
    signal?: AbortSignal,
  ): Promise<string | null> {
    signal?.throwIfAborted();
    const go = goCommand(options);
    const { elo } = options;
    if (
      elo !== undefined &&
      (!Number.isInteger(elo) || elo < ENGINE_ELO_MIN || elo > ENGINE_ELO_MAX)
    ) {
      throw new RangeError(
        `Engine Elo must be an integer from ${ENGINE_ELO_MIN} to ${ENGINE_ELO_MAX}.`,
      );
    }

    if (elo !== undefined && this.random() < randomMoveProbability(elo)) {
      const moves = new ChessGame(position.fen).legalMoves();
      if (!moves.length) return null;
      const index = Math.min(
        moves.length - 1,
        Math.floor(this.random() * moves.length),
      );
      return moves[index].uci;
    }

    const stockfishElo =
      elo === undefined ? undefined : Math.max(elo, STOCKFISH_ELO_MIN);
    const connection = this.connect();
    await connection.ready;
    signal?.throwIfAborted();

    const previous = connection.lastPosition;
    const commands: string[] = [];
    if (
      previous &&
      (previous.initialFen !== position.initialFen ||
        previous.revision >= position.revision ||
        !previous.history.every(
          (move, index) => position.history[index] === move,
        ))
    ) {
      commands.push("ucinewgame");
    }
    if (connection.elo !== stockfishElo) {
      if (stockfishElo === undefined) {
        commands.push("setoption name UCI_LimitStrength value false");
      } else {
        commands.push(
          "setoption name UCI_LimitStrength value true",
          `setoption name UCI_Elo value ${stockfishElo}`,
        );
      }
    }
    if (commands.length) {
      await this.request(
        connection,
        [...commands, "isready"],
        (line) => line === "readyok",
      );
      connection.elo = stockfishElo;
      signal?.throwIfAborted();
    }

    const moves = position.history.length
      ? ` moves ${position.history.join(" ")}`
      : "";
    const line = await this.request(
      connection,
      [`position fen ${position.initialFen}${moves}`, go],
      (line) => /^bestmove(?:\s|$)/.test(line),
      options.moveTimeMs === undefined
        ? 30_000
        : options.moveTimeMs + responseTimeoutMs,
      signal,
    );
    signal?.throwIfAborted();
    connection.lastPosition = position;

    const move = line.split(/\s+/)[1];
    if (move === "(none)" || move === "0000") return null;
    if (
      !new ChessGame(position.fen)
        .legalMoves()
        .some((candidate) => candidate.uci === move)
    ) {
      throw new Error(
        `Stockfish returned an illegal move: ${move ?? "(missing)"}`,
      );
    }
    return move;
  }

  private request(
    connection: Connection,
    commands: readonly string[],
    match: (line: string) => boolean,
    timeoutMs = responseTimeoutMs,
    signal?: AbortSignal,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      if (connection !== this.connection) {
        reject(new Error("Stockfish worker disconnected."));
        return;
      }
      signal?.throwIfAborted();
      const cleanup = () => {
        connection.waiter = undefined;
        clearTimeout(timeout);
        signal?.removeEventListener("abort", abort);
      };
      const abort = () => {
        try {
          connection.worker.postMessage("stop");
        } finally {
          // A terminated worker cannot deliver a late bestmove to a later search.
          this.disconnect(connection, signal?.reason);
        }
      };
      const timeout = setTimeout(() => {
        this.disconnect(
          connection,
          new Error(`Stockfish timed out waiting for ${commands.at(-1)}.`),
        );
      }, timeoutMs);

      connection.waiter = {
        match,
        receive: (line) => {
          cleanup();
          resolve(line);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
      };
      signal?.addEventListener("abort", abort, { once: true });
      try {
        for (const command of commands) connection.worker.postMessage(command);
      } catch (error) {
        this.disconnect(connection, error);
      }
    });
  }

  private disconnect(connection: Connection, error: unknown): void {
    if (connection !== this.connection) return;
    this.connection = undefined;
    connection.worker.terminate();
    connection.waiter?.reject(error);
  }
}
