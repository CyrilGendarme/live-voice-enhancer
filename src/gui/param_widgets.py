"""One control per module parameter, built from its `Param` description."""

from __future__ import annotations

import math
from typing import Any, Callable

from PyQt6.QtCore import Qt
from PyQt6.QtWidgets import QCheckBox, QComboBox, QDoubleSpinBox, QHBoxLayout, QSlider, QWidget

from qt_ui_kit.theme import SPACE_SM

from src.dsp.params import Param

SLIDER_STEPS = 1000


class FloatControl(QWidget):
    """Slider (linear or logarithmic) plus an exact-value spin box, kept in sync."""

    def __init__(self, param: Param, value: float, on_change: Callable[[float], None]) -> None:
        super().__init__()
        self.param = param
        self._on_change = on_change
        layout = QHBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(SPACE_SM)

        self.slider = QSlider(Qt.Orientation.Horizontal)
        self.slider.setRange(0, SLIDER_STEPS)
        self.slider.setMinimumWidth(160)
        self.spin = QDoubleSpinBox()
        self.spin.setRange(param.minimum, param.maximum)
        self.spin.setDecimals(param.decimals)
        self.spin.setSingleStep(10 ** -param.decimals if param.decimals else 1.0)
        self.spin.setSuffix(f" {param.unit}" if param.unit else "")
        self.spin.setKeyboardTracking(False)
        self.spin.setFixedWidth(130)
        if param.help:
            self.setToolTip(param.help)
        layout.addWidget(self.slider, 1)
        layout.addWidget(self.spin)

        self.set_value(value)
        self.slider.valueChanged.connect(self._from_slider)
        self.spin.valueChanged.connect(self._from_spin)

    # Log sliders need a positive range; parameters with log=True all have one.
    def _to_pos(self, value: float) -> int:
        p = self.param
        if p.log and p.minimum > 0:
            t = math.log(value / p.minimum) / math.log(p.maximum / p.minimum)
        else:
            t = (value - p.minimum) / (p.maximum - p.minimum)
        return int(round(min(max(t, 0.0), 1.0) * SLIDER_STEPS))

    def _from_pos(self, pos: int) -> float:
        p = self.param
        t = pos / SLIDER_STEPS
        if p.log and p.minimum > 0:
            return p.minimum * (p.maximum / p.minimum) ** t
        return p.minimum + t * (p.maximum - p.minimum)

    def set_value(self, value: float) -> None:
        for w in (self.slider, self.spin):
            w.blockSignals(True)
        self.spin.setValue(float(value))
        self.slider.setValue(self._to_pos(float(value)))
        for w in (self.slider, self.spin):
            w.blockSignals(False)

    def _from_slider(self, pos: int) -> None:
        value = round(self._from_pos(pos), self.param.decimals)
        self.spin.blockSignals(True)
        self.spin.setValue(value)
        self.spin.blockSignals(False)
        self._on_change(value)

    def _from_spin(self, value: float) -> None:
        self.slider.blockSignals(True)
        self.slider.setValue(self._to_pos(value))
        self.slider.blockSignals(False)
        self._on_change(value)


class BoolControl(QCheckBox):
    def __init__(self, param: Param, value: bool, on_change: Callable[[bool], None]) -> None:
        super().__init__()
        if param.help:
            self.setToolTip(param.help)
        self.set_value(value)
        self.toggled.connect(on_change)

    def set_value(self, value: bool) -> None:
        self.blockSignals(True)
        self.setChecked(bool(value))
        self.blockSignals(False)


class ChoiceControl(QComboBox):
    def __init__(self, param: Param, value: str, on_change: Callable[[str], None]) -> None:
        super().__init__()
        self.addItems(param.choices)
        if param.help:
            self.setToolTip(param.help)
        self.set_value(value)
        self.currentTextChanged.connect(on_change)

    def set_value(self, value: str) -> None:
        self.blockSignals(True)
        self.setCurrentText(str(value))
        self.blockSignals(False)


def make_control(param: Param, value: Any, on_change: Callable[[Any], None]) -> QWidget:
    if param.kind == "bool":
        return BoolControl(param, value, on_change)
    if param.kind == "choice":
        return ChoiceControl(param, value, on_change)
    return FloatControl(param, value, on_change)
