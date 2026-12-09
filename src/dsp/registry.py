"""All module types, by registry key. Add a new module class here to make it appear in the GUI."""

from __future__ import annotations

from typing import Any

from .analysis import Analyzer
from .base import Module
from .character import RingModulator, Saturation
from .dynamics import AutoGain, Compressor, DeEsser, Gain, Limiter, NoiseGate
from .filters import EQBand
from .pitch import PitchShifter
from .time_based import Delay, Doubler, Reverb

MODULE_TYPES: dict[str, type[Module]] = {
    cls.type_name: cls
    for cls in (
        Gain, NoiseGate, EQBand, DeEsser, Compressor, AutoGain, Limiter,
        Saturation, PitchShifter, Doubler, Delay, Reverb, RingModulator, Analyzer,
    )
}


def create_module(type_name: str, enabled: bool = True, params: dict[str, Any] | None = None) -> Module:
    try:
        cls = MODULE_TYPES[type_name]
    except KeyError as exc:
        raise ValueError(f"Unknown module type {type_name!r}") from exc
    module = cls(**(params or {}))
    module.enabled = enabled
    return module
