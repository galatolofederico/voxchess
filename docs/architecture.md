# VoxChess architecture

VoxChess runs in a static browser tab. English and Italian are first-release languages. A session owns one game and coordinates the engine, audio output, recognition and microphone. Voice and text enter through the same command resolver. Audio recordings and transcripts are held in memory.

| Workstream | Owned paths |
| --- | --- |
| Chess and UCI | `src/chess/`, `src/engine/` |
| Speech output | `src/speech/output/`, `scripts/generate_audio.py` |
| Commands | `src/commands/` |
| Recognition | `src/speech/recognition/`, recognition worker and benchmark |
| Microphone | `src/speech/input/`, microphone worklet |
| Frontend | `src/ui/` |
| Integration | `src/contracts/`, `src/session/`, app entry, static distribution |
