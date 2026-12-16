# VoxChess architecture

VoxChess runs in a static browser tab. English and Italian are first-release languages. A session owns one game and coordinates the engine, audio output, recognition and microphone. Voice and text enter through the same command resolver. Audio recordings and transcripts are held in memory.

| Workstream    | Owned paths                                                               |
| ------------- | ------------------------------------------------------------------------- |
| Chess and UCI | `src/chess/`, `src/engine/`                                               |
| Speech output | `src/speech/output/`, `scripts/prepare-tts.mjs`, `scripts/tts-assets.mjs` |
| Commands      | `src/commands/`                                                           |
| Recognition   | `src/speech/recognition/`, recognition worker and benchmark               |
| Microphone    | `src/speech/input/`, microphone worklet                                   |
| Frontend      | `src/ui/`                                                                 |
| Storage       | `src/storage/`                                                            |
| Integration   | `src/contracts/`, `src/session/`, app entry, static distribution          |

## Turn lifecycle

```mermaid
flowchart TD
    Mic[AudioWorklet and Silero VAD] --> ASR[Vosk recognizer worker]
    ASR --> Resolver[Deterministic command resolver]
    Text[Text command] --> Resolver
    Resolver --> Session[Chess session]
    Session --> Chess[Chess.js state]
    Session --> Engine[Stockfish UCI worker]
    Engine --> Session
    Session --> Audio[sanoTTS WebAssembly speech synthesis]
    Audio -->|Playback finished and guard elapsed| Mic
```

The session owns the position, pending confirmation and active operation. It applies finalized moves using Chess.js and sends Stockfish the initial FEN plus UCI move history. Every engine result is checked against the legal move list before the session applies it. A new game, undo, mute during recognition, or cancellation invalidates in-flight work with an abort signal. The position revision protects against stale recognition and search results.

Speech capture and typed commands share the legal resolver. The worker's unrestricted recognition can produce a command directly. A candidate available only through the static chess vocabulary requires a spoken or typed confirmation before it changes the position. When multiple legal moves match, the session announces the origin choices or the need for a promotion piece and listens for a complete move.

The microphone is gated during initialization, recognition, engine search and announcement playback. Capture worklet identity and a listening-generation counter invalidate pause/resume races. The input clears its buffers when the gate closes and ignores callbacks from earlier generations. The guard interval starts after the Web Audio source nodes finish.

Announcements are converted to a sentence with `speechText()`, synthesized locally by sanoTTS, and cached as Web Audio buffers for the life of the page. Two development pages reuse the production modules: `?audio=1` auditions speech tokens through the same synthesizer and Web Audio scheduler, and `?mic=1` exercises the capture adapter with level history, VAD events, segment summaries and local Vosk transcriptions. Neither page uploads or persists audio; `?mic=1` keeps its transcripts in memory until cleared or reloaded.

## Static deployment and data

The release script stages single-threaded engine, model and speech synthesis assets. The Vite build creates a versioned service worker containing the exact URL, byte length and SHA-256 digest of every required file. The worker first verifies the application shell. When asked to download the runtime inventory, it verifies each model, engine file, TTS runtime script and voice weight before caching it. The offline indicator checks that every required cache entry is present. The worker's cache names include the deployment scope, allowing project-path hosting.

The chess position, microphones, transcripts, and timing samples live in the tab's memory. VoxChess keeps a bounded diagnostic log and exports PGN through a user-initiated download. The application stores verified distribution assets in Cache Storage.

The optional game archive writes to IndexedDB only after the player selects **Save game**. It stores the PGN and basic metadata (saved time, language, side, ply count) in the browser. It never stores microphone audio or transcripts, and starting a new game or exporting PGN does not write to the archive.
