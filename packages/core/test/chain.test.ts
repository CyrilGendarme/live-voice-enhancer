import { describe, expect, it } from "vitest";
import {
  BUILTIN_PRESETS, Chain, LiveProcessor, MODULE_TYPES, allModuleInfo, createModule, decodeWav, encodeWav,
  parsePreset, renderChannels, presetToJson, fromNormalized, toNormalized,
} from "../src";

describe("registry", () => {
  it("has the 14 Python modules with help texts", () => {
    expect(Object.keys(MODULE_TYPES).sort()).toEqual([
      "analyzer", "auto_gain", "compressor", "de_esser", "delay", "doubler", "eq_band", "gain", "limiter",
      "noise_gate", "pitch_shift", "reverb", "ring_mod", "saturation",
    ]);
    const info = allModuleInfo();
    const withHelp = info.flatMap((m) => m.params).filter((p) => p.help).length;
    expect(withHelp).toBeGreaterThan(40);
  });

  it("clamps params", () => {
    const m = createModule("gain", true, { gain_db: 999 });
    expect(m.params.gain_db).toBe(30);
    m.setParam("invert", 1 as never);
    expect(m.params.invert).toBe(true);
  });

  it("log slider mapping round-trips", () => {
    const spec = MODULE_TYPES.eq_band.PARAMS.find((p) => p.name === "freq")!;
    expect(fromNormalized(spec, toNormalized(spec, 1000))).toBeCloseTo(1000, 6);
  });
});

describe("chain", () => {
  it("round-trips presets in the Python format", () => {
    for (const p of Object.values(BUILTIN_PRESETS)) {
      const c = Chain.fromData(p as never);
      const again = parsePreset(presetToJson(c.toData()));
      expect(again.modules.map((m) => m.type)).toEqual((p as { modules: { type: string }[] }).modules.map((m) => m.type));
    }
  });

  it("skips unknown modules with a warning", () => {
    const c = new Chain();
    const w = c.loadData({ modules: [{ type: "nope" }, { type: "gain" }] });
    expect(w).toHaveLength(1);
    expect(c.modules).toHaveLength(1);
  });

  it("move / remove / latency", () => {
    const c = new Chain();
    const a = createModule("gain"), b = createModule("pitch_shift");
    c.append(a); c.append(b);
    c.move(b.uid, 0);
    expect(c.modules[0]).toBe(b);
    expect(c.latencySamples()).toBeCloseTo(0.02 * 48000 / 2 + 2);
    c.remove(b.uid);
    expect(c.latencySamples()).toBe(0);
  });
});

describe("live processor", () => {
  it("keeps module state on sync and meters the signal", () => {
    const lp = new LiveProcessor(48000);
    const items = [{ id: "a", type: "gain", enabled: true, params: { gain_db: -6, invert: false } }];
    lp.sync(items);
    const first = lp.chain.modules[0];
    lp.sync([...items, { id: "b", type: "analyzer", enabled: true, params: {} }]);
    expect(lp.chain.modules[0]).toBe(first);
    const inp = new Float32Array(128).fill(0.5), out = new Float32Array(128);
    for (let i = 0; i < 10; i++) lp.process([inp], [out], 128);
    expect(out[127]).toBeCloseTo(0.5 * 10 ** (-6 / 20), 4);
    const st = lp.status();
    expect(st.inputPeak).toBeGreaterThan(0.4);
    expect(st.modules.b.samples!.length).toBeGreaterThan(0);
  });
});

describe("offline + wav", () => {
  it("renders stereo with tail and round-trips WAV", async () => {
    const sr = 48000;
    const l = new Float32Array(sr).map((_, i) => 0.5 * Math.sin((2 * Math.PI * 220 * i) / sr));
    const r = await renderChannels({ modules: [{ type: "reverb", params: { mix: 0.5 } }] }, [l, l.slice()], sr, { tailS: 1 });
    expect(r.channels).toHaveLength(2);
    expect(r.durationS).toBeCloseTo(2, 3);
    const wav = decodeWav(encodeWav(r.channels, sr, 24));
    expect(wav.sampleRate).toBe(sr);
    expect(wav.channels[0][1000]).toBeCloseTo(r.channels[0][1000], 5);
  });

  it("compensates pitch shifter latency", async () => {
    const sr = 48000;
    const x = new Float32Array(sr);
    const res = await renderChannels({ modules: [{ type: "pitch_shift", params: { window_ms: 20 } }] }, [x], sr, { tailS: 0 });
    expect(res.channels[0].length).toBe(sr);
  });
});
