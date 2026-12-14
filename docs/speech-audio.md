# Speech assets

VoxChess ships pre-generated speech for English and Italian. The clips are committed under `public/audio/`. Builds and the deploy workflow only verify them and never synthesize speech. English uses the ZONOS voice `mark-en` and Italian uses `Lorenzo_it_M_1`. At runtime the browser decodes same-origin PCM WAVs once and schedules them with Web Audio.

## Regenerating the clips

Regeneration needs two local servers. The first is a ZONOS (tts-4) speech server with the OpenAI-style `/v1/audio/speech` API. The second is a whisper.cpp server with `/v1/audio/transcriptions`, which checks every take. The generator itself needs Python 3.12 or newer with NumPy.

```sh
python3 scripts/generate_audio.py --server http://localhost:5030 --asr-server http://localhost:5010 --report /tmp/voxchess-speech.json
python3 scripts/generate_audio.py --verify
npm run assets:verify
```

Pass `--language en` or `--language it` to rebuild one locale. Listen to the result at `?audio=1` before committing. Commit the WAVs together with each locale's `manifest.json`.

The vocabulary lives in `src/speech/output/vocabulary.json`. Squares are spoken with a capital letter, as in "C due" or "H eight", because the model reads the letter reliably but says Italian "ci" as "si". Phrases are sent with a capital first letter for the same reason.

## Take selection

The model often keeps talking after a short input, so "Rook" can come out as "Rook, manes". The generator therefore produces takes with per-clip seeds until one passes three checks.

1. Whisper must hear exactly the expected letters, numbers or words. When the expected words are followed by extra speech, the take is cut at the quietest point just after them. The cut is kept only if it falls on a real pause and the cut clip transcribes correctly.
2. The take may not contain more separate bursts of speech than the text has parts.
3. Its length, in milliseconds per syllable plus one, must be in line with the other clips of its group. The groups are all squares, file names, rank names and phrases. Outliers get more takes.

When a square keeps failing, the generator switches to a comma form such as "B, sei". The pause inside a square is capped at 120 ms. Of the passing takes, the one closest to its group's typical pace is kept. Clips with no passing take are listed at the end of the run for review. The `--report` file lists each clip's transcript, duration, seed, take count and whether it was cut.

Clips are mono 24 kHz signed 16-bit PCM. The generator trims silence around the speech while keeping a short margin to preserve quiet consonants. It applies RMS normalization, a peak ceiling and short fades. Each locale's versioned manifest records the duration, byte length, SHA-256 digest and seed of every WAV. The server is not fully deterministic, so a seed does not reproduce a clip byte for byte.

Open `?audio=1` from the application URL to audition either locale and an arbitrary token sequence. Try `knight from g1 to f3 check`. Playback uses the same scheduler as game announcements. It supports cancellation and reports the scheduled start and observed completion times. When the browser cannot start an audio context, the output resolves without scheduling clips so the game continues without spoken announcements.

## Source and notices

The clips are synthesized audio produced with a ZONOS speech model (`zonos3_mini`) and the voices named above. The speech server and Whisper are development tools for this pipeline and are not distributed.
