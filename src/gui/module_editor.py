"""Right-hand panel: the selected module's parameters and live read-outs."""

from __future__ import annotations

from PyQt6.QtCore import pyqtSignal
from PyQt6.QtWidgets import QCheckBox, QGroupBox, QLabel, QPushButton, QVBoxLayout, QWidget

from qt_ui_kit import HeaderLabel, InfoLabel, ScrollableFrame, dim_label, form_layout, hbox, mono_label
from qt_ui_kit.widgets.layout import add_form_row

from src.dsp import Module

from src.dsp.help_texts import READOUT_HELP, param_help

from .help_icon import with_help
from .param_widgets import make_control


class ModuleEditor(QWidget):
    #: Emitted after any parameter or the enabled flag changed.
    module_changed = pyqtSignal(object)

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.module: Module | None = None
        self._controls: dict[str, QWidget] = {}
        self._readout_labels: dict[str, QLabel] = {}

        outer = QVBoxLayout(self)
        outer.setContentsMargins(0, 0, 0, 0)
        self._scroll = ScrollableFrame()
        outer.addWidget(self._scroll)
        self._content: QWidget | None = None
        self._readouts_form = None
        self.show_module(None)

    def _clear(self) -> QVBoxLayout:
        """Drop the previous module's widgets and return a fresh layout to fill."""
        if self._content is not None:
            self._content.hide()
            self._scroll.get_layout().removeWidget(self._content)
            self._content.deleteLater()
        self._controls.clear()
        self._readout_labels.clear()
        self._readouts_form = None
        self._content = QWidget()
        self._scroll.get_layout().addWidget(self._content)
        layout = QVBoxLayout(self._content)
        layout.setContentsMargins(0, 0, 0, 0)
        return layout

    def show_module(self, module: Module | None) -> None:
        self._body = self._clear()
        self.module = module
        if module is None:
            self._body.addWidget(dim_label("Select a module in the chain to edit it, or add one."))
            self._body.addStretch(1)
            return

        self._body.addWidget(HeaderLabel(module.display_name))
        if module.description:
            self._body.addWidget(InfoLabel(module.description, wraplength=420))

        self._enabled = QCheckBox("Enabled")
        self._enabled.setChecked(module.enabled)
        self._enabled.toggled.connect(self._on_enabled)
        reset = QPushButton("Reset to defaults")
        reset.clicked.connect(self._on_reset)
        self._body.addLayout(hbox(with_help(self._enabled, "Untick to bypass this module (same as the tick in the chain list)."), None, reset))

        if module.PARAMS:
            box = QGroupBox("Parameters")
            form = form_layout(parent=box)
            for param in module.PARAMS:
                control = make_control(param, module.get_param(param.name),
                                       lambda value, name=param.name: self._on_param(name, value))
                self._controls[param.name] = control
                add_form_row(form, with_help(param.label, param_help(module, param)), control)
            self._body.addWidget(box)

        if module.has_readouts():
            box = QGroupBox("Live read-outs")
            self._readouts_form = form_layout(parent=box)
            self._body.addWidget(box)
            self.refresh_readouts()
        self._body.addStretch(1)

    def refresh_readouts(self) -> None:
        if self.module is None or self._readouts_form is None:
            return
        try:
            values = self.module.safe_readouts()
        except Exception as exc:  # a read-out must never break the GUI
            values = {"Error": repr(exc)}
        for key, text in values.items():
            label = self._readout_labels.get(key)
            if label is None:
                label = mono_label(text)
                self._readout_labels[key] = label
                add_form_row(self._readouts_form, with_help(key, READOUT_HELP.get(key, "")), label)
            else:
                label.setText(text)
        if values and "_" in self._readout_labels:
            self._readouts_form.removeRow(self._readout_labels.pop("_"))
        if not values and not self._readout_labels:
            label = dim_label("Start the audio to see values.")
            self._readout_labels["_"] = label
            self._readouts_form.addRow(label)

    def _on_param(self, name: str, value) -> None:  # noqa: ANN001
        if self.module is not None:
            self.module.set_param(name, value)
            self.module_changed.emit(self.module)

    def _on_enabled(self, checked: bool) -> None:
        if self.module is not None:
            self.module.enabled = checked
            self.module_changed.emit(self.module)

    def _on_reset(self) -> None:
        if self.module is None:
            return
        self.module.reset_params()
        for name, control in self._controls.items():
            control.set_value(self.module.get_param(name))  # type: ignore[attr-defined]
        self.module_changed.emit(self.module)

    def set_enabled_box(self, enabled: bool) -> None:
        if self.module is not None and hasattr(self, "_enabled"):
            self._enabled.blockSignals(True)
            self._enabled.setChecked(enabled)
            self._enabled.blockSignals(False)
