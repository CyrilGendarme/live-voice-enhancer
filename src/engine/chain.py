"""The effect chain: an ordered list of modules applied one after the other.

The GUI never edits the list the audio thread is iterating: every structural
change (add, remove, move) builds a new list and swaps it in with a single
assignment, which is atomic in CPython.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

import numpy as np

from src.dsp import Module, create_module

logger = logging.getLogger(__name__)

PRESET_VERSION = 1


class Chain:
    def __init__(self, modules: list[Module] | None = None) -> None:
        self.modules: list[Module] = list(modules or [])
        self.sample_rate = 48_000
        self.bypass = False
        self.output_gain = 1.0
        #: Last error raised by a module in the audio thread: (module uid, message).
        self.last_error: tuple[int, str] | None = None

    # ── Structure (GUI thread) ───────────────────────────────────────────
    def prepare(self, sample_rate: int) -> None:
        self.sample_rate = int(sample_rate)
        for module in self.modules:
            module.prepare(self.sample_rate)

    def insert(self, index: int, module: Module) -> None:
        module.prepare(self.sample_rate)
        modules = list(self.modules)
        modules.insert(index, module)
        self.modules = modules

    def append(self, module: Module) -> None:
        self.insert(len(self.modules), module)

    def remove(self, module: Module) -> None:
        self.modules = [m for m in self.modules if m is not module]

    def move(self, module: Module, new_index: int) -> None:
        modules = [m for m in self.modules if m is not module]
        new_index = max(0, min(new_index, len(modules)))
        modules.insert(new_index, module)
        self.modules = modules

    def reorder(self, ordered: list[Module]) -> None:
        if set(map(id, ordered)) != set(map(id, self.modules)):
            raise ValueError("reorder needs exactly the chain's modules")
        self.modules = list(ordered)

    def clear(self) -> None:
        self.modules = []

    def latency_samples(self) -> float:
        """Delay added by the enabled modules (pitch shifter...), in samples."""
        if self.bypass:
            return 0.0
        return float(sum(m.latency_samples() for m in self.modules if m.enabled))

    # ── Audio thread ─────────────────────────────────────────────────────
    def process(self, block: np.ndarray) -> np.ndarray:
        modules = self.modules  # one read: a swap during the block does not affect it
        if self.bypass:
            return block * self.output_gain
        x = block
        for module in modules:
            if not module.enabled:
                continue
            try:
                y = module.process(x)
            except Exception as exc:  # never let one module kill the stream
                module.enabled = False
                self.last_error = (module.uid, f"{module.display_name}: {exc!r}")
                logger.exception("Module %s failed and was disabled", module.display_name)
                continue
            if not np.all(np.isfinite(y)):
                module.prepare(self.sample_rate)  # reset its state
                self.last_error = (module.uid, f"{module.display_name}: produced NaN/inf, state reset")
                continue
            x = y
        return x * self.output_gain

    # ── Presets ──────────────────────────────────────────────────────────
    def to_dict(self) -> dict[str, Any]:
        return {"version": PRESET_VERSION, "modules": [m.to_dict() for m in self.modules]}

    def load_dict(self, data: dict[str, Any]) -> list[str]:
        """Replace the chain with the preset content. Returns warnings (unknown modules...)."""
        warnings: list[str] = []
        modules: list[Module] = []
        for entry in data.get("modules", []):
            try:
                module = create_module(entry["type"], entry.get("enabled", True), entry.get("params"))
            except (ValueError, KeyError) as exc:
                warnings.append(f"Skipped a module: {exc}")
                continue
            module.prepare(self.sample_rate)
            modules.append(module)
        self.modules = modules
        return warnings

    def save(self, path: Path) -> None:
        Path(path).write_text(json.dumps(self.to_dict(), indent=2), encoding="utf-8")

    def load(self, path: Path) -> list[str]:
        return self.load_dict(json.loads(Path(path).read_text(encoding="utf-8")))
