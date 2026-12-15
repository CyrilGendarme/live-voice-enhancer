export * from "./params";
export * from "./util";
export * from "./module";
export * from "./registry";
export * from "./chain";
export * from "./offline";
export * from "./wav";
export * from "./fft";
export * from "./live";
export { Biquad, biquadCoefficients, FILTER_TYPES, EQBand } from "./modules/filters";
export { Gain, NoiseGate, Compressor, Limiter, DeEsser, AutoGain, CONTROL_FRAME } from "./modules/dynamics";
export { Saturation, RingModulator } from "./modules/character";
export { PitchShifter } from "./modules/pitch";
export { Delay, Reverb, Doubler } from "./modules/time";
export { Analyzer, analyzeSamples, detectPitch, noteName, formatAnalysis, BANDS, type Analysis } from "./modules/analysis";
import presets from "./presets.generated.json";
import type { PresetData } from "./chain";
/** The presets/*.json files of the Python app, by file stem. */
export const BUILTIN_PRESETS = presets as unknown as Record<string, PresetData>;
