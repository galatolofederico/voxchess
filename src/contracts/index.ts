export type Language = "en" | "it";
export type Color = "w" | "b";

/** Pickable estimated Elo range for the engine strength setting. */
export const ENGINE_ELO_MIN = 400;
export const ENGINE_ELO_MAX = 3190;
/** Lowest estimated Elo supported natively by Stockfish's UCI_Elo option. */
export const STOCKFISH_ELO_MIN = 1320;

/** Reports loading progress as a fraction from 0 to 1. */
export type ProgressCallback = (fraction: number) => void;

export type Piece = "p" | "n" | "b" | "r" | "q" | "k";
export type Promotion = "q" | "r" | "b" | "n";
export type File = "a" | "b" | "c" | "d" | "e" | "f" | "g" | "h";
export type Rank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type Square = `${File}${Rank}`;

export interface ChessMove {
  from: Square;
  to: Square;
  piece: Piece;
  color: Color;
  san: string;
  uci: string;
  captured?: Piece;
  promotion?: Promotion;
  castle?: "kingside" | "queenside";
  enPassant: boolean;
  check: boolean;
  checkmate: boolean;
}

export interface Position {
  fen: string;
  initialFen: string;
  history: readonly string[];
  turn: Color;
  revision: number;
}

export interface AudioSegment {
  samples: Float32Array;
  sampleRate: 16000;
}

export interface RecognitionResult {
  text: string;
  confidence?: number;
  alternatives?: string[];
  requiresConfirmation?: boolean;
  inferenceMs: number;
}

export type Command =
  | { kind: "move"; uci: string }
  | { kind: "repeat" }
  | { kind: "undo" }
  | { kind: "resign" }
  | { kind: "new-game" }
  | { kind: "cancel" }
  | { kind: "confirm" }
  | { kind: "help" };

export type Resolution =
  | { status: "resolved"; command: Command }
  | { status: "ambiguous"; candidates: ChessMove[] }
  | { status: "illegal"; reason: string }
  | { status: "unrecognized" };

export interface SearchOptions {
  moveTimeMs?: number;
  depth?: number;
  /**
   * Estimated Elo for the engine strength; omit for full strength. Values
   * below STOCKFISH_ELO_MIN mix in random legal moves.
   */
  elo?: number;
}

export interface ChessEngine {
  initialize(progress?: ProgressCallback): Promise<void>;
  bestMove(
    position: Position,
    options: SearchOptions,
    signal?: AbortSignal,
  ): Promise<string | null>;
  dispose(): void;
}

export interface SpeechOutput {
  initialize(progress?: ProgressCallback): Promise<void>;
  speak(tokens: readonly string[], signal?: AbortSignal): Promise<void>;
  stop(): void;
  dispose(): void;
}

export interface RecognitionContext {
  legalMoves: readonly ChessMove[];
  expectedCommands: readonly string[];
  positionRevision: number;
}

export interface SpeechRecognizer {
  initialize(progress?: ProgressCallback): Promise<void>;
  transcribe(
    audio: AudioSegment,
    context?: RecognitionContext,
    signal?: AbortSignal,
  ): Promise<RecognitionResult>;
  dispose(): void;
}

export interface CommandResolver {
  resolve(text: string, legalMoves: readonly ChessMove[]): Resolution;
}

export interface MicrophoneInput {
  initialize(progress?: ProgressCallback): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  startPushToTalk(): void;
  stopPushToTalk(): void;
  dispose(): void;
}
