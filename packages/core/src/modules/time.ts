/** Delay-line modules: echo, reverb (Freeverb-style), voice doubler (port of src/dsp/time_based.py). */
import { Module } from "../module";
import { fparam, type Params } from "../params";
import { Ring } from "./ring";

export class Delay extends Module {
  static typeName = "delay";
  static displayName = "Echo / delay";
  static category = "Time";
  static description = "Repeats of the voice. Feedback sets how many repeats; tone darkens each repeat.";
  static PARAMS = [
    fparam("time_ms", "Time", 280, 20, 1500, "ms", true, 0),
    fparam("feedback", "Feedback", 0.35, 0, 0.95, "", false, 2),
    fparam("tone_hz", "Tone", 5000, 500, 18000, "Hz", true, 0),
    fparam("mix", "Mix", 0.25, 0, 1, "", false, 2),
  ];
  static MAX_MS = 1600;

  private ring: Ring | null = null;
  private delay = 1; private fb = 0; private mix = 0; private lpX = 0; private lpZ = 0;

  protected configure(p: Params): void {
    const size = Math.trunc((Delay.MAX_MS / 1000) * this.sampleRate) + 8192;
    if (!this.ring || this.ring.buf.length !== size) this.ring = new Ring(size);
    this.delay = Math.max(1, Math.trunc((Number(p.time_ms) / 1000) * this.sampleRate));
    this.fb = Number(p.feedback);
    this.mix = Number(p.mix);
    this.lpX = Math.exp((-2 * Math.PI * Number(p.tone_hz)) / this.sampleRate);
  }

  protected reset(): void {
    this.ring = null;
    this.lpZ = 0;
  }

  protected processBlock(block: Float32Array): void {
    const ring = this.ring!;
    const d = this.delay, x = this.lpX, fbGain = this.fb, mix = this.mix;
    let z = this.lpZ;
    for (let i = 0; i < block.length; i++) {
      const dry = block[i];
      const delayed = ring.ahead(d);
      z = (1 - x) * delayed + x * z;
      ring.write(dry + fbGain * z);
      block[i] = dry * (1 - mix) + delayed * mix;
    }
    this.lpZ = z;
  }
}

// Freeverb tunings at 44.1 kHz (Jezar's public-domain algorithm).
const COMB_TUNING = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASS_TUNING = [556, 441, 341, 225];

export class Reverb extends Module {
  static typeName = "reverb";
  static displayName = "Reverb";
  static category = "Time";
  static description = "Room ambience (Freeverb-style). Keep the mix low for a natural voice.";
  static PARAMS = [
    fparam("room", "Room size", 0.5, 0, 1, "", false, 2),
    fparam("damping", "Damping", 0.5, 0, 1, "", false, 2, "Higher is a darker, softer room."),
    fparam("pre_delay_ms", "Pre-delay", 10, 0, 100, "ms", false, 0),
    fparam("mix", "Mix", 0.15, 0, 1, "", false, 2),
  ];

  private feedback = 0; private damp = 0; private mix = 0; private pre = 0;
  private combs: Float64Array[] = [];
  private combPos = new Int32Array(8);
  private combStore = new Float64Array(8);
  private aps: Float64Array[] = [];
  private apPos = new Int32Array(4);
  private preRing = new Ring(1);

  protected configure(p: Params): void {
    this.feedback = Number(p.room) * 0.28 + 0.7;
    this.damp = Number(p.damping) * 0.4;
    this.mix = Number(p.mix);
    this.pre = Math.trunc((Number(p.pre_delay_ms) / 1000) * this.sampleRate);
  }

  protected reset(): void {
    const scale = this.sampleRate / 44_100;
    this.combs = COMB_TUNING.map((t) => new Float64Array(Math.max(1, Math.trunc(t * scale))));
    this.combPos.fill(0);
    this.combStore.fill(0);
    this.aps = ALLPASS_TUNING.map((t) => new Float64Array(Math.max(1, Math.trunc(t * scale))));
    this.apPos.fill(0);
    this.preRing = new Ring(Math.trunc(0.2 * this.sampleRate) + 8192);
  }

  protected processBlock(block: Float32Array): void {
    const { combs, combPos, combStore, aps, apPos, feedback, damp, mix } = this;
    const pre = this.pre;
    for (let i = 0; i < block.length; i++) {
      const dry = block[i];
      let x = dry;
      if (pre > 0) {
        this.preRing.write(dry);
        x = this.preRing.tap(pre);
      }
      x *= 0.015 * 2;
      let acc = 0;
      for (let c = 0; c < 8; c++) {
        const buf = combs[c];
        const pos = combPos[c];
        const y = buf[pos];
        const store = (1 - damp) * y + damp * combStore[c];
        combStore[c] = store;
        buf[pos] = x + store * feedback;
        combPos[c] = pos + 1 === buf.length ? 0 : pos + 1;
        acc += y;
      }
      for (let a = 0; a < 4; a++) {
        const buf = aps[a];
        const pos = apPos[a];
        const bufout = buf[pos];
        const out = bufout - acc;
        buf[pos] = acc + bufout * 0.5;
        apPos[a] = pos + 1 === buf.length ? 0 : pos + 1;
        acc = out;
      }
      block[i] = dry * (1 - mix) + acc * 3 * mix;
    }
  }
}

export class Doubler extends Module {
  static typeName = "doubler";
  static displayName = "Doubler / chorus";
  static category = "Time";
  static description = "A slightly delayed, wobbling copy of the voice for a thicker sound.";
  static PARAMS = [
    fparam("delay_ms", "Delay", 18, 5, 40, "ms", false, 1),
    fparam("depth_ms", "Depth", 3, 0, 10, "ms", false, 1),
    fparam("rate_hz", "Rate", 0.6, 0.05, 5, "Hz", true, 2),
    fparam("mix", "Mix", 0.35, 0, 1, "", false, 2),
  ];

  private base = 0; private depth = 0; private inc = 0; private mix = 0;
  private ring = new Ring(1); private phase = 0;

  protected configure(p: Params): void {
    const sr = this.sampleRate;
    this.base = (Number(p.delay_ms) / 1000) * sr;
    this.depth = Math.min((Number(p.depth_ms) / 1000) * sr, this.base - 2);
    this.inc = (2 * Math.PI * Number(p.rate_hz)) / sr;
    this.mix = Number(p.mix);
  }

  protected reset(): void {
    this.ring = new Ring(Math.trunc(0.06 * this.sampleRate) + 8192);
    this.phase = 0;
  }

  protected processBlock(block: Float32Array): void {
    const n = block.length;
    const { base, depth, inc, mix, ring } = this;
    const phase = this.phase;
    for (let i = 0; i < n; i++) {
      const dry = block[i];
      ring.write(dry);
      const wet = ring.readBack(base + depth * Math.sin(phase + inc * i));
      block[i] = dry * (1 - mix) + wet * mix;
    }
    this.phase = (phase + inc * n) % (2 * Math.PI);
  }
}
