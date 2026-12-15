/** Colour modules: saturation and robot (ring modulator), port of src/dsp/character.py. */
import { Module } from "../module";
import { fparam, type Params } from "../params";
import { dbToLin } from "../util";
import { Biquad, biquadCoefficients } from "./filters";

export class Saturation extends Module {
  static typeName = "saturation";
  static displayName = "Saturation";
  static category = "Character";
  static description = "Soft tape-like distortion for warmth. Low drive and mix for a subtle effect.";
  static PARAMS = [
    fparam("drive_db", "Drive", 6, 0, 36, "dB", false, 1),
    fparam("tone_hz", "Tone", 8000, 1000, 18000, "Hz", true, 0, "Low-pass after the distortion to tame fizz."),
    fparam("mix", "Mix", 0.5, 0, 1, "", false, 2),
    fparam("output_db", "Output", -3, -24, 12, "dB", false, 1),
  ];

  private lp = new Biquad();
  private drive = 1; private norm = 1; private mix = 0; private out = 1;

  protected configure(p: Params): void {
    this.drive = dbToLin(Number(p.drive_db));
    this.norm = 1 / Math.tanh(this.drive);
    this.mix = Number(p.mix);
    this.out = dbToLin(Number(p.output_db));
    this.lp.set(biquadCoefficients("low-pass", this.sampleRate, Number(p.tone_hz)));
  }

  protected reset(): void {
    this.lp.reset();
  }

  protected processBlock(block: Float32Array): void {
    const { drive, norm, mix, out, lp } = this;
    for (let i = 0; i < block.length; i++) {
      const x = block[i];
      const wet = lp.tick(Math.tanh(x * drive) * norm);
      block[i] = (x * (1 - mix) + wet * mix) * out;
    }
  }
}

export class RingModulator extends Module {
  static typeName = "ring_mod";
  static displayName = "Robot (ring mod)";
  static category = "Character";
  static description =
    "Multiplies the voice by a sine wave: metallic, robot-like voice. 30 to 80 Hz for a classic robot.";
  static PARAMS = [fparam("freq", "Frequency", 50, 5, 2000, "Hz", true, 1), fparam("mix", "Mix", 1, 0, 1, "", false, 2)];

  private inc = 0; private mix = 1; private phase = 0;

  protected configure(p: Params): void {
    this.inc = (2 * Math.PI * Number(p.freq)) / this.sampleRate;
    this.mix = Number(p.mix);
  }

  protected reset(): void {
    this.phase = 0;
  }

  protected processBlock(block: Float32Array): void {
    const n = block.length, { inc, mix, phase } = this;
    for (let i = 0; i < n; i++) {
      const x = block[i];
      block[i] = x * (1 - mix) + x * Math.sin(phase + inc * i) * mix;
    }
    this.phase = (phase + inc * n) % (2 * Math.PI);
  }
}
