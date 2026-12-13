import type { Command, File, Language, Piece, Rank } from "../contracts";

export type ControlCommand = Exclude<Command["kind"], "move">;

interface Lexicon {
  pieces: ReadonlyMap<string, Piece>;
  files: ReadonlyMap<string, File>;
  ranks: ReadonlyMap<string, Rank>;
  controls: ReadonlyMap<string, ControlCommand>;
  castles: ReadonlyMap<string, "kingside" | "queenside">;
  from: ReadonlySet<string>;
  to: ReadonlySet<string>;
  capture: ReadonlySet<string>;
  promote: readonly string[];
  names: Record<Piece, string>;
  spokenFiles: Record<File, string>;
  spokenRanks: Record<Rank, string>;
  words: { from: string; to: string; capture: string; promote: string };
}

function aliases<Value extends string | number>(
  entries: readonly (readonly [Value, string])[],
): ReadonlyMap<string, Value> {
  const values = new Map<string, Value>();
  for (const [value, words] of entries) {
    for (const word of words.split("|")) values.set(word, value);
  }
  return values;
}

const english = {
  pieces: aliases<Piece>([
    ["p", "pawn|pawns"],
    ["n", "knight|night"],
    ["b", "bishop"],
    ["r", "rook"],
    ["q", "queen"],
    ["k", "king"],
  ]),
  files: aliases<File>([
    ["a", "a|ay|alpha|alfa"],
    ["b", "b|bee|be|bravo"],
    ["c", "c|see|sea|cee|charlie"],
    ["d", "d|dee|delta"],
    ["e", "e|ee|echo"],
    ["f", "f|ef|eff|foxtrot"],
    ["g", "g|gee|golf"],
    ["h", "h|aitch|haitch|hotel"],
  ]),
  ranks: aliases<Rank>([
    [1, "1|one|won"],
    [2, "2|two|too|to"],
    [3, "3|three|tree"],
    [4, "4|four|for|fore"],
    [5, "5|five"],
    [6, "6|six"],
    [7, "7|seven"],
    [8, "8|eight|ate"],
  ]),
  controls: aliases<ControlCommand>([
    ["repeat", "repeat|repeat move|repeat last move|repeat the last move"],
    ["undo", "undo|undo move|take back|take back move"],
    ["resign", "resign|i resign"],
    ["new-game", "new game|start new game|start a new game"],
    ["ready", "ready|i am ready|i m ready"],
    ["cancel", "cancel|cancel that"],
    ["confirm", "confirm|confirm move|yes"],
    ["help", "help|commands"],
  ]),
  castles: aliases<"kingside" | "queenside">([
    [
      "kingside",
      "castle kingside|castle king side|castle short|short castle|o o|0 0",
    ],
    [
      "queenside",
      "castle queenside|castle queen side|castle long|long castle|o o o|0 0 0",
    ],
  ]),
  from: new Set(["from"]),
  to: new Set(["to"]),
  capture: new Set(["takes", "take", "captures", "capture", "x"]),
  promote: ["promotes to", "promote to", "promotes", "promote", "equals"],
  names: {
    p: "pawn",
    n: "knight",
    b: "bishop",
    r: "rook",
    q: "queen",
    k: "king",
  },
  spokenFiles: {
    a: "ay",
    b: "bee",
    c: "see",
    d: "dee",
    e: "ee",
    f: "eff",
    g: "gee",
    h: "aitch",
  },
  spokenRanks: {
    1: "one",
    2: "two",
    3: "three",
    4: "four",
    5: "five",
    6: "six",
    7: "seven",
    8: "eight",
  },
  words: { from: "from", to: "to", capture: "takes", promote: "promotes to" },
} satisfies Lexicon;

const italian = {
  pieces: aliases<Piece>([
    ["p", "pedone|pedon"],
    ["n", "cavallo|caval"],
    ["b", "alfiere|alfier"],
    ["r", "torre"],
    ["q", "donna|regina"],
    ["k", "re"],
  ]),
  files: aliases<File>([
    ["a", "a|ancona|alfa|alpha"],
    ["b", "b|bi|bologna|bravo"],
    ["c", "c|ci|como|charlie"],
    ["d", "d|di|domodossola|delta"],
    ["e", "e|empoli|echo"],
    ["f", "f|effe|efe|firenze|foxtrot"],
    ["g", "g|gi|genova|golf"],
    ["h", "h|acca|hotel"],
  ]),
  ranks: aliases<Rank>([
    [1, "1|uno"],
    [2, "2|due"],
    [3, "3|tre"],
    [4, "4|quattro"],
    [5, "5|cinque"],
    [6, "6|sei"],
    [7, "7|sette"],
    [8, "8|otto"],
  ]),
  controls: aliases<ControlCommand>([
    [
      "repeat",
      "ripeti|ripeti mossa|ripeti la mossa|ripeti ultima mossa|ripeti l ultima mossa",
    ],
    ["undo", "annulla mossa|annulla la mossa|torna indietro|ritira la mossa"],
    ["resign", "abbandona|abbandono|mi arrendo"],
    ["new-game", "nuova partita|inizia nuova partita|inizia una nuova partita"],
    ["ready", "pronto|pronta|sono pronto|sono pronta"],
    ["cancel", "annulla|cancella"],
    ["confirm", "conferma|confermo|conferma mossa|si"],
    ["help", "aiuto|comandi"],
  ]),
  castles: aliases<"kingside" | "queenside">([
    [
      "kingside",
      "arrocco corto|arrocco lato re|arrocco sul lato del re|o o|0 0",
    ],
    [
      "queenside",
      "arrocco lungo|arrocco lato donna|arrocco lato regina|arrocco sul lato della donna|o o o|0 0 0",
    ],
  ]),
  from: new Set(["da", "dal", "dalla", "dall"]),
  to: new Set(["a", "in", "su", "verso"]),
  capture: new Set(["prende", "prendi", "cattura", "mangia", "x"]),
  promote: [
    "promuove a",
    "promuovi a",
    "promozione a",
    "promosso a",
    "promuove",
    "promuovi",
    "uguale",
  ],
  names: {
    p: "pedone",
    n: "cavallo",
    b: "alfiere",
    r: "torre",
    q: "donna",
    k: "re",
  },
  spokenFiles: {
    a: "a",
    b: "bi",
    c: "ci",
    d: "di",
    e: "e",
    f: "effe",
    g: "gi",
    h: "acca",
  },
  spokenRanks: {
    1: "uno",
    2: "due",
    3: "tre",
    4: "quattro",
    5: "cinque",
    6: "sei",
    7: "sette",
    8: "otto",
  },
  words: { from: "da", to: "a", capture: "prende", promote: "promuove a" },
} satisfies Lexicon;

export const lexicons: Record<Language, Lexicon> = { en: english, it: italian };
