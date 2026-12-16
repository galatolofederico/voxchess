# Speech synthesis and playback

VoxChess synthesizes announcements in the browser with [sanoTTS](https://github.com/Ampixa/sanoTTS), a small neural text-to-speech engine that runs in WebAssembly and JavaScript. There are no prerecorded clips and no speech requests: the runtime and voice weights are served from the app's own origin, cached by the service worker, and `speechText()` turns each announcement's tokens into one sentence for synthesis.

English uses the `amy` voice (1.45M parameters, fp32) and Italian uses the `italian` voice (1.57M, fp16 widened to fp32 in the browser). The shared runtime contains the espeak-ng phonemizer (`snt_g2p`) and acoustic/decoder stack (`snt_voice`). A fresh session loads the runtime and the selected voice before the first announcement; synthesized utterances are decoded into Web Audio buffers and kept in a small in-memory cache (64 entries) so repeated messages such as checks, prompts and the last engine move do not need to be synthesized again.

Announcements are scheduled with Web Audio, scaled by the **Voice volume** setting. `?audio=1` exercises the same synthesizer with an arbitrary sequence of speech tokens. When the browser cannot start an audio context, playback resolves silently and the game continues.

## Assets

The production assets live under `public/runtime/tts/` and are not committed. `scripts/prepare-tts.mjs` prepares them:

- `snt_g2p.js`, `snt_g2p.wasm`, `snt_g2p.data`, `snt_voice.js`, `snt_voice.wasm` are copied from the pinned `sanotts-web@0.4.0` npm package.
- `voices/amy/` and `voices/italian/` are fetched from the upstream sanoTTS repository at the pinned revision in `scripts/tts-assets.mjs`.

Every file has a pinned SHA-256 digest in `scripts/tts-assets.mjs`. `npm run assets` prepares and verifies the files, `npm run assets:verify` re-checks the inventory, and the Vite build records their size and SHA-256 in the offline service worker manifest so the whole runtime works offline. The runtime needs `'wasm-unsafe-eval'` in the Content Security Policy, which the production HTML already sets for VAD and Stockfish.

## Vocabulary

The token vocabulary is in `src/speech/output/vocabulary.json`. Tokens such as `pawn`, `from`, `e2`, `takes`, `castle_kingside`, `game_over` and `you_win` are joined into the visible announcement (`tokenText`) and into the synthesized sentence (`speechText`, which adds terminal punctuation). English and Italian square text is left to espeak-ng's own letter and number reading ("e2" is spoken as "e two" in English and "e due" in Italian).

## Licensing

sanoTTS is distributed under GPL-3.0-or-later, with an MIT-licensed inference runtime in parts of the upstream repository; it embeds espeak-ng (GPL-3.0-or-later). The upstream notices are included in `public/licenses/SanoTTS.txt` and `public/licenses/SanoTTS-MIT.txt`. VoxChess itself is GPL-3.0-only; see [licensing](licenses.md).
