# Browser compatibility

Use desktop Chromium or Firefox with WebAssembly SIMD, Web Audio, AudioWorklet, Cache Storage and service workers. Serve over HTTPS or use localhost for development and tests. The engine, Vosk and the Silero VAD runtime use single-threaded WASM and can run without cross-origin isolation headers. The browser requests microphone permission when a voice game starts. Text play remains available after permission denial. If the browser cannot start an audio output device, announcements are skipped silently and the game keeps accepting moves.

## Offline use

The initial visit caches the app shell, the web app manifest and its icons. Select **Download offline assets** to install models, the engine, the speech synthesizer runtime and its English and Italian voices. VoxChess reads back the inventory before it displays **Offline ready**. Site data settings, private browsing and storage pressure affect cache retention. A new release may need to download the runtime inventory for that release.

The optional **Save game** archive uses IndexedDB. If storage is unavailable or blocked, the save control is hidden and voice and text play continue normally.

The Playwright suite uses a non-root production build. It checks the virtual microphone path with synthetic clips, and tests deterministic PGN export and offline reload. [Recognition timings and accuracy](asr-benchmark.md) describe the separate recognition benchmark.

## Physical board checklist

1. Set up an ordinary physical board. Start a game as White with hands-free input. Verify the microphone prompt and the startup announcement.
2. Say a move after the app starts listening. Verify the first and last phonemes and the coordinates of the response. Move both pieces on the physical board. Play several turns without touching the application.
3. Repeat with the speakers near the microphone, then in headphones. During each announcement, verify that the transcript and game position only change in response to the next user utterance after listening resumes.
4. Ask for clarification with a position that has two legal origins for one destination. Give the complete move once prompted. Try an illegal move, a cancellation and an undo.
5. Switch to push-to-talk. Try holding the button and the keyboard shortcut. Open the microphone diagnostics at `?mic=1` and check the level history, VAD events and segment summaries. Check the audio meter and event log in diagnostics.
6. Repeat in Italian and with the board oriented for Black. Download offline assets, disconnect, reload and play a whole game before exporting PGN.

Live microphone acoustics, speaker feedback and accuracy across human voices need manual verification. The supplied synthetic clips enter a virtual microphone through Web Audio.
