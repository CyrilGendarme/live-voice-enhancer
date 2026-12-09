"""Full-duplex audio stream: microphone -> chain -> output device.

The PortAudio callback runs on a real-time thread: it only picks the mic
channel, runs the chain and writes the result. Meters are plain floats the
GUI polls.

Latency, from mic to output:
  driver input buffer + driver output buffer (both reported by PortAudio,
  they include the block size) + whatever the modules add (pitch shifter).
Python-specific traps handled here:
  - GIL switch interval: by default another Python thread (the GUI) can keep
    the GIL for 5 ms, longer than a 64-sample block. Lowered at start.
  - Garbage collector pauses: objects created at start-up are frozen out of
    the collector and the collection thresholds raised while streaming.
  - PipeWire / PulseAudio add their own buffer (often 1024 samples = 21 ms)
    on top of PortAudio's unless told otherwise: PIPEWIRE_LATENCY and
    PULSE_LATENCY_MSEC are set from the block size before opening the stream.
"""

from __future__ import annotations

import gc
import logging
import os
import sys
import time
from dataclasses import dataclass

import numpy as np

from .chain import Chain

logger = logging.getLogger(__name__)

#: GIL hand-over interval while streaming (Python default: 5 ms).
SWITCH_INTERVAL_S = 0.0005
#: Environment variables the user set themselves win over ours.
_USER_ENV = {k: os.environ[k] for k in ("PIPEWIRE_LATENCY", "PULSE_LATENCY_MSEC") if k in os.environ}

LATENCY_MODES = ("minimum", "low", "high")


@dataclass
class StreamSettings:
    input_device: int | None = None
    output_device: int | None = None
    sample_rate: int = 48_000
    block_size: int = 128
    #: 1-based input channel to use, or 0 to mix all channels to mono.
    input_channel: int = 1
    output_channels: int = 2
    #: "minimum": ask the driver for one block of buffering (lowest latency,
    #: dropouts on a slow driver); "low" / "high": PortAudio's device defaults.
    latency: str = "minimum"

    def portaudio_latency(self) -> str | float:
        if self.latency == "minimum":
            return self.block_size / self.sample_rate
        return self.latency


@dataclass(frozen=True)
class LatencyReport:
    input_ms: float
    output_ms: float
    chain_ms: float
    block_ms: float

    @property
    def total_ms(self) -> float:
        return self.input_ms + self.output_ms + self.chain_ms


def configure_sound_server_env(block_size: int, sample_rate: int) -> None:
    """Ask PipeWire / PulseAudio for a buffer matching our block (Linux; harmless elsewhere)."""
    if "PIPEWIRE_LATENCY" not in _USER_ENV:
        os.environ["PIPEWIRE_LATENCY"] = f"{block_size}/{sample_rate}"
    if "PULSE_LATENCY_MSEC" not in _USER_ENV:
        os.environ["PULSE_LATENCY_MSEC"] = str(max(1, int(round(block_size / sample_rate * 1000))))


class AudioEngine:
    def __init__(self, chain: Chain) -> None:
        self.chain = chain
        self.settings = StreamSettings()
        self._stream = None
        self.monitor = True  # False: process but output silence (analysis only)
        self.input_peak = 0.0
        self.output_peak = 0.0
        self.cpu_load = 0.0       # smoothed share of the block time spent in the callback
        self.cpu_peak = 0.0       # worst callback since start, share of the block time
        self.xruns = 0
        self.latency_s: tuple[float, float] = (0.0, 0.0)
        self._block_budget = self.settings.block_size / self.settings.sample_rate
        self._saved_switch = sys.getswitchinterval()
        self._saved_gc = gc.get_threshold()

    @property
    def running(self) -> bool:
        return self._stream is not None and self._stream.active

    def latency(self) -> LatencyReport:
        s = self.settings
        return LatencyReport(
            input_ms=self.latency_s[0] * 1000.0,
            output_ms=self.latency_s[1] * 1000.0,
            chain_ms=self.chain.latency_samples() / s.sample_rate * 1000.0,
            block_ms=s.block_size / s.sample_rate * 1000.0,
        )

    def start(self, settings: StreamSettings) -> None:
        configure_sound_server_env(settings.block_size, settings.sample_rate)
        import sounddevice as sd

        self.stop()
        self.settings = settings
        in_info = sd.query_devices(settings.input_device, "input")
        out_info = sd.query_devices(settings.output_device, "output")
        max_in = int(in_info["max_input_channels"])
        in_channels = max_in if settings.input_channel == 0 else settings.input_channel
        if in_channels > max_in:
            raise ValueError(f"Input channel {settings.input_channel} not available (device has {max_in})")
        out_channels = max(1, min(settings.output_channels, int(out_info["max_output_channels"])))

        self.chain.prepare(settings.sample_rate)
        # Run one silent block through the chain so every module builds its
        # state (buffers, coefficients) now, not in the first live callback.
        self.chain.process(np.zeros(settings.block_size))
        self.input_peak = self.output_peak = 0.0
        self.cpu_load = self.cpu_peak = 0.0
        self.xruns = 0
        self._block_budget = settings.block_size / settings.sample_rate
        self._channel = settings.input_channel

        self._stream = sd.Stream(
            device=(settings.input_device, settings.output_device),
            samplerate=settings.sample_rate,
            blocksize=settings.block_size,
            channels=(in_channels, out_channels),
            dtype="float32",
            latency=settings.portaudio_latency(),
            callback=self._callback,
            clip_off=True,    # we clip ourselves
            dither_off=True,  # float32 out: nothing to dither
        )
        self._enter_realtime_mode()
        try:
            self._stream.start()
        except Exception:
            self._leave_realtime_mode()
            self._stream.close()
            self._stream = None
            raise
        self.latency_s = tuple(self._stream.latency)  # type: ignore[assignment]
        report = self.latency()
        logger.info(
            "Stream started: %s Hz, block %s (%.1f ms), latency %.1f ms "
            "(driver in %.1f + out %.1f + chain %.1f)",
            settings.sample_rate, settings.block_size, report.block_ms, report.total_ms,
            report.input_ms, report.output_ms, report.chain_ms)

    def stop(self) -> None:
        if self._stream is not None:
            try:
                self._stream.stop()
                self._stream.close()
            finally:
                self._stream = None
                self._leave_realtime_mode()
                logger.info("Stream stopped")

    def _enter_realtime_mode(self) -> None:
        self._saved_switch = sys.getswitchinterval()
        self._saved_gc = gc.get_threshold()
        sys.setswitchinterval(SWITCH_INTERVAL_S)
        gc.collect()
        gc.freeze()  # everything alive now is never scanned again
        gc.set_threshold(50_000, 50, 1_000)

    def _leave_realtime_mode(self) -> None:
        sys.setswitchinterval(self._saved_switch)
        gc.set_threshold(*self._saved_gc)
        gc.unfreeze()

    def _callback(self, indata, outdata, frames, time_info, status) -> None:  # noqa: ANN001
        started = time.perf_counter()
        if status:
            self.xruns += 1
        if self._channel == 0:
            mono = indata.mean(axis=1, dtype=np.float64)
        else:
            mono = indata[:, self._channel - 1].astype(np.float64)
        peak_in = float(np.abs(mono).max())
        self.input_peak = peak_in if peak_in > self.input_peak * 0.9 else self.input_peak * 0.9
        try:
            out = self.chain.process(mono)
        except Exception:  # the chain already guards modules; this is a last resort
            logger.exception("Chain failed")
            out = np.zeros(frames)
        peak_out = float(np.abs(out).max())
        self.output_peak = peak_out if peak_out > self.output_peak * 0.9 else self.output_peak * 0.9
        if self.monitor:
            np.clip(out, -1.0, 1.0, out=out)
            outdata[:] = out[:, None]
        else:
            outdata.fill(0.0)
        load = (time.perf_counter() - started) / self._block_budget
        self.cpu_load = 0.95 * self.cpu_load + 0.05 * load
        if load > self.cpu_peak:
            self.cpu_peak = load
