"""Golden outputs of the Python DSP, used by the TS port tests (packages/core/test).

Run from the repo root:  python packages/core/scripts/gen_fixtures.py
Writes test/fixtures/input.f32, one <case>.f32 per case and cases.json.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))

from src.dsp import create_module  # noqa: E402
from src.dsp.analysis import detect_pitch  # noqa: E402
from src.engine.chain import Chain  # noqa: E402
from src.dsp.registry import MODULE_TYPES  # noqa: E402
from src.dsp.help_texts import HELP, READOUT_HELP  # noqa: E402

OUT = Path(__file__).resolve().parents[1] / "test" / "fixtures"
SR = 48_000
BLOCK = 128


def test_signal() -> np.ndarray:
    n = int(0.6 * SR)
    t = np.arange(n) / SR
    rng = np.random.default_rng(1234)
    voice = sum((0.5 / k) * np.sin(2 * np.pi * 150 * k * t) for k in range(1, 8))
    env = np.clip(np.sin(2 * np.pi * 2.0 * t), 0, None) ** 0.5  # bursts, silent gaps
    hiss = rng.standard_normal(n) * 0.002
    sib = np.zeros(n)
    s0, s1 = int(0.30 * SR), int(0.36 * SR)
    sib[s0:s1] = rng.standard_normal(s1 - s0) * 0.25
    x = voice * env * 0.6 + hiss + sib
    return x.astype(np.float32).astype(np.float64)


CASES: dict[str, list[dict]] = {}
for type_name in MODULE_TYPES:
    CASES[f"{type_name}_default"] = [{"type": type_name, "params": {}}]
for kind in ("peak", "low shelf", "high shelf", "high-pass", "low-pass", "band-pass", "notch"):
    CASES[f"eq_{kind.replace(' ', '_')}"] = [{"type": "eq_band", "params": {"type": kind, "freq": 900.0, "gain_db": 6.0, "q": 1.5}}]
CASES["gain_invert"] = [{"type": "gain", "params": {"gain_db": 6.0, "invert": True}}]
CASES["gate_hard"] = [{"type": "noise_gate", "params": {"threshold_db": -20.0, "range_db": 90.0, "hold_ms": 10.0}}]
CASES["compressor_hard"] = [{"type": "compressor", "params": {"threshold_db": -30.0, "ratio": 10.0, "knee_db": 0.0, "attack_ms": 1.0}}]
CASES["deesser_listen"] = [{"type": "de_esser", "params": {"listen": True}}]
CASES["deesser_active"] = [{"type": "de_esser", "params": {"threshold_db": -45.0}}]
CASES["pitch_up"] = [{"type": "pitch_shift", "params": {"semitones": 5.0, "cents": 20.0, "window_ms": 30.0}}]
CASES["pitch_mix"] = [{"type": "pitch_shift", "params": {"semitones": -7.0, "mix": 0.5}}]
CASES["delay_short"] = [{"type": "delay", "params": {"time_ms": 50.0, "feedback": 0.7, "mix": 0.5}}]
CASES["reverb_big"] = [{"type": "reverb", "params": {"room": 0.9, "pre_delay_ms": 0.0, "mix": 0.6}}]
CASES["ring_fast"] = [{"type": "ring_mod", "params": {"freq": 440.0, "mix": 0.7}}]
for preset in sorted((ROOT / "presets").glob("*.json")):
    CASES[f"preset_{preset.stem}"] = json.loads(preset.read_text())["modules"]


def run(modules: list[dict], x: np.ndarray) -> np.ndarray:
    chain = Chain()
    chain.sample_rate = SR
    chain.load_dict({"modules": modules})
    out = np.empty_like(x)
    for s in range(0, x.size, BLOCK):
        out[s:s + BLOCK] = chain.process(x[s:s + BLOCK].copy())
    return out


def catalog() -> list[dict]:
    items = []
    for cls in MODULE_TYPES.values():
        items.append({
            "type": cls.type_name, "displayName": cls.display_name, "category": cls.category,
            "description": cls.description,
            "params": [{
                "name": p.name, "label": p.label, "kind": p.kind, "default": p.default,
                "min": p.minimum, "max": p.maximum, "unit": p.unit, "log": p.log,
                "decimals": p.decimals, "choices": list(p.choices),
                "help": p.help or HELP.get((cls.type_name, p.name), ""),
            } for p in cls.PARAMS],
        })
    return items


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    x = test_signal()
    x.astype("<f4").tofile(OUT / "input.f32")
    meta = {"sampleRate": SR, "block": BLOCK, "cases": {}}
    for name, mods in CASES.items():
        y = run(mods, x)
        y.astype("<f4").tofile(OUT / f"{name}.f32")
        meta["cases"][name] = mods
    # pitch detection reference
    seg = x[int(0.1 * SR):int(0.1 * SR) + 2208]
    f, c = detect_pitch(seg, SR)
    meta["pitch"] = {"start": int(0.1 * SR), "length": 2208, "hz": f, "clarity": c}
    (OUT / "cases.json").write_text(json.dumps(meta, indent=1))
    cat = Path(__file__).resolve().parents[1] / "src" / "catalog.generated.json"
    cat.write_text(json.dumps({"modules": catalog(), "readoutHelp": READOUT_HELP}, indent=1))
    print(f"{len(CASES)} cases written to {OUT}")


if __name__ == "__main__":
    main()
