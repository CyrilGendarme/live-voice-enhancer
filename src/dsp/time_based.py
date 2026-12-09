"""Delay-line modules: echo, reverb (Freeverb-style), voice doubler (chorus).

Feedback loops are processed in chunks no longer than the shortest delay, so
each chunk only reads samples written by earlier chunks: that lets numpy do
the work instead of a per-sample Python loop.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from scipy.signal import lfilter

from .base import Module
from .params import fparam


class _Ring:
    """Circular buffer with vectorized write and (fractional) read."""

    def __init__(self, size: int) -> None:
        self.buf = np.zeros(size)
        self.pos = 0  # next write index

    def write(self, x: np.ndarray) -> None:
        idx = (self.pos + np.arange(x.size)) % self.buf.size
        self.buf[idx] = x
        self.pos = (self.pos + x.size) % self.buf.size

    def read_back(self, delays: np.ndarray, end: int) -> np.ndarray:
        """Samples `delays` (fractional, >= 1) before positions pos-end .. pos-1."""
        n = delays.size
        where = (self.pos - end + np.arange(n)) - delays
        i0 = np.floor(where).astype(np.int64)
        frac = where - i0
        size = self.buf.size
        a = self.buf[i0 % size]
        b = self.buf[(i0 + 1) % size]
        return a + (b - a) * frac


def _mix(dry: np.ndarray, wet: np.ndarray, mix: float) -> np.ndarray:
    return dry * (1.0 - mix) + wet * mix


class Delay(Module):
    type_name = "delay"
    display_name = "Echo / delay"
    category = "Time"
    description = "Repeats of the voice. Feedback sets how many repeats; tone darkens each repeat."
    PARAMS = (
        fparam("time_ms", "Time", 280.0, 20.0, 1500.0, "ms", log=True, decimals=0),
        fparam("feedback", "Feedback", 0.35, 0.0, 0.95, decimals=2),
        fparam("tone_hz", "Tone", 5000.0, 500.0, 18000.0, "Hz", log=True, decimals=0),
        fparam("mix", "Mix", 0.25, 0.0, 1.0, decimals=2),
    )
    MAX_MS = 1600.0

    def configure(self, p: dict[str, Any]) -> None:
        size = int(self.MAX_MS / 1000.0 * self.sample_rate) + 8192
        if getattr(self, "_ring", None) is None or self._ring.buf.size != size:
            self._ring = _Ring(size)
        self._delay = max(1, int(p["time_ms"] / 1000.0 * self.sample_rate))
        self._fb = p["feedback"]
        self._mix = p["mix"]
        x = np.exp(-2.0 * np.pi * p["tone_hz"] / self.sample_rate)
        self._lp_b, self._lp_a = np.array([1.0 - x]), np.array([1.0, -x])

    def reset(self) -> None:
        self._ring = None
        self._lp_zi = np.zeros(1)

    def process_block(self, block: np.ndarray) -> np.ndarray:
        wet = np.empty_like(block)
        d = self._delay
        start = 0
        while start < block.size:
            m = min(d, block.size - start)
            x = block[start:start + m]
            delayed = self._read(d, m)
            fb, self._lp_zi = lfilter(self._lp_b, self._lp_a, delayed, zi=self._lp_zi)
            self._ring.write(x + self._fb * fb)
            wet[start:start + m] = delayed
            start += m
        return _mix(block, wet, self._mix)

    def _read(self, d: int, m: int) -> np.ndarray:
        idx = (self._ring.pos - d + np.arange(m)) % self._ring.buf.size
        return self._ring.buf[idx]


class _CombBank:
    """The 8 parallel Freeverb combs processed together (one numpy op for all of them).

    Each comb is y = buf[pos]; store = lowpass(y); buf[pos] = x + store * feedback.
    Chunks are no longer than the shortest comb, so a chunk never reads what it writes.
    """

    def __init__(self, delays: list[int]) -> None:
        self.delays = np.asarray(delays, dtype=np.int64)
        self.buf = np.zeros((len(delays), int(self.delays.max())))
        self.pos = np.zeros(len(delays), dtype=np.int64)
        self.zi = np.zeros((len(delays), 1))
        self.rows = np.arange(len(delays))[:, None]
        self._steps = np.arange(int(self.delays.min()))

    def process(self, x: np.ndarray, feedback: float, damp: float) -> np.ndarray:
        out = np.empty_like(x)
        b, a = np.array([1.0 - damp]), np.array([1.0, -damp])
        chunk = self._steps.size
        start = 0
        while start < x.size:
            m = min(chunk, x.size - start)
            idx = (self.pos[:, None] + self._steps[None, :m]) % self.delays[:, None]
            y = self.buf[self.rows, idx]
            store, self.zi = lfilter(b, a, y, axis=1, zi=self.zi)
            self.buf[self.rows, idx] = x[None, start:start + m] + store * feedback
            out[start:start + m] = y.sum(axis=0)
            self.pos = (self.pos + m) % self.delays
            start += m
        return out


class _Allpass:
    def __init__(self, delay: int) -> None:
        self.buf = np.zeros(delay)
        self.pos = 0

    def process(self, x: np.ndarray, feedback: float = 0.5) -> np.ndarray:
        d = self.buf.size
        out = np.empty_like(x)
        start = 0
        while start < x.size:
            m = min(d, x.size - start)
            idx = (self.pos + np.arange(m)) % d
            bufout = self.buf[idx]
            xin = x[start:start + m]
            out[start:start + m] = bufout - xin
            self.buf[idx] = xin + bufout * feedback
            self.pos = (self.pos + m) % d
            start += m
        return out


# Freeverb tunings at 44.1 kHz (Jezar's public-domain algorithm).
_COMB_TUNING = (1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617)
_ALLPASS_TUNING = (556, 441, 341, 225)


class Reverb(Module):
    type_name = "reverb"
    display_name = "Reverb"
    category = "Time"
    description = "Room ambience (Freeverb-style). Keep the mix low for a natural voice."
    PARAMS = (
        fparam("room", "Room size", 0.5, 0.0, 1.0, decimals=2),
        fparam("damping", "Damping", 0.5, 0.0, 1.0, decimals=2,
               help="Higher is a darker, softer room."),
        fparam("pre_delay_ms", "Pre-delay", 10.0, 0.0, 100.0, "ms", decimals=0),
        fparam("mix", "Mix", 0.15, 0.0, 1.0, decimals=2),
    )

    def configure(self, p: dict[str, Any]) -> None:
        self._feedback = p["room"] * 0.28 + 0.7
        self._damp = p["damping"] * 0.4
        self._mix = p["mix"]
        self._pre = int(p["pre_delay_ms"] / 1000.0 * self.sample_rate)

    def reset(self) -> None:
        scale = self.sample_rate / 44_100.0
        self._combs = _CombBank([max(1, int(t * scale)) for t in _COMB_TUNING])
        self._allpasses = [_Allpass(max(1, int(t * scale))) for t in _ALLPASS_TUNING]
        self._pre_ring = _Ring(int(0.2 * self.sample_rate) + 8192)

    def process_block(self, block: np.ndarray) -> np.ndarray:
        x = block
        if self._pre > 0:
            self._pre_ring.write(block)
            idx = (self._pre_ring.pos - block.size - self._pre + np.arange(block.size)) % self._pre_ring.buf.size
            x = self._pre_ring.buf[idx]
        x = x * 0.015 * 2.0
        acc = self._combs.process(x, self._feedback, self._damp)
        for ap in self._allpasses:
            acc = ap.process(acc)
        return _mix(block, acc * 3.0, self._mix)


class Doubler(Module):
    type_name = "doubler"
    display_name = "Doubler / chorus"
    category = "Time"
    description = "A slightly delayed, wobbling copy of the voice for a thicker sound."
    PARAMS = (
        fparam("delay_ms", "Delay", 18.0, 5.0, 40.0, "ms", decimals=1),
        fparam("depth_ms", "Depth", 3.0, 0.0, 10.0, "ms", decimals=1),
        fparam("rate_hz", "Rate", 0.6, 0.05, 5.0, "Hz", log=True, decimals=2),
        fparam("mix", "Mix", 0.35, 0.0, 1.0, decimals=2),
    )

    def configure(self, p: dict[str, Any]) -> None:
        sr = self.sample_rate
        self._base = p["delay_ms"] / 1000.0 * sr
        self._depth = min(p["depth_ms"] / 1000.0 * sr, self._base - 2.0)
        self._inc = 2.0 * np.pi * p["rate_hz"] / sr
        self._mix = p["mix"]

    def reset(self) -> None:
        self._ring = _Ring(int(0.06 * self.sample_rate) + 8192)
        self._phase = 0.0

    def process_block(self, block: np.ndarray) -> np.ndarray:
        n = block.size
        phases = self._phase + self._inc * np.arange(n)
        self._phase = float((self._phase + self._inc * n) % (2.0 * np.pi))
        delays = self._base + self._depth * np.sin(phases)
        self._ring.write(block)
        wet = self._ring.read_back(delays, n)
        return _mix(block, wet, self._mix)
