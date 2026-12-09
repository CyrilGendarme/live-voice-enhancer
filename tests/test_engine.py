import numpy as np
import pytest

from src.dsp import create_module
from src.engine.audio_engine import AudioEngine, StreamSettings
from src.engine.chain import Chain


def make_engine(input_channel):
    chain = Chain([create_module("gain", params={"gain_db": -6.0})])
    chain.prepare(48_000)
    engine = AudioEngine(chain)
    engine.settings = StreamSettings(input_channel=input_channel, block_size=128)
    engine._block_budget = 128 / 48_000
    engine._channel = input_channel
    return engine


def test_callback_picks_channel_and_fills_stereo_output():
    engine = make_engine(input_channel=2)
    indata = np.zeros((128, 2), dtype=np.float32)
    indata[:, 1] = 0.5
    outdata = np.zeros((128, 2), dtype=np.float32)
    engine._callback(indata, outdata, 128, None, None)
    assert np.allclose(outdata, 0.5 * 10 ** (-6 / 20), atol=1e-6)
    assert engine.input_peak == 0.5


def test_callback_monitor_off_outputs_silence():
    engine = make_engine(input_channel=0)
    engine.monitor = False
    indata = np.full((128, 2), 0.3, dtype=np.float32)
    outdata = np.ones((128, 2), dtype=np.float32)
    engine._callback(indata, outdata, 128, None, None)
    assert not outdata.any()
    assert engine.output_peak > 0


def test_latency_report_includes_pitch_shifter():
    chain = Chain([create_module("pitch_shift", params={"window_ms": 20.0})])
    chain.prepare(48_000)
    engine = AudioEngine(chain)
    engine.settings = StreamSettings(block_size=64)
    engine.latency_s = (0.004, 0.006)
    report = engine.latency()
    assert report.chain_ms == pytest.approx(10.0 + 2 / 48, abs=0.01)
    assert report.total_ms == pytest.approx(20.0 + 2 / 48, abs=0.01)
    chain.modules[0].enabled = False
    assert engine.latency().chain_ms == 0.0


def test_minimum_latency_mode_asks_for_one_block():
    assert StreamSettings(block_size=64, sample_rate=48_000).portaudio_latency() == pytest.approx(64 / 48_000)
    assert StreamSettings(latency="high").portaudio_latency() == "high"
