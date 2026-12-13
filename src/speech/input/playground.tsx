import { useCallback, useEffect, useRef, useState } from "react";
import type { AudioSegment } from "../../contracts";
import { BrowserMicrophone } from "./index";
import {
  formatMilliseconds,
  meterPercent,
  summarizeSegment,
} from "./diagnostics";
import { defaultVad } from "./model";
import "./playground.css";

type Mode = "hands-free" | "push-to-talk";
type Status = "idle" | "starting" | "listening" | "paused" | "failed";

interface EventRow {
  id: number;
  name: string;
  elapsedMs: number;
}

interface SegmentRow extends ReturnType<typeof summarizeSegment> {
  id: number;
  elapsedMs: number;
}

const labels = {
  en: {
    title: "Microphone diagnostics",
    intro:
      "Inspect local capture, voice activity detection and finalized utterances. Audio never leaves this tab and is not saved.",
    back: "Back to VoxChess",
    language: "Language",
    mode: "Input mode",
    handsFree: "Hands-free",
    pushToTalk: "Push-to-talk",
    start: "Start microphone",
    stop: "Stop",
    pause: "Pause",
    resume: "Resume",
    clear: "Clear log",
    push: "Push to talk",
    pushing: "Release to send",
    pushHint: "Hold the button or Space while you speak.",
    status: "Status",
    idle: "Not started",
    starting: "Requesting microphone",
    listening: "Listening",
    paused: "Paused",
    failed: "Unavailable",
    level: "Input level",
    meter: "Microphone level",
    vadSettings: "VAD settings",
    vadHint: "Restart the microphone to apply changed settings.",
    endpoint: "End of speech silence",
    speechThreshold: "Speech threshold",
    silenceThreshold: "Silence threshold",
    preRoll: "Pre-roll",
    minSpeech: "Minimum speech",
    events: "VAD and input events",
    segments: "Finalized segments",
    noEvents: "Events appear here after the microphone starts.",
    noSegments:
      "Hold a command and the finalized segment summary appears here.",
    elapsed: "Elapsed",
    duration: "Duration",
    peak: "Peak",
    rms: "RMS",
    index: "Segment",
    privacy:
      "The raw samples are summarized and discarded. Only this page's in-memory counters remain.",
    audioTool: "Audio playground",
    error: "Microphone error",
  },
  it: {
    title: "Diagnostica del microfono",
    intro:
      "Controlla cattura locale, rilevamento della voce e segmenti finali. L’audio non lascia questa scheda e non viene salvato.",
    back: "Torna a VoxChess",
    language: "Lingua",
    mode: "Modalità di input",
    handsFree: "Vivavoce",
    pushToTalk: "Premi per parlare",
    start: "Avvia microfono",
    stop: "Ferma",
    pause: "Pausa",
    resume: "Riprendi",
    clear: "Cancella registro",
    push: "Premi per parlare",
    pushing: "Rilascia per inviare",
    pushHint: "Tieni premuto il pulsante o la barra spaziatrice mentre parli.",
    status: "Stato",
    idle: "Non avviato",
    starting: "Richiesta del microfono",
    listening: "In ascolto",
    paused: "In pausa",
    failed: "Non disponibile",
    level: "Livello in ingresso",
    meter: "Livello del microfono",
    vadSettings: "Impostazioni VAD",
    vadHint: "Riavvia il microfono per applicare le modifiche.",
    endpoint: "Silenzio di fine parlato",
    speechThreshold: "Soglia di parlato",
    silenceThreshold: "Soglia di silenzio",
    preRoll: "Pre-roll",
    minSpeech: "Parlato minimo",
    events: "Eventi VAD e di input",
    segments: "Segmenti finali",
    noEvents: "Gli eventi appaiono dopo l’avvio del microfono.",
    noSegments: "Pronuncia un comando per vedere il riepilogo del segmento.",
    elapsed: "Trascorso",
    duration: "Durata",
    peak: "Picco",
    rms: "RMS",
    index: "Segmento",
    privacy:
      "I campioni audio vengono riepilogati e scartati. Restano solo i contatori in memoria di questa pagina.",
    audioTool: "Prova audio",
    error: "Errore del microfono",
  },
};

const statusText: Record<LanguageKey, Record<Status, string>> = {
  en: {
    idle: labels.en.idle,
    starting: labels.en.starting,
    listening: labels.en.listening,
    paused: labels.en.paused,
    failed: labels.en.failed,
  },
  it: {
    idle: labels.it.idle,
    starting: labels.it.starting,
    listening: labels.it.listening,
    paused: labels.it.paused,
    failed: labels.it.failed,
  },
};

type LanguageKey = keyof typeof labels;

export function MicrophonePlayground() {
  const [language, setLanguage] = useState<LanguageKey>("en");
  const [mode, setMode] = useState<Mode>("hands-free");
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");
  const [level, setLevel] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [segments, setSegments] = useState<SegmentRow[]>([]);
  const [vad, setVad] = useState(defaultVad);
  const [held, setHeld] = useState(false);
  const microphone = useRef<BrowserMicrophone | undefined>(undefined);
  const generation = useRef(0);
  const startedAt = useRef(0);
  const eventId = useRef(0);
  const segmentId = useRef(0);
  const levelAt = useRef(0);
  const pressing = useRef(false);
  const t = labels[language];
  const interactive =
    status === "listening" || status === "paused" || status === "starting";

  const stop = useCallback(() => {
    generation.current += 1;
    microphone.current?.dispose();
    microphone.current = undefined;
    pressing.current = false;
    setHeld(false);
    setLevel(0);
    setStatus("idle");
  }, []);

  useEffect(() => () => stop(), [stop]);

  function recordEvent(name: string, timestamp?: number) {
    const elapsedMs = Math.max(
      0,
      (timestamp ?? performance.now()) - startedAt.current,
    );
    const row = { id: ++eventId.current, name, elapsedMs };
    setEvents((current) => [...current.slice(-99), row]);
  }

  function receiveSegment(audio: AudioSegment) {
    const summary = summarizeSegment(audio);
    const row = {
      ...summary,
      id: ++segmentId.current,
      elapsedMs: performance.now() - startedAt.current,
    };
    setSegments((current) => [...current.slice(-19), row]);
  }

  async function begin() {
    stop();
    const run = ++generation.current;
    startedAt.current = performance.now();
    eventId.current = 0;
    segmentId.current = 0;
    setEvents([]);
    setSegments([]);
    setLevels([]);
    setError("");
    setStatus("starting");

    const input = new BrowserMicrophone({
      mode,
      vad,
      onSegment: (audio) => {
        if (generation.current === run) receiveSegment(audio);
      },
      onEvent: (name, timestamp) => {
        if (generation.current !== run) return;
        recordEvent(name, timestamp);
        if (name === "microphone_suspended" && mode === "hands-free")
          setStatus("paused");
      },
      onLevel: (value) => {
        if (generation.current !== run) return;
        const now = performance.now();
        if (now - levelAt.current < 48) return;
        levelAt.current = now;
        setLevel(value);
        setLevels((current) => [...current.slice(-95), value]);
      },
      onError: (reason) => {
        if (generation.current !== run) return;
        const detail =
          reason instanceof Error ? reason.message : String(reason);
        setError(detail);
        setStatus("failed");
        input.dispose();
        microphone.current = undefined;
        setLevel(0);
      },
    });
    microphone.current = input;

    try {
      await input.initialize();
      if (generation.current !== run) return;
      await input.resume();
      if (generation.current !== run) return;
      setStatus("listening");
    } catch (reason) {
      if (generation.current !== run) return;
      const detail = reason instanceof Error ? reason.message : String(reason);
      setError(detail);
      setStatus("failed");
      input.dispose();
      microphone.current = undefined;
    }
  }

  async function pause() {
    const run = generation.current;
    try {
      await microphone.current?.pause();
    } catch (reason) {
      if (generation.current !== run) return;
      setError(reason instanceof Error ? reason.message : String(reason));
      setStatus("failed");
      return;
    }
    if (generation.current !== run) return;
    setLevel(0);
    setStatus("paused");
  }

  async function resume() {
    const run = generation.current;
    try {
      await microphone.current?.resume();
      if (generation.current !== run) return;
      setStatus("listening");
    } catch (reason) {
      if (generation.current !== run) return;
      setError(reason instanceof Error ? reason.message : String(reason));
      setStatus("failed");
    }
  }

  const press = useCallback(() => {
    if (status !== "listening" || mode !== "push-to-talk" || pressing.current)
      return;
    pressing.current = true;
    setHeld(true);
    microphone.current?.startPushToTalk();
  }, [mode, status]);

  const release = useCallback(() => {
    if (!pressing.current) return;
    pressing.current = false;
    setHeld(false);
    microphone.current?.stopPushToTalk();
  }, []);

  useEffect(() => {
    if (mode !== "push-to-talk" || status !== "listening") return;
    function keyDown(event: KeyboardEvent) {
      const target = event.target;
      if (
        event.code !== "Space" ||
        event.repeat ||
        (target instanceof Element &&
          target.closest(
            "button, input, select, textarea, a, summary, [contenteditable]",
          ))
      )
        return;
      event.preventDefault();
      press();
    }
    function keyUp(event: KeyboardEvent) {
      if (event.code !== "Space" || !pressing.current) return;
      event.preventDefault();
      release();
    }
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", release);
      release();
    };
  }, [mode, press, release, status]);

  return (
    <main className="vx-mic" lang={language}>
      <nav className="vx-mic-nav" aria-label="VoxChess">
        <a href="?">{t.back}</a>
        <a href="?audio=1">{t.audioTool}</a>
      </nav>
      <header>
        <h1>{t.title}</h1>
        <p className="vx-mic-intro">{t.intro}</p>
      </header>

      <section className="vx-mic-panel" aria-labelledby="vx-mic-controls">
        <h2 id="vx-mic-controls">{t.status}</h2>
        <div className="vx-mic-controls">
          <label>
            {t.language}
            <select
              value={language}
              onChange={(event) => {
                stop();
                setLanguage(event.currentTarget.value === "it" ? "it" : "en");
              }}
            >
              <option value="en">English</option>
              <option value="it">Italiano</option>
            </select>
          </label>
          <label>
            {t.mode}
            <select
              value={mode}
              onChange={(event) => {
                stop();
                setMode(
                  event.currentTarget.value === "push-to-talk"
                    ? "push-to-talk"
                    : "hands-free",
                );
              }}
            >
              <option value="hands-free">{t.handsFree}</option>
              <option value="push-to-talk">{t.pushToTalk}</option>
            </select>
          </label>
        </div>

        {mode === "hands-free" && (
          <details className="vx-mic-vad">
            <summary>{t.vadSettings}</summary>
            <p className="vx-muted">{t.vadHint}</p>
            <label>
              {t.endpoint}
              <input
                type="range"
                min={250}
                max={800}
                step={16}
                value={vad.endpointMs}
                onChange={(event) =>
                  setVad({
                    ...vad,
                    endpointMs: event.currentTarget.valueAsNumber,
                  })
                }
              />
              <output>{vad.endpointMs} ms</output>
            </label>
            <label>
              {t.speechThreshold}
              <input
                type="range"
                min={0.3}
                max={0.9}
                step={0.05}
                value={vad.speechThreshold}
                onChange={(event) =>
                  setVad({
                    ...vad,
                    speechThreshold: event.currentTarget.valueAsNumber,
                  })
                }
              />
              <output>{vad.speechThreshold.toFixed(2)}</output>
            </label>
            <label>
              {t.silenceThreshold}
              <input
                type="range"
                min={0.1}
                max={0.6}
                step={0.05}
                value={vad.silenceThreshold}
                onChange={(event) =>
                  setVad({
                    ...vad,
                    silenceThreshold: event.currentTarget.valueAsNumber,
                  })
                }
              />
              <output>{vad.silenceThreshold.toFixed(2)}</output>
            </label>
            <label>
              {t.preRoll}
              <input
                type="range"
                min={0}
                max={512}
                step={16}
                value={vad.preRollMs}
                onChange={(event) =>
                  setVad({
                    ...vad,
                    preRollMs: event.currentTarget.valueAsNumber,
                  })
                }
              />
              <output>{vad.preRollMs} ms</output>
            </label>
            <label>
              {t.minSpeech}
              <input
                type="range"
                min={96}
                max={400}
                step={16}
                value={vad.minSpeechMs}
                onChange={(event) =>
                  setVad({
                    ...vad,
                    minSpeechMs: event.currentTarget.valueAsNumber,
                  })
                }
              />
              <output>{vad.minSpeechMs} ms</output>
            </label>
          </details>
        )}

        <div
          className="vx-mic-status"
          data-state={status}
          role="status"
          data-testid="mic-status"
        >
          <strong>{statusText[language][status]}</strong>
          {error && (
            <p className="vx-problem" role="alert">
              {t.error}: {error}
            </p>
          )}
        </div>

        <div className="vx-mic-actions">
          <button
            className="vx-primary"
            type="button"
            onClick={() => void begin()}
          >
            {t.start}
          </button>
          <button type="button" disabled={!interactive} onClick={stop}>
            {t.stop}
          </button>
          {status === "listening" && (
            <button type="button" onClick={() => void pause()}>
              {t.pause}
            </button>
          )}
          {status === "paused" && (
            <button type="button" onClick={() => void resume()}>
              {t.resume}
            </button>
          )}
          <button
            className="vx-text-button"
            type="button"
            onClick={() => {
              setEvents([]);
              setSegments([]);
            }}
          >
            {t.clear}
          </button>
        </div>

        {mode === "push-to-talk" && (
          <div className="vx-mic-ptt">
            <button
              type="button"
              aria-label={t.push}
              aria-describedby="vx-mic-ptt-hint"
              aria-pressed={held}
              disabled={status !== "listening"}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                press();
              }}
              onPointerUp={release}
              onPointerCancel={release}
              onLostPointerCapture={release}
              onBlur={release}
              onKeyDown={(event) => {
                if (event.code !== "Space" && event.key !== "Enter") return;
                event.preventDefault();
                if (!event.repeat) press();
              }}
              onKeyUp={(event) => {
                if (event.code !== "Space" && event.key !== "Enter") return;
                event.preventDefault();
                release();
              }}
            >
              {held ? t.pushing : t.push}
            </button>
            <span id="vx-mic-ptt-hint">{t.pushHint}</span>
          </div>
        )}

        <div className="vx-mic-level">
          <label htmlFor="vx-mic-meter">{t.level}</label>
          <meter
            id="vx-mic-meter"
            aria-label={t.meter}
            min={0}
            max={1}
            value={level}
          />
          <output>{level.toFixed(3)}</output>
        </div>
        <div className="vx-mic-bars" aria-hidden="true">
          {levels.length ? (
            levels.map((value, index) => (
              <span
                key={index}
                style={{ height: `${Math.max(3, meterPercent(value))}%` }}
              />
            ))
          ) : (
            <span className="vx-mic-empty">{t.idle}</span>
          )}
        </div>
        <p className="vx-mic-privacy">{t.privacy}</p>
      </section>

      <div className="vx-mic-grid">
        <section className="vx-mic-panel" aria-labelledby="vx-mic-events">
          <h2 id="vx-mic-events">{t.events}</h2>
          {events.length ? (
            <ol className="vx-mic-events" data-testid="mic-events">
              {events
                .slice()
                .reverse()
                .map((event) => (
                  <li key={event.id}>
                    <span>{event.name}</span>
                    <time>{formatMilliseconds(event.elapsedMs)}</time>
                  </li>
                ))}
            </ol>
          ) : (
            <p className="vx-muted">{t.noEvents}</p>
          )}
        </section>

        <section className="vx-mic-panel" aria-labelledby="vx-mic-segments">
          <h2 id="vx-mic-segments">{t.segments}</h2>
          {segments.length ? (
            <ol className="vx-mic-segments" data-testid="mic-segments">
              {segments
                .slice()
                .reverse()
                .map((segment) => (
                  <li key={segment.id}>
                    <strong>
                      {t.index} {segment.id}
                    </strong>
                    <span>
                      {t.elapsed}: {formatMilliseconds(segment.elapsedMs)} ·{" "}
                      {t.duration}: {formatMilliseconds(segment.durationMs)} ·{" "}
                      {t.peak}: {segment.peak.toFixed(3)} · {t.rms}:{" "}
                      {segment.rms.toFixed(3)}
                    </span>
                  </li>
                ))}
            </ol>
          ) : (
            <p className="vx-muted">{t.noSegments}</p>
          )}
        </section>
      </div>
    </main>
  );
}
