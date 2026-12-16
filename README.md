<h1 align="center">VoxChess</h1>

<p align="center">
  <b>Play Stockfish out loud, on your own board.</b><br>
  Say your move in English or Italian, move the pieces by hand, and hear the engine announce its reply.<br>
  No screen to stare at, no account, no server: speech recognition and the engine run in your browser.
</p>

<p align="center">
  <a href="https://galatolofederico.github.io/voxchess/"><img src="https://img.shields.io/badge/%E2%96%B6%20Play%20now-in%20your%20browser-1a3a30?style=for-the-badge&amp;labelColor=c08a3e" alt="Play now in your browser" height="40"></a>
</p>

<p align="center">
  <a href="https://galatolofederico.github.io/voxchess/"><img src="docs/screenshots/game.png" alt="VoxChess during a Sicilian: the chessboard on the left with Black's last move d7-d6 highlighted, and on the right the status Ready for a command, the latest transcript castle kingside, the latest announcement Pawn from d7 to d6, the game controls and the move history 1. e4 c5 2. Nf3 e6 3. Bc4 Nc6 4. O-O d6" width="900"></a>
</p>

<p align="center">
  <sub>A Sicilian played by voice. You said “castle kingside”, Stockfish answered and VoxChess
  announced it: <i>“Pawn from d7 to d6.”</i> Now it is listening for your next move.</sub>
</p>

---

Most chess apps want you to look at a screen. VoxChess lets you play on a real wooden
board: you say your move, move your pieces, and the engine tells you where to move its
pieces. The on-screen board is optional, and you can hide it.

- 🎙️ **Speak your moves**, the way you would say them: “e four”, “knight to f three”,
  “bishop takes c six”, “castle kingside”. Text commands work too.
- 🔊 **Hear the reply.** Every engine move is announced with its origin and destination
  (“knight from g8 to f6”), synthesized on your device in a natural neural voice.
- 🇬🇧 🇮🇹 **English and Italian**, for recognition, commands and announcements.
- 🧠 **Stockfish 17.1** in your browser, with adjustable strength (0–20) and response time.
- 🔒 **Private by design.** Speech is recognized on your device. Audio and transcripts
  never leave the tab and are never stored.
- ✈️ **Works offline.** After the first visit, everything is cached and verified, so you
  can play with no connection.

## Contents

- [How to play](#how-to-play)
- [Voice commands](#voice-commands)
- [Setting up a game](#setting-up-a-game)
- [Playing on a physical board](#playing-on-a-physical-board)
- [Everything else](#everything-else)
- [How it works](#how-it-works)
- [Development](#development)
- [Releasing](#releasing)
- [Project notes](#project-notes)
- [License and credits](#license-and-credits)

## How to play

1. **Open VoxChess** in desktop Chromium or Firefox. The first launch downloads the chess
   engine, the speech synthesizer, the voices and the speech models (about 130 MB) and
   verifies each file. This only happens once.
2. **Set up the game**: pick your language, your color and how you want to give moves,
   then press **Start game** and allow microphone access.
3. **Speak on your turn.** Try “pawn to e four” in English, or “pedone in e quattro” in
   Italian. Make the move on your board.
4. **Listen to the reply** and make the engine's move on your board. Missed it? Say
   “repeat” (or “ripeti”).

## Voice commands

| Action                          | English                            | Italiano                          |
| ------------------------------- | ---------------------------------- | --------------------------------- |
| Move to a square                | E four                             | E quattro                         |
| Move a piece                    | Knight to F three                  | Cavallo in effe tre               |
| Specify both squares            | Knight from G one to F three       | Cavallo da gi uno a effe tre      |
| Capture                         | Bishop takes C six                 | Alfiere prende ci sei             |
| Castle                          | Castle kingside / castle queenside | Arrocco corto / arrocco lungo     |
| Promote                         | Pawn to A eight promotes to queen  | Pedone in A otto promuove a donna |
| Repeat the last engine move     | Repeat                             | Ripeti                            |
| Undo your last move             | Undo                               | Annulla mossa                     |
| Approve / cancel a pending move | Confirm / Cancel                   | Conferma / Annulla                |
| Start over                      | New game                           | Nuova partita                     |
| Resign                          | Resign                             | Abbandona                         |
| Hear the commands               | Help                               | Aiuto                             |

Letters can also be spoken with the phonetic alphabet (“echo two”, “Domodossola due”).
If two pieces can reach the same square, VoxChess asks which one you mean. Typed
commands accept the same phrases and plain coordinates such as `e4`, `e2 e4` or `e2e4`.

The full list, with every accepted variant, is in the
[English and Italian command reference](docs/voice-commands.md).

### When VoxChess is not sure

Recognition first listens without restrictions. If it can only make sense of what you
said by matching it against chess vocabulary, it **reads the move back and waits for you
to confirm** before playing it, so a misheard word never silently changes the game.
Silence, background talk and unrelated speech are ignored.

Turn on **Confirm my moves** (in setup, or at any time during the game) to have every
move read back before it is played.

## Setting up a game

<img src="docs/screenshots/setup.png" alt="The setup screen: Play chess by voice. Language English, Play as White, Input mode Hands-free, sliders for engine strength 1600 Elo, engine response time 350 ms, voice volume 85% and pause between words 45 ms, checkboxes for automatic microphone gain and confirm my moves, and a Start game button" width="900">

| Setting                       | What it does                                                                                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Language**                  | English or Italiano: what you speak and what you hear.                                                                                                                                |
| **Play as**                   | White or Black.                                                                                                                                                                       |
| **Input mode**                | **Hands-free** listens on its own and detects when you stop speaking. **Push to talk** listens only while you hold the button or <kbd>Space</kbd>. **Text** turns the microphone off. |
| **Engine strength**           | Estimated Elo, from 400 to 3190. Below Stockfish's native 1320 floor, random legal moves are mixed in.                                                                                |
| **Engine response time**      | How long the engine thinks per move, from 100 ms to 1.5 s.                                                                                                                            |
| **Voice volume**              | How loud the synthesized announcements play.                                                                                                                                          |
| **Automatic microphone gain** | Lets the browser even out your microphone level.                                                                                                                                      |
| **Confirm my moves**          | Reads every move back before it is played.                                                                                                                                            |

## Playing on a physical board

<img src="docs/screenshots/hidden.png" alt="With the chessboard hidden, the screen shows a large status, Ready for a command, the latest announcement Knight from g8 to f6, and the game controls" width="900">

Press **Hide chessboard** and VoxChess becomes a large status display you can read from
across the table: whether it is listening, thinking or speaking, and the last
announcement. You can hide that too, and play by ear alone.

While VoxChess is speaking or thinking, the microphone is paused, so the engine never
hears its own voice through your speakers.

## Everything else

<table>
  <tr>
    <td width="36%" valign="top"><img src="docs/screenshots/mobile.png" alt="VoxChess on a phone: the board at full width with the status, latest transcript, latest announcement and game controls below it"></td>
    <td valign="top">

- **Undo** takes back your last move and the engine's reply.
- **Repeat move** plays the last announcement again.
- **Export PGN** downloads the game for analysis anywhere else.
- **Save game** keeps a PGN copy in this browser. Saved games are listed in setup, and
  contain only the moves and basic details: never audio or transcripts.
- **Full chess rules**: castling, en passant, promotion, check and checkmate, stalemate,
  insufficient material, repetition and the fifty- and seventy-five-move rules.
- **Diagnostics** show what was heard, how confident the recognizer was and how long
  each step took.
- **Two tool pages** help with tuning: `?audio=1` plays any sequence of spoken words,
  and `?mic=1` shows the microphone level, voice detection and live transcriptions.

</td>
  </tr>
</table>

## How it works

```mermaid
flowchart LR
    Mic[Microphone + Silero VAD] --> ASR[Vosk speech recognition]
    ASR --> Resolver[Command resolver]
    Text[Text command] --> Resolver
    Resolver --> Session[Game session]
    Session --> Engine[Stockfish]
    Engine --> Session
    Session --> Voice[sanoTTS on-device synthesis]
    Voice -->|finished speaking| Mic
```

- **Listening.** An AudioWorklet captures the microphone and the
  [Silero](https://github.com/snakers4/silero-vad) voice activity detector decides when
  you have finished speaking.
- **Understanding.** [Vosk](https://alphacephei.com/vosk/) small models, one per language,
  transcribe the utterance in a web worker. A deterministic resolver then matches the
  words against the moves that are legal right now, so only a legal move can ever be
  played.
- **Thinking.** The single-threaded build of [Stockfish 17.1](https://github.com/nmrugg/stockfish.js)
  runs in its own worker. Every move it returns is checked against the legal moves
  before it is applied.
- **Speaking.** Announcements are synthesized in the browser with
  [sanoTTS](https://github.com/Ampixa/sanoTTS), a tiny neural text-to-speech engine running
  in WebAssembly. The runtime and English/Italian voices are served from the app and
  cached for offline play; no audio leaves the tab.
- **Static and offline.** The site is plain static files. A service worker caches each
  asset after checking its size and SHA-256 digest. No cross-origin isolation headers
  are needed, so it runs on any HTTPS host, GitHub Pages included.

Built with TypeScript, React, [Vite](https://vite.dev) and
[chess.js](https://github.com/jhlywa/chess.js). See the [architecture notes](docs/architecture.md)
for the details.

## Development

Use Node.js 24 and Python 3.12. The first preparation needs network access to download
pinned dependencies and model files; afterwards the browser only requests assets from
the app's own origin.

```sh
npm ci --ignore-scripts
npm run assets    # download models, engine, speech runtime and voices
npm run assets:verify
npm run dev       # dev server with hot reload
npm run build     # type-check, then build the static site into dist/
npm run preview   # serve the production build (enables the service worker)
```

### Testing

```sh
npm run lint
npm run format:check
npm test                                  # unit tests
npx playwright install chromium firefox   # once
npm run test:e2e                          # browser tests on the production build
```

The browser tests feed synthetic speech into a virtual microphone and check play,
PGN export and offline reload. Real microphones and physical boards are covered by the
[manual test checklist](docs/browser-compatibility.md).

## Releasing

```sh
./bump-version.sh v0.1.1 --push
```

The script runs lint, formatting, asset verification, unit and browser tests and the
production build, then bumps the version, commits, tags and (with `--push`) pushes. The
[Pages workflow](.github/workflows/pages.yml) builds and deploys the site whenever a `v*`
tag is pushed; set the repository's Pages source to **GitHub Actions**.

To deploy elsewhere, serve `dist/` from any HTTPS static host. The build uses relative
paths, so it works from any sub-path; use `npm run build -- --base /voxchess/` for a fixed
prefix. Run `node scripts/prepare-stockfish-source.mjs` before a release build to ship
Stockfish's corresponding source alongside the engine.

## Project notes

- [Architecture](docs/architecture.md)
- [Voice commands](docs/voice-commands.md)
- [Microphone and endpointing](docs/microphone.md)
- [Recognition benchmark and known limitations](docs/asr-benchmark.md)
- [Chess and engine](docs/chess-engine.md)
- [Speech synthesis and playback](docs/speech-audio.md)
- [Browser compatibility and manual testing](docs/browser-compatibility.md)
- [Asset licensing and corresponding source](docs/licenses.md)

## License and credits

VoxChess is released under the [GNU General Public License v3.0](LICENSE). Third-party
components keep their own licenses; see [docs/licenses.md](docs/licenses.md) for the exact
versions and sources.

- Engine: [Stockfish](https://stockfishchess.org) 17.1 (GPL-3.0), via
  [stockfish.js](https://github.com/nmrugg/stockfish.js)
- Speech recognition: [Vosk](https://alphacephei.com/vosk/) models and the
  [vosk-browser](https://github.com/lichess-org/vosk-browser) worker (Apache-2.0)
- Voice activity detection: [Silero VAD](https://github.com/snakers4/silero-vad) (MIT) via
  [vad-web](https://github.com/ricky0123/vad) (ISC)
- Voices: [sanoTTS](https://github.com/Ampixa/sanoTTS) English `amy` and Italian
  `italian` neural voices, running locally in WebAssembly (GPL-3.0-or-later; see
  [speech synthesis](docs/speech-audio.md))
- Rules: [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause)
- Pieces: Colin M.L. Burnett (CC BY-SA 3.0)
