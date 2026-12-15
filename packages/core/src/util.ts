export const dbToLin = (db: number): number => Math.pow(10, db / 20);

export function linToDb(value: number, floor = -120): number {
  if (value <= 0) return floor;
  return Math.max(floor, 20 * Math.log10(value));
}

/** One-pole smoothing coefficient for a time constant in ms at `rate` updates/s. */
export function timeCoeff(ms: number, rate: number): number {
  if (ms <= 0) return 0;
  return Math.exp(-1 / ((rate * ms) / 1000));
}

/** Python-style modulo (result has the sign of the divisor). */
export const mod = (a: number, n: number): number => ((a % n) + n) % n;
