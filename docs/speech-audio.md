# Speech assets

VoxChess ships pre-generated speech for English and Italian. Each locale uses a single Kokoro voice. English uses `af_heart` and Italian uses `if_sara`. At runtime the browser decodes same-origin PCM WAVs once and schedules them with Web Audio.

## Build and verification

Install CPython 3.12 and the packages pinned in the audio requirements file. The following commands use [uv](https://docs.astral.sh/uv/).

```sh
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r scripts/requirements-audio.txt
.venv/bin/python scripts/generate_audio.py --output public/audio
python3 scripts/generate_audio.py --output public/audio --verify
```

The first generation downloads and verifies the quantized Kokoro v1.0 graph and v1.0 voice archive. Subsequent runs reuse the local cache. Pass `--cache PATH` to choose a cache directory, or supply `--model PATH` and `--voices PATH` with pre-downloaded copies of the same files. Python with the standard library alone can verify generated assets.

The vocabulary lives in `src/speech/output/vocabulary.json`. Every square uses an explicit letter pronunciation and rank word. Clips are mono 24 kHz signed 16-bit PCM. The generator trims silence around the speech while keeping a short margin to preserve quiet consonants. It applies RMS normalization, a peak ceiling and short fades. Each locale's versioned manifest records the duration, byte length and SHA-256 digest of every WAV. Regenerate and verify the assets after any vocabulary change. Regeneration is pinned to model and dependency versions. Small floating-point differences may occur across hardware or platforms.

Open `?audio=1` from the application URL to audition either locale and an arbitrary token sequence. Try `knight from g1 to f3 check`. Playback uses the same scheduler as game announcements. It supports cancellation and reports the scheduled start and observed completion times. When the browser cannot start an audio context, the output resolves without scheduling clips so the game continues without spoken announcements.

## Source and notices

The [Kokoro-82M model and voices](https://huggingface.co/hexgrad/Kokoro-82M) and the [Kokoro ONNX Python package](https://pypi.org/project/kokoro-onnx/0.6.1/) are available under Apache-2.0 and MIT respectively. The exact model artifacts come from [Kokoro ONNX model-files-v1.1](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1). The generator verifies their SHA-256 digests. [eSpeak NG](https://github.com/espeak-ng/espeak-ng), available under GPL-3.0-or-later, supplies phonemes through the development-only Python loader. The generated WAV files contain synthesized audio. Kokoro, voice weights, ONNX Runtime for Python, and eSpeak NG are development tools for this pipeline.
