import type { ChessMove, Color, Language, Position } from "../contracts";

export type SessionState =
  | "idle"
  | "initializing"
  | "listening"
  | "recognizing"
  | "resolving"
  | "awaiting-confirmation"
  | "awaiting-ready"
  | "engine-thinking"
  | "speaking"
  | "error"
  | "game-over";

export interface GameSettings {
  language: Language;
  color: Color;
  skillLevel: number;
  moveTimeMs: number;
  volume: number;
  spacingMs: number;
  inputMode: "hands-free" | "push-to-talk" | "text";
  autoGainControl: boolean;
  confirmMoves: boolean;
  acknowledgeMoves: boolean;
}

export const defaultSettings: GameSettings = {
  language: "en",
  color: "w",
  skillLevel: 8,
  moveTimeMs: 350,
  volume: 0.85,
  spacingMs: 45,
  inputMode: "hands-free",
  autoGainControl: true,
  confirmMoves: false,
  acknowledgeMoves: false,
};

export interface DiagnosticEvent {
  name: string;
  time: number;
}

export type LoadStep = "engine" | "speech" | "microphone" | "recognizer";

export interface LoadProgress {
  engine: number;
  speech: number;
  microphone: number;
  recognizer: number;
  percent: number;
}

export interface SessionSnapshot {
  state: SessionState;
  position: Position;
  moves: readonly ChessMove[];
  transcript: string;
  announcement: string;
  muted: boolean;
  confidence?: number;
  voice: "disabled" | "loading" | "ready" | "failed";
  voiceProgress: number;
  loading: LoadProgress;
  error?: string;
  audioLevel: number;
  asrMs?: number;
  engineMs?: number;
  playbackMs?: number;
  firstAudioMs?: number;
  responseMs?: number;
  resolutionMs?: number;
  vadDelayMs?: number;
  events: readonly DiagnosticEvent[];
}
