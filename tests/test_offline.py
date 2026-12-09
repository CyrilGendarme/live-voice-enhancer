import threading

import numpy as np
import pytest

from src.dsp import create_module
from src.engine.chain import Chain
from src.engine.offline import RenderCancelled, RenderOptions, default_output_path, process_array, render_file

SR = 48_000


def chain_data(*modules):
    return Chain(list(modules)).to_dict()


def test_stereo_stays_stereo_and_channels_are_independent():
    audio = np.zeros((SR, 2))
    audio[:, 0] = 0.5
    out = process_array(chain_data(create_module("gain", params={"gain_db": -6.0})), audio, SR,
                        RenderOptions(tail_s=0.5))
    assert out.shape == (SR + SR // 2, 2)
    assert np.allclose(out[1000:SR, 0], 0.5 * 10 ** (-6 / 20))
    assert not out[:, 1].any()


def test_matches_live_processing():
    rng = np.random.default_rng(0)
    x = rng.standard_normal(SR) * 0.2
    modules = [create_module("compressor"), create_module("reverb")]
    live = Chain([create_module(m.type_name, params=m.params) for m in modules])
    live.prepare(SR)
    expected = np.concatenate([live.process(x[i:i + 1024]) for i in range(0, SR, 1024)])
    out = process_array(chain_data(*modules), x, SR, RenderOptions(tail_s=0.0, compensate_latency=False))
    np.testing.assert_allclose(out, expected, atol=1e-9)


def test_latency_compensation_lines_up_pitch_shifter():
    x = np.zeros(SR)
    x[SR // 2] = 1.0
    data = chain_data(create_module("pitch_shift", params={"semitones": 0.0, "window_ms": 20.0}))
    out = process_array(data, x, SR, RenderOptions(tail_s=0.0, compensate_latency=True))
    assert abs(int(np.argmax(np.abs(out))) - SR // 2) < 0.006 * SR  # within the window's wobble


def test_normalize_and_cancel():
    x = np.full(SR, 0.1)
    out = process_array(chain_data(), x, SR, RenderOptions(tail_s=0.0, normalize_dbfs=-1.0))
    assert np.max(np.abs(out)) == pytest.approx(10 ** (-1 / 20))
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(RenderCancelled):
        process_array(chain_data(), x, SR, cancel=cancel)


def test_render_file_round_trip(tmp_path):
    sf = pytest.importorskip("soundfile")
    src = tmp_path / "voice.flac"
    t = np.arange(SR // 2) / SR
    sf.write(str(src), np.stack([0.3 * np.sin(2 * np.pi * 220 * t)] * 2, axis=1), SR)
    out = default_output_path(src)
    assert out.name == "voice_processed.wav"
    progress = []
    result = render_file(chain_data(create_module("eq_band", params={"type": "high-pass", "freq": 80.0})),
                         src, out, RenderOptions(tail_s=0.25), progress=progress.append)
    data, rate = sf.read(str(out))
    assert rate == SR and data.shape == (SR // 2 + SR // 4, 2)
    assert result.channels == 2 and not result.clipped
    assert progress[-1] == 1.0
    with pytest.raises(ValueError):
        render_file(chain_data(), src, src)
