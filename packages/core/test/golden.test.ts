/**
 * The TS port must sound like the Python reference: every case of
 * scripts/gen_fixtures.py is rendered with the same signal and block size
 * and compared sample by sample.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Chain, detectPitch } from "../src";

const DIR = join(__dirname, "fixtures");
const meta = JSON.parse(readFileSync(join(DIR, "cases.json"), "utf8"));
const f32 = (name: string) => {
  const b = readFileSync(join(DIR, `${name}.f32`));
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice();
};
const input = f32("input");

function render(modules: unknown[]): Float32Array {
  const chain = Chain.fromData({ modules } as never, meta.sampleRate);
  const out = input.slice();
  for (let s = 0; s < out.length; s += meta.block) chain.process(out.subarray(s, s + meta.block));
  return out;
}

describe("matches the Python DSP", () => {
  for (const [name, modules] of Object.entries(meta.cases)) {
    it(name, () => {
      const got = render(modules as unknown[]);
      const want = f32(name);
      expect(got.length).toBe(want.length);
      let maxErr = 0, peak = 1e-9, at = 0;
      for (let i = 0; i < want.length; i++) {
        const e = Math.abs(got[i] - want[i]);
        if (e > maxErr) { maxErr = e; at = i; }
        peak = Math.max(peak, Math.abs(want[i]));
      }
      // float32 between modules vs float64 in numpy: allow ~ -80 dB relative error
      expect(maxErr / peak, `max error ${maxErr} at sample ${at}`).toBeLessThan(1e-4);
    });
  }

  it("pitch detection", () => {
    const { start, length, hz } = meta.pitch;
    const r = detectPitch(input.subarray(start, start + length), meta.sampleRate);
    expect(r.hz).not.toBeNull();
    expect(Math.abs(r.hz! - hz)).toBeLessThan(0.5);
  });
});
