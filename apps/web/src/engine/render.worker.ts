/// <reference lib="webworker" />
/** Offline render off the UI thread: chain + decoded channels in, processed WAV bytes out. */
import { encodeWav, renderChannels, type PresetData, type RenderOptions } from "@lve/core";

interface Job {
  chain: PresetData;
  channels: Float32Array[];
  sampleRate: number;
  options: RenderOptions;
  bits: 16 | 24 | 32;
}

let controller: AbortController | null = null;

self.onmessage = async (e: MessageEvent<Job | { cancel: true }>) => {
  if ("cancel" in e.data) {
    controller?.abort();
    return;
  }
  const job = e.data;
  controller = new AbortController();
  const t0 = performance.now();
  try {
    const res = await renderChannels(job.chain, job.channels, job.sampleRate, job.options,
      (p) => self.postMessage({ type: "progress", value: p }), controller.signal);
    const wav = encodeWav(res.channels, res.sampleRate, job.bits);
    const ms = performance.now() - t0;
    (self as unknown as Worker).postMessage({
      type: "done", wav, durationS: res.durationS, peakDbfs: res.peakDbfs, clipped: res.clipped,
      renderMs: ms, channels: res.channels.length, sampleRate: res.sampleRate,
    }, [wav.buffer]);
  } catch (err) {
    self.postMessage({ type: "error", message: (err as Error).message });
  }
};
