"""Full-duplex audio stream: microphone -> chain -> output device.

The PortAudio callback runs on a real-time thread: it only mixes the input
to mono, runs the chain and writes the result. Meters are plain floats the
GUI polls.
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass

import numpy as np

from .chain import Chain

logger = logging.getLogger(__name__)


@dataclass
class StreamSettings:
    input_device: int | None = None
    output_device: int | None = None
    sample_rate: int = 48_000
    block_size: int = 256
    #: 1-based input channel to use, or 0 to mix all channels to mono.
    input_channel: int = 1
    output_channels: int = 2
    #: PortAudio latency hint: "low" or "high" (or seconds).
    latency: str | float = "low"


class AudioEngine:
    def __init__(self, chain: Chain) -> None:
        self.chain = chain
        self.settings = StreamSettings()
        self._stream = None
        self.monitor = True  # False: process but output silence (analysis only)
        self.input_peak = 0.0
        self.output_peak = 0.0
        self.cpu_load = 0.0
        self.xruns = 0
        self.latency_s: tuple[float, float] = (0.0, 0.0)

    @property
    def running(self) -> bool:
        return self._stream is not None and self._stream.active

    def start(self, settings: StreamSettings) -> None:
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
        self.input_peak = self.output_peak = 0.0
        self.xruns = 0
        self._block_budget = settings.block_size / settings.sample_rate
        self._stream = sd.Stream(
            device=(settings.input_device, settings.output_device),
            samplerate=settings.sample_rate,
            blocksize=settings.block_size,
            channels=(in_channels, out_channels),
            dtype="float32",
            latency=settings.latency,
            callback=self._callback,
        )
        self._stream.start()
        self.latency_s = tuple(self._stream.latency)  # type: ignore[assignment]
        logger.info("Stream started: %s Hz, block %s, latency in %.1f ms / out %.1f ms",
                    settings.sample_rate, settings.block_size,
                    self.latency_s[0] * 1000, self.latency_s[1] * 1000)

    def stop(self) -> None:
        if self._stream is not None:
            try:
                self._stream.stop()
                self._stream.close()
            finally:
                self._stream = None
                logger.info("Stream stopped")

    def _callback(self, indata, outdata, frames, time_info, status) -> None:  # noqa: ANN001
        started = time.perf_counter()
        if status:
            self.xruns += 1
        if self.settings.input_channel == 0:
            mono = indata.mean(axis=1, dtype=np.float64)
        else:
            mono = indata[:, self.settings.input_channel - 1].astype(np.float64)
        self.input_peak = max(float(np.max(np.abs(mono))), self.input_peak * 0.9)
        try:
            out = self.chain.process(mono)
        except Exception:  # the chain already guards modules; this is a last resort
            logger.exception("Chain failed")
            out = np.zeros(frames)
        self.output_peak = max(float(np.max(np.abs(out))), self.output_peak * 0.9)
        if self.monitor:
            outdata[:] = np.clip(out, -1.0, 1.0).astype(np.float32)[:, None]
        else:
            outdata.fill(0.0)
        elapsed = time.perf_counter() - started
        self.cpu_load = 0.9 * self.cpu_load + 0.1 * (elapsed / self._block_budget)
