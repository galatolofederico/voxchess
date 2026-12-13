import { Message } from "@ricky0123/vad-web";
import type { FrameProcessorEvent } from "@ricky0123/vad-web/dist/frame-processor";
import type {
  AudioSegment,
  MicrophoneInput,
  ProgressCallback,
} from "../../contracts";
import { assetUrl } from "../../contracts/assets";
import {
  createDetector,
  defaultVad,
  frameSize,
  maxSamples,
  sampleRate,
} from "./model";
import type { VadOptions } from "./model";

export interface MicrophoneOptions {
  mode: "hands-free" | "push-to-talk";
  onSegment(audio: AudioSegment): void;
  onEvent(name: string, timestamp?: number): void;
  onLevel(level: number): void;
  onError(error: unknown): void;
  autoGainControl?: boolean;
  vad?: Partial<VadOptions>;
}

interface Frame {
  samples: Float32Array;
  time: number;
}

interface Capture {
  node: AudioWorkletNode;
  output: GainNode;
}

interface Recording {
  chunks: Float32Array[];
  samples: number;
  timeout: ReturnType<typeof setTimeout>;
  releasing?: true;
}

const recordingTailMs = 30;
const maxUtteranceMs = (maxSamples / sampleRate) * 1000;
const vadFrameMs = (frameSize / sampleRate) * 1000;
const minPushSamples = 0.1 * sampleRate;
const workletName = "vad-helper-worklet";
const maxFrameQueue = 32;

function abortError(): DOMException {
  return new DOMException("Microphone disposed", "AbortError");
}

export class BrowserMicrophone implements MicrophoneInput {
  private readonly assets = new AbortController();
  private context?: AudioContext;
  private stream?: MediaStream;
  private source?: MediaStreamAudioSourceNode;
  private detector?: Awaited<ReturnType<typeof createDetector>>;
  private initialized?: Promise<void>;
  private capture?: Capture;
  private processing?: Promise<void>;
  private queue: Frame[] = [];
  private recording?: Recording;
  private generation = 0;
  private disposed = false;
  private listening = false;
  private candidateEnd?: number;
  private suppressSpeech = false;
  private silentMs = 0;
  private lastLevelAt = 0;
  private devices?: MediaDevices;
  private readonly vad: VadOptions;

  constructor(private readonly options: MicrophoneOptions) {
    this.vad = { ...defaultVad, ...options.vad };
  }

  initialize(progress?: ProgressCallback): Promise<void> {
    if (this.disposed) return Promise.reject(abortError());
    this.initialized ??= this.prepare(progress).catch((error: unknown) => {
      this.dispose();
      throw error;
    });
    return this.initialized;
  }

  private async prepare(progress?: ProgressCallback): Promise<void> {
    const devices = navigator.mediaDevices;
    if (!devices?.getUserMedia) {
      throw new Error("Microphone access requires HTTPS or localhost");
    }
    progress?.(0.05);

    // Create and resume before the first await so the Start button grants audio activation.
    const context = new AudioContext();
    this.context = context;
    context.addEventListener("statechange", this.checkContext);
    document.addEventListener("visibilitychange", this.resumeVisibleContext);
    const contextRunning = context.resume();
    const streamRequest = devices
      .getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: this.options.autoGainControl ?? true,
        },
        video: false,
      })
      .then((stream) => {
        if (this.disposed) {
          for (const track of stream.getTracks()) track.stop();
          throw abortError();
        }
        this.stream = stream;
        this.enableTracks(false);
        return stream;
      });

    const [, stream] = await Promise.all([contextRunning, streamRequest]);
    if (this.disposed) throw abortError();
    if (stream.getAudioTracks().length === 0)
      throw new Error("No microphone was found");

    this.devices = devices;
    devices.addEventListener("devicechange", this.checkDevice);
    for (const track of stream.getAudioTracks())
      track.addEventListener("ended", this.checkDevice);
    this.source = context.createMediaStreamSource(stream);
    progress?.(0.3);

    const baseUrl = assetUrl("runtime/vad/");
    this.options.onEvent("microphone_initializing");
    const worklet = context.audioWorklet.addModule(
      new URL("vad.worklet.bundle.min.js", baseUrl).href,
    );
    const detector =
      this.options.mode === "hands-free" ? this.prepareVad(baseUrl) : undefined;
    if (detector) progress?.(0.45);
    await Promise.all([worklet, detector]);
    if (this.disposed) throw abortError();
    progress?.(1);
    this.options.onEvent("microphone_ready");
  }

  private async prepareVad(baseUrl: string): Promise<void> {
    const detector = await createDetector(
      baseUrl,
      this.assets.signal,
      this.vad,
    );
    if (this.disposed) {
      await detector.model.dispose();
      throw abortError();
    }
    this.detector = detector;
  }

  private readonly checkDevice = (): void => {
    if (
      !this.disposed &&
      !this.stream
        ?.getAudioTracks()
        .some((track) => track.readyState === "live")
    ) {
      this.fail(new Error("The microphone was disconnected"));
    }
  };

  private readonly checkContext = (): void => {
    if (!this.listening || this.disposed) return;
    if (this.context?.state !== "running") {
      this.closeCapture();
      this.clearRecording();
      this.options.onLevel(0);
      this.options.onEvent("microphone_suspended");
    } else if (this.detector && !this.capture) {
      this.listening = false;
      void this.resume().catch((error: unknown) => this.fail(error));
    }
  };

  private readonly resumeVisibleContext = (): void => {
    if (
      document.visibilityState === "visible" &&
      this.listening &&
      !this.disposed &&
      this.context?.state !== "running"
    ) {
      void this.context?.resume().catch((error: unknown) => this.fail(error));
    }
  };

  private enableTracks(enabled: boolean): void {
    for (const track of this.stream?.getAudioTracks() ?? [])
      track.enabled = enabled;
  }

  async resume(): Promise<void> {
    if (this.listening || this.disposed) return;
    const generation = this.generation;
    await this.initialize();
    if (this.disposed || generation !== this.generation || this.listening)
      return;
    if (this.context?.state !== "running") await this.context?.resume();
    if (this.disposed || generation !== this.generation || this.listening)
      return;
    await this.processing;
    if (this.disposed || generation !== this.generation || this.listening)
      return;
    this.listening = true;
    if (this.detector) {
      this.detector.processor.reset();
      this.detector.processor.resume();
      this.openCapture(frameSize);
    }
    this.options.onEvent("microphone_listening");
  }

  async pause(): Promise<void> {
    if (this.disposed) return;
    const generation = ++this.generation;
    this.listening = false;
    this.closeCapture();
    this.clearRecording();
    this.options.onLevel(0);
    await this.processing;
    if (!this.disposed && generation === this.generation) {
      this.detector?.processor.pause(() => undefined);
    }
  }

  private openCapture(frameSamples: number): void {
    const { context, source } = this;
    if (!context || !source)
      throw new Error("The microphone has not initialized");
    const node = new AudioWorkletNode(context, workletName, {
      channelCount: 1,
      channelCountMode: "explicit",
      processorOptions: { frameSamples },
    });
    const output = context.createGain();
    output.gain.value = 0;
    this.capture = { node, output };
    node.port.onmessage = ({
      data,
    }: MessageEvent<{ message: string; data: ArrayBuffer }>) => {
      if (this.capture?.node === node && data.message === Message.AudioFrame) {
        this.acceptFrame(new Float32Array(data.data), performance.now(), node);
      }
    };
    node.onprocessorerror = () =>
      this.fail(new Error("Microphone capture worklet failed"));
    node.connect(output);
    output.connect(context.destination);
    source.connect(node);
    this.enableTracks(true);
  }

  private closeCapture(): void {
    this.enableTracks(false);
    this.queue = [];
    this.candidateEnd = undefined;
    this.suppressSpeech = false;
    this.silentMs = 0;
    if (!this.capture) return;
    const { node, output } = this.capture;
    this.capture = undefined;
    node.onprocessorerror = null;
    node.port.onmessage = null;
    node.port.postMessage(Message.SpeechStop);
    node.port.close();
    this.source?.disconnect(node);
    node.disconnect();
    output.disconnect();
  }

  private acceptFrame(
    samples: Float32Array,
    time: number,
    node: AudioWorkletNode,
  ): void {
    if (time - this.lastLevelAt >= 48) {
      this.lastLevelAt = time;
      const power = samples.reduce((sum, sample) => sum + sample * sample, 0);
      this.options.onLevel(Math.sqrt(power / samples.length));
    }
    if (this.options.mode === "push-to-talk") {
      const recording = this.recording;
      if (!recording) return;
      const chunk = samples.subarray(0, maxSamples - recording.samples);
      recording.chunks.push(chunk);
      recording.samples += chunk.length;
      if (recording.samples === maxSamples) this.finishRecording(recording);
      return;
    }
    if (this.queue.length >= maxFrameQueue) {
      this.fail(
        new Error("Voice detection could not keep up with microphone audio"),
      );
      return;
    }
    this.queue.push({ samples, time });
    this.processing ??= this.processQueue(node)
      .catch((error: unknown) => {
        if (this.capture?.node === node) this.fail(error);
      })
      .finally(() => {
        this.processing = undefined;
      });
  }

  private async processQueue(node: AudioWorkletNode): Promise<void> {
    const { detector } = this;
    if (!detector) return;
    while (this.capture?.node === node && this.queue.length) {
      const frame = this.queue.shift()!;
      if (this.suppressSpeech) {
        const { isSpeech } = await detector.model.predict(frame.samples);
        if (this.capture?.node !== node) break;
        this.silentMs =
          isSpeech < this.vad.silenceThreshold ? this.silentMs + vadFrameMs : 0;
        if (this.silentMs >= this.vad.endpointMs) {
          this.suppressSpeech = false;
          this.silentMs = 0;
          detector.processor.reset();
        }
        continue;
      }

      await detector.processor.process(frame.samples, (event) => {
        if (this.capture?.node === node) this.handleVadEvent(event, frame.time);
      });
      if (
        this.capture?.node === node &&
        detector.processor.audioBuffer.length * frameSize >= maxSamples
      ) {
        this.suppressSpeech = true;
        detector.processor.reset();
        this.candidateEnd = undefined;
        this.options.onEvent("vad_utterance_too_long");
      }
    }
  }

  private handleVadEvent(event: FrameProcessorEvent, time: number): void {
    switch (event.msg) {
      case Message.FrameProcessed:
        if (event.probs.isSpeech >= this.vad.speechThreshold)
          this.candidateEnd = undefined;
        else if (event.probs.isSpeech < this.vad.silenceThreshold)
          this.candidateEnd ??= time;
        break;
      case Message.SpeechStart:
        this.options.onEvent("speech_start", time);
        break;
      case Message.SpeechRealStart:
        this.options.onEvent("vad_speech_detected", time);
        break;
      case Message.VADMisfire:
        this.options.onEvent("vad_misfire", time);
        this.candidateEnd = undefined;
        break;
      case Message.SpeechEnd:
        if (event.audio.length <= maxSamples) {
          this.options.onEvent("speech_end", this.candidateEnd ?? time);
          this.options.onEvent("vad_segment_ready");
          this.options.onSegment({ samples: event.audio, sampleRate });
        }
        this.candidateEnd = undefined;
        break;
    }
  }

  startPushToTalk(): void {
    if (
      this.options.mode !== "push-to-talk" ||
      !this.listening ||
      this.recording
    )
      return;
    if (this.context?.state !== "running") {
      void this.context?.resume().catch((error: unknown) => this.fail(error));
    }
    const recording: Recording = {
      samples: 0,
      chunks: [],
      timeout: setTimeout(
        () => this.finishRecording(recording),
        maxUtteranceMs,
      ),
    };
    this.recording = recording;
    try {
      this.openCapture(160);
      this.options.onEvent("speech_start");
    } catch (error) {
      this.fail(error);
    }
  }

  stopPushToTalk(): void {
    const recording = this.recording;
    if (!recording) return;
    clearTimeout(recording.timeout);
    recording.timeout = setTimeout(
      () => this.finishRecording(recording),
      recordingTailMs,
    );
  }

  private finishRecording(recording: Recording): void {
    if (!this.listening || this.recording !== recording) return;
    this.clearRecording();
    this.closeCapture();
    this.options.onLevel(0);
    this.options.onEvent("speech_end");
    if (recording.samples < minPushSamples) {
      this.options.onEvent("vad_misfire");
      return;
    }
    const audio = new Float32Array(recording.samples);
    let offset = 0;
    for (const chunk of recording.chunks) {
      audio.set(chunk, offset);
      offset += chunk.length;
    }
    this.options.onEvent("vad_segment_ready");
    this.options.onSegment({ samples: audio, sampleRate });
  }

  private clearRecording(): void {
    if (!this.recording) return;
    clearTimeout(this.recording.timeout);
    this.recording = undefined;
  }

  private fail(error: unknown): void {
    if (this.disposed) return;
    this.dispose();
    this.options.onError(error);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.listening = false;
    ++this.generation;
    this.clearRecording();
    this.closeCapture();
    this.devices?.removeEventListener("devicechange", this.checkDevice);
    for (const track of this.stream?.getTracks() ?? []) {
      track.removeEventListener("ended", this.checkDevice);
      track.stop();
    }
    this.source?.disconnect();
    this.source = undefined;
    this.stream = undefined;
    this.assets.abort();
    this.context?.removeEventListener("statechange", this.checkContext);
    document.removeEventListener("visibilitychange", this.resumeVisibleContext);
    if (this.context && this.context.state !== "closed") {
      void this.context.close().catch(() => undefined);
    }
    const { detector } = this;
    this.detector = undefined;
    void Promise.resolve(this.processing)
      .then(() => detector?.model.dispose())
      .catch(() => undefined);
  }
}
