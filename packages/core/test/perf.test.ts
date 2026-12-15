/** Budget check: a heavy 12-module chain must use a small share of the real-time budget. */
import { expect, it } from "vitest";
import { BUILTIN_PRESETS, Chain } from "../src";

it("heavy 12-module chain uses < 10 % of the 128-sample budget", () => {
  const sr = 48000;
  const data = structuredClone((BUILTIN_PRESETS as Record<string, { modules: unknown[] }>).radio_voice);
  data.modules.push({ type: "pitch_shift" }, { type: "doubler" }, { type: "reverb" }, { type: "delay" });
  const chain = Chain.fromData(data as never, sr);
  const seconds = 10;
  const signal = new Float32Array(seconds * sr).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 180 * i) / sr) * (i % 24000 < 16000 ? 1 : 0.01));
  const block = new Float32Array(128);
  const blocks = signal.length / 128;
  for (let b = 0; b < 2000; b++) { block.set(signal.subarray((b % blocks) * 128, (b % blocks) * 128 + 128)); chain.process(block); }
  const t0 = performance.now();
  for (let b = 0; b < blocks; b++) {
    block.set(signal.subarray(b * 128, b * 128 + 128));
    chain.process(block);
  }
  const ms = performance.now() - t0;
  const usPerBlock = (ms / blocks) * 1000;
  const budget = (128 / sr) * 1e6;
  console.log(`12-module chain: ${usPerBlock.toFixed(1)} us per 128-sample block = ${((usPerBlock / budget) * 100).toFixed(1)} % of the ${budget.toFixed(0)} us budget (${((seconds * 1000) / ms).toFixed(0)}x real time)`);
  expect(usPerBlock / budget).toBeLessThan(0.1);
});
