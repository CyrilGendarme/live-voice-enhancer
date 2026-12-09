import numpy as np

from src.dsp import create_module
from src.engine.audio_engine import AudioEngine, StreamSettings
from src.engine.chain import Chain


def make_engine(input_channel):
    chain = Chain([create_module("gain", params={"gain_db": -6.0})])
    chain.prepare(48_000)
    engine = AudioEngine(chain)
    engine.settings = StreamSettings(input_channel=input_channel, block_size=128)
    engine._block_budget = 128 / 48_000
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
