"""Colour modules: saturation and robot (ring modulator)."""

from __future__ import annotations

from typing import Any

import numpy as np

from .base import Module, db_to_lin
from .filters import Biquad, biquad_coefficients
from .params import fparam


class Saturation(Module):
    type_name = "saturation"
    display_name = "Saturation"
    category = "Character"
    description = "Soft tape-like distortion for warmth. Low drive and mix for a subtle effect."
    PARAMS = (
        fparam("drive_db", "Drive", 6.0, 0.0, 36.0, "dB", decimals=1),
        fparam("tone_hz", "Tone", 8000.0, 1000.0, 18000.0, "Hz", log=True, decimals=0,
               help="Low-pass after the distortion to tame fizz."),
        fparam("mix", "Mix", 0.5, 0.0, 1.0, decimals=2),
        fparam("output_db", "Output", -3.0, -24.0, 12.0, "dB", decimals=1),
    )

    def __init__(self, **values: Any) -> None:
        super().__init__(**values)
        self._lp = Biquad()

    def configure(self, p: dict[str, Any]) -> None:
        self._drive = db_to_lin(p["drive_db"])
        self._mix = p["mix"]
        self._out = db_to_lin(p["output_db"])
        self._lp.set(*biquad_coefficients("low-pass", self.sample_rate, p["tone_hz"]))

    def reset(self) -> None:
        self._lp.reset()

    def process_block(self, block: np.ndarray) -> np.ndarray:
        wet = np.tanh(block * self._drive) / np.tanh(self._drive)
        wet = self._lp(wet)
        return (block * (1.0 - self._mix) + wet * self._mix) * self._out


class RingModulator(Module):
    type_name = "ring_mod"
    display_name = "Robot (ring mod)"
    category = "Character"
    description = "Multiplies the voice by a sine wave: metallic, robot-like voice. 30 to 80 Hz for a classic robot."
    PARAMS = (
        fparam("freq", "Frequency", 50.0, 5.0, 2000.0, "Hz", log=True, decimals=1),
        fparam("mix", "Mix", 1.0, 0.0, 1.0, decimals=2),
    )

    def configure(self, p: dict[str, Any]) -> None:
        self._inc = 2.0 * np.pi * p["freq"] / self.sample_rate
        self._mix = p["mix"]

    def reset(self) -> None:
        self._phase = 0.0

    def process_block(self, block: np.ndarray) -> np.ndarray:
        n = block.size
        carrier = np.sin(self._phase + self._inc * np.arange(n))
        self._phase = float((self._phase + self._inc * n) % (2.0 * np.pi))
        return block * (1.0 - self._mix) + block * carrier * self._mix
