/**
 * The effect chain: an ordered list of modules applied one after the other
 * (port of src/engine/chain.py). Presets use the same JSON format as presets/*.json.
 */
import type { Module, ModuleData } from "./module";
import type { ParamValue } from "./params";
import { createModule } from "./registry";

export const PRESET_VERSION = 1;

export interface PresetData {
  version?: number;
  name?: string;
  modules: ModuleData[];
}

export class Chain {
  modules: Module[] = [];
  sampleRate = 48_000;
  bypass = false;
  outputGain = 1;
  /** Last error raised by a module: [uid, message]. */
  lastError: [number, string] | null = null;
  private backup = new Float32Array(256);

  constructor(modules: Module[] = []) {
    this.modules = [...modules];
  }

  prepare(sampleRate: number): void {
    this.sampleRate = Math.round(sampleRate);
    for (const m of this.modules) m.prepare(this.sampleRate);
  }

  find(uid: number): Module | undefined {
    return this.modules.find((m) => m.uid === uid);
  }

  insert(index: number, module: Module): void {
    module.prepare(this.sampleRate);
    const mods = [...this.modules];
    mods.splice(Math.max(0, Math.min(index, mods.length)), 0, module);
    this.modules = mods;
  }

  append(module: Module): void {
    this.insert(this.modules.length, module);
  }

  remove(uid: number): void {
    this.modules = this.modules.filter((m) => m.uid !== uid);
  }

  move(uid: number, newIndex: number): void {
    const m = this.find(uid);
    if (!m) return;
    const mods = this.modules.filter((x) => x !== m);
    mods.splice(Math.max(0, Math.min(newIndex, mods.length)), 0, m);
    this.modules = mods;
  }

  setParam(uid: number, name: string, value: ParamValue): void {
    this.find(uid)?.setParam(name, value);
  }

  setEnabled(uid: number, enabled: boolean): void {
    const m = this.find(uid);
    if (m) m.enabled = enabled;
  }

  clear(): void {
    this.modules = [];
  }

  /** Delay added by the enabled modules (pitch shifter...), in samples. */
  latencySamples(): number {
    if (this.bypass) return 0;
    return this.modules.reduce((s, m) => s + (m.enabled ? m.latencySamples() : 0), 0);
  }

  /** Process a mono block in place. A failing module is disabled, never kills the stream. */
  process(block: Float32Array): void {
    const mods = this.modules;
    if (!this.bypass) {
      if (this.backup.length < block.length) this.backup = new Float32Array(block.length * 2);
      const backup = this.backup.subarray(0, block.length);
      for (const m of mods) {
        if (!m.enabled) continue;
        backup.set(block);
        try {
          m.process(block);
        } catch (e) {
          m.enabled = false;
          this.lastError = [m.uid, `${m.displayName}: ${String(e)}`];
          block.set(backup);
          continue;
        }
        let finite = true;
        for (let i = 0; i < block.length; i++) {
          if (!Number.isFinite(block[i])) { finite = false; break; }
        }
        if (!finite) {
          m.prepare(this.sampleRate); // reset its state
          this.lastError = [m.uid, `${m.displayName}: produced NaN/inf, state reset`];
          block.set(backup);
        }
      }
    }
    if (this.outputGain !== 1) for (let i = 0; i < block.length; i++) block[i] *= this.outputGain;
  }

  toData(name?: string): PresetData {
    const data: PresetData = { version: PRESET_VERSION, modules: this.modules.map((m) => m.toData()) };
    if (name) data.name = name;
    return data;
  }

  /** Replace the chain with the preset content. Returns warnings (unknown modules...). */
  loadData(data: PresetData): string[] {
    const warnings: string[] = [];
    const mods: Module[] = [];
    for (const entry of data?.modules ?? []) {
      try {
        const m = createModule(entry.type, entry.enabled ?? true, entry.params ?? {});
        m.prepare(this.sampleRate);
        mods.push(m);
      } catch (e) {
        warnings.push(`Skipped a module: ${(e as Error).message}`);
      }
    }
    this.modules = mods;
    return warnings;
  }

  static fromData(data: PresetData, sampleRate = 48_000): Chain {
    const c = new Chain();
    c.sampleRate = sampleRate;
    c.loadData(data);
    return c;
  }
}

/** Parse and validate preset JSON text (throws on malformed input). */
export function parsePreset(text: string): PresetData {
  const data = JSON.parse(text);
  if (!data || !Array.isArray(data.modules)) throw new Error("Not a Live Voice Enhancer preset (no modules list)");
  return data as PresetData;
}

export const presetToJson = (data: PresetData): string => JSON.stringify(data, null, 2);
