/**
 * Analyzer: pass-through module that measures the signal at its place in the chain
 * (port of src/dsp/analysis.py). The audio side only fills a ring buffer and the
 * meters; `analyzeSamples` (pitch, centroid, bands) runs where the UI asks for it.
 */
import { fft, nextPow2 } from "../fft";
import { Module } from "../module";
import { fparam, type Params } from "../params";
import { linToDb } from "../util";

export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const BANDS: [string, number, number][] = [
  ["Low", 80, 300], ["Mid", 300, 3000], ["Presence", 3000, 8000], ["Air", 8000, 16000],
];

export function noteName(freq: number): string {
  const midi = 69 + 12 * Math.log2(freq / 440);
  const nearest = Math.round(midi);
  const cents = (midi - nearest) * 100;
  const name = NOTE_NAMES[((nearest % 12) + 12) % 12];
  return `${name}${Math.floor(nearest / 12) - 1} (${cents >= 0 ? "+" : ""}${cents.toFixed(0)} c)`;
}

/** Fundamental frequency by normalized autocorrelation (McLeod-style). */
export function detectPitch(input: ArrayLike<number>, sampleRate: number, fmin = 60, fmax = 600,
  minClarity = 0.6): { hz: number | null; clarity: number } {
  const n = input.length;
  if (n < 64) return { hz: null, clarity: 0 };
  let mean = 0;
  for (let i = 0; i < n; i++) mean += input[i];
  mean /= n;
  const x = new Float64Array(n);
  let any = false;
  for (let i = 0; i < n; i++) {
    x[i] = input[i] - mean;
    if (x[i] !== 0) any = true;
  }
  if (!any) return { hz: null, clarity: 0 };
  const size = nextPow2(2 * n);
  const re = new Float64Array(size), im = new Float64Array(size);
  re.set(x);
  fft(re, im);
  for (let i = 0; i < size; i++) { re[i] = re[i] * re[i] + im[i] * im[i]; im[i] = 0; }
  fft(re, im, true); // re[0..n) = autocorrelation
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + x[i] * x[i];
  const nsdf = new Float64Array(n);
  for (let lag = 0; lag < n; lag++) {
    const m = cum[n] - cum[lag] + cum[n - lag];
    nsdf[lag] = (2 * re[lag]) / Math.max(m, 1e-12);
  }
  const lo = Math.max(2, Math.trunc(sampleRate / fmax));
  const hi = Math.min(n - 2, Math.trunc(sampleRate / fmin));
  if (hi <= lo) return { hz: null, clarity: 0 };
  let best = lo;
  for (let i = lo; i < hi; i++) if (nsdf[i] > nsdf[best]) best = i;
  const threshold = 0.9 * nsdf[best];
  for (let i = lo + 1; i < hi - 1; i++) {
    if (nsdf[i] >= threshold && nsdf[i] >= nsdf[i - 1] && nsdf[i] >= nsdf[i + 1]) {
      best = i;
      break;
    }
  }
  const clarity = nsdf[best];
  if (clarity < minClarity) return { hz: null, clarity };
  const a = nsdf[best - 1], b = nsdf[best], c = nsdf[best + 1];
  const denom = a - 2 * b + c;
  const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
  return { hz: sampleRate / (best + shift), clarity };
}

export interface Analysis {
  peakDb: number;
  rmsDb: number;
  pitchHz: number | null;
  clarity: number;
  centroidHz: number;
  bands: Record<string, number>;
}

/** Spectral analysis of a window of samples (centroid, band shares; zero-padded to a power of two). */
export function analyzeSamples(x: ArrayLike<number>, sampleRate: number, peak = 0, rms = 0): Analysis {
  const { hz, clarity } = detectPitch(x, sampleRate);
  const n = x.length;
  const size = nextPow2(n);
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let i = 0; i < n; i++) re[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, n - 1)));
  fft(re, im);
  const half = size / 2;
  let total = 1e-18, weighted = 0;
  const bandPower = BANDS.map(() => 0);
  for (let k = 0; k <= half; k++) {
    const f = (k * sampleRate) / size;
    const p = re[k] * re[k] + im[k] * im[k];
    total += p;
    weighted += f * p;
    BANDS.forEach(([, lo, hi], bi) => {
      if (f >= lo && f < hi) bandPower[bi] += p;
    });
  }
  const bands: Record<string, number> = {};
  BANDS.forEach(([name], bi) => (bands[name] = 10 * Math.log10(bandPower[bi] / total + 1e-12)));
  return { peakDb: linToDb(peak), rmsDb: linToDb(rms), pitchHz: hz, clarity, centroidHz: weighted / total, bands };
}

export function formatAnalysis(r: Analysis): Record<string, string> {
  const out: Record<string, string> = {
    Peak: `${r.peakDb.toFixed(1)} dBFS`,
    RMS: `${r.rmsDb.toFixed(1)} dBFS`,
    Pitch: r.pitchHz ? `${r.pitchHz.toFixed(0)} Hz  ${noteName(r.pitchHz)}` : "-",
    "Brightness (centroid)": `${r.centroidHz.toFixed(0)} Hz`,
  };
  for (const [name, v] of Object.entries(r.bands)) out[`${name} band`] = `${v.toFixed(1)} dB`;
  return out;
}

export class Analyzer extends Module {
  static typeName = "analyzer";
  static displayName = "Analyzer";
  static category = "Analysis";
  static description =
    "Does not change the sound. Shows level, pitch, brightness and band energies at this point of the chain: " +
    "put one first and one last to compare before and after.";
  static PARAMS = [
    fparam("window_ms", "Analysis window", 46, 20, 200, "ms", false, 0),
    fparam("meter_release_ms", "Meter release", 300, 50, 2000, "ms", false, 0),
  ];
  static BUFFER_S = 0.5;

  private window = 0; private releaseMs = 300;
  private buf = new Float32Array(1); private pos = 0;
  peak = 0;
  rms = 0;

  protected configure(p: Params): void {
    this.window = Math.trunc((Number(p.window_ms) / 1000) * this.sampleRate);
    this.releaseMs = Number(p.meter_release_ms);
  }

  protected reset(): void {
    this.buf = new Float32Array(Math.trunc(Analyzer.BUFFER_S * this.sampleRate));
    this.pos = 0;
    this.peak = 0;
    this.rms = 0;
  }

  protected processBlock(block: Float32Array): void {
    const n = block.length, size = this.buf.length;
    let pk = 0, ms = 0;
    for (let i = 0; i < n; i++) {
      const v = block[i];
      this.buf[this.pos] = v;
      this.pos = this.pos + 1 === size ? 0 : this.pos + 1;
      const a = Math.abs(v);
      if (a > pk) pk = a;
      ms += v * v;
    }
    ms /= n;
    const decay = Math.exp(-n / ((this.sampleRate * this.releaseMs) / 1000));
    this.peak = Math.max(pk, this.peak * decay);
    this.rms = Math.sqrt(Math.max(ms, this.rms * this.rms * decay));
  }

  /** Copy of the most recent `count` samples (default: the analysis window). */
  latest(count = this.window): Float32Array {
    const size = this.buf.length;
    count = Math.min(count, size);
    const out = new Float32Array(count);
    let i = this.pos - count;
    if (i < 0) i += size;
    for (let k = 0; k < count; k++) {
      out[k] = this.buf[i];
      i = i + 1 === size ? 0 : i + 1;
    }
    return out;
  }

  analyze(): Analysis {
    return analyzeSamples(this.latest(), this.sampleRate, this.peak, this.rms);
  }

  readouts(): Record<string, string> {
    return formatAnalysis(this.analyze());
  }

  stats(): Record<string, number> {
    return { peakDb: linToDb(this.peak), rmsDb: linToDb(this.rms) };
  }
}
