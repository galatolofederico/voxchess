import { ChessGame } from "../chess";
import type {
  AudioSegment,
  ChessEngine,
  ChessMove,
  Command,
  CommandResolver,
  MicrophoneInput,
  SpeechOutput,
  SpeechRecognizer,
} from "../contracts";
import { moveTokens, tokenText } from "../speech/output";
import type {
  GameSettings,
  LoadProgress,
  LoadStep,
  SessionSnapshot,
  SessionState,
} from "./types";
export { defaultSettings } from "./types";
export type {
  GameSettings,
  LoadProgress,
  LoadStep,
  SessionSnapshot,
  SessionState,
} from "./types";

/**
 * Approximate bytes loaded by each step. They keep the overall bar
 * proportional to the work done, so a large speech model does not finish
 * before a small speech clip.
 */
const loadWeights: Record<LoadStep, number> = {
  engine: 7.3e6,
  speech: 5.5e6,
  microphone: 17.2e6,
  recognizer: 44e6,
};

export interface VoiceCallbacks {
  segment(audio: AudioSegment): void;
  progress(percent: number): void;
  level(level: number): void;
  event(name: string, timestamp?: number): void;
  error(error: unknown): void;
}

export interface SessionDependencies {
  engine: ChessEngine;
  output: SpeechOutput;
  resolver: CommandResolver;
  voice?: (callbacks: VoiceCallbacks) => {
    input: MicrophoneInput;
    recognizer: SpeechRecognizer;
  };
  guardMs?: number;
  game?: ChessGame;
}

type Confirmation = Extract<Command, { kind: "move" | "resign" | "new-game" }>;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  if (!ms || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}

export class ChessSession {
  private game: ChessGame;
  private snapshot: SessionSnapshot;
  private listeners = new Set<() => void>();
  private operation = new AbortController();
  private input?: MicrophoneInput;
  private recognizer?: SpeechRecognizer;
  private inputTail = Promise.resolve();
  private confirmation?: Confirmation;
  private lastEngineMove?: ChessMove;
  private readyPending = false;
  private finished = false;
  private resigned = false;
  private started = false;
  private disposed = false;
  private speechEndedAt?: number;

  constructor(
    private readonly settings: GameSettings,
    private readonly deps: SessionDependencies,
  ) {
    this.game = deps.game ?? new ChessGame();
    this.snapshot = {
      state: "idle",
      position: this.game.position(),
      moves: this.game.moves(),
      transcript: "",
      announcement: "",
      muted: false,
      voice: "disabled",
      voiceProgress: 0,
      loading: {
        engine: 0,
        speech: 0,
        microphone: 0,
        recognizer: 0,
        percent: 0,
      },
      audioLevel: 0,
      events: [],
    };
  }

  getSnapshot = (): SessionSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  pgn = (): string =>
    this.game.pgn(
      this.resigned ? (this.settings.color === "w" ? "0-1" : "1-0") : undefined,
    );

  private update(patch: Partial<SessionSnapshot>): void {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  private mark(name: string, time = performance.now()): number {
    this.update({
      events: [...this.snapshot.events.slice(-79), { name, time }],
    });
    return time;
  }

  private publishGame(): void {
    this.update({ position: this.game.position(), moves: this.game.moves() });
  }

  private loadPercent(loading: LoadProgress): number {
    const steps: LoadStep[] = this.deps.voice
      ? ["engine", "speech", "microphone", "recognizer"]
      : ["engine", "speech"];
    let loaded = 0;
    let total = 0;
    for (const step of steps) {
      loaded += loadWeights[step] * loading[step];
      total += loadWeights[step];
    }
    return total ? Math.round((loaded / total) * 100) : 0;
  }

  private reportLoad(step: LoadStep, fraction: number): void {
    const value = Math.min(
      1,
      Math.max(0, Number.isFinite(fraction) ? fraction : 0),
    );
    if (value <= this.snapshot.loading[step]) return;
    const loading = { ...this.snapshot.loading, [step]: value };
    this.update({
      loading: { ...loading, percent: this.loadPercent(loading) },
    });
  }

  private async load(
    step: LoadStep,
    initialize: (report: (fraction: number) => void) => Promise<void>,
  ): Promise<void> {
    await initialize((fraction) => this.reportLoad(step, fraction));
    this.reportLoad(step, 1);
  }

  private isListening(): boolean {
    return [
      "listening",
      "awaiting-confirmation",
      "awaiting-ready",
      "game-over",
    ].includes(this.snapshot.state);
  }

  private syncInput(): Promise<void> {
    this.inputTail = this.inputTail
      .then(async () => {
        if (!this.input || this.disposed || this.snapshot.voice !== "ready")
          return;
        if (this.isListening() && !this.snapshot.muted)
          await this.input.resume();
        else await this.input.pause();
      })
      .catch((error: unknown) => this.voiceFailed(error));
    return this.inputTail;
  }

  private setState(state: SessionState): void {
    this.update({ state });
    void this.syncInput();
  }

  private begin(): AbortSignal {
    this.operation.abort();
    this.operation = new AbortController();
    return this.operation.signal;
  }

  private voiceFailed(error: unknown): void {
    if (this.disposed || this.snapshot.voice === "failed") return;
    this.update({ voice: "failed", error: errorText(error) });
    this.input?.dispose();
    this.recognizer?.dispose();
  }

  private async startVoice(): Promise<void> {
    if (!this.deps.voice) return;
    this.update({ voice: "loading" });
    try {
      const { input, recognizer } = this.deps.voice({
        segment: (audio) => void this.receiveAudio(audio),
        progress: (voiceProgress) => {
          this.update({ voiceProgress });
          this.reportLoad("recognizer", voiceProgress / 100);
        },
        level: (audioLevel) => this.update({ audioLevel }),
        event: (name, timestamp) => {
          const time = this.mark(name, timestamp);
          if (name === "speech_end") this.speechEndedAt = time;
          if (
            name === "vad_segment_ready" &&
            this.speechEndedAt !== undefined
          ) {
            this.update({ vadDelayMs: time - this.speechEndedAt });
          }
        },
        error: (error) => this.voiceFailed(error),
      });
      this.input = input;
      this.recognizer = recognizer;
      await Promise.all([
        this.load("microphone", (report) => input.initialize(report)),
        this.load("recognizer", async () => {
          await recognizer.initialize();
        }),
      ]);
      if (this.snapshot.voice !== "failed" && !this.disposed) {
        this.update({ voice: "ready", voiceProgress: 100 });
        await this.syncInput();
      }
    } catch (error) {
      this.voiceFailed(error);
    }
  }

  async start(): Promise<void> {
    if (this.started || this.disposed) return;
    this.started = true;
    const signal = this.begin();
    this.setState("initializing");
    const voice = this.deps.voice ? this.startVoice() : Promise.resolve();
    await this.run(signal, async () => {
      await Promise.all([
        this.load("engine", (report) => this.deps.engine.initialize(report)),
        this.load("speech", (report) => this.deps.output.initialize(report)),
        voice,
      ]);
      if (signal.aborted) return;
      this.update({
        loading: { ...this.snapshot.loading, percent: 100 },
      });
      await this.speak(["game_started"], signal);
      await this.advance(signal);
    });
  }

  setMuted(muted: boolean): void {
    this.update({ muted, ...(muted ? { audioLevel: 0 } : {}) });
    void this.syncInput();
    if (muted && this.snapshot.state === "recognizing")
      void this.settle(this.begin());
  }

  startPushToTalk(): void {
    if (
      this.isListening() &&
      !this.snapshot.muted &&
      this.snapshot.voice === "ready"
    ) {
      this.input?.startPushToTalk();
    }
  }

  stopPushToTalk(): void {
    this.input?.stopPushToTalk();
  }

  async submitText(text: string): Promise<void> {
    if (this.disposed || !text.trim()) return;
    const resolution = this.deps.resolver.resolve(text, this.game.legalMoves());
    const interrupt =
      resolution.status === "resolved" &&
      ["undo", "cancel", "new-game", "resign"].includes(
        resolution.command.kind,
      );
    const busy = ["engine-thinking", "speaking", "recognizing"].includes(
      this.snapshot.state,
    );
    if (!this.isListening() && !(interrupt && busy)) return;
    const signal = this.begin();
    this.speechEndedAt = undefined;
    this.setState("resolving");
    this.update({ confidence: undefined });
    await this.run(signal, () => this.resolve(text, signal));
  }

  private async receiveAudio(audio: AudioSegment): Promise<void> {
    if (
      !this.isListening() ||
      this.snapshot.muted ||
      !this.recognizer ||
      this.snapshot.voice !== "ready" ||
      this.disposed
    )
      return;
    const signal = this.begin();
    const positionRevision = this.game.position().revision;
    this.setState("recognizing");
    this.update({ confidence: undefined });
    await this.run(signal, async () => {
      await this.syncInput();
      if (signal.aborted) return;
      const start = this.mark("asr_start");
      let result;
      try {
        result = await this.recognizer!.transcribe(
          audio,
          {
            positionRevision,
            legalMoves: this.game.legalMoves(),
            expectedCommands: this.confirmation ? ["confirm", "cancel"] : [],
          },
          signal,
        );
      } catch (error) {
        if (!signal.aborted) {
          this.voiceFailed(error);
          await this.settle(signal);
        }
        return;
      }
      if (signal.aborted || positionRevision !== this.game.position().revision)
        return;
      this.update({
        asrMs: this.mark("asr_end") - start,
        confidence: result.confidence,
      });
      this.setState("resolving");
      await this.resolve(result.text, signal, result.requiresConfirmation);
    });
  }

  private async resolve(
    text: string,
    signal: AbortSignal,
    requireConfirmation = false,
  ): Promise<void> {
    const started = performance.now();
    const result = this.deps.resolver.resolve(text, this.game.legalMoves());
    this.update({
      transcript: text,
      resolutionMs: this.mark("command_resolved") - started,
    });
    if (result.status === "resolved") {
      await this.dispatch(result.command, signal, requireConfirmation);
      return;
    }
    if (result.status === "ambiguous") {
      const origins = [...new Set(result.candidates.map((move) => move.from))];
      await this.speak(
        origins.length > 1 ? ["which_piece", ...origins] : ["which_promotion"],
        signal,
      );
    } else if (result.status === "illegal") {
      await this.speak(["illegal_move"], signal);
    } else if (text.trim()) {
      await this.speak(["please_repeat"], signal);
    }
    await this.advance(signal);
  }

  private async dispatch(
    command: Command,
    signal: AbortSignal,
    requireConfirmation: boolean,
  ): Promise<void> {
    if (requireConfirmation && command.kind !== "move") {
      await this.speak(["please_repeat"], signal);
      await this.advance(signal);
      return;
    }
    switch (command.kind) {
      case "repeat":
        await this.speak(
          this.lastEngineMove ? moveTokens(this.lastEngineMove) : ["no_move"],
          signal,
        );
        break;
      case "undo":
        this.confirmation = undefined;
        this.readyPending = false;
        await this.undo(signal);
        break;
      case "ready":
        this.readyPending = false;
        break;
      case "cancel":
        this.confirmation = undefined;
        await this.speak(["cancelled"], signal);
        break;
      case "help":
        await this.speak(["help"], signal);
        break;
      case "confirm": {
        const pending = this.confirmation;
        this.confirmation = undefined;
        if (!pending) break;
        if (pending.kind === "move") {
          await this.playHuman(pending.uci, signal);
        } else if (pending.kind === "new-game") {
          this.game = new ChessGame();
          this.finished = false;
          this.resigned = false;
          this.readyPending = false;
          this.lastEngineMove = undefined;
          this.publishGame();
          await this.speak(["game_started"], signal);
        } else {
          this.finished = true;
          this.resigned = true;
          this.readyPending = false;
          await this.speak(["game_over", "you_lose"], signal);
        }
        break;
      }
      case "new-game":
      case "resign":
        if (command.kind === "resign" && this.finished) break;
        this.confirmation = command;
        await this.speak(
          [command.kind === "resign" ? "confirm_resign" : "confirm_new_game"],
          signal,
        );
        break;
      case "move":
        if (
          this.finished ||
          this.game.position().turn !== this.settings.color ||
          this.readyPending
        ) {
          await this.speak(
            this.readyPending ? ["say_ready"] : ["illegal_move"],
            signal,
          );
        } else if (
          requireConfirmation ||
          this.settings.confirmMoves ||
          this.confirmation
        ) {
          this.confirmation = command;
          const move = this.game
            .legalMoves()
            .find(({ uci }) => uci === command.uci);
          await this.speak(
            move ? [...moveTokens(move), "confirm"] : ["illegal_move"],
            signal,
          );
        } else {
          await this.playHuman(command.uci, signal);
        }
        break;
    }
    await this.advance(signal);
  }

  private async undo(signal: AbortSignal): Promise<void> {
    const moves = this.game.moves();
    const humanIndex = moves.findLastIndex(
      (move) => move.color === this.settings.color,
    );
    if (humanIndex < 0) {
      await this.speak(["nothing_to_undo"], signal);
      return;
    }
    this.finished = false;
    this.resigned = false;
    for (let index = moves.length; index > humanIndex; index--)
      this.game.undo();
    this.lastEngineMove = this.game
      .moves()
      .findLast((move) => move.color !== this.settings.color);
    this.publishGame();
    await this.speak(["move_undone"], signal);
  }

  private async playHuman(uci: string, signal: AbortSignal): Promise<void> {
    if (
      signal.aborted ||
      this.finished ||
      this.game.position().turn !== this.settings.color
    )
      return;
    if (!this.game.legalMoves().some((move) => move.uci === uci)) {
      await this.speak(["illegal_move"], signal);
      return;
    }
    this.game.apply(uci);
    this.mark("player_move_applied");
    this.publishGame();
  }

  private async advance(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    if (!this.finished && !this.confirmation) {
      let outcome = this.game.outcome();
      if (!outcome && this.game.position().turn !== this.settings.color) {
        this.setState("engine-thinking");
        const position = this.game.position();
        const started = this.mark("engine_start");
        const uci = await this.deps.engine.bestMove(
          position,
          {
            moveTimeMs: this.settings.moveTimeMs,
            skillLevel: this.settings.skillLevel,
          },
          signal,
        );
        if (
          signal.aborted ||
          position.revision !== this.game.position().revision
        )
          return;
        this.update({ engineMs: this.mark("engine_end") - started });
        if (!this.game.legalMoves().some((move) => move.uci === uci) || !uci) {
          throw new Error("Stockfish returned no legal move");
        }
        this.lastEngineMove = this.game.apply(uci);
        this.mark("engine_move_applied");
        this.publishGame();
        outcome = this.game.outcome();
        this.readyPending = this.settings.acknowledgeMoves && !outcome;
        await this.speak(
          [
            ...moveTokens(this.lastEngineMove),
            ...(this.readyPending ? ["say_ready"] : []),
          ],
          signal,
        );
      }
      if (outcome && !signal.aborted) {
        this.finished = true;
        await this.speak(
          [
            "game_over",
            outcome.kind === "draw"
              ? "draw"
              : outcome.winner === this.settings.color
                ? "you_win"
                : "you_lose",
          ],
          signal,
        );
      }
    }
    await this.settle(signal);
  }

  private async speak(tokens: string[], signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    this.setState("speaking");
    await this.syncInput();
    if (signal.aborted) return;
    this.update({ announcement: tokenText(this.settings.language, tokens) });
    const started = this.mark("playback_start");
    const speechEndedAt = this.speechEndedAt;
    this.speechEndedAt = undefined;
    await this.deps.output.speak(tokens, signal);
    if (signal.aborted) return;
    const metrics = (
      this.deps.output as SpeechOutput & {
        lastTiming?: { requestedAt: number; scheduledStartAt: number };
      }
    ).lastTiming;
    this.update({
      playbackMs: this.mark("playback_end") - started,
      firstAudioMs: metrics
        ? metrics.scheduledStartAt - metrics.requestedAt
        : undefined,
      ...(speechEndedAt === undefined
        ? {}
        : {
            responseMs: (metrics?.scheduledStartAt ?? started) - speechEndedAt,
          }),
    });
    await delay(this.deps.guardMs ?? 250, signal);
  }

  private async settle(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    this.setState(
      this.confirmation
        ? "awaiting-confirmation"
        : this.finished
          ? "game-over"
          : this.readyPending
            ? "awaiting-ready"
            : "listening",
    );
    await this.syncInput();
    if (!signal.aborted) this.mark("listening_resumed");
  }

  private async run(
    signal: AbortSignal,
    work: () => Promise<void>,
  ): Promise<void> {
    try {
      await work();
    } catch (error) {
      if (!signal.aborted) {
        this.update({ error: errorText(error) });
        this.setState("error");
        // A voice-first game should not fail silently on a physical board.
        // Speech output may be the component that failed, so ignore its error.
        void this.deps.output.speak(["error"], signal).catch(() => undefined);
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.operation.abort();
    this.input?.dispose();
    this.recognizer?.dispose();
    this.deps.engine.dispose();
    this.deps.output.dispose();
    this.listeners.clear();
  }
}
