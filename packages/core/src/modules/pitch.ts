/**
 * Real-time pitch shifter, two-tap delay line with crossfade (port of src/dsp/pitch.py).
 * Latency is about half a window; formants move with the pitch.
 */
import { Module } from "../module";
import { fparam, type Params } from "../params";
import { Ring } from "./ring";

export class PitchShifter extends Module {
  static typeName = "pitch_shift";
  static displayName = "Pitch shifter";
  static category = "Pitch";
  static description =
    "Moves the voice up or down. +/-2 to 4 semitones for character, +/-12 for effects. The window sets the " +
    "delay this module adds (about half of it): shorter is closer to real time, longer sounds smoother on low voices.";
  static PARAMS = [
    fparam("semitones", "Pitch", -3, -12, 12, "st", false, 1),
    fparam("cents", "Fine tune", 0, -100, 100, "cents", false, 0),
    fparam("window_ms", "Window", 20, 5, 100, "ms", false, 0),
    fparam("mix", "Mix", 1, 0, 1, "", false, 2),
  ];

  private window = 32; private step = 0; private mix = 1;
  private ring = new Ring(1); private phase = 0;

  title(): string {
    const s = this.num("semitones");
    return `Pitch ${s >= 0 ? "+" : ""}${s.toFixed(1)} st`;
  }

  protected configure(p: Params): void {
    const ratio = Math.pow(2, (Number(p.semitones) + Number(p.cents) / 100) / 12);
    this.window = Math.max(32, (Number(p.window_ms) / 1000) * this.sampleRate);
    this.step = (1 - ratio) / this.window;
    this.mix = Number(p.mix);
  }

  protected reset(): void {
    this.ring = new Ring(Math.trunc(0.12 * this.sampleRate) + 8192);
    this.phase = 0;
  }

  protected processBlock(block: Float32Array): void {
    const n = block.length;
    const { window, step, mix, ring } = this;
    const phase = this.phase;
    for (let i = 0; i < n; i++) {
      const dry = block[i];
      ring.write(dry);
      let p1 = (phase + step * i) % 1;
      if (p1 < 0) p1 += 1;
      let p2 = p1 + 0.5;
      if (p2 >= 1) p2 -= 1;
      const t1 = ring.readBack(p1 * window + 2);
      const t2 = ring.readBack(p2 * window + 2);
      const s = Math.sin(Math.PI * p1);
      const g1 = s * s;
      const wet = t1 * g1 + t2 * (1 - g1);
      block[i] = mix >= 1 ? wet : dry * (1 - mix) + wet * mix;
    }
    let ph = (phase + step * n) % 1;
    if (ph < 0) ph += 1;
    this.phase = ph;
  }

  latencySamples(): number {
    if (this.num("mix") <= 0) return 0;
    return ((this.num("window_ms") / 1000) * this.sampleRate) / 2 + 2;
  }
}
