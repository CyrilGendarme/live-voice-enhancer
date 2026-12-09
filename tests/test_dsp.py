import numpy as np
import pytest

from src.dsp import MODULE_TYPES, create_module
from src.dsp.analysis import detect_pitch
from src.dsp.filters import biquad_coefficients
from scipy.signal import freqz

SR = 48_000


def run(module, x, block):
    module.prepare(SR)
    return np.concatenate([module.process(x[i:i + block]) for i in range(0, x.size, block)])


def sine(freq, seconds=1.0, amp=0.5):
    t = np.arange(int(SR * seconds)) / SR
    return amp * np.sin(2 * np.pi * freq * t)


@pytest.mark.parametrize("type_name", sorted(MODULE_TYPES))
def test_every_module_streams_and_is_block_size_independent(type_name):
    rng = np.random.default_rng(0)
    x = rng.standard_normal(SR // 2) * 0.2
    a = run(create_module(type_name), x, 256)
    b = run(create_module(type_name), x, 64)
    assert a.shape == x.shape
    assert np.all(np.isfinite(a))
    np.testing.assert_allclose(a, b, atol=1e-9)


@pytest.mark.parametrize("type_name", sorted(MODULE_TYPES))
def test_every_module_survives_odd_blocks_and_param_changes(type_name):
    module = create_module(type_name)
    module.prepare(SR)
    rng = np.random.default_rng(1)
    for size in (1, 7, 100, 333, 1024, 4096):
        for p in module.PARAMS:
            if p.kind == "float":
                module.set_param(p.name, rng.uniform(p.minimum, p.maximum))
            elif p.kind == "choice":
                module.set_param(p.name, rng.choice(p.choices))
        y = module.process(rng.standard_normal(size) * 0.3)
        assert y.shape == (size,)
        assert np.all(np.isfinite(y))


@pytest.mark.parametrize("kind,gain", [("peak", 6.0), ("low shelf", -6.0), ("high shelf", 6.0)])
def test_eq_gain_at_frequency(kind, gain):
    freq = 1000.0
    b, a = biquad_coefficients(kind, SR, freq, 0.707, gain)
    probe = {"peak": freq, "low shelf": 50.0, "high shelf": 15000.0}[kind]
    _, h = freqz(b, a, worN=[probe], fs=SR)
    assert 20 * np.log10(abs(h[0])) == pytest.approx(gain, abs=0.5)


def test_high_pass_removes_rumble():
    out = run(create_module("eq_band", params={"type": "high-pass", "freq": 100.0}), sine(30.0), 256)
    assert np.max(np.abs(out[SR // 2:])) < 0.1 * 0.5


def test_limiter_respects_ceiling():
    out = run(create_module("limiter", params={"ceiling_db": -3.0}), sine(200.0, amp=1.0) * 2.0, 256)
    assert np.max(np.abs(out)) <= 10 ** (-3 / 20) + 1e-9


def test_gate_closes_on_quiet_signal():
    out = run(create_module("noise_gate", params={"threshold_db": -40.0, "range_db": 40.0}),
              sine(200.0, amp=0.001), 256)
    assert np.max(np.abs(out[SR // 2:])) < 0.001 * 10 ** (-30 / 20)


def test_compressor_reduces_loud_signal():
    module = create_module("compressor", params={"threshold_db": -20.0, "ratio": 4.0, "makeup_db": 0.0, "knee_db": 0.0})
    out = run(module, sine(200.0, amp=1.0), 256)
    # Peak 0 dBFS, 20 dB over threshold at 4:1 -> about 15 dB reduction.
    assert 20 * np.log10(np.max(np.abs(out[SR // 2:]))) == pytest.approx(-15.0, abs=1.0)


def test_pitch_detection():
    freq, clarity = detect_pitch(sine(220.0, 0.05), SR)
    assert freq == pytest.approx(220.0, rel=0.01)
    assert clarity > 0.9


@pytest.mark.parametrize("semitones", [-12.0, -5.0, 7.0, 12.0])
def test_pitch_shifter_moves_pitch(semitones):
    out = run(create_module("pitch_shift", params={"semitones": semitones}), sine(200.0), 256)
    freq, _ = detect_pitch(out[SR // 2:SR // 2 + 2400], SR, fmin=50, fmax=1000, min_clarity=0.3)
    assert freq == pytest.approx(200.0 * 2 ** (semitones / 12), rel=0.03)


def test_delay_echo_arrives_on_time():
    x = np.zeros(SR)
    x[0] = 1.0
    out = run(create_module("delay", params={"time_ms": 100.0, "mix": 1.0, "feedback": 0.0, "tone_hz": 18000.0}), x, 256)
    assert int(np.argmax(np.abs(out))) == pytest.approx(SR // 10, abs=3)


def test_reverb_tail_decays():
    x = np.zeros(SR * 3)
    x[:256] = np.random.default_rng(2).standard_normal(256)
    out = run(create_module("reverb", params={"mix": 1.0}), x, 256)
    assert np.max(np.abs(out[SR // 4:SR // 2])) > 1e-4
    assert np.max(np.abs(out[-SR // 4:])) < np.max(np.abs(out[SR // 4:SR // 2]))
