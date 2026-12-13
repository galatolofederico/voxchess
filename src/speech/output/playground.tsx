import { useEffect, useRef, useState } from "react";
import type { Language } from "../../contracts";
import { tokenText, WebAudioSpeechOutput } from "./index";
import type { PlaybackTiming } from "./index";

const labels = {
  en: {
    title: "Audio playground",
    back: "Back to VoxChess",
    language: "Language",
    sequence: "Space-separated speech tokens",
    play: "Play sequence",
    stop: "Stop",
    playing: "Playing…",
    finished: "Playback finished.",
    firstAudio: "Time to first audio",
    playback: "Playback",
    total: "Total",
  },
  it: {
    title: "Prova audio",
    back: "Torna a VoxChess",
    language: "Lingua",
    sequence: "Token audio separati da spazi",
    play: "Riproduci sequenza",
    stop: "Ferma",
    playing: "Riproduzione in corso…",
    finished: "Riproduzione terminata.",
    firstAudio: "Tempo al primo audio",
    playback: "Riproduzione",
    total: "Totale",
  },
};

export function AudioPlayground() {
  const [language, setLanguage] = useState<Language>("en");
  const [sequence, setSequence] = useState("knight from g1 to f3 check");
  const [status, setStatus] = useState("");
  const [timing, setTiming] = useState<PlaybackTiming>();
  const output = useRef<WebAudioSpeechOutput | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    const speech = new WebAudioSpeechOutput(language);
    output.current = speech;
    return () => {
      generation.current += 1;
      speech.dispose();
      output.current = null;
    };
  }, [language]);

  const tokens = sequence.trim().split(/\s+/).filter(Boolean);
  const text = labels[language];

  async function play() {
    const speech = output.current;
    if (!speech || tokens.length === 0) return;
    const run = ++generation.current;
    setStatus(text.playing);
    setTiming(undefined);
    try {
      await Promise.all([speech.resume(), speech.speak(tokens)]);
      if (run === generation.current) {
        setTiming(speech.lastTiming);
        setStatus(text.finished);
      }
    } catch (error) {
      if (run === generation.current) setStatus(String(error));
    }
  }

  return (
    <main lang={language}>
      <nav aria-label="VoxChess">
        <a href="?">{text.back}</a>
      </nav>
      <h1>{text.title}</h1>
      <label>
        {text.language}{" "}
        <select
          value={language}
          onChange={(event) => {
            setLanguage(event.currentTarget.value === "it" ? "it" : "en");
            setStatus("");
            setTiming(undefined);
          }}
        >
          <option value="en">English</option>
          <option value="it">Italiano</option>
        </select>
      </label>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void play();
        }}
      >
        <label>
          {text.sequence}
          <textarea
            rows={3}
            value={sequence}
            onChange={(event) => setSequence(event.currentTarget.value)}
          />
        </label>
        <p>{tokenText(language, tokens)}</p>
        <button type="submit" disabled={tokens.length === 0}>
          {text.play}
        </button>{" "}
        <button
          type="button"
          onClick={() => {
            generation.current += 1;
            output.current?.stop();
            setStatus("");
            setTiming(undefined);
          }}
        >
          {text.stop}
        </button>
      </form>
      <p role="status">{status}</p>
      {timing && (
        <p>
          {text.firstAudio}:{" "}
          {Math.round(timing.scheduledStartAt - timing.requestedAt)} ms ·{" "}
          {text.playback}:{" "}
          {Math.round(timing.endedAt - timing.scheduledStartAt)} ms ·{" "}
          {text.total}: {Math.round(timing.endedAt - timing.requestedAt)} ms
        </p>
      )}
    </main>
  );
}
