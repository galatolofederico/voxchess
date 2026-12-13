# Local recognition benchmark

VoxChess uses multilingual Whisper Tiny with signed 8-bit ONNX weights and the ONNX Runtime WASM backend through Transformers.js 3.7.2. The model revision is `5332fcc35e32a33b86612b9a57a89be7906102b1`. The English and Italian settings select Whisper's transcription language and share the same 43.62 MB model download. The matching runtime adds 21.64 MB. The application's service worker manages offline caching.

The recognizer uses one thread inside a dedicated worker and retains the model for subsequent utterances. It accepts finalized 16 kHz audio and filters silence below its input peak threshold before inference. Cancellation discards the result associated with the cancelled request and serializes subsequent inference. The worker emits raw transcripts for the command resolver and has no confidence estimate. Model and runtime URLs stay on the VoxChess origin.

## Candidates

| Candidate                            | Findings                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Transformers.js with Whisper Tiny q8 | One model covers both languages. The WASM worker ran in Chromium and Firefox without cross-origin isolation. The short-command accuracy and median latency targets require further work. [Pinned model files](https://huggingface.co/Xenova/whisper-tiny/tree/5332fcc35e32a33b86612b9a57a89be7906102b1)                                                                                                                                                 |
| whisper.cpp WASM                     | Its `wchess` demo uses grammar-based sampling and advertises a quantized model of about 42 MB. The example's generated grammar needs multilingual support and the browser demo omits castling and promotion. Porting the grammar and adding an independent rejection mechanism are separate tasks. [Source](https://github.com/ggml-org/whisper.cpp/tree/master/examples/wchess), [WebAssembly demo](https://danbev.github.io/whisper.cpp/wchess.wasm/) |
| MoonshineJS                          | Streaming and integrated VAD fit a low-latency interaction. MoonshineJS has been archived in favor of Moonshine Voice, whose published speech recognition languages omit Italian. [JavaScript SDK](https://github.com/moonshine-ai/moonshine-js), [Model availability](https://github.com/moonshine-ai/moonshine/blob/main/docs/models/available-models.md)                                                                                             |

The two alternatives received a documentation and compatibility review. The measurements below are from the Whisper prototype. They do not rank the three candidates by accuracy or latency.

## Reproduce

After `npm ci`, install Playwright's browser binaries, FFmpeg and eSpeak NG. The development benchmark runs the production worker on a local Vite origin under `/voxchess/`. It blocks service workers and third-party requests so this test isolates recognition. The separate application's offline test covers the service worker.

```sh
npx playwright install chromium firefox
node scripts/prepare-asr.mjs
node scripts/asr/benchmark.mjs chromium > /tmp/voxchess-asr-chromium.json
node scripts/asr/benchmark.mjs firefox > /tmp/voxchess-asr-firefox.json
```

The versioned [fixture manifest](../tests/fixtures/asr-corpus.json) includes coordinate tokens, explicit origins, captures, promotion, castling, a control command, negation, two-move utterances, unrelated speech, silence and seeded noise. The default positive samples use eSpeak NG's American English, British English and Italian voices. The genuine English negative sample is an excerpt from [John F. Kennedy's inaugural address](https://commons.wikimedia.org/wiki/File:JFK_inaugural_address.ogg) retrieved at a pinned whisper.cpp revision and checked against a SHA-256 digest.

With the [audio generation environment](speech-audio.md) installed, generate a second pass with Kokoro and the same utterances.

```sh
python scripts/asr/create-kokoro-corpus.py --cache /tmp/voxchess-kokoro --output /tmp/voxchess-kokoro-corpus
ASR_CORPUS=/tmp/voxchess-kokoro-corpus/manifest.json node scripts/asr/benchmark.mjs chromium
```

To add genuine command samples, set `ASR_HUMAN_MANIFEST` to a JSON file with a `stimuli` array matching the fixture schema. Supply each sample's audio file as `path`, set `source` to `"human"` and label the language, reference transcript, expected UCI or control action and optional position. Leave `expected` absent for negatives. Shorten recordings to eight seconds or less. Use participants who consent to evaluation and retain source attribution for shared recordings. `ASR_BROWSER_BINARY` can select an existing browser executable.

The runner reports normalized word error rate (WER) and, when run with the app modules, how many positive cases resolve to the expected command, how many resolve to a different executable command and how many negative samples resolve to a move. WER compares punctuation-stripped, case-insensitive text. Differences such as `e four` vs. `e4` count as word edits even when both parse to the same legal move. Recognition duration is measured inside the worker. Warm timings exclude the first non-silent clip and all prefiltered silence. Real-time factor is total warm recognition time divided by total matching audio duration. Peak process memory was unavailable on both browser runs.

## Measured results

Headless Chromium 153.0.8010.12 and Firefox 159.0 on Fedora Linux x86-64, Intel Core Ultra 7 265K, 32 GB RAM. FFmpeg 9.0.3 and eSpeak NG 1.52.0 produced the input waveforms. The browser contexts had no cross-origin isolation. Both browsers loaded the worker and recognized inputs in both languages with zero attempted third-party requests.

| Browser  | Language | Cold init | Warm median | Warm p95 | Real-time factor | Raw WER |
| -------- | -------- | --------: | ----------: | -------: | ---------------: | ------: |
| Chromium | English  |   1113 ms |      925 ms |   988 ms |            0.497 |     80% |
| Chromium | Italian  |    824 ms |      920 ms |  1283 ms |            0.541 |    136% |
| Firefox  | English  |    903 ms |      925 ms |  1018 ms |            0.500 |     80% |
| Firefox  | Italian  |    608 ms |      957 ms |  1333 ms |            0.558 |    136% |

The lexical errors were identical across these browser runs. A second Chromium pass with the production command resolver matched 1 of 9 English actions (repeat) and 0 of 9 Italian actions. It resolved none of the 11 negative clips to a legal move. For example, Whisper rendered the eSpeak `Knight to F three` clip as `3`, and `Cavallo in effe tre` as `Come allo effetto.` Long hallucinations can push normalized WER above 100%. The median target of 500 ms was missed, and the p95 target of 1.5 s was met for this corpus. There are no human positive clips in the bundled corpus, so these results do not establish hands-free reliability across speakers, accents or microphones.

A second Chromium comparison used Kokoro `af_heart` and `if_sara` with the same texts and negative controls. Six of nine English commands and one of nine Italian commands resolved correctly. The remaining positives yielded no action. Across 11 negatives, zero resolved to moves. These results miss the accuracy target in both languages.

| Language | Cold init | Warm median | Warm p95 | Real-time factor | Raw WER | Correct actions |
| -------- | --------: | ----------: | -------: | ---------------: | ------: | --------------: |
| English  |   1062 ms |      890 ms |   969 ms |            0.611 |     58% |             6/9 |
| Italian  |    767 ms |      909 ms |  1015 ms |            0.665 |     70% |             1/9 |
