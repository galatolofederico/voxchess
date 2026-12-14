import { Chess } from "chess.js";
import { memo } from "react";
import type { ChessMove, Color, Language, Square } from "../contracts";
import { pieceArtwork } from "./piece-artwork";
import { copy, pieces } from "./i18n";

export function boardRows(fen: string, side: Color) {
  const ranks = new Chess(fen).board();
  const files = "abcdefgh";
  const rows = ranks.map((rank, row) =>
    rank.map((piece, column) => ({
      piece,
      square: `${files[column]}${8 - row}` as Square,
      dark: (row + column) % 2 !== 0,
    })),
  );
  return side === "w" ? rows : rows.reverse().map((row) => row.reverse());
}

/** The position after the first `ply` moves of a game. */
export function fenAtPly(
  initialFen: string,
  moves: readonly ChessMove[],
  ply: number,
): string {
  const board = new Chess(initialFen);
  for (const move of moves.slice(0, ply))
    board.move({ from: move.from, to: move.to, promotion: move.promotion });
  return board.fen();
}

interface BoardProps {
  fen: string;
  side: Color;
  language: Language;
  lastMove?: ChessMove;
}

export const Board = memo(function Board({
  fen,
  side,
  language,
  lastMove,
}: BoardProps) {
  const rows = boardRows(fen, side);
  const t = copy[language];
  return (
    <table className="vx-board" aria-label={t.board}>
      <tbody>
        {rows.map((row, rowIndex) => (
          <tr key={row[0].square[1]}>
            {row.map(({ piece, square, dark }, column) => {
              const highlighted =
                lastMove?.from === square || lastMove?.to === square;
              const description = piece
                ? `${pieces[language][piece.type]} · ${piece.color === "w" ? t.white : t.black}`
                : "";
              return (
                <td
                  key={square}
                  className={`vx-square ${dark ? "vx-square-dark" : ""} ${highlighted ? "vx-square-last" : ""}`}
                  aria-label={`${square}${description ? ` · ${description}` : ""}`}
                >
                  {column === 0 && (
                    <span className="vx-rank" aria-hidden="true">
                      {square[1]}
                    </span>
                  )}
                  {rowIndex === 7 && (
                    <span className="vx-file" aria-hidden="true">
                      {square[0]}
                    </span>
                  )}
                  {piece && (
                    <span
                      className="vx-piece"
                      aria-hidden="true"
                      dangerouslySetInnerHTML={{
                        __html: pieceArtwork[piece.color][piece.type],
                      }}
                    />
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
});
