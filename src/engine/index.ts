import { ChessGame } from "../chess";
import type { ChessEngine, Position, SearchOptions } from "../contracts";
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
  skill?: number;
  lastPosition?: Position;
}

const responseTimeoutMs = 10_000;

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
    private readonly createWorker: () => UciWorker = () =>
      new Worker(assetUrl("engines/stockfish.js")),
  ) {}

  async initialize(): Promise<void> {
    await this.connect().ready;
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

  private connect(): Connection {
    if (this.disposed) throw new DOMException("Engine disposed.", "AbortError");
    if (this.connection) return this.connection;

    const worker = this.createWorker();
    const connection: Connection = { worker };
    this.connection = connection;
    worker.onmessage = ({ data }) => {
      if (typeof data !== "string" || connection !== this.connection) return;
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
    await this.request(connection, ["uci"], (line) => line === "uciok");
    await this.request(
      connection,
      ["ucinewgame", "isready"],
      (line) => line === "readyok",
    );
  }

  private async search(
    position: Position,
    options: SearchOptions,
    signal?: AbortSignal,
  ): Promise<string | null> {
    signal?.throwIfAborted();
    const go = goCommand(options);
    const skill = options.skillLevel ?? 20;
    if (!Number.isInteger(skill) || skill < 0 || skill > 20) {
      throw new RangeError("Stockfish skill must be an integer from 0 to 20.");
    }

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
    if (connection.skill !== skill) {
      commands.push(`setoption name Skill Level value ${skill}`);
    }
    if (commands.length) {
      await this.request(
        connection,
        [...commands, "isready"],
        (line) => line === "readyok",
      );
      connection.skill = skill;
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
