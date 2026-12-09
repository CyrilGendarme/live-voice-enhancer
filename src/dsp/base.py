"""Base class of every chain module (effect or analyzer).

Threading model
---------------
The GUI thread changes parameters with `set_param`; the audio thread calls
`process`. `set_param` only stores the value and raises a flag; the audio
thread picks the change up at the start of its next block (`_apply_pending`),
so coefficients are never half-updated while a block is being processed.

Audio format: `process` receives and returns a mono float64 1-D array.
"""

from __future__ import annotations

import itertools
import threading
from typing import Any, ClassVar

import numpy as np

from .params import Param

_ids = itertools.count(1)


class Module:
    #: Registry key, saved in presets.
    type_name: ClassVar[str] = "module"
    #: Name shown in the GUI.
    display_name: ClassVar[str] = "Module"
    #: "Filter", "Dynamics", "Time", "Pitch", "Character", "Analysis".
    category: ClassVar[str] = "Other"
    description: ClassVar[str] = ""
    PARAMS: ClassVar[tuple[Param, ...]] = ()

    def __init__(self, **values: Any) -> None:
        self.uid = next(_ids)
        self.enabled = True
        self.sample_rate = 48_000
        self._specs = {p.name: p for p in self.PARAMS}
        self.params: dict[str, Any] = {p.name: p.default for p in self.PARAMS}
        for key, value in values.items():
            if key in self._specs:
                self.params[key] = self._specs[key].clamp(value)
        self._lock = threading.Lock()
        self._dirty = True
        self._needs_reset = True

    # ── GUI side ─────────────────────────────────────────────────────────
    def spec(self, name: str) -> Param:
        return self._specs[name]

    def set_param(self, name: str, value: Any) -> None:
        if name not in self._specs:
            raise KeyError(f"{self.type_name} has no parameter {name!r}")
        with self._lock:
            self.params[name] = self._specs[name].clamp(value)
            self._dirty = True

    def get_param(self, name: str) -> Any:
        return self.params[name]

    def reset_params(self) -> None:
        for p in self.PARAMS:
            self.set_param(p.name, p.default)

    def prepare(self, sample_rate: int) -> None:
        """Called before streaming starts (or when added to a running chain)."""
        with self._lock:
            self.sample_rate = int(sample_rate)
            self._dirty = True
            self._needs_reset = True

    def to_dict(self) -> dict[str, Any]:
        return {"type": self.type_name, "enabled": self.enabled, "params": dict(self.params)}

    def title(self) -> str:
        return self.display_name

    # ── Audio side ───────────────────────────────────────────────────────
    def _apply_pending(self) -> None:
        if not self._dirty:
            return
        with self._lock:
            params = dict(self.params)
            needs_reset = self._needs_reset
            self._dirty = False
            self._needs_reset = False
        if needs_reset:
            self.reset()
        self.configure(params)

    def process(self, block: np.ndarray) -> np.ndarray:
        self._apply_pending()
        if block.size == 0:
            return block
        return self.process_block(block)

    # Subclasses implement these three.
    def configure(self, params: dict[str, Any]) -> None:
        """Recompute coefficients from `params` (audio thread)."""

    def reset(self) -> None:
        """Clear the internal state (filters, delay lines, envelopes)."""

    def process_block(self, block: np.ndarray) -> np.ndarray:
        return block

    def latency_samples(self) -> float:
        """Delay this module adds to the signal path, in samples (0 for most modules)."""
        return 0.0

    # Analyzers and dynamics override this to give the GUI read-outs.
    def readouts(self) -> dict[str, str]:
        return {}

    def has_readouts(self) -> bool:
        return type(self).readouts is not Module.readouts

    def safe_readouts(self) -> dict[str, str]:
        """`readouts()`, or {} before the module has processed any audio."""
        try:
            return self.readouts()
        except AttributeError:  # state not created yet (stream never started)
            return {}


def db_to_lin(db: float) -> float:
    return float(10.0 ** (db / 20.0))


def lin_to_db(value: float, floor: float = -120.0) -> float:
    if value <= 0.0:
        return floor
    return max(floor, 20.0 * float(np.log10(value)))


def time_coeff(ms: float, rate: float) -> float:
    """One-pole smoothing coefficient for a time constant in ms at `rate` updates/s."""
    if ms <= 0.0:
        return 0.0
    return float(np.exp(-1.0 / (rate * ms / 1000.0)))
