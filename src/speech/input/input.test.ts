import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserMicrophone } from "./index";

class Track extends EventTarget {
  enabled = true;
  readyState = "live";
  stop = vi.fn(() => {
    this.readyState = "ended";
  });
}

class Worklet {
  static instances: Worklet[] = [];
  port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: vi.fn(),
    close: vi.fn(),
  };
  connect = vi.fn();
  disconnect = vi.fn();
  onprocessorerror: (() => void) | null = null;

  constructor() {
    Worklet.instances.push(this);
  }

  send(samples: Float32Array) {
    this.port.onmessage?.({
      data: { message: "AUDIO_FRAME", data: samples.buffer },
    });
  }
}

class AudioContextStub extends EventTarget {
  state = "suspended";
  destination = {};
  audioWorklet = { addModule: vi.fn().mockResolvedValue(undefined) };
  resume = vi.fn(async () => {
    this.state = "running";
  });
  close = vi.fn(async () => {
    this.state = "closed";
  });
  createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  createGain = () => ({
    gain: { value: 1 },
    connect: vi.fn(),
    disconnect: vi.fn(),
  });
}

function setup() {
  const track = new Track();
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  vi.stubGlobal("navigator", {
    mediaDevices: Object.assign(new EventTarget(), { getUserMedia }),
  });
  const onSegment = vi.fn();
  const onError = vi.fn();
  const onEvent = vi.fn();
  const microphone = new BrowserMicrophone({
    mode: "push-to-talk",
    autoGainControl: false,
    onSegment,
    onError,
    onEvent,
    onLevel: vi.fn(),
  });
  return {
    track,
    stream,
    getUserMedia,
    onSegment,
    onError,
    onEvent,
    microphone,
  };
}

describe("browser microphone", () => {
  beforeEach(() => {
    Worklet.instances = [];
    vi.stubGlobal("AudioContext", AudioContextStub);
    vi.stubGlobal("AudioWorkletNode", Worklet);
    vi.stubGlobal(
      "document",
      Object.assign(new EventTarget(), {
        baseURI: "http://localhost:5173/voxchess/",
      }),
    );
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("requests mono input and delivers one finalized push-to-talk segment", async () => {
    const { track, getUserMedia, onSegment, microphone } = setup();
    await microphone.initialize();
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
      },
      video: false,
    });
    expect(track.enabled).toBe(false);
    await microphone.resume();
    microphone.startPushToTalk();
    expect(track.enabled).toBe(true);
    Worklet.instances[0].send(new Float32Array(2_000).fill(0.25));
    microphone.stopPushToTalk();
    expect(onSegment).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30);
    expect(onSegment).toHaveBeenCalledOnce();
    expect(onSegment).toHaveBeenCalledWith({
      samples: new Float32Array(2_000).fill(0.25),
      sampleRate: 16_000,
    });
    expect(track.enabled).toBe(false);
    microphone.dispose();
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it("discards paused and delayed audio callbacks when a new recording starts", async () => {
    const { microphone, onSegment } = setup();
    await microphone.resume();
    microphone.startPushToTalk();
    const staleCallback = Worklet.instances[0].port.onmessage!;
    Worklet.instances[0].send(new Float32Array(2_000).fill(0.25));
    microphone.stopPushToTalk();
    await microphone.pause();
    await vi.advanceTimersByTimeAsync(1_000);
    await microphone.resume();
    microphone.startPushToTalk();
    staleCallback({
      data: {
        message: "AUDIO_FRAME",
        data: new Float32Array(2_000).fill(0.9).buffer,
      },
    });
    Worklet.instances[1].send(new Float32Array(2_000).fill(0.1));
    microphone.stopPushToTalk();
    await vi.advanceTimersByTimeAsync(30);
    expect(onSegment).toHaveBeenCalledExactlyOnceWith({
      samples: new Float32Array(2_000).fill(0.1),
      sampleRate: 16_000,
    });
    microphone.dispose();
  });

  it("caps continuous push-to-talk at eight seconds", async () => {
    const { microphone, onSegment } = setup();
    await microphone.resume();
    microphone.startPushToTalk();
    Worklet.instances[0].send(new Float32Array(200_000).fill(0.25));
    expect(onSegment).toHaveBeenCalledOnce();
    expect(onSegment.mock.calls[0][0].samples).toHaveLength(128_000);
    microphone.stopPushToTalk();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onSegment).toHaveBeenCalledOnce();
    microphone.dispose();
  });

  it("releases a track granted after disposal", async () => {
    const { microphone, track, stream, getUserMedia } = setup();
    let grant!: (value: typeof stream) => void;
    getUserMedia.mockImplementation(
      () =>
        new Promise((resolve) => {
          grant = resolve;
        }),
    );
    const initialization = microphone.initialize();
    microphone.dispose();
    grant(stream);
    await expect(initialization).rejects.toMatchObject({ name: "AbortError" });
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it("propagates microphone permission denial", async () => {
    const { microphone, getUserMedia } = setup();
    const denial = new DOMException("Permission denied", "NotAllowedError");
    getUserMedia.mockRejectedValue(denial);
    await expect(microphone.initialize()).rejects.toBe(denial);
  });

  it("reports a detached input and drops the open recording", async () => {
    const { microphone, track, onError, onSegment } = setup();
    await microphone.resume();
    microphone.startPushToTalk();
    track.readyState = "ended";
    track.dispatchEvent(new Event("ended"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      new Error("The microphone was disconnected"),
    );
    expect(onSegment).not.toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalledOnce();
  });
});
