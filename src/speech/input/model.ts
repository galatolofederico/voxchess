import { FrameProcessor } from "@ricky0123/vad-web";
import { ort } from "@ricky0123/vad-web/dist/real-time-vad";

export const sampleRate = 16000;
export const frameSize = 512;
export const maxSamples = 8 * sampleRate;

export interface VadOptions {
  endpointMs: number;
  silenceThreshold: number;
  speechThreshold: number;
  preRollMs: number;
  minSpeechMs: number;
}

export const defaultVad: VadOptions = {
  endpointMs: 416,
  silenceThreshold: 0.35,
  speechThreshold: 0.5,
  preRollMs: 256,
  minSpeechMs: 192,
};
type Tensor = InstanceType<typeof ort.Tensor>;
type ModelSession = Awaited<ReturnType<typeof ort.InferenceSession.create>>;

class SileroModel {
  private state = this.zeroState();
  private readonly rate = new ort.Tensor("int64", [16000n]);

  constructor(private readonly session: ModelSession) {}

  private zeroState(): Tensor {
    return new ort.Tensor("float32", new Float32Array(2 * 128), [2, 1, 128]);
  }

  readonly predict = async (frame: Float32Array) => {
    const input = new ort.Tensor("float32", frame, [1, frame.length]);
    try {
      const { stateN, output } = await this.session.run({
        input,
        state: this.state,
        sr: this.rate,
      });
      if (!stateN || !output) {
        stateN?.dispose();
        output?.dispose();
        throw new Error("Silero returned incomplete frame probabilities");
      }
      this.state.dispose();
      this.state = stateN;
      const isSpeech = Number(output.data[0]);
      output.dispose();
      return { isSpeech, notSpeech: 1 - isSpeech };
    } finally {
      input.dispose();
    }
  };

  readonly reset = () => {
    this.state.dispose();
    this.state = this.zeroState();
  };

  async dispose(): Promise<void> {
    this.state.dispose();
    this.rate.dispose();
    await this.session.release();
  }
}

export async function createDetector(
  baseUrl: string,
  signal: AbortSignal,
  vad: VadOptions = defaultVad,
) {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = baseUrl;
  const response = await fetch(new URL("silero_vad_v5.onnx", baseUrl), {
    signal,
  });
  if (!response.ok)
    throw new Error(`Silero VAD could not load (HTTP ${response.status})`);
  const model = new SileroModel(
    await ort.InferenceSession.create(await response.arrayBuffer(), {
      executionProviders: ["wasm"],
    }),
  );
  const processor = new FrameProcessor(
    model.predict,
    model.reset,
    {
      positiveSpeechThreshold: vad.speechThreshold,
      negativeSpeechThreshold: vad.silenceThreshold,
      redemptionMs: vad.endpointMs,
      preSpeechPadMs: vad.preRollMs,
      minSpeechMs: vad.minSpeechMs,
      submitUserSpeechOnPause: false,
    },
    (frameSize / sampleRate) * 1000,
  );

  return { model, processor };
}
