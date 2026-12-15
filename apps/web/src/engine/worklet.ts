/// <reference lib="webworker" />
/**
 * AudioWorklet processor: runs the @lve/core chain on the audio rendering thread.
 * Messages in: EngineCommand | {op:"measure"}; out: {type:"status"} ~30x/s, {type:"measure"}.
 */
import { LiveProcessor, type EngineCommand } from "@lve/core";

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}
declare function registerProcessor(name: string, ctor: unknown): void;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Round-trip measurement: a click goes out, we count samples until it comes back in. */
class LatencyProbe {
  state: "idle" | "noise" | "wait" = "idle";
  private count = 0;
  private noise = 0;
  private sent = 0;
  start() {
    this.state = "noise";
    this.count = 0;
    this.noise = 0;
  }
  /** Returns the click sample to output, and may post a result. */
  run(input: Float32Array, out: Float32Array, frames: number, post: (r: object) => void): boolean {
    if (this.state === "idle") return false;
    out.fill(0);
    if (this.state === "noise") {
      for (let i = 0; i < frames; i++) this.noise = Math.max(this.noise, Math.abs(input[i] ?? 0));
      this.count += frames;
      if (this.count >= sampleRate * 0.3) {
        this.state = "wait";
        this.sent = 0;
        // 2 ms full-scale-ish click at the start of this block
        const len = Math.min(frames, Math.round(sampleRate * 0.002));
        for (let i = 0; i < len; i++) out[i] = 0.8 * Math.sin((Math.PI * i) / len);
      }
      return true;
    }
    for (let i = 0; i < frames; i++) {
      const v = Math.abs(input[i] ?? 0);
      if (v > Math.max(0.05, this.noise * 4)) {
        post({ type: "measure", ok: true, samples: this.sent + i, ms: ((this.sent + i) / sampleRate) * 1000 });
        this.state = "idle";
        return true;
      }
    }
    this.sent += frames;
    if (this.sent > sampleRate) {
      post({ type: "measure", ok: false, noise: this.noise });
      this.state = "idle";
    }
    return true;
  }
}

class ChainProcessor extends AudioWorkletProcessor {
  private lp = new LiveProcessor(sampleRate, now);
  private probe = new LatencyProbe();
  private blocks = 0;
  private statusEvery = Math.max(1, Math.round(sampleRate / 128 / 30));
  private alive = true;

  constructor(options?: unknown) {
    super(options);
    this.port.onmessage = (e: MessageEvent) => {
      const msg = e.data as EngineCommand | { op: "measure" } | { op: "dispose" };
      if (msg.op === "measure") this.probe.start();
      else if (msg.op === "dispose") this.alive = false;
      else this.lp.handle(msg);
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const input = inputs[0] ?? [];
    const output = outputs[0] ?? [];
    const frames = output[0]?.length ?? 128;
    if (this.probe.state !== "idle" && output[0]) {
      this.probe.run(input[0] ?? new Float32Array(frames), output[0], frames, (r) => this.port.postMessage(r));
      for (let c = 1; c < output.length; c++) output[c].set(output[0]);
      return this.alive;
    }
    this.lp.process(input, output, frames);
    if (++this.blocks % this.statusEvery === 0) {
      this.port.postMessage({ type: "status", status: this.lp.status() });
    }
    return this.alive;
  }
}

registerProcessor("lve-chain", ChainProcessor);
