"""Analyzer: a pass-through module that measures the signal at its place in the chain.

The audio thread only copies samples into a ring buffer and updates level
meters; the heavier work (pitch, spectral centroid) runs when the GUI asks
for `readouts()`, on the GUI thread, from the latest samples. Ideas from
Projects/track-to-something (band energies, levels relative to a peak) and
the analysis features mapped to effects in
Projects/audio-analysis-data-to-moshpro-effects.
"""

from __future__ import annotations

from typing import Any

import numpy as np

from .base import Module, lin_to_db
from .params import fparam

NOTE_NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
BANDS = (("Low", 80.0, 300.0), ("Mid", 300.0, 3000.0), ("Presence", 3000.0, 8000.0), ("Air", 8000.0, 16000.0))


def note_name(freq: float) -> str:
    midi = 69.0 + 12.0 * np.log2(freq / 440.0)
    nearest = int(round(midi))
    cents = (midi - nearest) * 100.0
    return f"{NOTE_NAMES[nearest % 12]}{nearest // 12 - 1} ({cents:+.0f} c)"


def detect_pitch(x: np.ndarray, sample_rate: int, fmin: float = 60.0, fmax: float = 600.0,
                 min_clarity: float = 0.6) -> tuple[float | None, float]:
    """Fundamental frequency by normalized autocorrelation (McLeod-style). Returns (Hz or None, clarity)."""
    x = x - np.mean(x)
    n = x.size
    if n < 64 or not np.any(x):
        return None, 0.0
    size = 1 << int(np.ceil(np.log2(2 * n)))
    spec = np.fft.rfft(x, size)
    acf = np.fft.irfft(spec * np.conj(spec), size)[:n]
    sq = x * x
    cumulative = np.concatenate(([0.0], np.cumsum(sq)))
    lags = np.arange(n)
    m = cumulative[n] - cumulative[lags] + cumulative[n - lags]  # sum x[i]^2 + x[i+lag]^2
    nsdf = 2.0 * acf / np.maximum(m, 1e-12)
    lo = max(2, int(sample_rate / fmax))
    hi = min(n - 2, int(sample_rate / fmin))
    if hi <= lo:
        return None, 0.0
    region = nsdf[lo:hi]
    best = int(np.argmax(region)) + lo
    # Prefer the first peak close to the best one (avoids octave-down errors).
    threshold = 0.9 * nsdf[best]
    # Vectorized (a Python loop here would hold the GIL and delay the audio thread).
    mid = nsdf[lo + 1:hi - 1]
    peaks = np.flatnonzero((mid >= threshold) & (mid >= nsdf[lo:hi - 2]) & (mid >= nsdf[lo + 2:hi]))
    if peaks.size:
        best = int(peaks[0]) + lo + 1
    clarity = float(nsdf[best])
    if clarity < min_clarity:
        return None, clarity
    a, b, c = nsdf[best - 1], nsdf[best], nsdf[best + 1]
    denom = a - 2.0 * b + c
    shift = 0.5 * (a - c) / denom if denom != 0 else 0.0
    return sample_rate / (best + shift), clarity


class Analyzer(Module):
    type_name = "analyzer"
    display_name = "Analyzer"
    category = "Analysis"
    description = (
        "Does not change the sound. Shows level, pitch, brightness and band energies at this "
        "point of the chain: put one first and one last to compare before and after."
    )
    PARAMS = (
        fparam("window_ms", "Analysis window", 46.0, 20.0, 200.0, "ms", decimals=0),
        fparam("meter_release_ms", "Meter release", 300.0, 50.0, 2000.0, "ms", decimals=0),
    )
    BUFFER_S = 0.5

    def configure(self, p: dict[str, Any]) -> None:
        self._window = int(p["window_ms"] / 1000.0 * self.sample_rate)
        self._release_ms = p["meter_release_ms"]

    def reset(self) -> None:
        self._buf = np.zeros(int(self.BUFFER_S * self.sample_rate))
        self._pos = 0
        self.peak = 0.0
        self.rms = 0.0

    def process_block(self, block: np.ndarray) -> np.ndarray:
        n = block.size
        idx = (self._pos + np.arange(n)) % self._buf.size
        self._buf[idx] = block
        self._pos = int((self._pos + n) % self._buf.size)
        decay = float(np.exp(-n / (self.sample_rate * self._release_ms / 1000.0)))
        self.peak = max(float(np.max(np.abs(block))), self.peak * decay)
        block_ms = float(np.mean(block * block))
        self.rms = float(np.sqrt(max(block_ms, (self.rms ** 2) * decay)))
        return block

    def latest(self, count: int) -> np.ndarray:
        count = min(count, self._buf.size)
        idx = (self._pos - count + np.arange(count)) % self._buf.size
        return self._buf[idx].copy()

    def analyze(self) -> dict[str, Any]:
        if not hasattr(self, "_buf"):
            return {}
        x = self.latest(self._window)
        sr = self.sample_rate
        result: dict[str, Any] = {
            "peak_db": lin_to_db(self.peak),
            "rms_db": lin_to_db(self.rms),
        }
        freq, clarity = detect_pitch(x, sr)
        result["pitch_hz"] = freq
        result["clarity"] = clarity
        windowed = x * np.hanning(x.size)
        mag = np.abs(np.fft.rfft(windowed))
        freqs = np.fft.rfftfreq(x.size, 1.0 / sr)
        power = mag * mag
        total = float(np.sum(power)) + 1e-18
        result["centroid_hz"] = float(np.sum(freqs * power) / total)
        result["bands"] = {
            name: 10.0 * np.log10(float(np.sum(power[(freqs >= lo) & (freqs < hi)])) / total + 1e-12)
            for name, lo, hi in BANDS
        }
        return result

    def readouts(self) -> dict[str, str]:
        r = self.analyze()
        if not r:
            return {}
        out = {
            "Peak": f"{r['peak_db']:.1f} dBFS",
            "RMS": f"{r['rms_db']:.1f} dBFS",
            "Pitch": f"{r['pitch_hz']:.0f} Hz  {note_name(r['pitch_hz'])}" if r["pitch_hz"] else "-",
            "Brightness (centroid)": f"{r['centroid_hz']:.0f} Hz",
        }
        for name, value in r["bands"].items():
            out[f"{name} band"] = f"{value:.1f} dB"
        return out
