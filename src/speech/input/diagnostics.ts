import type { AudioSegment } from "../../contracts";

export interface SegmentSummary {
  durationMs: number;
  peak: number;
  rms: number;
}

/** Summarize a finalized utterance without retaining its samples. */
export function summarizeSegment(segment: AudioSegment): SegmentSummary {
  const { samples, sampleRate } = segment;
  if (samples.length === 0 || sampleRate <= 0) {
    return { durationMs: 0, peak: 0, rms: 0 };
  }

  let peak = 0;
  let power = 0;
  for (const sample of samples) {
    const magnitude = Math.abs(sample);
    if (magnitude > peak) peak = magnitude;
    power += sample * sample;
  }

  return {
    durationMs: (samples.length / sampleRate) * 1000,
    peak,
    rms: Math.sqrt(power / samples.length),
  };
}

/** Convert a linear RMS level into a readable meter width (0–100). */
export function meterPercent(level: number): number {
  if (!Number.isFinite(level) || level <= 0) return 0;
  // Speech RMS sits well below 1.0. A 4x display gain keeps quiet speech visible
  // without making the common speaking range hit the ceiling immediately.
  return Math.min(100, Math.round(level * 400));
}

export function formatMilliseconds(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "—";
  return `${Math.round(value)} ms`;
}
