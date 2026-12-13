import type { Color, Piece } from "../contracts";
import bB from "./pieces/bB.svg?raw";
import bK from "./pieces/bK.svg?raw";
import bN from "./pieces/bN.svg?raw";
import bP from "./pieces/bP.svg?raw";
import bQ from "./pieces/bQ.svg?raw";
import bR from "./pieces/bR.svg?raw";
import wB from "./pieces/wB.svg?raw";
import wK from "./pieces/wK.svg?raw";
import wN from "./pieces/wN.svg?raw";
import wP from "./pieces/wP.svg?raw";
import wQ from "./pieces/wQ.svg?raw";
import wR from "./pieces/wR.svg?raw";

// The piece artwork is bundled instead of fetched, so the board never renders
// with missing pieces, even on a first visit or while offline.
export const pieceArtwork: Record<Color, Record<Piece, string>> = {
  w: { p: wP, n: wN, b: wB, r: wR, q: wQ, k: wK },
  b: { p: bP, n: bN, b: bB, r: bR, q: bQ, k: bK },
};
