/**
 * Level-driven modules: gain, noise gate, compressor, limiter, de-esser, auto gain
 * (port of src/dsp/dynamics.py).
 *
 * Envelopes run at a control rate (one value per CONTROL_FRAME samples) and the
 * gain is ramped linearly back to audio rate, exactly like the Python version, so
 * both implementations give the same output.
 */
import { Module } from "../module";
import { bparam, fparam, type Params } from "../params";
import { dbToLin, linToDb, timeCoeff } from "../util";
import { Biquad, biquadCoefficients } from "./filters";

export const CONTROL_FRAME = 16;
const EPS = 1e-12;

/** Scratch buffers reused across blocks (no allocation on the audio thread once warmed up). */
class Scratch {
  levels = new Float64Array(64);
  gains = new Float64Array(64);
  band = new Float32Array(1024);

  frames(n: number): number {
    const f = Math.ceil(n / CONTROL_FRAME);
    if (this.levels.length < f) {
      this.levels = new Float64Array(f * 2);
      this.gains = new Float64Array(f * 2);
    }
    if (this.band.length < n) this.band = new Float32Array(n * 2);
    return f;
  }
}

/** Per-frame peak or RMS (a partial last frame counts as zero-padded, like numpy). */
export function frameLevels(block: Float32Array, mode: "peak" | "rms", out: Float64Array): number {
  const n = block.length;
  const frames = Math.ceil(n / CONTROL_FRAME);
  for (let f = 0; f < frames; f++) {
    const s = f * CONTROL_FRAME;
    const e = Math.min(n, s + CONTROL_FRAME);
    let acc = 0;
    if (mode === "rms") {
      for (let i = s; i < e; i++) acc += block[i] * block[i];
      out[f] = Math.sqrt(acc / CONTROL_FRAME);
    } else {
      for (let i = s; i < e; i++) {
        const a = Math.abs(block[i]);
        if (a > acc) acc = a;
      }
      out[f] = acc;
    }
  }
  return frames;
}

/**
 * Gain of sample i: linear ramp between frame-end gains, starting from `previous`
 * (np.interp over positions 1..n with knots 0, 16, 32, ..., n).
 */
function gainAt(i: number, gains: Float64Array, previous: number, n: number): number {
  const pos = i + 1;
  const k = Math.ceil(pos / CONTROL_FRAME) - 1; // frame index of this sample
  const start = k * CONTROL_FRAME;
  const end = Math.min(start + CONTROL_FRAME, n);
  const g0 = k === 0 ? previous : gains[k - 1];
  const g1 = gains[k];
  return g0 + ((g1 - g0) * (pos - start)) / (end - start);
}

function controlCoeffs(sampleRate: number, attackMs: number, releaseMs: number): [number, number] {
  const rate = sampleRate / CONTROL_FRAME;
  return [timeCoeff(attackMs, rate), timeCoeff(releaseMs, rate)];
}

/** Gain reduction in dB (positive) of a soft-knee compressor. */
export function compressorGainDb(levelDb: number, threshold: number, ratio: number, knee: number): number {
  const slope = Number.isFinite(ratio) ? 1 - 1 / ratio : 1;
  const over = levelDb - threshold;
  let gr = over > 0 ? over * slope : 0;
  if (knee > 0) {
    if (Math.abs(over) <= knee / 2) gr = (slope * (over + knee / 2) ** 2) / (2 * knee);
    if (over < -knee / 2) gr = 0;
  }
  return gr;
}

const sign = (v: number) => (v >= 0 ? "+" : "");

export class Gain extends Module {
  static typeName = "gain";
  static displayName = "Gain";
  static category = "Dynamics";
  static description = "Plain volume change. Put one at the start to set the input level.";
  static PARAMS = [fparam("gain_db", "Gain", 0, -40, 30, "dB", false, 1), bparam("invert", "Invert polarity", false)];

  private target = 1;
  private current: number | null = null;

  title(): string {
    const g = this.num("gain_db");
    return `Gain ${sign(g)}${g.toFixed(1)} dB`;
  }

  protected configure(p: Params): void {
    this.target = dbToLin(Number(p.gain_db)) * (p.invert ? -1 : 1);
  }

  protected reset(): void {
    this.current = null;
  }

  protected processBlock(block: Float32Array): void {
    if (this.current === null) this.current = this.target;
    const c = this.current, t = this.target, n = block.length;
    for (let i = 0; i < n; i++) block[i] *= c + ((t - c) * (i + 1)) / n;
    this.current = t;
  }
}

export class NoiseGate extends Module {
  static typeName = "noise_gate";
  static displayName = "Noise gate";
  static category = "Dynamics";
  static description = "Mutes (or lowers) the signal between phrases to remove background noise and hiss.";
  static PARAMS = [
    fparam("threshold_db", "Threshold", -50, -90, 0, "dBFS", false, 1),
    fparam("range_db", "Range", 40, 0, 90, "dB", false, 1, "How much the gate lowers the signal when closed."),
    fparam("attack_ms", "Attack", 2, 0.1, 50, "ms", true, 1),
    fparam("hold_ms", "Hold", 80, 0, 500, "ms", false, 0),
    fparam("release_ms", "Release", 120, 5, 1000, "ms", true, 0),
  ];

  private s = new Scratch();
  private openThr = 0; private closeThr = 0; private floor = 0;
  private att = 0; private rel = 0; private holdFrames = 0;
  private gain = 0; private isOpen = false; private hold = 0;
  lastGainDb = -120;

  protected configure(p: Params): void {
    this.openThr = Number(p.threshold_db);
    this.closeThr = this.openThr - 4; // hysteresis
    this.floor = dbToLin(-Number(p.range_db));
    [this.att, this.rel] = controlCoeffs(this.sampleRate, Number(p.attack_ms), Number(p.release_ms));
    this.holdFrames = Math.trunc(((Number(p.hold_ms) / 1000) * this.sampleRate) / CONTROL_FRAME);
  }

  protected reset(): void {
    this.gain = 0; this.isOpen = false; this.hold = 0; this.lastGainDb = -120;
  }

  protected processBlock(block: Float32Array): void {
    const n = block.length;
    const frames = this.s.frames(n);
    const { levels, gains } = this.s;
    frameLevels(block, "rms", levels);
    let g = this.gain, open = this.isOpen, hold = this.hold;
    for (let f = 0; f < frames; f++) {
      const level = 20 * Math.log10(levels[f] + EPS);
      if (level >= this.openThr) {
        open = true;
        hold = this.holdFrames;
      } else if (level < this.closeThr) {
        if (hold > 0) hold -= 1;
        else open = false;
      }
      const target = open ? 1 : this.floor;
      const c = target > g ? this.att : this.rel;
      g = c * g + (1 - c) * target;
      gains[f] = g;
    }
    const previous = this.gain;
    this.gain = g; this.isOpen = open; this.hold = hold;
    this.lastGainDb = linToDb(g);
    for (let i = 0; i < n; i++) block[i] *= gainAt(i, gains, previous, n);
  }

  readouts(): Record<string, string> {
    return { Gate: this.isOpen ? "open" : "closed", Gain: `${this.lastGainDb.toFixed(1)} dB` };
  }

  stats(): Record<string, number> {
    return { gainDb: this.lastGainDb, open: this.isOpen ? 1 : 0 };
  }
}

export class Compressor extends Module {
  static typeName = "compressor";
  static displayName = "Compressor";
  static category = "Dynamics";
  static description =
    "Evens out the voice level: loud parts are turned down, then make-up gain brings everything up.";
  static PARAMS = [
    fparam("threshold_db", "Threshold", -20, -60, 0, "dBFS", false, 1),
    fparam("ratio", "Ratio", 3, 1, 20, ":1", true, 1),
    fparam("knee_db", "Knee", 6, 0, 24, "dB", false, 1),
    fparam("attack_ms", "Attack", 5, 0.1, 100, "ms", true, 1),
    fparam("release_ms", "Release", 120, 10, 1000, "ms", true, 0),
    fparam("makeup_db", "Make-up gain", 4, 0, 30, "dB", false, 1),
  ];

  protected s = new Scratch();
  protected thr = 0; protected knee = 0; protected r = 1;
  protected att = 0; protected rel = 0; protected makeup = 1;
  protected gr = 0; protected prevGain = 1;
  lastGrDb = 0;

  title(): string {
    return `${this.displayName} ${this.num("ratio").toFixed(1)}:1 @ ${this.num("threshold_db").toFixed(0)} dB`;
  }

  protected configure(p: Params): void {
    this.thr = Number(p.threshold_db);
    this.knee = Number(p.knee_db);
    this.r = Number(p.ratio);
    [this.att, this.rel] = controlCoeffs(this.sampleRate, Number(p.attack_ms), Number(p.release_ms));
    this.makeup = dbToLin(Number(p.makeup_db));
  }

  protected reset(): void {
    this.gr = 0; this.prevGain = 1; this.lastGrDb = 0;
  }

  protected processBlock(block: Float32Array): void {
    const n = block.length;
    const frames = this.s.frames(n);
    const { levels, gains } = this.s;
    frameLevels(block, "peak", levels);
    let gr = this.gr;
    for (let f = 0; f < frames; f++) {
      const t = compressorGainDb(20 * Math.log10(levels[f] + EPS), this.thr, this.r, this.knee);
      const c = t > gr ? this.att : this.rel;
      gr = c * gr + (1 - c) * t;
      gains[f] = Math.pow(10, -gr / 20) * this.makeup;
    }
    this.gr = gr;
    this.lastGrDb = gr;
    const previous = this.prevGain;
    this.prevGain = gains[frames - 1];
    for (let i = 0; i < n; i++) block[i] *= gainAt(i, gains, previous, n);
  }

  readouts(): Record<string, string> {
    return { "Gain reduction": `${this.lastGrDb.toFixed(1)} dB` };
  }

  stats(): Record<string, number> {
    return { grDb: this.lastGrDb };
  }
}

export class Limiter extends Compressor {
  static typeName = "limiter";
  static displayName = "Limiter";
  static description = "Last safety stage: stops peaks from going over the ceiling (no clipping on the stream).";
  static PARAMS = [
    fparam("threshold_db", "Threshold", -6, -30, 0, "dBFS", false, 1),
    fparam("ceiling_db", "Ceiling", -1, -12, 0, "dBFS", false, 1),
    fparam("attack_ms", "Attack", 0.5, 0.1, 10, "ms", true, 1),
    fparam("release_ms", "Release", 80, 10, 1000, "ms", true, 0),
  ];

  private ceiling = 1;

  title(): string {
    return `Limiter @ ${this.num("ceiling_db").toFixed(1)} dB`;
  }

  protected configure(p: Params): void {
    super.configure({
      ...p,
      ratio: Infinity,
      knee_db: 0,
      makeup_db: Number(p.ceiling_db) - Number(p.threshold_db),
    });
    this.ceiling = dbToLin(Number(p.ceiling_db));
  }

  protected processBlock(block: Float32Array): void {
    // No look-ahead: a hard clip at the ceiling catches the fastest transients.
    super.processBlock(block);
    const c = this.ceiling;
    for (let i = 0; i < block.length; i++) {
      if (block[i] > c) block[i] = c;
      else if (block[i] < -c) block[i] = -c;
    }
  }
}

export class DeEsser extends Module {
  static typeName = "de_esser";
  static displayName = "De-esser";
  static category = "Dynamics";
  static description =
    "Turns down harsh 's' and 't' sounds only. Tick 'Listen to band' to hear what it detects, move the " +
    "frequency to the harshest spot, then lower the threshold.";
  static PARAMS = [
    fparam("freq", "Frequency", 6500, 2000, 12000, "Hz", true, 0),
    fparam("q", "Q", 2, 0.5, 8, "", false, 2),
    fparam("threshold_db", "Threshold", -30, -60, 0, "dBFS", false, 1),
    fparam("max_reduction_db", "Max reduction", 9, 0, 24, "dB", false, 1),
    fparam("attack_ms", "Attack", 1, 0.1, 20, "ms", true, 1),
    fparam("release_ms", "Release", 80, 10, 500, "ms", true, 0),
    bparam("listen", "Listen to band", false),
  ];

  private s = new Scratch();
  private bandFilter = new Biquad();
  private thr = 0; private max = 0; private att = 0; private rel = 0; private listen = false;
  private gr = 0; private prevGain = 1;

  protected configure(p: Params): void {
    this.bandFilter.set(biquadCoefficients("band-pass", this.sampleRate, Number(p.freq), Number(p.q)));
    this.thr = Number(p.threshold_db);
    this.max = Number(p.max_reduction_db);
    [this.att, this.rel] = controlCoeffs(this.sampleRate, Number(p.attack_ms), Number(p.release_ms));
    this.listen = Boolean(p.listen);
  }

  protected reset(): void {
    this.bandFilter.reset();
    this.gr = 0;
    this.prevGain = 1;
  }

  protected processBlock(block: Float32Array): void {
    const n = block.length;
    const frames = this.s.frames(n);
    const band = this.s.band.subarray(0, n);
    this.bandFilter.run(block, band);
    const { levels, gains } = this.s;
    frameLevels(band, "peak", levels);
    let gr = this.gr;
    for (let f = 0; f < frames; f++) {
      const t = Math.min(Math.max((20 * Math.log10(levels[f] + EPS) - this.thr) * 0.75, 0), this.max);
      const c = t > gr ? this.att : this.rel;
      gr = c * gr + (1 - c) * t;
      gains[f] = Math.pow(10, -gr / 20);
    }
    this.gr = gr;
    const previous = this.prevGain;
    this.prevGain = gains[frames - 1];
    if (this.listen) {
      block.set(band);
      return;
    }
    for (let i = 0; i < n; i++) block[i] = block[i] - (1 - gainAt(i, gains, previous, n)) * band[i];
  }

  readouts(): Record<string, string> {
    return { Reduction: `${this.gr.toFixed(1)} dB` };
  }

  stats(): Record<string, number> {
    return { grDb: this.gr };
  }
}

export class AutoGain extends Module {
  static typeName = "auto_gain";
  static displayName = "Auto gain (AGC)";
  static category = "Dynamics";
  static description =
    "Analysis-driven level rider: measures the voice level and slowly moves the gain toward the target. " +
    "Stops adjusting below the noise floor so silence is not boosted.";
  static PARAMS = [
    fparam("target_db", "Target level", -20, -40, -6, "dBFS RMS", false, 1),
    fparam("max_gain_db", "Max boost", 18, 0, 40, "dB", false, 1),
    fparam("max_cut_db", "Max cut", 12, 0, 40, "dB", false, 1),
    fparam("noise_floor_db", "Noise floor", -55, -90, -20, "dBFS", false, 1),
    fparam("speed_ms", "Speed", 1500, 100, 10000, "ms", true, 0),
  ];

  private s = new Scratch();
  private p: Params = {};
  private levelCoeff = 0; private gainCoeff = 0;
  private levelMs = 0; private gainDb = 0; private prevGain = 1;

  protected configure(p: Params): void {
    this.p = { ...p };
    const rate = this.sampleRate / CONTROL_FRAME;
    this.levelCoeff = timeCoeff(300, rate);
    this.gainCoeff = timeCoeff(Number(p.speed_ms), rate);
  }

  protected reset(): void {
    this.levelMs = 0; this.gainDb = 0; this.prevGain = 1;
  }

  protected processBlock(block: Float32Array): void {
    const n = block.length;
    const frames = this.s.frames(n);
    const { levels, gains } = this.s;
    frameLevels(block, "rms", levels);
    const target = Number(this.p.target_db), maxCut = Number(this.p.max_cut_db);
    const maxGain = Number(this.p.max_gain_db), floor = Number(this.p.noise_floor_db);
    let lvl = this.levelMs, g = this.gainDb;
    const lc = this.levelCoeff, gc = this.gainCoeff;
    for (let f = 0; f < frames; f++) {
      lvl = lc * lvl + (1 - lc) * levels[f] * levels[f];
      const levelDb = 10 * Math.log10(lvl + EPS);
      if (levelDb > floor) {
        const wanted = Math.min(Math.max(target - levelDb, -maxCut), maxGain);
        g = gc * g + (1 - gc) * wanted;
      }
      gains[f] = Math.pow(10, g / 20);
    }
    this.levelMs = lvl;
    this.gainDb = g;
    const previous = this.prevGain;
    this.prevGain = gains[frames - 1];
    for (let i = 0; i < n; i++) block[i] *= gainAt(i, gains, previous, n);
  }

  readouts(): Record<string, string> {
    return {
      "Input level": `${(10 * Math.log10(this.levelMs + EPS)).toFixed(1)} dBFS`,
      "Applied gain": `${sign(this.gainDb)}${this.gainDb.toFixed(1)} dB`,
    };
  }

  stats(): Record<string, number> {
    return { levelDb: 10 * Math.log10(this.levelMs + EPS), gainDb: this.gainDb };
  }
}
