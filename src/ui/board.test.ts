import { DEFAULT_POSITION } from "chess.js";
import { describe, expect, it } from "vitest";
import { boardRows } from "./board";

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
