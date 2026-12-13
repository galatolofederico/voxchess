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

export function voskChessGrammar(language: Language): string {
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
    ]),
  ]);
}
