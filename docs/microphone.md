# Microphone and endpointing

Both capture modes use the same local `vad-web` AudioWorklet. The browser requests one audio channel, echo cancellation, noise suppression and automatic gain control. Automatic gain is enabled by default and can be turned off in game setup; the browser owns the actual device processing. The worklet converts the device's sample rate to 16 kHz. The destination gain stays at zero to avoid microphone monitoring.

Hands-free mode uses the packaged Silero v5 weights with single-threaded ONNX Runtime WASM. The capture adapter feeds the `vad-web` frame processor in sequence and tracks segment boundaries. The starting parameters are 416 ms of trailing silence, 192 ms of detected speech, and up to 256 ms of pre-roll. Utterances that reach eight seconds before ending are discarded. The detector waits for fresh silence before accepting another command. The `?mic=1` page exposes endpoint, speech, silence, pre-roll, and minimum-speech controls for empirical tuning; changes apply on the next microphone start.

Push-to-talk mode loads the worklet, collects audio while the button is held, and captures a 30 ms tail after release. It caps the clip at eight seconds and skips taps under 100 ms. It works without the Silero model.

The session pauses input during recognition, engine work and playback. Pausing disables the microphone track, disconnects the capture worklet and discards buffered audio. Resuming creates a fresh worklet. Worklet identity and a listening generation guard delayed frame callbacks. Disposal releases the track, worklet, audio context and Silero session. Permission failures and detached microphones are reported to the game session.

Open `?mic=1` from the application URL for a standalone diagnostic page. It captures through the same input adapter, shows the RMS level and a short level history, lists VAD, lifecycle and ASR events with elapsed time, and summarizes each finalized utterance by duration, peak and RMS. Each finalized utterance is also transcribed by the same Vosk model used in play, with word confidence and inference time, so recognition errors can be inspected against the captured segment. It supports hands-free, push-to-talk, pause and resume. Recognition stays in the tab: the page does not upload or persist audio or transcripts.

## Verification

Run the microphone unit tests with `npm test -- src/speech/input`. The tests cover permission denial, microphone disconnects, late permission grants after disposal, pause during an open recording, obsolete callbacks and the eight-second limit.

A local probe with Chrome for Testing 159 fed a generated English opening move through a fake microphone. It produced 27,136 samples in hands-free mode and 38,880 samples in push-to-talk mode. The estimated VAD delay from the start of trailing silence to the finalized hands-free segment was 385 ms. The probe received no new segment during a 3.3-second pause and detected speech again on resume. Firefox 159 recorded 7,360 samples in push-to-talk mode with its fake device. Its Silero worklet initialized and ignored 1.8 seconds of fake-device non-speech.

The probe used a Core Ultra 7 265K desktop on Linux. Tests with actual microphone hardware and speaker feedback are still needed. With a physical board, start a hands-free game, speak a short coordinate followed by a full piece-and-square command on the next turn, and check that each utterance produces one announcement. Wait through a longer announcement at normal speaker volume and verify that the transcript stays unchanged. Check microphone mute and unmute between turns, then repeat with a headset and with a push-to-talk game.
