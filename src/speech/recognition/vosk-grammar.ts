import type { Language } from "../../contracts";
import { lexicons } from "../../commands/lexicon";

const alternateFiles: Record<Language, readonly string[]> = {
  en: [
    "alpha",
    "bravo",
    "charlie",
    "delta",
    "echo",
    "foxtrot",
    "golf",
    "hotel",
  ],
  it: [
    "ancona",
    "bologna",
    "como",
    "domodossola",
    "empoli",
    "firenze",
    "genova",
    "hotel",
  ],
};

const rejectionWords: Record<Language, readonly string[]> = {
  en: ["no", "not", "do", "don't", "and", "then", "or", "move"],
  it: ["no", "non", "e", "poi", "o", "muovere", "giocare", "il", "la"],
};

export function voskChessGrammar(
  language: Language,
  explicitPhrases = false,
): string {
  const lexicon = lexicons[language];
  const files = [
    ..."abcdefgh",
    ...Object.values(lexicon.spokenFiles),
    ...alternateFiles[language],
  ];
  const ranks = Object.values(lexicon.spokenRanks);
  const pieceNames = Object.values(lexicon.names);
  const squares = files.flatMap((file) =>
    ranks.map((rank) => `${file} ${rank}`),
  );
  const movePhrases = pieceNames.flatMap((piece) =>
    [...lexicon.from, ...lexicon.to, ...lexicon.capture].map(
      (connector) => `${piece} ${connector}`,
    ),
  );
  const fullPhrases = explicitPhrases
    ? explicitMovePhrases(language, ranks, pieceNames)
    : [];
  return JSON.stringify([
    ...new Set([
      "[unk]",
      ...rejectionWords[language],
      ...files,
      ...ranks,
      ...pieceNames,
      ...lexicon.from,
      ...lexicon.to,
      ...lexicon.capture,
      ...lexicon.promote,
      ...lexicon.controls.keys(),
      ...lexicon.castles.keys(),
      ...squares,
      ...movePhrases,
      ...fullPhrases,
    ]),
  ]);
}

function explicitMovePhrases(
  language: Language,
  ranks: string[],
  pieceNames: string[],
): string[] {
  const lexicon = lexicons[language];
  const directConnectors =
    language === "en" ? ["to", "takes"] : ["a", "in", "prende"];
  const canonicalFiles = [
    ...new Set([..."abcdefgh", ...Object.values(lexicon.spokenFiles)]),
  ];
  const destinationPhrases = pieceNames.flatMap((piece) =>
    directConnectors.flatMap((connector) =>
      canonicalFiles.flatMap((file) =>
        ranks.map((rank) => `${piece} ${connector} ${file} ${rank}`),
      ),
    ),
  );
  const promotionPieces = [
    lexicon.names.q,
    lexicon.names.r,
    lexicon.names.b,
    lexicon.names.n,
  ];
  if (language === "it") promotionPieces.push("regina");
  const promotionPhrases = lexicon.promote.flatMap((connector) =>
    promotionPieces.map((piece) => `${connector} ${piece}`),
  );
  return [...destinationPhrases, ...promotionPhrases];
}
