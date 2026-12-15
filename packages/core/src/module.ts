/**
 * Base class of every chain module (port of src/dsp/base.py).
 *
 * Threading: in the browser the chain lives inside the AudioWorklet, so `setParam`
 * and `process` run on the same thread; the dirty flag is kept so coefficients are
 * recomputed once at the start of the next block, as in the Python engine.
 * Audio format: mono Float32Array blocks processed in place.
 */
import { clampParam, type ParamSpec, type Params, type ParamValue } from "./params";

let nextUid = 1;

export interface ModuleData {
  type: string;
  enabled?: boolean;
  params?: Params;
}

export abstract class Module {
  static typeName = "module";
  static displayName = "Module";
  static category = "Other";
  static description = "";
  static PARAMS: ParamSpec[] = [];

  readonly uid: number;
  enabled = true;
  sampleRate = 48_000;
  params: Params;
  private specs: Map<string, ParamSpec>;
  private dirty = true;
  private needsReset = true;

  constructor(values: Params = {}) {
    this.uid = nextUid++;
    const ctor = this.constructor as typeof Module;
    this.specs = new Map(ctor.PARAMS.map((p) => [p.name, p]));
    this.params = Object.fromEntries(ctor.PARAMS.map((p) => [p.name, p.default]));
    for (const [k, v] of Object.entries(values)) {
      const spec = this.specs.get(k);
      if (spec) this.params[k] = clampParam(spec, v);
    }
  }

  get typeName(): string {
    return (this.constructor as typeof Module).typeName;
  }

  get displayName(): string {
    return (this.constructor as typeof Module).displayName;
  }

  spec(name: string): ParamSpec {
    const s = this.specs.get(name);
    if (!s) throw new Error(`${this.typeName} has no parameter ${name}`);
    return s;
  }

  setParam(name: string, value: ParamValue): void {
    this.params[name] = clampParam(this.spec(name), value);
    this.dirty = true;
  }

  num(name: string): number {
    return Number(this.params[name]);
  }

  prepare(sampleRate: number): void {
    this.sampleRate = Math.round(sampleRate);
    this.dirty = true;
    this.needsReset = true;
  }

  toData(): Required<ModuleData> {
    return { type: this.typeName, enabled: this.enabled, params: { ...this.params } };
  }

  title(): string {
    return this.displayName;
  }

  /** Recompute coefficients / state now if needed (also done by `process`). */
  applyPending(): void {
    if (!this.dirty) return;
    const reset = this.needsReset;
    this.dirty = false;
    this.needsReset = false;
    if (reset) this.reset();
    this.configure(this.params);
  }

  process(block: Float32Array): void {
    this.applyPending();
    if (block.length === 0) return;
    this.processBlock(block);
  }

  /** Recompute coefficients from params. */
  protected configure(_p: Params): void {}
  /** Clear internal state (filters, delay lines, envelopes). */
  protected reset(): void {}
  protected abstract processBlock(block: Float32Array): void;

  /** Delay this module adds to the signal path, in samples. */
  latencySamples(): number {
    return 0;
  }

  /** Live read-outs for the UI (name -> formatted value). */
  readouts(): Record<string, string> {
    return {};
  }

  /** Raw numbers behind the read-outs (meters, gain reduction...). */
  stats(): Record<string, number> {
    return {};
  }
}

export type ModuleClass = (new (values?: Params) => Module) & typeof Module;
