# VoxChess

Play Stockfish by speaking English or Italian while moving pieces on a physical board. VoxChess processes speech locally, speaks moves using prerecorded clips, and runs on a static site. Both languages support hands-free, push-to-talk and text commands.

## Play

1. Open a release site in desktop Chromium or Firefox. Select **Download offline assets** and wait for **Offline ready** if you plan to disconnect.
2. Select your language, side and input mode. Start the game and allow microphone access for voice play.
3. Speak on your turn. Try “pawn to e four” in English or “di due in di quattro” in Italian. The engine announces the origin and destination of its reply.
4. Use **Hide chessboard** to hide the app board. Say “repeat” or “ripeti” to hear the last engine move. Undo rewinds the latest human move and its reply.
5. Export the game as PGN from the game controls. Use **Save game** to keep a PGN copy in this browser; saved games appear in setup and never include audio or transcripts.

A move recognized only with the chess vocabulary prompts you to confirm. Enable move confirmation to hear every proposed move before it is executed. Enable the ready acknowledgment if you want to tell the app when the physical board is updated. See the [English and Italian command reference](docs/voice-commands.md).

## Build locally

Use Node.js 24 and Python 3.12. The first preparation needs network access to download pinned dependencies and model files. The browser only requests assets from the app origin.

```sh
npm ci --ignore-scripts
python3.12 -m venv .venv
.venv/bin/python -m pip install -r scripts/requirements-audio.txt
VOXCHESS_PYTHON=.venv/bin/python npm run assets
npm run assets:verify
npm run build
npm run preview
```

Open the URL Vite prints. The production preview enables service worker testing. Use `npm run dev` for iterative development. Add `?audio=1` for the speech token playground or `?mic=1` for the microphone, VAD and ASR diagnostics page.

Deploy `dist/` on an HTTPS static host. The default relative base supports project URLs. To set a fixed prefix, use `npm run build -- --base /voxchess/`. Run `node scripts/prepare-stockfish-source.mjs` before the release build to include Stockfish's corresponding source. The included Pages workflow builds and deploys the release artifact when a `v*` tag is pushed. Set the repository's Pages source to **GitHub Actions** when deploying there.

## Verify

```sh
npm run lint
npm run format:check
npm test
npx playwright install chromium firefox
npm run test:e2e
```

The browser tests use the production build at `/voxchess/`. Voice tests use synthetic microphone fixtures. The [compatibility and manual test checklist](docs/browser-compatibility.md) covers real microphones and physical boards.

## Release

```sh
./bump-version.sh v0.1.1
```

This runs lint, formatting, asset verification, unit tests, browser tests and the production build locally. It expects the generated assets and Playwright browsers from the setup above. The script then bumps the version in `package.json` and the lockfile, commits the release and creates the tag. Push both to deploy:

```sh
git push origin main
git push origin v0.1.1
```

Use `./bump-version.sh v0.1.1 --push` to push the commit and tag automatically. The Pages workflow runs only for `v*` tags and does not run tests, so a release is deployed only after the local gate passes.

## Project notes

- [Architecture](docs/architecture.md)
- [Recognition benchmark and known limitations](docs/asr-benchmark.md)
- [Chess and engine](docs/chess-engine.md)
- [Speech assets and playback](docs/speech-audio.md)
- [Asset licensing and corresponding source](docs/licenses.md)
