/**
 * Apply the effect chain to audio data instead of the live stream (port of src/engine/offline.py).
 * Fresh copies of the chain are used, one per channel, so stereo stays stereo.
 */
import { Chain, type PresetData } from "./chain";

export const RENDER_BLOCK = 1024;

export interface RenderOptions {
  /** Seconds of silence appended so reverb / echo tails are not cut. */
  tailS?: number;
  /** Remove the delay the chain adds (pitch shifter) so the output lines up with the input. */
  compensateLatency?: boolean;
  /** Scale the result so its peak is at this level (dBFS); null keeps the level. */
  normalizeDbfs?: number | null;
}

export interface RenderResult {
  channels: Float32Array[];
  sampleRate: number;
  durationS: number;
  peakDbfs: number;
  clipped: boolean;
}

export class RenderCancelled extends Error {
  constructor() {
    super("Render cancelled");
  }
}

export async function renderChannels(chainData: PresetData, input: Float32Array[], sampleRate: number,
  options: RenderOptions = {}, progress?: (f: number) => void, signal?: AbortSignal): Promise<RenderResult> {
  const tailS = options.tailS ?? 2;
  const chains = input.map(() => Chain.fromData(chainData, sampleRate));
  const latency = options.compensateLatency === false ? 0 : Math.round(chains[0]?.latencySamples() ?? 0);
  const n = input[0]?.length ?? 0;
  const total = n + Math.trunc(tailS * sampleRate) + latency;
  const out = input.map(() => new Float32Array(total));
  input.forEach((ch, c) => out[c].set(ch));
  let blocks = 0;
  for (let start = 0; start < total; start += RENDER_BLOCK) {
    if (signal?.aborted) throw new RenderCancelled();
    const end = Math.min(start + RENDER_BLOCK, total);
    chains.forEach((chain, c) => chain.process(out[c].subarray(start, end)));
    if (++blocks % 64 === 0) {
      progress?.(end / total);
      await new Promise((r) => setTimeout(r, 0)); // keep the UI responsive
    }
  }
  progress?.(1);
  let result = out.map((ch) => ch.slice(latency));
  let peak = 0;
  for (const ch of result) for (let i = 0; i < ch.length; i++) peak = Math.max(peak, Math.abs(ch[i]));
  if (options.normalizeDbfs != null && peak > 0) {
    const g = Math.pow(10, options.normalizeDbfs / 20) / peak;
    result = result.map((ch) => ch.map((v) => v * g));
    peak = Math.pow(10, options.normalizeDbfs / 20);
  }
  return {
    channels: result,
    sampleRate,
    durationS: (result[0]?.length ?? 0) / sampleRate,
    peakDbfs: peak > 0 ? 20 * Math.log10(peak) : -Infinity,
    clipped: peak > 1,
  };
}

export function defaultOutputName(inputName: string): string {
  const dot = inputName.lastIndexOf(".");
  const stem = dot > 0 ? inputName.slice(0, dot) : inputName;
  return `${stem}_processed.wav`;
}
