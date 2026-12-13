import { describe, expect, it } from "vitest";
import { ChessGame } from "../chess";
import type { ChessMove, Command, Language, Square } from "../contracts";
import { createCommandResolver, spokenMoveForms } from "./index";

const en = createCommandResolver("en");
const itResolver = createCommandResolver("it");
const starting = new ChessGame().legalMoves();
const move = (uci: string) => ({
  status: "resolved",
  command: { kind: "move", uci },
});

function fixture(to: Square): ChessMove {
  return {
    from: "e4",
    to,
    piece: "n",
    color: "w",
    san: `N${to}`,
    uci: `e4${to}`,
    enPassant: false,
    check: false,
    checkmate: false,
  };
}

describe("coordinate recognition", () => {
  const spoken = {
    en: {
      files: ["Alpha", "Bee", "See", "Dee", "Echo", "Eff", "Gee", "Aitch"],
      ranks: ["one", "two", "three", "four", "five", "six", "seven", "eight"],
    },
    it: {
      files: ["Ancona", "Bi", "Ci", "Di", "E", "Effe", "Gi", "Acca"],
      ranks: ["uno", "due", "tre", "quattro", "cinque", "sei", "sette", "otto"],
    },
  };
  it.each(["en", "it"] as const)(
    "recognizes every coordinate in %s",
    (language) => {
      const resolver = createCommandResolver(language);
      spoken[language].files.forEach((file, col) => {
        spoken[language].ranks.forEach((rank, row) => {
          const to = `${"abcdefgh"[col]}${row + 1}` as Square;
          const candidate = fixture(to);
          for (const phrase of [to, `${to[0]} ${to[1]}`, `${file} ${rank}`]) {
            expect(resolver.resolve(phrase, [candidate])).toEqual(
              move(candidate.uci),
            );
          }
        });
      });
    },
  );

  it.each([
    ["e4", "e2e4"],
    [" E2E4! ", "e2e4"],
    ["e2 e4", "e2e4"],
    ["e2 to e4", "e2e4"],
    ["pawn to e4", "e2e4"],
    ["KnIGht, F. three!", "g1f3"],
    ["night to f tree", "g1f3"],
    ["knight from g won to f three", "g1f3"],
    ["pawn from echo too to ee for", "e2e4"],
    ["g won f tree", "g1f3"],
    ["Knight from g1 – to f3.", "g1f3"],
  ])("normalizes English %s", (phrase, uci) => {
    expect(en.resolve(phrase, starting)).toEqual(move(uci));
  });

  it.each([
    ["Pedone a E quattro.", "e2e4"],
    ["cavallo effe tre", "g1f3"],
    ["cavallo dall’acca due a effe tre", null],
    ["cavallo da gi uno in effe tre", "g1f3"],
    ["e due e quattro", "e2e4"],
    ["e2-e4", "e2e4"],
    ["Cavallo da G. 1 a F. tre!", "g1f3"],
  ])("normalizes Italian %s", (phrase, uci) => {
    const result = itResolver.resolve(phrase, starting);
    if (uci) expect(result).toEqual(move(uci));
    else expect(result.status).toBe("illegal");
  });
});

describe("move constraints", () => {
  it.each([
    ["pawn", "pedone", "a4", "a2a4"],
    ["knight", "cavallo", "a3", "b1a3"],
    ["bishop", "alfiere", "b4", "c3b4"],
    ["rook", "torre", "h3", "h2h3"],
    ["queen", "donna", "f4", "f3f4"],
    ["king", "re", "d1", "e1d1"],
  ])("constrains %s/%s in both languages", (english, italian, square, uci) => {
    const legal = new ChessGame(
      "6k1/8/8/8/8/2B2Q2/P6R/1N2K3 w - - 0 1",
    ).legalMoves();
    expect(en.resolve(`${english} to ${square}`, legal)).toEqual(move(uci));
    expect(itResolver.resolve(`${italian} in ${square}`, legal)).toEqual(
      move(uci),
    );
  });

  it("returns both ambiguous knights and resolves an explicit origin file", () => {
    const legal = new ChessGame(
      "4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1",
    ).legalMoves();
    for (const result of [
      en.resolve("knight to d2", legal),
      itResolver.resolve("cavallo in di due", legal),
    ]) {
      expect(result.status).toBe("ambiguous");
      if (result.status === "ambiguous") {
        expect(
          result.candidates.map((candidate) => candidate.uci).sort(),
        ).toEqual(["b1d2", "f1d2"]);
      }
    }
    expect(en.resolve("knight from b to d2", legal)).toEqual(move("b1d2"));
    expect(itResolver.resolve("cavallo da effe a d2", legal)).toEqual(
      move("f1d2"),
    );
  });

  it("returns ambiguous rooks and resolves an explicit origin rank", () => {
    const legal = new ChessGame("4k3/8/R7/8/8/8/R7/4K3 w - - 0 1").legalMoves();
    expect(en.resolve("rook to a4", legal).status).toBe("ambiguous");
    expect(en.resolve("rook from six to a4", legal)).toEqual(move("a6a4"));
    expect(itResolver.resolve("torre da due a a quattro", legal)).toEqual(
      move("a2a4"),
    );
  });

  it("applies an explicit capture filter, including en passant", () => {
    const game = new ChessGame("4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1");
    game.apply("d7d5");
    const legal = game.legalMoves();
    expect(en.resolve("pawn takes d6", legal)).toEqual(move("e5d6"));
    expect(itResolver.resolve("pedone prende di sei", legal)).toEqual(
      move("e5d6"),
    );
    expect(en.resolve("pawn takes e6", legal).status).toBe("illegal");
  });

  it("resolves both castling directions and rejects castle without a side", () => {
    const legal = new ChessGame(
      "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1",
    ).legalMoves();
    expect(en.resolve("castle king-side", legal)).toEqual(move("e1g1"));
    expect(en.resolve("castle queenside", legal)).toEqual(move("e1c1"));
    expect(en.resolve("O-O-O", legal)).toEqual(move("e1c1"));
    expect(itResolver.resolve("arrocco corto", legal)).toEqual(move("e1g1"));
    expect(itResolver.resolve("arrocco lungo", legal)).toEqual(move("e1c1"));
    expect(en.resolve("castle", legal).status).toBe("unrecognized");
  });

  it("requires a promotion choice and supports every legal choice", () => {
    const legal = new ChessGame("4k3/P7/8/8/8/8/8/4K3 w - - 0 1").legalMoves();
    expect(en.resolve("pawn to a8", legal).status).toBe("ambiguous");
    expect(en.resolve("a7a8", legal).status).toBe("ambiguous");
    const pieces = [
      ["q", "queen", "regina"],
      ["r", "rook", "torre"],
      ["b", "bishop", "alfiere"],
      ["n", "knight", "cavallo"],
    ];
    for (const [suffix, english, italian] of pieces) {
      expect(en.resolve(`pawn to a8 promotes to ${english}`, legal)).toEqual(
        move(`a7a8${suffix}`),
      );
      expect(
        itResolver.resolve(`pedone a a otto promuove a ${italian}`, legal),
      ).toEqual(move(`a7a8${suffix}`));
      expect(en.resolve(`a7a8${suffix}`, legal)).toEqual(move(`a7a8${suffix}`));
    }
    expect(en.resolve("pawn to a8 promotes to king", legal).status).toBe(
      "illegal",
    );
  });

  it("generates alternate spoken forms that preserve exact moves", () => {
    const positions = [
      starting,
      new ChessGame("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1").legalMoves(),
      new ChessGame("4k3/P7/8/8/8/8/8/4K3 w - - 0 1").legalMoves(),
    ];
    for (const language of ["en", "it"] satisfies Language[]) {
      const resolver = createCommandResolver(language);
      for (const legal of positions) {
        for (const candidate of legal) {
          const forms = spokenMoveForms(candidate, language);
          expect(forms.length).toBeGreaterThanOrEqual(2);
          for (const phrase of forms) {
            expect(resolver.resolve(phrase, legal)).toEqual(
              move(candidate.uci),
            );
          }
        }
      }
    }
  });

  it("keeps every legal move expressible from representative positions", () => {
    const positions = [
      new ChessGame(
        "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4",
      ),
      new ChessGame("4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1"),
      new ChessGame("8/P7/8/8/8/8/7p/4K2k w - - 0 1"),
      new ChessGame("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1"),
      new ChessGame("4k3/8/8/8/8/1N3N2/8/4K3 w - - 0 1"),
    ];
    for (const game of positions) {
      const legal = game.legalMoves();
      for (const language of ["en", "it"] satisfies Language[]) {
        const resolver = createCommandResolver(language);
        for (const candidate of legal) {
          for (const phrase of spokenMoveForms(candidate, language)) {
            expect(resolver.resolve(phrase, legal)).toEqual(
              move(candidate.uci),
            );
          }
        }
      }
    }
  });
});

describe("controls and safe rejection", () => {
  const controls: [Exclude<Command["kind"], "move">, string, string][] = [
    ["repeat", "Repeat the Last Move", "Ripeti l’ultima mossa"],
    ["undo", "Undo", "Annulla mossa"],
    ["resign", "Resign", "Abbandona"],
    ["new-game", "New game", "Nuova partita"],
    ["ready", "I’m ready!", "Pronta!"],
    ["cancel", "Cancel", "Annulla"],
    ["confirm", "Confirm", "Sì"],
    ["help", "Help", "Aiuto"],
  ];

  it.each(controls)(
    "matches the entire %s control",
    (kind, english, italian) => {
      expect(en.resolve(english, starting)).toEqual({
        status: "resolved",
        command: { kind },
      });
      expect(itResolver.resolve(italian, starting)).toEqual({
        status: "resolved",
        command: { kind },
      });
    },
  );

  it.each([
    "e2e4q",
    "e2 to e5",
    "bishop takes c6",
    "rook to a3",
    "castle kingside",
  ])("returns illegal for well-formed %s with no matching move", (phrase) => {
    expect(en.resolve(phrase, starting).status).toBe("illegal");
  });

  it.each([
    ["", ""],
    ["hello there", "come va"],
    ["to e4", "a e4"],
    ["do not play e4", "non giocare e4"],
    ["don't move knight to f3", "non muovere il cavallo a f3"],
    ["not d4", "non d4"],
    ["should I move pawn to e4", "posso dire e4"],
    ["e4 and d4", "e4 e d4"],
    ["e4. d4", "e4. d4"],
    ["e4, d4", "e4, d4"],
    ["e2 e4 d2 d4", "e2 e4 d2 d4"],
    [
      "knight from g1 to f3, then pawn to e4",
      "cavallo da g1 a f3, poi pedone a e4",
    ],
    ["e4; undo", "e4; annulla mossa"],
    ["do not resign", "non abbandonare"],
    ["repeat after me", "ripeti dopo di me"],
    ["echo", "effe"],
  ])("rejects negative or unrelated input %j / %j", (english, italian) => {
    expect(en.resolve(english, starting).status).toBe("unrecognized");
    expect(itResolver.resolve(italian, starting).status).toBe("unrecognized");
  });

  it("rejects two separated utterances even if they accidentally form a legal UCI pair", () => {
    for (const resolver of [en, itResolver]) {
      for (const phrase of ["e2. e4", "e2; e4", "e2, e4", "e2! e4"]) {
        expect(resolver.resolve(phrase, starting).status).toBe("unrecognized");
      }
    }
  });
});
