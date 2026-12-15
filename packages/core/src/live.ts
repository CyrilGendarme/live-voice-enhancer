/**
 * Real-time side shared by the AudioWorklet (web / Electron) and the mobile worklet:
 * keeps the chain in sync with the UI, measures meters and CPU load, and builds the
 * status snapshots the UI polls. Pure TS, no platform API.
 */
import { Chain } from "./chain";
import type { Module, ModuleData } from "./module";
import { Analyzer } from "./modules/analysis";
import type { ParamValue } from "./params";
import { createModule } from "./registry";

/** A module as the UI knows it: `id` is chosen by the UI and stable across edits. */
export interface ChainItem extends ModuleData {
  id: string;
  type: string;
  enabled: boolean;
  params: Record<string, ParamValue>;
}

export type EngineCommand =
  | { op: "sync"; items: ChainItem[] }
  | { op: "param"; id: string; name: string; value: ParamValue }
  | { op: "enable"; id: string; enabled: boolean }
  | { op: "bypass"; value: boolean }
  | { op: "monitor"; value: boolean }
  | { op: "outputGain"; value: number }
  | { op: "inputChannel"; value: number }
  | { op: "resetPeaks" };

export interface ModuleStatus {
  stats: Record<string, number>;
  readouts: Record<string, string>;
  /** Analyzer only: latest analysis window, analysed on the UI side. */
  samples?: Float32Array;
  peak?: number;
  rms?: number;
}

export interface EngineStatus {
  inputPeak: number;
  outputPeak: number;
  /** Smoothed share of the block budget spent processing (1 = 100 %). */
  cpuLoad: number;
  cpuPeak: number;
  /** Blocks whose processing took longer than the block duration. */
  overruns: number;
  blocks: number;
  chainLatencyMs: number;
  sampleRate: number;
  modules: Record<string, ModuleStatus>;
  error: string | null;
}

export class LiveProcessor {
  readonly chain = new Chain();
  private byId = new Map<string, Module>();
  private ids = new Map<number, string>();
  monitor = true;
  /** 1-based input channel, 0 = mix all to mono. */
  inputChannel = 0;
  inputPeak = 0;
  outputPeak = 0;
  cpuLoad = 0;
  cpuPeak = 0;
  overruns = 0;
  blocks = 0;
  private mono = new Float32Array(128);

  constructor(sampleRate: number, private now: () => number = () => Date.now()) {
    this.chain.prepare(sampleRate);
  }

  handle(cmd: EngineCommand): void {
    switch (cmd.op) {
      case "sync": this.sync(cmd.items); break;
      case "param": this.byId.get(cmd.id)?.setParam(cmd.name, cmd.value); break;
      case "enable": { const m = this.byId.get(cmd.id); if (m) m.enabled = cmd.enabled; break; }
      case "bypass": this.chain.bypass = cmd.value; break;
      case "monitor": this.monitor = cmd.value; break;
      case "outputGain": this.chain.outputGain = cmd.value; break;
      case "inputChannel": this.inputChannel = cmd.value; break;
      case "resetPeaks": this.cpuPeak = 0; this.overruns = 0; break;
    }
  }

  /** Make the chain match `items`, keeping the state of modules that are still there. */
  sync(items: ChainItem[]): void {
    const next: Module[] = [];
    const byId = new Map<string, Module>();
    const ids = new Map<number, string>();
    for (const it of items) {
      let m = this.byId.get(it.id);
      if (!m || m.typeName !== it.type) {
        try {
          m = createModule(it.type, it.enabled, it.params);
        } catch {
          continue;
        }
        m.prepare(this.chain.sampleRate);
        m.applyPending(); // allocate buffers now, not in the next audio block
      } else {
        for (const [k, v] of Object.entries(it.params)) if (m.params[k] !== v) m.setParam(k, v);
      }
      m.enabled = it.enabled;
      next.push(m);
      byId.set(it.id, m);
      ids.set(m.uid, it.id);
    }
    this.chain.modules = next;
    this.byId = byId;
    this.ids = ids;
  }

  /**
   * Process one block. `inputs` are the input channels, `outputs` the output
   * channels (all receive the mono result). Returns nothing; meters are updated.
   */
  process(inputs: Float32Array[], outputs: Float32Array[], frames: number): void {
    const t0 = this.now();
    if (this.mono.length < frames) this.mono = new Float32Array(frames);
    const mono = this.mono.subarray(0, frames);
    const ch = this.inputChannel;
    if (inputs.length === 0) mono.fill(0);
    else if (ch > 0 && ch <= inputs.length) mono.set(inputs[ch - 1].subarray(0, frames));
    else {
      mono.set(inputs[0].subarray(0, frames));
      for (let c = 1; c < inputs.length; c++) {
        const src = inputs[c];
        for (let i = 0; i < frames; i++) mono[i] += src[i];
      }
      if (inputs.length > 1) for (let i = 0; i < frames; i++) mono[i] /= inputs.length;
    }
    let pin = 0;
    for (let i = 0; i < frames; i++) pin = Math.max(pin, Math.abs(mono[i]));
    this.inputPeak = pin > this.inputPeak * 0.9 ? pin : this.inputPeak * 0.9;

    this.chain.process(mono);

    let pout = 0;
    for (let i = 0; i < frames; i++) {
      let v = mono[i];
      if (v > 1) v = 1;
      else if (v < -1) v = -1;
      mono[i] = v;
      pout = Math.max(pout, Math.abs(v));
    }
    this.outputPeak = pout > this.outputPeak * 0.9 ? pout : this.outputPeak * 0.9;
    for (const out of outputs) {
      if (this.monitor) out.set(mono);
      else out.fill(0);
    }
    this.blocks++;
    const elapsed = (this.now() - t0) / 1000;
    const load = elapsed / (frames / this.chain.sampleRate);
    this.cpuLoad = 0.95 * this.cpuLoad + 0.05 * load;
    if (load > this.cpuPeak) this.cpuPeak = load;
    if (load > 1) this.overruns++;
  }

  status(): EngineStatus {
    const modules: Record<string, ModuleStatus> = {};
    for (const m of this.chain.modules) {
      const id = this.ids.get(m.uid);
      if (!id) continue;
      if (m instanceof Analyzer) {
        modules[id] = { stats: m.stats(), readouts: {}, samples: m.latest(), peak: m.peak, rms: m.rms };
      } else {
        modules[id] = { stats: m.stats(), readouts: m.readouts() };
      }
    }
    const err = this.chain.lastError;
    this.chain.lastError = null;
    return {
      inputPeak: this.inputPeak,
      outputPeak: this.outputPeak,
      cpuLoad: this.cpuLoad,
      cpuPeak: this.cpuPeak,
      overruns: this.overruns,
      blocks: this.blocks,
      chainLatencyMs: (this.chain.latencySamples() / this.chain.sampleRate) * 1000,
      sampleRate: this.chain.sampleRate,
      modules,
      error: err ? err[1] : null,
    };
  }
}
