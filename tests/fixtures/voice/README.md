# Synthetic microphone fixtures

The WAV files are Kokoro v1.0 readings generated with the development dependencies and voices in [the audio pipeline](../../../docs/speech-audio.md). They contain one second of silence on either side of the phrase. The browser test inserts these 16 kHz mono samples into a MediaStream and exercises the Web Audio input pipeline, actual Whisper WASM, Stockfish WASM and prerecorded playback.

- `en-e2e4.wav` uses `af_heart` to read “Pawn to E four”.
- `it-e2e4.wav` uses `if_sara` to read “E quattro”.

The clips were generated for this repository. They contain synthetic speech and no microphone recordings.

- `en-g1f3.wav` uses `af_heart` to read “Knight to F three”.
- `en-confirm.wav` uses `af_heart` to read “Yes”.
- `it-confirm.wav` uses `if_sara` to read “Conferma”.
