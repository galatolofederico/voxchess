import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { ChessGame } from "../../src/chess";
import { StockfishEngine } from "../../src/engine";

function nodeStockfish() {
  const script = fileURLToPath(
    new URL(
      "../../node_modules/stockfish/src/stockfish-17.1-lite-single-03e3232.js",
      import.meta.url,
    ),
  );
  const child = spawn(process.execPath, [script], { stdio: "pipe" });
  const reader = createInterface({ input: child.stdout });
  let closed = false;
  let stderr = "";
  const worker = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    onmessageerror: null as ((event: MessageEvent) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    postMessage(command: string) {
      child.stdin.write(`${command}\n`);
    },
    terminate() {
      closed = true;
      reader.close();
      child.kill();
    },
  };

  function reportError(message: string) {
    if (closed) return;
    const event = Object.assign(new Event("error"), { message }) as ErrorEvent;
    worker.onerror?.(event);
  }

  reader.on("line", (data) =>
    worker.onmessage?.(new MessageEvent("message", { data })),
  );
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  child.on("error", (error) => reportError(error.message));
  child.stdin.on("error", (error) => reportError(error.message));
  child.on("exit", (code, signal) =>
    reportError(`Stockfish exited with ${code ?? signal}. ${stderr.trim()}`),
  );

  return worker;
}

it("completes a legal game from the standard starting position with Stockfish WASM", async () => {
  const engine = new StockfishEngine(nodeStockfish);
  const game = new ChessGame();
  try {
    await engine.initialize();
    for (let ply = 0; ply < 600 && !game.outcome(); ply += 1) {
      const uci = await engine.bestMove(game.position(), { depth: 2 });
      expect(uci).not.toBeNull();
      game.apply(uci!);
    }
    expect(game.outcome()).not.toBeNull();
    expect(game.pgn()).toMatch(/(?:1-0|0-1|1\/2-1\/2)$/);
  } finally {
    engine.dispose();
  }
}, 30_000);
