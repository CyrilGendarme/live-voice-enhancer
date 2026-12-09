"""Biquad filters (RBJ Audio EQ Cookbook), the building block of the EQ modules.

Coefficient formulas come from Projects/Voice-Enhancer/src/processing.py,
extended with high-pass, peak, low shelf and notch.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from scipy.signal import lfilter

from .base import Module
from .params import cparam, fparam

FILTER_TYPES = ("peak", "low shelf", "high shelf", "high-pass", "low-pass", "band-pass", "notch")


def biquad_coefficients(kind: str, sample_rate: int, freq: float, q: float = 0.7071,
                        gain_db: float = 0.0) -> tuple[np.ndarray, np.ndarray]:
    nyquist = sample_rate / 2.0
    freq = min(max(freq, 10.0), nyquist * 0.95)
    q = max(q, 0.05)
    w0 = 2.0 * np.pi * freq / sample_rate
    cos_w, sin_w = np.cos(w0), np.sin(w0)
    alpha = sin_w / (2.0 * q)
    amp = 10.0 ** (gain_db / 40.0)

    if kind == "low-pass":
        b = [(1 - cos_w) / 2, 1 - cos_w, (1 - cos_w) / 2]
        a = [1 + alpha, -2 * cos_w, 1 - alpha]
    elif kind == "high-pass":
        b = [(1 + cos_w) / 2, -(1 + cos_w), (1 + cos_w) / 2]
        a = [1 + alpha, -2 * cos_w, 1 - alpha]
    elif kind == "band-pass":
        b = [alpha, 0.0, -alpha]
        a = [1 + alpha, -2 * cos_w, 1 - alpha]
    elif kind == "notch":
        b = [1.0, -2 * cos_w, 1.0]
        a = [1 + alpha, -2 * cos_w, 1 - alpha]
    elif kind == "peak":
        b = [1 + alpha * amp, -2 * cos_w, 1 - alpha * amp]
        a = [1 + alpha / amp, -2 * cos_w, 1 - alpha / amp]
    elif kind in ("low shelf", "high shelf"):
        # Shelf slope S = 1 expressed through q (q = 0.7071 <=> S = 1).
        beta = 2.0 * np.sqrt(amp) * alpha
        if kind == "low shelf":
            b = [amp * ((amp + 1) - (amp - 1) * cos_w + beta),
                 2 * amp * ((amp - 1) - (amp + 1) * cos_w),
                 amp * ((amp + 1) - (amp - 1) * cos_w - beta)]
            a = [(amp + 1) + (amp - 1) * cos_w + beta,
                 -2 * ((amp - 1) + (amp + 1) * cos_w),
                 (amp + 1) + (amp - 1) * cos_w - beta]
        else:
            b = [amp * ((amp + 1) + (amp - 1) * cos_w + beta),
                 -2 * amp * ((amp - 1) + (amp + 1) * cos_w),
                 amp * ((amp + 1) + (amp - 1) * cos_w - beta)]
            a = [(amp + 1) - (amp - 1) * cos_w + beta,
                 2 * ((amp - 1) - (amp + 1) * cos_w),
                 (amp + 1) - (amp - 1) * cos_w - beta]
    else:
        raise ValueError(f"unknown filter type {kind!r}")

    b = np.asarray(b, dtype=np.float64)
    a = np.asarray(a, dtype=np.float64)
    return b / a[0], a / a[0]


class Biquad:
    """Stateful biquad for block streaming. Keeps its state across coefficient changes."""

    def __init__(self) -> None:
        self.b = np.array([1.0, 0.0, 0.0])
        self.a = np.array([1.0, 0.0, 0.0])
        self.zi = np.zeros(2)

    def set(self, b: np.ndarray, a: np.ndarray) -> None:
        self.b, self.a = b, a

    def reset(self) -> None:
        self.zi = np.zeros(2)

    def __call__(self, x: np.ndarray) -> np.ndarray:
        y, self.zi = lfilter(self.b, self.a, x, zi=self.zi)
        return y


class EQBand(Module):
    type_name = "eq_band"
    display_name = "EQ / Filter"
    category = "Filter"
    description = (
        "One filter band. High-pass around 80 Hz removes rumble and plosives, a peak "
        "around 3 kHz adds presence, a high shelf adds air, a cut around 300 Hz removes boxiness."
    )
    PARAMS = (
        cparam("type", "Type", "peak", FILTER_TYPES),
        fparam("freq", "Frequency", 1000.0, 20.0, 20000.0, "Hz", log=True, decimals=0),
        fparam("gain_db", "Gain", 0.0, -24.0, 24.0, "dB", decimals=1,
               help="Used by peak and shelf types."),
        fparam("q", "Q", 0.707, 0.1, 12.0, log=True, decimals=2,
               help="Bandwidth: higher is narrower."),
    )

    def __init__(self, **values: Any) -> None:
        super().__init__(**values)
        self._filter = Biquad()

    def title(self) -> str:
        p = self.params
        t = f"{self.display_name}: {p['type']} {p['freq']:.0f} Hz"
        if p["type"] in ("peak", "low shelf", "high shelf"):
            t += f" {p['gain_db']:+.1f} dB"
        return t

    def configure(self, params: dict[str, Any]) -> None:
        self._filter.set(*biquad_coefficients(
            params["type"], self.sample_rate, params["freq"], params["q"], params["gain_db"]))

    def reset(self) -> None:
        self._filter.reset()

    def process_block(self, block: np.ndarray) -> np.ndarray:
        return self._filter(block)
