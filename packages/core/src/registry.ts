/** All module types, by registry key (port of src/dsp/registry.py). */
import type { Module, ModuleClass } from "./module";
import type { Params, ParamSpec } from "./params";
import { Analyzer } from "./modules/analysis";
import { RingModulator, Saturation } from "./modules/character";
import { AutoGain, Compressor, DeEsser, Gain, Limiter, NoiseGate } from "./modules/dynamics";
import { EQBand } from "./modules/filters";
import { PitchShifter } from "./modules/pitch";
import { Delay, Doubler, Reverb } from "./modules/time";
import catalog from "./catalog.generated.json";

const CLASSES = [
  Gain, NoiseGate, EQBand, DeEsser, Compressor, AutoGain, Limiter,
  Saturation, PitchShifter, Doubler, Delay, Reverb, RingModulator, Analyzer,
] as unknown as ModuleClass[];

export const MODULE_TYPES: Record<string, ModuleClass> = Object.fromEntries(CLASSES.map((c) => [c.typeName, c]));

// Hover help texts come from the Python reference (src/dsp/help_texts.py) via the generated catalog.
const HELP = new Map<string, string>();
for (const m of catalog.modules) for (const p of m.params) if (p.help) HELP.set(`${m.type}.${p.name}`, p.help);
export const READOUT_HELP: Record<string, string> = catalog.readoutHelp;

export function paramHelp(typeName: string, spec: ParamSpec): string {
  return spec.help || HELP.get(`${typeName}.${spec.name}`) || "";
}

export const CATEGORIES = ["Filter", "Dynamics", "Pitch", "Time", "Character", "Analysis"];

export interface ModuleInfo {
  type: string;
  displayName: string;
  category: string;
  description: string;
  params: ParamSpec[];
}

export function moduleInfo(typeName: string): ModuleInfo {
  const c = MODULE_TYPES[typeName];
  if (!c) throw new Error(`Unknown module type ${typeName}`);
  return {
    type: c.typeName,
    displayName: c.displayName,
    category: c.category,
    description: c.description,
    params: c.PARAMS.map((p) => ({ ...p, help: paramHelp(c.typeName, p) })),
  };
}

export const allModuleInfo = (): ModuleInfo[] => CLASSES.map((c) => moduleInfo(c.typeName));

export function createModule(typeName: string, enabled = true, params: Params = {}): Module {
  const cls = MODULE_TYPES[typeName];
  if (!cls) throw new Error(`Unknown module type ${typeName}`);
  const m = new cls(params);
  m.enabled = enabled;
  return m;
}
