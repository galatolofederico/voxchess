import { describe, expect, it } from "vitest";
import { ChessGame } from "./index";

describe("ChessGame", () => {
  it("applies strict UCI, exports SAN and PGN, and preserves snapshots after undo", () => {
    const game = new ChessGame();
    const start = game.position();
    expect(game.legalMoves()).toHaveLength(20);
    for (const invalid of ["e4", "e2e4q", "e2e5", "e7e5", "E2E4", "e2e4\n"]) {
      expect(() => game.apply(invalid)).toThrow();
    }
    expect(game.position()).toEqual(start);
    expect(game.apply("e2e4")).toMatchObject({
      san: "e4",
      from: "e2",
      to: "e4",
      piece: "p",
    });
    game.apply("g8f6");
    const advanced = game.position();
    expect(advanced).toMatchObject({
      history: ["e2e4", "g8f6"],
      revision: 2,
      turn: "w",
    });
    expect(game.moves().map((move) => move.san)).toEqual(["e4", "Nf6"]);
    expect(game.pgn()).toMatch(/1\. e4 Nf6 \*$/);
    expect(game.undo()).toMatchObject({ uci: "g8f6" });
    expect(game.position()).toMatchObject({
      history: ["e2e4"],
      revision: 3,
      turn: "b",
    });
    expect(advanced.history).toEqual(["e2e4", "g8f6"]);
  });

  it("handles check and mate in both the legal list and applied move", () => {
    const game = new ChessGame();
    for (const uci of ["f2f3", "e7e5", "g2g4"]) game.apply(uci);
    const mate = game.legalMoves().find((move) => move.uci === "d8h4");
    expect(mate).toMatchObject({ san: "Qh4#", check: true, checkmate: true });
    expect(game.apply("d8h4")).toEqual(mate);
    expect(game.outcome()).toEqual({ kind: "checkmate", winner: "b" });
    expect(game.pgn()).toMatch(/2\. g4 Qh4# 0-1$/);
    game.undo();
    expect(game.outcome()).toBeNull();
    expect(game.pgn()).toMatch(/2\. g4 \*$/);
  });

  it("handles both castles, en passant, and all promotion choices", () => {
    const castle = new ChessGame("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
    expect(castle.apply("e1g1").castle).toBe("kingside");
    expect(castle.apply("e8c8").castle).toBe("queenside");
    expect(castle.pgn()).toContain('[SetUp "1"]');

    const enPassant = new ChessGame("4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1");
    enPassant.apply("d7d5");
    expect(enPassant.apply("e5d6")).toMatchObject({
      san: "exd6",
      enPassant: true,
      captured: "p",
    });

    const promotion = new ChessGame("4k3/P7/8/8/8/8/8/4K3 w - - 0 1");
    const choices = promotion.legalMoves().filter((move) => move.from === "a7");
    expect(choices.map((move) => move.promotion).sort()).toEqual([
      "b",
      "n",
      "q",
      "r",
    ]);
    expect(() => promotion.apply("a7a8")).toThrow("Illegal move");
    expect(promotion.apply("a7a8n")).toMatchObject({
      promotion: "n",
      san: "a8=N",
    });
  });

  it.each([
    ["7k/5Q2/6K1/8/8/8/8/8 b - - 0 1", "stalemate"],
    ["7k/8/8/8/8/8/8/6K1 w - - 0 1", "insufficient-material"],
    ["7k/8/8/8/8/8/8/R5K1 w - - 100 1", "fifty-move-rule"],
  ])("detects terminal position %s", (fen, reason) => {
    const game = new ChessGame(fen);
    expect(game.outcome()).toEqual({ kind: "draw", reason });
    expect(game.pgn().trim()).toMatch(/1\/2-1\/2$/);
  });

  it("detects threefold repetition from move history and clears it after undo", () => {
    const game = new ChessGame();
    const cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];
    for (const move of [...cycle, ...cycle]) game.apply(move);
    expect(game.outcome()).toEqual({ kind: "draw", reason: "repetition" });
    game.undo();
    expect(game.outcome()).toBeNull();
    expect(game.pgn("1-0")).toMatch(/1-0$/);
  });

  it("detects fivefold repetition and the automatic seventy-five-move draw", () => {
    const repeated = new ChessGame();
    const cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];
    for (const move of [...cycle, ...cycle, ...cycle, ...cycle])
      repeated.apply(move);
    expect(repeated.outcome()).toEqual({
      kind: "draw",
      reason: "fivefold-repetition",
    });

    const long = new ChessGame("7k/8/8/8/8/8/8/R5K1 w - - 150 1");
    expect(long.outcome()).toEqual({
      kind: "draw",
      reason: "seventy-five-move",
    });
  });
});
