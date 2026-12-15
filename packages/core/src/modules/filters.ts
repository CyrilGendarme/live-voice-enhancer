/** Biquad filters (RBJ Audio EQ Cookbook), port of src/dsp/filters.py. */
import { Module } from "../module";
import { cparam, fparam, type Params } from "../params";

export const FILTER_TYPES = ["peak", "low shelf", "high shelf", "high-pass", "low-pass", "band-pass", "notch"] as const;
export type FilterType = (typeof FILTER_TYPES)[number];

/** Normalized coefficients [b0, b1, b2, a1, a2] (a0 = 1). */
export type Coeffs = [number, number, number, number, number];

export function biquadCoefficients(kind: string, sampleRate: number, freq: number, q = 0.7071, gainDb = 0): Coeffs {
  const nyquist = sampleRate / 2;
  freq = Math.min(Math.max(freq, 10), nyquist * 0.95);
  q = Math.max(q, 0.05);
  const w0 = (2 * Math.PI * freq) / sampleRate;
  const cw = Math.cos(w0);
  const sw = Math.sin(w0);
  const alpha = sw / (2 * q);
  const A = Math.pow(10, gainDb / 40);
  let b: number[];
  let a: number[];
  switch (kind) {
    case "low-pass":
      b = [(1 - cw) / 2, 1 - cw, (1 - cw) / 2];
      a = [1 + alpha, -2 * cw, 1 - alpha];
      break;
    case "high-pass":
      b = [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2];
      a = [1 + alpha, -2 * cw, 1 - alpha];
      break;
    case "band-pass":
      b = [alpha, 0, -alpha];
      a = [1 + alpha, -2 * cw, 1 - alpha];
      break;
    case "notch":
      b = [1, -2 * cw, 1];
      a = [1 + alpha, -2 * cw, 1 - alpha];
      break;
    case "peak":
      b = [1 + alpha * A, -2 * cw, 1 - alpha * A];
      a = [1 + alpha / A, -2 * cw, 1 - alpha / A];
      break;
    case "low shelf":
    case "high shelf": {
      const beta = 2 * Math.sqrt(A) * alpha;
      if (kind === "low shelf") {
        b = [A * (A + 1 - (A - 1) * cw + beta), 2 * A * (A - 1 - (A + 1) * cw), A * (A + 1 - (A - 1) * cw - beta)];
        a = [A + 1 + (A - 1) * cw + beta, -2 * (A - 1 + (A + 1) * cw), A + 1 + (A - 1) * cw - beta];
      } else {
        b = [A * (A + 1 + (A - 1) * cw + beta), -2 * A * (A - 1 + (A + 1) * cw), A * (A + 1 + (A - 1) * cw - beta)];
        a = [A + 1 - (A - 1) * cw + beta, 2 * (A - 1 - (A + 1) * cw), A + 1 - (A - 1) * cw - beta];
      }
      break;
    }
    default:
      throw new Error(`unknown filter type ${kind}`);
  }
  const a0 = a[0];
  return [b[0] / a0, b[1] / a0, b[2] / a0, a[1] / a0, a[2] / a0];
}

/** Stateful biquad (transposed direct form II, same as scipy lfilter). Keeps its state across coefficient changes. */
export class Biquad {
  b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0;
  z1 = 0; z2 = 0;

  set(c: Coeffs): void {
    [this.b0, this.b1, this.b2, this.a1, this.a2] = c;
  }

  reset(): void {
    this.z1 = 0;
    this.z2 = 0;
  }

  tick(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }

  /** Filter `input` into `output` (may be the same array). */
  run(input: Float32Array, output: Float32Array = input): void {
    const { b0, b1, b2, a1, a2 } = this;
    let z1 = this.z1, z2 = this.z2;
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      const y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2;
      z2 = b2 * x - a2 * y;
      output[i] = y;
    }
    this.z1 = z1;
    this.z2 = z2;
  }

  /** Magnitude response in dB at `freq` (for EQ curve drawing). */
  magnitudeDb(freq: number, sampleRate: number): number {
    const w = (2 * Math.PI * freq) / sampleRate;
    const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
    const nr = this.b0 + this.b1 * c1 + this.b2 * c2, ni = -(this.b1 * s1 + this.b2 * s2);
    const dr = 1 + this.a1 * c1 + this.a2 * c2, di = -(this.a1 * s1 + this.a2 * s2);
    return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di) + 1e-30);
  }
}

export class EQBand extends Module {
  static typeName = "eq_band";
  static displayName = "EQ / Filter";
  static category = "Filter";
  static description =
    "One filter band. High-pass around 80 Hz removes rumble and plosives, a peak around 3 kHz adds presence, " +
    "a high shelf adds air, a cut around 300 Hz removes boxiness.";
  static PARAMS = [
    cparam("type", "Type", "peak", FILTER_TYPES),
    fparam("freq", "Frequency", 1000, 20, 20000, "Hz", true, 0),
    fparam("gain_db", "Gain", 0, -24, 24, "dB", false, 1, "Used by peak and shelf types."),
    fparam("q", "Q", 0.707, 0.1, 12, "", true, 2, "Bandwidth: higher is narrower."),
  ];

  readonly filter = new Biquad();

  title(): string {
    const p = this.params;
    let t = `${this.displayName}: ${p.type} ${Number(p.freq).toFixed(0)} Hz`;
    if (["peak", "low shelf", "high shelf"].includes(String(p.type))) {
      const g = Number(p.gain_db);
      t += ` ${g >= 0 ? "+" : ""}${g.toFixed(1)} dB`;
    }
    return t;
  }

  protected configure(p: Params): void {
    this.filter.set(biquadCoefficients(String(p.type), this.sampleRate, Number(p.freq), Number(p.q), Number(p.gain_db)));
  }

  protected reset(): void {
    this.filter.reset();
  }

  protected processBlock(block: Float32Array): void {
    this.filter.run(block);
  }
}
