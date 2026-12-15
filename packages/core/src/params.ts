/** Parameter descriptions: what a module exposes, so a UI can build its controls (port of src/dsp/params.py). */

export type ParamValue = number | boolean | string;
export type ParamKind = "float" | "bool" | "choice";

export interface ParamSpec {
  name: string;
  label: string;
  kind: ParamKind;
  default: ParamValue;
  min: number;
  max: number;
  unit: string;
  /** Logarithmic slider feel (frequencies, times). */
  log: boolean;
  decimals: number;
  choices: string[];
  help: string;
}

export type Params = Record<string, ParamValue>;

export function clampParam(spec: ParamSpec, value: unknown): ParamValue {
  if (spec.kind === "bool") return Boolean(value);
  if (spec.kind === "choice") {
    const v = String(value);
    return spec.choices.includes(v) ? v : spec.default;
  }
  const v = Number(value);
  if (!Number.isFinite(v)) return spec.default;
  return Math.min(Math.max(v, spec.min), spec.max);
}

export function fparam(name: string, label: string, def: number, min: number, max: number,
  unit = "", log = false, decimals = 2, help = ""): ParamSpec {
  return { name, label, kind: "float", default: def, min, max, unit, log, decimals, choices: [], help };
}

export function bparam(name: string, label: string, def: boolean, help = ""): ParamSpec {
  return { name, label, kind: "bool", default: def, min: 0, max: 1, unit: "", log: false, decimals: 0, choices: [], help };
}

export function cparam(name: string, label: string, def: string, choices: readonly string[], help = ""): ParamSpec {
  return { name, label, kind: "choice", default: def, min: 0, max: 0, unit: "", log: false, decimals: 0, choices: [...choices], help };
}

/** Slider position 0..1 <-> value, honouring `log`. */
export function toNormalized(spec: ParamSpec, value: number): number {
  if (spec.log && spec.min > 0) return Math.log(value / spec.min) / Math.log(spec.max / spec.min);
  return (value - spec.min) / (spec.max - spec.min);
}

export function fromNormalized(spec: ParamSpec, t: number): number {
  const u = Math.min(1, Math.max(0, t));
  if (spec.log && spec.min > 0) return spec.min * Math.pow(spec.max / spec.min, u);
  return spec.min + u * (spec.max - spec.min);
}

export function formatParam(spec: ParamSpec, value: ParamValue): string {
  if (spec.kind === "bool") return value ? "on" : "off";
  if (spec.kind === "choice") return String(value);
  const n = Number(value).toFixed(spec.decimals);
  return spec.unit ? `${n} ${spec.unit}` : n;
}
