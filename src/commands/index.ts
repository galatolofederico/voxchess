import type {
  ChessMove,
  CommandResolver,
  File,
  Language,
  Piece,
  Rank,
  Resolution,
  Square,
} from "../contracts";
import { lexicons } from "./lexicon";

type Lexicon = (typeof lexicons)[Language];

interface MoveConstraints {
  to?: Square;
  from?: Square;
  file?: File;
  rank?: Rank;
  piece?: Piece;
  capture?: boolean;
  promotion?: Piece;
  castle?: ChessMove["castle"];
}

const squarePattern = /^[a-h][1-8]$/;
const uciPattern = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;
const terminalPunctuation =
  /^[\s"'\u2018-\u201d.,!?;:]+|[\s"'\u2018-\u201d.,!?;:]+$/g;
const unrecognized: Resolution = { status: "unrecognized" };

function splitWords(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

function parseSquare(
  words: readonly string[],
  lexicon: Lexicon,
): Square | undefined {
  if (words.length === 1 && squarePattern.test(words[0]))
    return words[0] as Square;
  if (words.length !== 2) return undefined;
  const file = lexicon.files.get(words[0]);
  const rank = lexicon.ranks.get(words[1]);
  return file && rank ? `${file}${rank}` : undefined;
}

function endSquare(words: readonly string[], lexicon: Lexicon) {
  const compact = parseSquare(words.slice(-1), lexicon);
  if (compact) return { square: compact, words: 1 };
  const spoken = parseSquare(words.slice(-2), lexicon);
  return spoken ? { square: spoken, words: 2 } : undefined;
}

function normalize(input: string, lexicon: Lexicon): string | undefined {
  const text = input
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(terminalPunctuation, "")
    .replace(/\b([a-h])\.(?=\s)/g, "$1")
    .replace(/[’'\p{Pd}]/gu, " ");

  // A sentence boundary can separate independently spoken moves.
  if (!text || /[.!?;…:]/u.test(text)) return undefined;

  const phrases = text.split(",").map(splitWords);
  for (let index = 1; index < phrases.length; index++) {
    const next = phrases[index];
    if (
      endSquare(phrases[index - 1], lexicon) &&
      (parseSquare(next.slice(0, 1), lexicon) ||
        parseSquare(next.slice(0, 2), lexicon))
    ) {
      return undefined;
    }
  }
  return phrases.flat().join(" ");
}

function parsePromotion(words: string[], lexicon: Lexicon): Piece | undefined {
  const piece = lexicon.pieces.get(words.at(-1) ?? "");
  if (!piece) return undefined;

  for (const connector of lexicon.promote) {
    const count = connector.split(" ").length;
    if (words.slice(-count - 1, -1).join(" ") === connector) {
      words.splice(-count - 1);
      return piece;
    }
  }
  return undefined;
}

function parseOrigin(
  words: readonly string[],
  allowPartial: boolean,
  lexicon: Lexicon,
): MoveConstraints | undefined {
  const square = parseSquare(words, lexicon);
  if (square) return { from: square };
  if (!allowPartial || words.length !== 1) return undefined;

  const file = lexicon.files.get(words[0]);
  if (file) return { file };
  const rank = lexicon.ranks.get(words[0]);
  return rank ? { rank } : undefined;
}

function parseMove(
  text: string,
  lexicon: Lexicon,
): MoveConstraints | undefined {
  const castle = lexicon.castles.get(text);
  if (castle) return { castle };

  const uci = uciPattern.exec(text);
  if (uci)
    return {
      from: uci[1] as Square,
      to: uci[2] as Square,
      promotion: uci[3] as Piece | undefined,
    };

  const words = text.split(" ");
  const piece = lexicon.pieces.get(words[0]);
  if (piece) words.shift();
  const promotion = parsePromotion(words, lexicon);
  const target = endSquare(words, lexicon);
  if (!target) return undefined;
  words.splice(-target.words);

  const separator = words.at(-1) ?? "";
  const capture = lexicon.capture.has(separator);
  const hasSeparator = capture || lexicon.to.has(separator);
  if (hasSeparator) words.pop();
  const explicitOrigin = lexicon.from.has(words[0]);
  if (explicitOrigin) words.shift();

  if (!words.length) {
    if (explicitOrigin || (hasSeparator && !piece)) return undefined;
    return { to: target.square, piece, promotion, capture };
  }

  if (explicitOrigin && !hasSeparator) return undefined;
  const origin = parseOrigin(words, explicitOrigin && hasSeparator, lexicon);
  return origin && { ...origin, to: target.square, piece, promotion, capture };
}

function matches(move: ChessMove, terms: MoveConstraints): boolean {
  return (
    (!terms.to || move.to === terms.to) &&
    (!terms.from || move.from === terms.from) &&
    (!terms.file || move.from[0] === terms.file) &&
    (!terms.rank || move.from[1] === String(terms.rank)) &&
    (!terms.piece || move.piece === terms.piece) &&
    (!terms.capture || Boolean(move.captured || move.enPassant)) &&
    (!terms.promotion || move.promotion === terms.promotion) &&
    (!terms.castle || move.castle === terms.castle)
  );
}

export function createCommandResolver(language: Language): CommandResolver {
  const lexicon = lexicons[language];

  return {
    resolve(input, legalMoves) {
      const text = normalize(input, lexicon);
      if (!text) return unrecognized;

      const control = lexicon.controls.get(text);
      if (control) return { status: "resolved", command: { kind: control } };

      const constraints = parseMove(text, lexicon);
      if (!constraints) return unrecognized;

      const candidates = legalMoves.filter((move) =>
        matches(move, constraints),
      );
      if (!candidates.length)
        return { status: "illegal", reason: "no-legal-match" };
      if (candidates.length > 1) return { status: "ambiguous", candidates };
      return {
        status: "resolved",
        command: { kind: "move", uci: candidates[0].uci },
      };
    },
  };
}

function spokenSquare(square: Square, lexicon: Lexicon): string {
  return `${lexicon.spokenFiles[square[0] as File]} ${lexicon.spokenRanks[Number(square[1]) as Rank]}`;
}

export function spokenMoveForms(move: ChessMove, language: Language): string[] {
  const lexicon = lexicons[language];
  const { names, words } = lexicon;
  const from = spokenSquare(move.from, lexicon);
  const to = spokenSquare(move.to, lexicon);
  const connector = move.captured || move.enPassant ? words.capture : words.to;
  const promotion = move.promotion
    ? ` ${words.promote} ${names[move.promotion]}`
    : "";
  const forms = [
    `${names[move.piece]} ${words.from} ${from} ${connector} ${to}${promotion}`,
    `${from} ${to}${promotion}`,
  ];
  if (move.castle) {
    for (const [phrase, side] of lexicon.castles) {
      if (side === move.castle && !/^[o0] /.test(phrase)) forms.push(phrase);
    }
  }
  return forms;
}
