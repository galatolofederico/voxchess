import { describe, expect, it } from "vitest";
import {
  formatMilliseconds,
  meterPercent,
  summarizeSegment,
} from "./diagnostics";

describe("microphone diagnostics", () => {
  it("summarizes a segment without retaining the samples", () => {
    const samples = Float32Array.of(0, 0.5, -0.5, 0);
    expect(summarizeSegment({ samples, sampleRate: 16000 })).toEqual({
      durationMs: 0.25,
      peak: 0.5,
      rms: Math.sqrt(0.125),
    });
  });

  it("handles empty segments and invalid levels safely", () => {
    expect(
      summarizeSegment({
        samples: new Float32Array(),
        sampleRate: 16000,
      }),
    ).toEqual({ durationMs: 0, peak: 0, rms: 0 });
    expect(meterPercent(Number.NaN)).toBe(0);
    expect(meterPercent(-1)).toBe(0);
    expect(meterPercent(0.5)).toBe(100);
    expect(meterPercent(0.01)).toBe(4);
    expect(formatMilliseconds(12.6)).toBe("13 ms");
    expect(formatMilliseconds(Number.NaN)).toBe("—");
  });
});
