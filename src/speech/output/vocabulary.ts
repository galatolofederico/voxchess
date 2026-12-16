import type { ChessMove, Language, Piece } from "../../contracts";
import vocabulary from "./vocabulary.json";

const pieceTokens: Record<Piece, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};

const files = "abcdefgh".split("");
const ranks = "12345678".split("");

export function speechTokens(language: Language): readonly string[] {
  return [
    ...Object.keys(vocabulary[language].phrases),
    ...files.map((file) => `file_${file}`),
    ...ranks.map((rank) => `rank_${rank}`),
    ...files.flatMap((file) => ranks.map((rank) => `${file}${rank}`)),
  ];
}

export function tokenText(
  language: Language,
  tokens: readonly string[],
): string {
  const phrases: Readonly<Record<string, string>> =
    vocabulary[language].phrases;
  return tokens
    .map((token) => {
      if (/^(file_[a-h]|rank_[1-8])$/.test(token)) return token.slice(-1);
      return Object.hasOwn(phrases, token) ? phrases[token] : token;
    })
    .join(" ");
}

/** Spoken form sent to the speech synthesizer, with sentence punctuation. */
export function speechText(
  language: Language,
  tokens: readonly string[],
): string {
  const text = tokenText(language, tokens).trim();
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

export function moveTokens(move: ChessMove): string[] {
  const tokens = move.castle
    ? [`castle_${move.castle}`]
    : [
        pieceTokens[move.piece],
        "from",
        move.from,
        move.captured || move.enPassant ? "takes" : "to",
        move.to,
      ];

  if (move.enPassant) tokens.push("en_passant");
  if (move.promotion) tokens.push("promotes_to", pieceTokens[move.promotion]);
  if (move.checkmate) tokens.push("checkmate");
  else if (move.check) tokens.push("check");

  return tokens;
}
