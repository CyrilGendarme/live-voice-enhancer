"""Real-time pitch shifter (two-tap delay line with crossfade).

The classic "rotating tape head" method: two read taps sweep through a short
delay line at a speed set by the pitch ratio, each faded in and out so the
jump back is never heard. Low latency (about half a window) and cheap, at the
cost of a little warble; formants move with the pitch.
"""

from __future__ import annotations

from typing import Any

import numpy as np

from .base import Module
from .params import fparam
from .time_based import _Ring


class PitchShifter(Module):
    type_name = "pitch_shift"
    display_name = "Pitch shifter"
    category = "Pitch"
    description = (
        "Moves the voice up or down. +/-2 to 4 semitones for character, +/-12 for "
        "effects. The window sets the delay this module adds (about half of it): "
        "shorter is closer to real time, longer sounds smoother on low voices."
    )
    PARAMS = (
        fparam("semitones", "Pitch", -3.0, -12.0, 12.0, "st", decimals=1),
        fparam("cents", "Fine tune", 0.0, -100.0, 100.0, "cents", decimals=0),
        fparam("window_ms", "Window", 20.0, 5.0, 100.0, "ms", decimals=0),
        fparam("mix", "Mix", 1.0, 0.0, 1.0, decimals=2),
    )

    def title(self) -> str:
        return f"Pitch {self.params['semitones']:+.1f} st"

    def configure(self, p: dict[str, Any]) -> None:
        ratio = 2.0 ** ((p["semitones"] + p["cents"] / 100.0) / 12.0)
        self._window = max(32.0, p["window_ms"] / 1000.0 * self.sample_rate)
        # Delay change per sample, as a fraction of the window.
        self._step = (1.0 - ratio) / self._window
        self._mix = p["mix"]

    def reset(self) -> None:
        self._ring = _Ring(int(0.12 * self.sample_rate) + 8192)
        self._phase = 0.0

    def process_block(self, block: np.ndarray) -> np.ndarray:
        n = block.size
        self._ring.write(block)
        p1 = (self._phase + self._step * np.arange(n)) % 1.0
        self._phase = float((self._phase + self._step * n) % 1.0)
        p2 = (p1 + 0.5) % 1.0
        tap1 = self._ring.read_back(p1 * self._window + 2.0, n)
        tap2 = self._ring.read_back(p2 * self._window + 2.0, n)
        g1 = np.sin(np.pi * p1) ** 2
        wet = tap1 * g1 + tap2 * (1.0 - g1)
        if self._mix >= 1.0:
            return wet
        return block * (1.0 - self._mix) + wet * self._mix

    def latency_samples(self) -> float:
        # The taps read on average half a window back (plus the 2-sample guard);
        # with a dry/wet mix the dry part is not delayed, but the voice is still heard late.
        if self._mix_param() <= 0.0:
            return 0.0
        return self.params["window_ms"] / 1000.0 * self.sample_rate / 2.0 + 2.0

    def _mix_param(self) -> float:
        return float(self.params["mix"])
