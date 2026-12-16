import { createRoot } from "react-dom/client";
import { createCommandResolver } from "./commands";
import { StockfishEngine } from "./engine";
import { initializeOffline } from "./offline";
import { ChessSession } from "./session";
import type { GameSettings } from "./session";
import { BrowserMicrophone } from "./speech/input";
import { MicrophonePlayground } from "./speech/input/playground";
import { WebAudioSpeechOutput } from "./speech/output";
import { AudioPlayground } from "./speech/output/playground";
import { VoskRecognizer } from "./speech/recognition/vosk";
import { App } from "./ui";

function createSession(settings: GameSettings): ChessSession {
  const output = new WebAudioSpeechOutput(settings.language, {
    volume: settings.volume,
  });
  void output.resume().catch(() => undefined);
  const mode = settings.inputMode;
  return new ChessSession(settings, {
    engine: new StockfishEngine(),
    resolver: createCommandResolver(settings.language),
    output,
    voice:
      mode === "text"
        ? undefined
        : (callbacks) => ({
            input: new BrowserMicrophone({
              mode,
              autoGainControl: settings.autoGainControl,
              onSegment: callbacks.segment,
              onEvent: callbacks.event,
              onLevel: callbacks.level,
              onError: callbacks.error,
            }),
            recognizer: new VoskRecognizer(
              settings.language,
              callbacks.progress,
            ),
          }),
  });
}

initializeOffline();
const root = document.getElementById("root");
if (!root) throw new Error("Missing VoxChess app root");

createRoot(root).render(
  new URL(location.href).searchParams.has("mic") ? (
    <MicrophonePlayground />
  ) : new URL(location.href).searchParams.has("audio") ? (
    <AudioPlayground />
  ) : (
    <App createSession={createSession} />
  ),
);
