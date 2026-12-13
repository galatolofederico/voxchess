import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { FormEvent } from "react";
import { DEFAULT_POSITION } from "chess.js";
import type { ChessMove, Color, Language } from "../contracts";
import { assetUrl } from "../contracts/assets";
import {
  downloadOffline,
  getOfflineSnapshot,
  retryOffline,
  subscribeOffline,
} from "../offline";
import { defaultSettings } from "../session";
import type {
  ChessSession,
  GameSettings,
  LoadStep,
  SessionSnapshot,
  SessionState,
} from "../session";
import { createGameStore } from "../storage";
import type { GameStore, StoredGame } from "../storage";
import { Board } from "./board";
import {
  copy,
  modelStatus,
  modes,
  offlineText,
  states,
  turnText,
} from "./i18n";
import type { Copy } from "./i18n";
import "./styles.css";

const commandStates = new Set<SessionState>([
  "listening",
  "awaiting-confirmation",
  "awaiting-ready",
  "game-over",
]);

interface AppProps {
  createSession(settings: GameSettings): ChessSession;
}

export function App({ createSession }: AppProps) {
  const [settings, setSettings] = useState<GameSettings>(defaultSettings);
  const [session, setSession] = useState<ChessSession>();
  const [error, setError] = useState("");
  const [savedGames, setSavedGames] = useState<StoredGame[]>([]);
  const [canSave, setCanSave] = useState(false);
  const active = useRef<ChessSession | undefined>(undefined);
  const store = useRef<GameStore | null>(null);
  const t = copy[settings.language];

  useEffect(() => () => active.current?.dispose(), []);
  useEffect(() => {
    document.documentElement.lang = settings.language;
  }, [settings.language]);
  useEffect(() => {
    let live = true;
    void createGameStore()
      .then(async (created) => {
        if (!live) return;
        store.current = created;
        setCanSave(Boolean(created));
        if (created) {
          const records = await created.list();
          if (live) setSavedGames(records);
        }
      })
      .catch(() => {
        if (live) setCanSave(false);
      });
    return () => {
      live = false;
    };
  }, []);

  async function saveGame(current: ChessSession): Promise<boolean> {
    const archive = store.current;
    if (!archive) return false;
    const snapshot = current.getSnapshot();
    try {
      await archive.save({
        savedAt: new Date().toISOString(),
        pgn: current.pgn(),
        language: settings.language,
        color: settings.color,
        moves: snapshot.moves.length,
      });
      setSavedGames(await archive.list());
      return true;
    } catch {
      return false;
    }
  }

  async function removeSavedGame(id: number): Promise<void> {
    const archive = store.current;
    if (!archive) return;
    try {
      await archive.remove(id);
      setSavedGames(await archive.list());
    } catch {
      // The archive is optional; a storage failure must not affect play.
    }
  }

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current) return;
    try {
      const current = createSession(settings);
      active.current = current;
      setSession(current);
      void current.start();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  function goToSetup() {
    const current = active.current;
    const state = current?.getSnapshot().state;
    if (
      state !== "game-over" &&
      state !== "error" &&
      !window.confirm(t.leavePrompt)
    )
      return;
    current?.dispose();
    active.current = undefined;
    setSession(undefined);
    setError("");
  }

  return (
    <div className="vx-app">
      <header className="vx-header">
        <div className="vx-brand">
          <span className="vx-brand-mark" aria-hidden="true">
            ♞
          </span>{" "}
          VoxChess
        </div>
        <div className="vx-header-controls">
          <OfflinePanel language={settings.language} />
          {session && (
            <button className="vx-text-button" onClick={goToSetup}>
              {t.setupLink}
            </button>
          )}
        </div>
      </header>
      {session ? (
        <Game
          session={session}
          settings={settings}
          canSave={canSave}
          saveGame={() => saveGame(session)}
        />
      ) : (
        <main className="vx-layout vx-setup">
          <section className="vx-setup-card">
            <h1>{t.setupTitle}</h1>
            <p className="vx-muted vx-intro">{t.setupDescription}</p>
            <SetupForm
              settings={settings}
              update={setSettings}
              start={start}
              error={error}
            />
            <SavedGames
              games={savedGames}
              language={settings.language}
              remove={removeSavedGame}
            />
          </section>
          <div className="vx-preview">
            <Board
              fen={DEFAULT_POSITION}
              side={settings.color}
              language={settings.language}
            />
            <p className="vx-board-caption">{t.newBoard}</p>
          </div>
        </main>
      )}
      <footer className="vx-footer">
        <a href="?audio=1">{t.audioTool}</a>
        <a href="?mic=1">{t.micTool}</a>
        <a href={assetUrl("third-party.html")}>{t.notices}</a>
      </footer>
    </div>
  );
}

function OfflinePanel({ language }: { language: Language }) {
  const status = useSyncExternalStore(subscribeOffline, getOfflineSnapshot);
  const t = copy[language];
  const mb = (value: number) =>
    new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(
      value / 1e6,
    );
  return (
    <div className="vx-offline">
      <div
        className="vx-offline-status"
        role="status"
        data-state={status.state}
      >
        <span className="vx-dot" aria-hidden="true" />
        {offlineText[language][status.state]}
      </div>
      {(status.state === "error" ||
        (status.available && status.state === "shell")) && (
        <button
          className="vx-text-button"
          onClick={status.state === "error" ? retryOffline : downloadOffline}
        >
          {status.state === "error" ? t.retry : t.download}
        </button>
      )}
      {status.state === "downloading" && (
        <div className="vx-loading">
          <progress
            aria-label={t.downloadProgress}
            max={status.total || 1}
            value={status.bytes}
          />
          <span>
            {mb(status.bytes)} / {mb(status.total)} MB
          </span>
        </div>
      )}
      {status.error && (
        <p className="vx-problem" role="alert">
          {status.error}
        </p>
      )}
    </div>
  );
}

interface SetupFormProps {
  settings: GameSettings;
  update(settings: GameSettings): void;
  start(event: FormEvent<HTMLFormElement>): void;
  error: string;
}

function SetupForm({ settings, update, start, error }: SetupFormProps) {
  const t = copy[settings.language];
  const set = <K extends keyof GameSettings>(
    key: K,
    value: GameSettings[K],
  ) => {
    update({ ...settings, [key]: value });
  };
  return (
    <form className="vx-form" onSubmit={start}>
      <div className="vx-grid">
        <label>
          {t.language}
          <select
            value={settings.language}
            onChange={(event) =>
              set("language", event.currentTarget.value as Language)
            }
          >
            <option value="en" lang="en">
              English
            </option>
            <option value="it" lang="it">
              Italiano
            </option>
          </select>
        </label>
        <label>
          {t.side}
          <select
            value={settings.color}
            onChange={(event) =>
              set("color", event.currentTarget.value as Color)
            }
          >
            <option value="w">{t.white}</option>
            <option value="b">{t.black}</option>
          </select>
        </label>
      </div>
      <label>
        {t.inputMode}
        <select
          value={settings.inputMode}
          onChange={(event) =>
            set(
              "inputMode",
              event.currentTarget.value as GameSettings["inputMode"],
            )
          }
        >
          {Object.entries(modes[settings.language]).map(([value, name]) => (
            <option value={value} key={value}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="vx-grid">
        <Slider
          label={t.difficulty}
          min={0}
          max={20}
          step={1}
          value={settings.skillLevel}
          suffix=" / 20"
          update={(value) => set("skillLevel", value)}
        />
        <Slider
          label={t.responseTime}
          min={100}
          max={1500}
          step={50}
          value={settings.moveTimeMs}
          suffix=" ms"
          update={(value) => set("moveTimeMs", value)}
        />
        <Slider
          label={t.volume}
          min={0}
          max={100}
          step={1}
          value={Math.round(settings.volume * 100)}
          suffix="%"
          update={(value) => set("volume", value / 100)}
        />
        <Slider
          label={t.spacing}
          min={0}
          max={250}
          step={5}
          value={settings.spacingMs}
          suffix=" ms"
          update={(value) => set("spacingMs", value)}
        />
      </div>
      <div className="vx-checks">
        <label>
          <input
            type="checkbox"
            checked={settings.autoGainControl}
            onChange={(event) =>
              set("autoGainControl", event.currentTarget.checked)
            }
          />{" "}
          {t.autoGain}
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings.confirmMoves}
            onChange={(event) =>
              set("confirmMoves", event.currentTarget.checked)
            }
          />{" "}
          {t.confirmMoves}
        </label>
        <label>
          <input
            type="checkbox"
            checked={settings.acknowledgeMoves}
            onChange={(event) =>
              set("acknowledgeMoves", event.currentTarget.checked)
            }
          />{" "}
          {t.acknowledgeMoves}
        </label>
      </div>
      {error && (
        <p className="vx-problem" role="alert">
          {error}
        </p>
      )}
      <button className="vx-primary vx-start" type="submit">
        {t.start}
        <span aria-hidden="true">→</span>
      </button>
    </form>
  );
}

function SavedGames({
  games,
  language,
  remove,
}: {
  games: readonly StoredGame[];
  language: Language;
  remove(id: number): Promise<void>;
}) {
  if (!games.length) return null;
  const t = copy[language];
  const sorted = [...games].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  return (
    <details className="vx-saved">
      <summary>
        {t.savedGames} ({games.length})
      </summary>
      <p className="vx-muted">{t.savedHint}</p>
      <ol>
        {sorted.map((game, index) => {
          const date = new Date(game.savedAt);
          const when = Number.isNaN(date.valueOf())
            ? game.savedAt
            : new Intl.DateTimeFormat(language, {
                dateStyle: "medium",
                timeStyle: "short",
              }).format(date);
          return (
            <li key={game.id ?? index}>
              <div>
                <strong>{when}</strong>
                <span>
                  {game.color === "w" ? t.white : t.black} · {game.moves}{" "}
                  {t.plies}
                </span>
              </div>
              <div className="vx-saved-actions">
                <button
                  type="button"
                  onClick={() => downloadPgn(game.pgn)}
                  aria-label={`${t.downloadSaved} ${when}`}
                >
                  {t.downloadSaved}
                </button>
                {game.id !== undefined && (
                  <button
                    type="button"
                    className="vx-text-button"
                    onClick={() => void remove(game.id!)}
                    aria-label={`${t.deleteSaved} ${when}`}
                  >
                    {t.deleteSaved}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </details>
  );
}

function Slider({
  label,
  min,
  max,
  step,
  value,
  suffix,
  update,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  suffix: string;
  update(value: number): void;
}) {
  return (
    <label className="vx-slider">
      <span>
        {label}{" "}
        <span className="vx-slider-value" aria-hidden="true">
          {value}
          {suffix}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={`${value}${suffix}`}
        onChange={(event) => update(event.currentTarget.valueAsNumber)}
      />
    </label>
  );
}

function Game({
  session,
  settings,
  canSave,
  saveGame,
}: {
  session: ChessSession;
  settings: GameSettings;
  canSave: boolean;
  saveGame(): Promise<boolean>;
}) {
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [physical, setPhysical] = useState(false);
  const [showLatest, setShowLatest] = useState(true);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState("");
  const t = copy[settings.language];
  const language = settings.language;
  const lastMove = snapshot.moves.at(-1);
  const playReady = commandStates.has(snapshot.state);
  const microphone = snapshot.voice === "ready" && !snapshot.muted;

  useEffect(() => {
    setSaved(false);
    setSaveError("");
  }, [snapshot.moves.length]);

  if (snapshot.state === "initializing")
    return (
      <LoadingScreen
        language={language}
        settings={settings}
        snapshot={snapshot}
      />
    );

  return (
    <main className={`vx-layout vx-game ${physical ? "vx-game-physical" : ""}`}>
      {!physical && (
        <section className="vx-play-board">
          <div className="vx-board-header">
            <h1>{t.board}</h1>
            <button
              type="button"
              className="vx-text-button"
              aria-pressed={false}
              onClick={() => setPhysical(true)}
            >
              {t.hideBoard}
            </button>
          </div>
          <Board
            fen={snapshot.position.fen}
            side={settings.color}
            language={language}
            lastMove={lastMove}
          />
          <p className="vx-board-caption">
            {turnText(language, snapshot.position.turn)}
          </p>
        </section>
      )}
      <div className="vx-console">
        {physical && (
          <div className="vx-board-header">
            <h1>{t.physical}</h1>
            <button
              type="button"
              className="vx-text-button"
              aria-pressed={true}
              onClick={() => setPhysical(false)}
            >
              {t.showBoard}
            </button>
          </div>
        )}
        <section className="vx-interaction">
          <Status language={language} settings={settings} snapshot={snapshot} />
          {snapshot.voice === "failed" && (
            <p className="vx-problem" role="alert">
              {t.voiceFailed}
            </p>
          )}
          {snapshot.state === "error" && snapshot.error && (
            <p className="vx-problem" role="alert">
              {snapshot.error}
            </p>
          )}
          {physical && (
            <button
              className="vx-text-button vx-latest-toggle"
              type="button"
              aria-pressed={showLatest}
              onClick={() => setShowLatest(!showLatest)}
            >
              {showLatest ? t.hideMove : t.showMove}
            </button>
          )}
          {(!physical || showLatest) && (
            <dl className="vx-feedback">
              {!physical && (
                <div>
                  <dt>{t.latestTranscript}</dt>
                  <dd data-testid="latest-transcript">
                    {snapshot.transcript || "—"}
                  </dd>
                </div>
              )}
              <div>
                <dt>{t.latestAnnouncement}</dt>
                <dd data-testid="latest-announcement">
                  {snapshot.announcement || "—"}
                </dd>
              </div>
            </dl>
          )}
          <div className="vx-controls">
            <button
              type="button"
              disabled={!playReady}
              onClick={() => void session.submitText(t.repeatCommand)}
            >
              {t.repeat}
            </button>
            <button
              type="button"
              disabled={!snapshot.moves.length}
              onClick={() => void session.submitText(t.undoCommand)}
            >
              {t.undo}
            </button>
            {settings.inputMode !== "text" && (
              <button
                type="button"
                aria-pressed={snapshot.muted}
                disabled={snapshot.voice !== "ready"}
                onClick={() => session.setMuted(!snapshot.muted)}
              >
                {snapshot.muted ? t.unmute : t.mute}
              </button>
            )}
            <button type="button" onClick={() => downloadPgn(session.pgn())}>
              {t.pgn}
            </button>
            {canSave && (
              <button
                type="button"
                disabled={!snapshot.moves.length || saved}
                onClick={() => {
                  void saveGame().then((ok) => {
                    setSaved(ok);
                    setSaveError(ok ? "" : t.saveFailed);
                  });
                }}
              >
                {saved ? t.saved : t.save}
              </button>
            )}
            <button
              type="button"
              disabled={!playReady}
              onClick={() => void session.submitText(t.newGameCommand)}
            >
              {t.newGame}
            </button>
            <button
              type="button"
              disabled={!playReady || snapshot.state === "game-over"}
              onClick={() => void session.submitText(t.resignCommand)}
            >
              {t.resign}
            </button>
          </div>
          {saveError && (
            <p className="vx-problem" role="alert">
              {saveError}
            </p>
          )}
          {snapshot.state === "awaiting-confirmation" && (
            <div className="vx-controls">
              <button
                type="button"
                className="vx-primary"
                onClick={() => void session.submitText(t.confirmCommand)}
              >
                {t.confirm}
              </button>
              <button
                type="button"
                onClick={() => void session.submitText(t.cancelCommand)}
              >
                {t.cancel}
              </button>
            </div>
          )}
          {snapshot.state === "awaiting-ready" && (
            <div className="vx-controls">
              <button
                type="button"
                className="vx-primary"
                onClick={() => void session.submitText(t.readyCommand)}
              >
                {t.ready}
              </button>
            </div>
          )}
          {settings.inputMode === "push-to-talk" && (
            <PushToTalk
              session={session}
              enabled={playReady && microphone}
              t={t}
            />
          )}
          <TextCommand
            t={t}
            active={playReady}
            submit={(text) => void session.submitText(text)}
          />
        </section>
        {!physical && <History language={language} moves={snapshot.moves} />}
        {!physical && (
          <Diagnostics
            language={language}
            snapshot={snapshot}
            vadActive={
              playReady && microphone && settings.inputMode === "hands-free"
            }
          />
        )}
      </div>
    </main>
  );
}

function LoadingScreen({
  language,
  settings,
  snapshot,
}: {
  language: Language;
  settings: GameSettings;
  snapshot: SessionSnapshot;
}) {
  const t = copy[language];
  const percent = Math.round(snapshot.loading.percent);
  const steps: { key: LoadStep; label: string }[] = [
    { key: "engine", label: t.loadingEngine },
    { key: "speech", label: t.loadingSpeech },
    ...(settings.inputMode === "text"
      ? []
      : [
          { key: "microphone" as const, label: t.loadingMicrophone },
          { key: "recognizer" as const, label: t.loadingRecognizer },
        ]),
  ];
  return (
    <main className="vx-layout vx-loading-page">
      <section className="vx-loading-card" aria-busy="true">
        <p className="vx-loading-eyebrow">{states[language].initializing}</p>
        <h1>{t.loadingTitle}</h1>
        <p className="vx-muted">{t.loadingDescription}</p>
        <div className="vx-loading-meter">
          <progress aria-label={t.loadingProgress} max={100} value={percent} />
          <span>{percent}%</span>
        </div>
        <ul className="vx-loading-steps">
          {steps.map(({ key, label }) => {
            const value = snapshot.loading[key];
            const failed =
              snapshot.voice === "failed" &&
              (key === "microphone" || key === "recognizer");
            return (
              <li
                key={key}
                data-state={failed ? "failed" : value >= 1 ? "done" : "loading"}
              >
                <span>{label}</span>
                <span>
                  {failed
                    ? modelStatus[language].failed
                    : value >= 1
                      ? t.loaded
                      : `${Math.round(value * 100)}%`}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="vx-loading-hint">{t.loadingHint}</p>
      </section>
    </main>
  );
}

function Status({
  language,
  settings,
  snapshot,
}: {
  language: Language;
  settings: GameSettings;
  snapshot: SessionSnapshot;
}) {
  let label = states[language][snapshot.state];
  if (snapshot.state === "listening") {
    if (snapshot.muted) label = copy[language].muted;
    else if (snapshot.voice === "loading")
      label =
        language === "it"
          ? "Caricamento del modello vocale"
          : "Loading speech model";
    else if (
      settings.inputMode !== "hands-free" ||
      snapshot.voice !== "ready"
    ) {
      label =
        language === "it" ? "Pronto per un comando" : "Ready for a command";
    }
  }
  return (
    <div
      className="vx-status"
      data-testid="session-status"
      data-state={snapshot.state}
      data-voice={snapshot.voice}
      role="status"
    >
      <span className="vx-wave" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
      <div>
        <p>{label}</p>
        {snapshot.state !== "game-over" && (
          <small>{turnText(language, snapshot.position.turn)}</small>
        )}
      </div>
    </div>
  );
}

function TextCommand({
  t,
  active,
  submit,
}: {
  t: Copy;
  active: boolean;
  submit(text: string): void;
}) {
  const [text, setText] = useState("");
  return (
    <form
      className="vx-text-command"
      onSubmit={(event) => {
        event.preventDefault();
        if (!active || !text.trim()) return;
        submit(text);
        setText("");
      }}
    >
      <label htmlFor="vx-text-command">{t.textCommand}</label>
      <div>
        <input
          id="vx-text-command"
          value={text}
          placeholder={t.commandExample}
          onChange={(event) => setText(event.currentTarget.value)}
        />
        <button
          className="vx-primary"
          type="submit"
          disabled={!active || !text.trim()}
        >
          {t.send}
        </button>
      </div>
    </form>
  );
}

function PushToTalk({
  session,
  enabled,
  t,
}: {
  session: ChessSession;
  enabled: boolean;
  t: Copy;
}) {
  const [held, setHeld] = useState(false);
  const pressing = useRef(false);

  const start = useCallback(() => {
    if (!enabled || pressing.current) return;
    pressing.current = true;
    setHeld(true);
    session.startPushToTalk();
  }, [enabled, session]);

  const stop = useCallback(() => {
    if (!pressing.current) return;
    pressing.current = false;
    setHeld(false);
    session.stopPushToTalk();
  }, [session]);

  useEffect(() => {
    if (!enabled) stop();
  }, [enabled, stop]);

  useEffect(() => {
    function keyDown(event: KeyboardEvent) {
      const interactive =
        event.target instanceof Element &&
        event.target.closest(
          "button, input, select, textarea, a, summary, [contenteditable]",
        );
      if (event.code !== "Space" || event.repeat || interactive || !enabled)
        return;
      event.preventDefault();
      start();
    }
    function keyUp(event: KeyboardEvent) {
      if (event.code !== "Space" || !pressing.current) return;
      event.preventDefault();
      stop();
    }
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", stop);
      stop();
    };
  }, [enabled, start, stop]);

  return (
    <div className="vx-ptt">
      <button
        type="button"
        aria-label={t.push}
        aria-describedby="vx-ptt-hint"
        aria-pressed={held}
        disabled={!enabled}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          start();
        }}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
        onBlur={stop}
        onKeyDown={(event) => {
          if (event.code !== "Space" && event.key !== "Enter") return;
          event.preventDefault();
          if (!event.repeat) start();
        }}
        onKeyUp={(event) => {
          if (event.code !== "Space" && event.key !== "Enter") return;
          event.preventDefault();
          stop();
        }}
      >
        {held ? t.pushing : t.push}
      </button>
      <span id="vx-ptt-hint">{t.pushHint}</span>
    </div>
  );
}

function downloadPgn(pgn: string) {
  const url = URL.createObjectURL(
    new Blob([pgn], { type: "application/x-chess-pgn;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "voxchess.pgn";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function History({
  language,
  moves,
}: {
  language: Language;
  moves: readonly ChessMove[];
}) {
  const t = copy[language];
  return (
    <section className="vx-history" aria-labelledby="vx-history-title">
      <h2 id="vx-history-title">{t.history}</h2>
      <ol data-testid="move-history">
        {moves.map((move, index) => (
          <li key={index} data-color={move.color}>
            <span>
              {Math.floor(index / 2) + 1}
              {move.color === "w" ? "." : "…"}
            </span>
            <strong>{move.san}</strong>
          </li>
        ))}
      </ol>
      {!moves.length && <p className="vx-muted">{t.noMoves}</p>}
    </section>
  );
}

function Diagnostics({
  language,
  snapshot,
  vadActive,
}: {
  language: Language;
  snapshot: SessionSnapshot;
  vadActive: boolean;
}) {
  const t = copy[language];
  const timing = [
    [t.vadMs, snapshot.vadDelayMs],
    [t.recognitionMs, snapshot.asrMs],
    [t.resolutionMs, snapshot.resolutionMs],
    [t.searchMs, snapshot.engineMs],
    [t.audioStartMs, snapshot.firstAudioMs],
    [t.playbackMs, snapshot.playbackMs],
    [t.responseMs, snapshot.responseMs],
  ] as const;
  const offline = useSyncExternalStore(subscribeOffline, getOfflineSnapshot);
  return (
    <details className="vx-diagnostics">
      <summary>{t.diagnostics}</summary>
      <dl>
        <div>
          <dt>{t.voiceModel}</dt>
          <dd>
            {modelStatus[language][snapshot.voice]}
            {snapshot.voice === "loading" &&
              ` · ${Math.round(snapshot.voiceProgress)}%`}
          </dd>
        </div>
        <div>
          <dt>{t.backend}</dt>
          <dd>{snapshot.voice === "disabled" ? "—" : t.backendName}</dd>
        </div>
        <div>
          <dt>{t.confidence}</dt>
          <dd>
            {snapshot.confidence === undefined
              ? "—"
              : `${Math.round(snapshot.confidence * 100)}%`}
          </dd>
        </div>
        <div>
          <dt>{t.vad}</dt>
          <dd>{vadActive ? t.vadOn : t.vadOff}</dd>
        </div>
        <div>
          <dt>{t.meter}</dt>
          <dd>
            <meter
              aria-label={t.meter}
              min={0}
              max={1}
              value={snapshot.audioLevel}
            />
          </dd>
        </div>
        <div>
          <dt>{offlineText[language].ready}</dt>
          <dd>{offlineText[language][offline.state]}</dd>
        </div>
        {timing.map(([label, time]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{time === undefined ? "—" : `${Math.round(time)} ms`}</dd>
          </div>
        ))}
      </dl>
      {snapshot.error && <p className="vx-problem">{snapshot.error}</p>}
      {!!snapshot.events.length && (
        <>
          <h2>{t.events}</h2>
          <ul>
            {snapshot.events
              .slice(-10)
              .reverse()
              .map((event) => (
                <li key={`${event.name}-${event.time}`}>
                  {event.name} · {Math.round(event.time)} ms
                </li>
              ))}
          </ul>
        </>
      )}
    </details>
  );
}
