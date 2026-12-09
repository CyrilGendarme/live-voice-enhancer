"""Parameter descriptions: what a module exposes, so the GUI can build its controls."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class Param:
    """One configurable value of a module.

    kind:
      - "float": a number between `minimum` and `maximum`; `log=True` gives the
        slider a logarithmic feel (frequencies, times).
      - "bool": an on/off switch.
      - "choice": one of `choices`.
    """

    name: str
    label: str
    default: Any
    kind: str = "float"
    minimum: float = 0.0
    maximum: float = 1.0
    unit: str = ""
    log: bool = False
    decimals: int = 2
    choices: tuple[str, ...] = field(default_factory=tuple)
    help: str = ""

    def clamp(self, value: Any) -> Any:
        if self.kind == "bool":
            return bool(value)
        if self.kind == "choice":
            value = str(value)
            return value if value in self.choices else self.default
        value = float(value)
        return min(max(value, self.minimum), self.maximum)


def fparam(name: str, label: str, default: float, minimum: float, maximum: float,
           unit: str = "", log: bool = False, decimals: int = 2, help: str = "") -> Param:
    return Param(name, label, float(default), "float", float(minimum), float(maximum),
                 unit, log, decimals, help=help)


def bparam(name: str, label: str, default: bool, help: str = "") -> Param:
    return Param(name, label, bool(default), "bool", help=help)


def cparam(name: str, label: str, default: str, choices: tuple[str, ...], help: str = "") -> Param:
    return Param(name, label, default, "choice", choices=choices, help=help)
