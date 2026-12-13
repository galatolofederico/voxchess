import { Chess } from "chess.js";
import type { Move } from "chess.js";
import type {
  ChessMove,
  Color,
  Position,
  Promotion,
  Square,
} from "../contracts";

export type GameOutcome =
  | { kind: "checkmate"; winner: Color }
  | {
      kind: "draw";
      reason:
        | "stalemate"
        | "insufficient-material"
        | "repetition"
        | "fivefold-repetition"
        | "fifty-move-rule"
        | "seventy-five-move";
    };

type PgnResult = "*" | "1-0" | "0-1" | "1/2-1/2";

function describe(move: Move): ChessMove {
  // Chess.js generates the SAN suffix from the actual resulting position.
  const checkmate = move.san.endsWith("#");
  return {
    from: move.from,
    to: move.to,
    piece: move.piece,
    color: move.color,
    san: move.san,
    uci: move.lan,
    captured: move.captured,
    promotion: move.promotion as Promotion | undefined,
    castle: move.isKingsideCastle()
      ? "kingside"
      : move.isQueensideCastle()
        ? "queenside"
        : undefined,
    enPassant: move.isEnPassant(),
    check: checkmate || move.san.endsWith("+"),
    checkmate,
  };
}

export class ChessGame {
  private readonly board: Chess;
  private readonly initialFen: string;
  private readonly history: ChessMove[] = [];
  private readonly repetitions = new Map<string, number>();
  private revision = 0;

  constructor(fen?: string) {
    this.board = new Chess(fen);
    this.initialFen = this.board.fen();
    this.adjustRepetition(this.positionKey(), 1);
  }

  private positionKey(): string {
    return this.board.fen().split(" ").slice(0, 4).join(" ");
  }

  private adjustRepetition(key: string, delta: 1 | -1): void {
    const count = (this.repetitions.get(key) ?? 0) + delta;
    if (count > 0) this.repetitions.set(key, count);
    else this.repetitions.delete(key);
  }

  position(): Position {
    return {
      fen: this.board.fen(),
      initialFen: this.initialFen,
      history: this.history.map((move) => move.uci),
      turn: this.board.turn(),
      revision: this.revision,
    };
  }

  moves(): readonly ChessMove[] {
    return this.history.map((move) => ({ ...move }));
  }

  legalMoves(): ChessMove[] {
    return this.board.moves({ verbose: true }).map(describe);
  }

  apply(uci: string): ChessMove {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) {
      throw new Error(`Invalid UCI move: ${uci}`);
    }

    const from = uci.slice(0, 2) as Square;
    const to = uci.slice(2, 4) as Square;
    const promotion = uci[4] as Promotion | undefined;
    const candidates = this.board.moves({ square: from, verbose: true });
    if (
      !candidates.some((move) => move.to === to && move.promotion === promotion)
    ) {
      throw new Error(`Illegal move: ${uci}`);
    }

    const move = describe(this.board.move({ from, to, promotion }));
    this.history.push(move);
    this.revision += 1;
    this.adjustRepetition(this.positionKey(), 1);
    return { ...move };
  }

  undo(): ChessMove | null {
    if (!this.board.history().length) return null;
    const undone = this.positionKey();
    if (!this.board.undo()) return null;
    this.adjustRepetition(undone, -1);
    this.revision += 1;
    return this.history.pop()!;
  }

  inCheck(): boolean {
    return this.board.isCheck();
  }

  outcome(): GameOutcome | null {
    if (this.board.isCheckmate()) {
      return {
        kind: "checkmate",
        winner: this.board.turn() === "w" ? "b" : "w",
      };
    }
    if (this.board.isStalemate()) return { kind: "draw", reason: "stalemate" };
    if (this.board.isInsufficientMaterial())
      return { kind: "draw", reason: "insufficient-material" };
    if ((this.repetitions.get(this.positionKey()) ?? 0) >= 5)
      return { kind: "draw", reason: "fivefold-repetition" };
    const halfmove = Number(this.board.fen().split(" ")[4]);
    if (halfmove >= 150) return { kind: "draw", reason: "seventy-five-move" };
    if (this.board.isThreefoldRepetition())
      return { kind: "draw", reason: "repetition" };
    if (this.board.isDrawByFiftyMoves())
      return { kind: "draw", reason: "fifty-move-rule" };
    return null;
  }

  pgn(result?: PgnResult): string {
    const outcome = this.outcome();
    const boardResult =
      outcome?.kind === "checkmate"
        ? outcome.winner === "w"
          ? "1-0"
          : "0-1"
        : outcome?.kind === "draw"
          ? "1/2-1/2"
          : "*";
    this.board.setHeader("Result", result ?? boardResult);
    return this.board.pgn({ maxWidth: 80 });
  }
}
