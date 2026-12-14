import { DEFAULT_POSITION } from "chess.js";
import { describe, expect, it } from "vitest";
import type { ChessMove } from "../contracts";
import { boardRows, fenAtPly } from "./board";

describe("board perspective", () => {
  it("shows a8 in the top left for White", () => {
    const rows = boardRows(DEFAULT_POSITION, "w");
    expect(rows[0][0]).toMatchObject({
      square: "a8",
      dark: false,
      piece: { color: "b", type: "r" },
    });
    expect(rows[7][4].piece).toMatchObject({ color: "w", type: "k" });
  });

  it("rotates the pieces, coordinates and square colors for Black", () => {
    const rows = boardRows(DEFAULT_POSITION, "b");
    expect(rows[0][0]).toMatchObject({
      square: "h1",
      dark: false,
      piece: { color: "w", type: "r" },
    });
    expect(rows[7][0]).toMatchObject({
      square: "h8",
      dark: true,
      piece: { color: "b", type: "r" },
    });
  });
});

describe("history positions", () => {
  const moves = [
    { from: "e2", to: "e4" },
    { from: "e7", to: "e5" },
    { from: "g1", to: "f3" },
  ] as unknown as ChessMove[];

  it("replays the first plies from the initial position", () => {
    expect(fenAtPly(DEFAULT_POSITION, moves, 0)).toBe(DEFAULT_POSITION);
    expect(fenAtPly(DEFAULT_POSITION, moves, 1)).toBe(
      "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
    );
    expect(fenAtPly(DEFAULT_POSITION, moves, 2).split(" ")[0]).toBe(
      "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR",
    );
  });
});
