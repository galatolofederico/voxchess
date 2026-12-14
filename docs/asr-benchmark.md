# Local recognition benchmark

VoxChess uses Vosk Small for English and Italian with the Apache-2.0 Vosk browser worker 0.0.3. The 41.64 MB English model, 50.18 MB Italian model and 3.19 MB worker and WASM are pinned and prepared by checksum. The application loads the selected language model from its own origin. Recognition runs on the CPU in a dedicated worker and needs no cross-origin isolation. [Vosk browser worker](https://github.com/lichess-org/vosk-browser), [Vosk model catalog](https://alphacephei.com/vosk/models), [Pinned asset preparation](../scripts/prepare-vosk.mjs)

Each finalized utterance starts with unrestricted decoding. When a move is plausible, a second pass tests against the language's chess vocabulary. If the compact vocabulary cannot resolve a move, a larger vocabulary can recognize piece, destination and promotion phrases. Both grammars include an unknown-word path and are generated independently of the current list of legal moves. The command resolver tests a recognized transcript against that legal list.

A move found only by a chess grammar is played like any other move; it asks for confirmation only when the player has enabled move confirmation. Different legal moves from the unrestricted and restricted decoders yield no action. The chess grammar does not propose controls, and pending confirmation uses unrestricted decoding. A blank unrestricted transcript stops both grammar passes. This protects against forcing silence or unrelated speech into a legal move, and limits how often a grammar-only guess reaches the board. Word confidence in diagnostics is the minimum Vosk word confidence, which is not calibrated for this vocabulary.

## Reproduce

After `npm ci`, install Playwright's browser binaries, FFmpeg and eSpeak NG. The development benchmark runs the ASR worker and production command resolver under `/voxchess/`. It blocks service workers and third-party requests. The browser integration tests cover service worker installation and offline gameplay.

```sh
npx playwright install chromium firefox
node scripts/prepare-vosk.mjs
node scripts/asr/benchmark.mjs chromium > /tmp/voxchess-asr-chromium.json
node scripts/asr/benchmark.mjs firefox > /tmp/voxchess-asr-firefox.json
```

The [fixture manifest](../tests/fixtures/asr-corpus.json) covers coordinate-only moves, explicit origins, captures, promotion, castling, a control command, negation, compound utterances, unrelated speech, silence and seeded noise. The default positive samples use eSpeak NG American English, British English and Italian voices. The genuine English negative clip is an excerpt of a public-domain reading, fetched at a pinned whisper.cpp revision and verified by SHA-256. [John F. Kennedy's inaugural address](https://commons.wikimedia.org/wiki/File:JFK_inaugural_address.ogg)

With the Kokoro packages pinned in `scripts/asr/requirements-kokoro.txt` installed, generate the same utterances in Kokoro `af_heart` and `if_sara`. The held-out manifest adds different coordinate and phrase patterns, controls, confusable unrelated words and a position where part of a compound utterance could itself become a legal move.

```sh
python scripts/asr/create-kokoro-corpus.py --cache /tmp/voxchess-kokoro --output /tmp/voxchess-kokoro-corpus
ASR_CORPUS=/tmp/voxchess-kokoro-corpus/manifest.json node scripts/asr/benchmark.mjs chromium
python scripts/asr/create-kokoro-corpus.py --cache /tmp/voxchess-kokoro --manifest tests/fixtures/asr-corpus-held-out.json --output /tmp/voxchess-kokoro-held-out
ASR_CORPUS=/tmp/voxchess-kokoro-held-out/manifest.json node scripts/asr/benchmark.mjs chromium
```

To add genuine command clips, set `ASR_HUMAN_MANIFEST` to a JSON file with a `stimuli` array matching the fixture schema. Supply each clip's `path`, set `source` to `"human"` and label its language, reference transcript, expected UCI or control action and optional position. Leave `expected` absent for negatives. Shorten recordings to eight seconds or less. Use participants who consent to evaluation and retain source attribution for shared recordings. `ASR_BROWSER_BINARY` can select an existing browser executable.

The runner distinguishes correct automatic actions from correct suggestions that require confirmation. It also distinguishes false automatic moves from false suggestions. Normalized word error rate (WER) compares punctuation-stripped, case-insensitive text. Differences such as `e four` vs. `e4` count as word edits even when both parse to the same legal move. Warm timings exclude the first non-silent clip and all prefiltered silence. Real-time factor divides warm recognition time by the matching audio duration. Peak process memory was unavailable on both browser runs.

## Measured results

Headless Chromium 153.0.8010.12 and Firefox 159.0 on Fedora Linux x86-64, Intel Core Ultra 7 265K, 32 GB RAM. FFmpeg 9.0.3 converted the input waveforms. The browser contexts had no cross-origin isolation. All Vosk runs below loaded and decoded both languages with zero attempted third-party requests.

| Corpus          | Browser  | Language | Cold init | Warm median | Warm p95 | Real-time factor | WER | Correct actions | Required confirmation |
| --------------- | -------- | -------- | --------: | ----------: | -------: | ---------------: | --: | --------------: | --------------------: |
| Kokoro          | Chromium | English  |   1149 ms |      461 ms |  1179 ms |            0.378 | 33% |             9/9 |                     7 |
| Kokoro          | Chromium | Italian  |   1439 ms |      359 ms |   759 ms |            0.300 | 18% |             8/9 |                     5 |
| Kokoro          | Firefox  | English  |   1288 ms |      499 ms |  1166 ms |            0.397 | 33% |             9/9 |                     7 |
| Kokoro          | Firefox  | Italian  |   1434 ms |      371 ms |   825 ms |            0.311 | 18% |             8/9 |                     5 |
| Held-out Kokoro | Chromium | English  |   1141 ms |      512 ms |   846 ms |            0.435 | 35% |             7/9 |                     3 |
| Held-out Kokoro | Chromium | Italian  |   1423 ms |      414 ms |   680 ms |            0.310 | 10% |             7/9 |                     4 |

There were no automatic moves on any negative clip in either corpus. The standard corpus had no false suggestions in 11 negatives, and the held-out corpus had one false suggestion in 12 negatives. In that case the Italian compound utterance `E quattro e di cinque` yielded a proposed `e4e5` that still required a fresh confirmation. The ordinary Italian underpromotion was missed. Both held-out queens and longer confirmation utterances were missed, while the paired end-to-end WAV fixtures test shorter confirmation words.

The standard corpus met the 500 ms median and 1.5 s p95 timing goals. The English held-out median exceeded 500 ms. Italian and both held-out runs missed the 95% positive accuracy goal. There are no genuine positive recordings in these runs, so these results do not establish hands-free reliability across speakers, accents or microphones.

## Known limitations

- The positive corpus is synthetic. eSpeak NG and Kokoro cover several voices, but no consented human chess commands were available for these measurements.
- Recognition accuracy is below the 95% positive-command target, particularly for Italian promotions and for English coordinate words that Vosk renders as unrelated words.
- A move found only by the static chess grammar is played without confirmation unless the player enabled move confirmation. Hands-free play stays one turn per move, at the cost that a grammar guess from unrelated speech can reach the board.
- The grammar is not derived from the current legal move list. Dynamic legal-move decoding remains a future optimization; the unrestricted pass and the unknown-word path still reject silence and unrelated speech before a grammar result can be suggested.
- Vosk word confidence is reported for diagnostics but is not calibrated or used to execute a move.
- Peak process memory was unavailable in both browser runs.

## Alternatives evaluated

| Candidate                            | Findings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unrestricted Vosk                    | Chromium measured 2/9 English and 3/9 Italian actions on Kokoro with warm medians of 358 ms and 248 ms. A compact chess vocabulary alone raised this to 8/9 for each language with 85 ms and 98 ms medians, but can infer an unintended move from unrelated speech. This motivated the unrestricted pass.                                                                                                                                                                                                                     |
| Transformers.js with Whisper Tiny q8 | On the same Kokoro corpus in Chromium it matched 6/9 English and 1/9 Italian actions, with 890/909 ms warm medians and 969/1015 ms p95. Zero of 11 negatives resolved to moves. The eSpeak run resolved 1/9 English and 0/9 Italian, with the same errors in both browsers. A chess domain prompt improved only Italian to 2/9. An extra 250 ms of silence before the utterance yielded 7/9 English and 2/9 Italian. [Pinned model](https://huggingface.co/Xenova/whisper-tiny/tree/5332fcc35e32a33b86612b9a57a89be7906102b1) |
| Transformers.js with Whisper Base q8 | Chromium measured 7/9 English and 3/9 Italian actions on Kokoro, and zero false moves. Its median rose to 1871/1937 ms and p95 to 1995/2647 ms. The same test configuration used the Base model's encoder and merged decoder in place of Tiny. [Pinned model](https://huggingface.co/Xenova/whisper-base/tree/64da57285918e20ea79ea5c88eed7197933abaa8)                                                                                                                                                                       |
| whisper.cpp WASM                     | Its `wchess` demo uses grammar-based sampling and advertises a quantized model of about 42 MB. The generated grammar needs multilingual support and the browser demo omits castling and promotion. [Source](https://github.com/ggml-org/whisper.cpp/tree/master/examples/wchess), [WebAssembly demo](https://danbev.github.io/whisper.cpp/wchess.wasm/)                                                                                                                                                                       |
| MoonshineJS                          | Streaming and integrated VAD fit a low-latency interaction. MoonshineJS has been archived in favor of Moonshine Voice, whose published speech recognition languages omit Italian. [JavaScript SDK](https://github.com/moonshine-ai/moonshine-js), [Model availability](https://github.com/moonshine-ai/moonshine/blob/main/docs/models/available-models.md)                                                                                                                                                                   |

The last two candidates received a documentation and compatibility review, without comparative timing or accuracy measurements. Whisper Tiny remains available as a development benchmark using its pinned 43.62 MB model and 21.64 MB runtime.

```sh
node scripts/prepare-asr.mjs /tmp/voxchess-whisper
ASR_PUBLIC_DIR=/tmp/voxchess-whisper ASR_CORPUS=/tmp/voxchess-kokoro-corpus/manifest.json node scripts/asr/benchmark.mjs chromium whisper
```
