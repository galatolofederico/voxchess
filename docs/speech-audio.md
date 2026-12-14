# Speech assets

VoxChess ships pre-generated speech for English and Italian. The clips are committed under `public/audio/`. Builds and the deploy workflow only verify them and never synthesize speech. They are generated with the [ElevenLabs](https://elevenlabs.io) Multilingual v2 model. English uses the voice George and Italian uses the Voice Library voice MarcoTrox. At runtime the browser decodes same-origin PCM WAVs once and schedules them with Web Audio.

## Regenerating the clips

Regeneration needs an ElevenLabs API key on a paid plan, which grants the commercial licence for the output, and a local whisper.cpp server with `/v1/audio/transcriptions`, which checks every take. The generator itself needs Python 3.12 or newer with NumPy. A full pass sends about 2,300 characters; `--budget` caps what one run may spend (default 6,000).

```sh
export ELEVENLABS_API_KEY=...
python3 scripts/generate_audio.py --asr-server http://localhost:5010 --report /tmp/voxchess-speech.json
python3 scripts/generate_audio.py --verify
npm run assets:verify
```

Pass `--language en` or `--language it` to rebuild one locale. Listen to the result at `?audio=1` before committing. Commit the WAVs together with each locale's `manifest.json`.

The vocabulary lives in `src/speech/output/vocabulary.json`. Italian squares spell the letter names from the vocabulary, as in "gi uno" or "effe tre", because the model reads a bare "G" with a foreign sound. English squares use the capital letter, as in "G one", except the a-squares, which are sent as "A1" because "A one" is read with the article "a". Pass `--tokens` with clip names, such as `a1 file_a`, to regenerate only those clips and keep the rest. Add `--seed-offset 100` (or any new number) to get different takes than the last run.

## Take selection

Speech models can mispronounce a short input or keep talking after it. The generator therefore produces takes with per-clip seeds until one passes three checks.

1. Whisper must hear exactly the expected letters, numbers or words. When the expected words are followed by extra speech, the take is cut at the quietest point just after them. The cut is kept only if it falls on a real pause and the cut clip transcribes correctly.
2. The take may not contain more separate bursts of speech than the text has parts.
3. Its length, in milliseconds per syllable plus one, must be in line with the other clips of its group. The groups are all squares, file names, rank names and phrases. Outliers get more takes.

When a square keeps failing, the generator switches to a comma form such as "B, sei". The pause inside a square is capped at 120 ms. Of the passing takes, the one closest to its group's typical pace is kept. Clips with no passing take are listed at the end of the run for review. The `--report` file lists each clip's transcript, duration, seed, take count and whether it was cut.

Clips are mono 24 kHz signed 16-bit PCM. The generator trims silence around the speech while keeping a short margin to preserve quiet consonants. It applies RMS normalization, a peak ceiling and short fades. Each locale's versioned manifest records the duration, byte length, SHA-256 digest and seed of every WAV. ElevenLabs does not guarantee that a seed reproduces a clip byte for byte.

Open `?audio=1` from the application URL to audition either locale and an arbitrary token sequence. Try `knight from g1 to f3 check`. Playback uses the same scheduler as game announcements. It supports cancellation and reports the scheduled start and observed completion times. When the browser cannot start an audio context, the output resolves without scheduling clips so the game continues without spoken announcements.

## Source and notices

The clips are synthesized with ElevenLabs on a paid plan, whose terms grant commercial use of the output. Whisper is a development tool for this pipeline and is not distributed.
