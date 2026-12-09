"""Left panel: audio devices, stream settings, meters and master controls."""

from __future__ import annotations

import math

from PyQt6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QGroupBox,
    QLabel,
    QProgressBar,
    QPushButton,
    QSpinBox,
    QVBoxLayout,
    QWidget,
)

from qt_ui_kit import InfoLabel, LabeledSlider, form_layout, mono_label
from qt_ui_kit.widgets.layout import add_form_row

from src.engine.audio_engine import LATENCY_MODES, LatencyReport, StreamSettings
from src.engine.devices import Device, list_devices

SAMPLE_RATES = (44_100, 48_000, 96_000)
BLOCK_SIZES = (32, 64, 128, 256, 512, 1024)
METER_FLOOR_DB = -60.0


def _db(value: float) -> float:
    return 20.0 * math.log10(value) if value > 1e-9 else -200.0


class LevelMeter(QProgressBar):
    def __init__(self) -> None:
        super().__init__()
        self.setRange(int(METER_FLOOR_DB * 10), 0)
        self.setTextVisible(True)
        self.set_level(0.0)

    def set_level(self, linear: float) -> None:
        db = max(METER_FLOOR_DB, _db(linear))
        self.setValue(int(db * 10))
        self.setFormat("-inf dB" if db <= METER_FLOOR_DB else f"{db:.1f} dB")


class IOPanel(QWidget):
    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self._inputs: list[Device] = []
        self._outputs: list[Device] = []
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)

        # ── Devices ──────────────────────────────────────────────────────
        box = QGroupBox("Audio")
        form = form_layout(parent=box)
        self.input_combo = QComboBox()
        self.output_combo = QComboBox()
        for combo in (self.input_combo, self.output_combo):
            combo.setMinimumWidth(220)
        self.input_combo.currentIndexChanged.connect(self._update_channels)
        self.channel_spin = QSpinBox()
        self.channel_spin.setSpecialValueText("Mix all")
        self.channel_spin.setRange(0, 2)
        self.channel_spin.setValue(1)
        self.channel_spin.setToolTip("Input channel your microphone is on (0 = mix all channels).")
        self.rate_combo = QComboBox()
        for rate in SAMPLE_RATES:
            self.rate_combo.addItem(f"{rate} Hz", rate)
        self.rate_combo.setCurrentIndex(SAMPLE_RATES.index(48_000))
        self.block_combo = QComboBox()
        for size in BLOCK_SIZES:
            self.block_combo.addItem(f"{size} samples", size)
        self.block_combo.setCurrentIndex(BLOCK_SIZES.index(128))
        self.block_combo.setToolTip("Smaller is less latency but needs a faster machine. "
                                    "Go up one step if Dropouts climbs or you hear crackles.")
        self.latency_combo = QComboBox()
        self.latency_combo.addItems(LATENCY_MODES)
        self.latency_combo.setToolTip(
            "minimum: one block of driver buffering (lowest latency).\n"
            "low / high: the driver's own defaults, safer on slow drivers.")
        refresh = QPushButton("Refresh devices")
        refresh.clicked.connect(self.refresh_devices)
        add_form_row(form, "Input", self.input_combo)
        add_form_row(form, "Mic channel", self.channel_spin)
        add_form_row(form, "Output", self.output_combo)
        add_form_row(form, "Sample rate", self.rate_combo)
        add_form_row(form, "Block size", self.block_combo)
        add_form_row(form, "Driver buffer", self.latency_combo)
        form.addRow(refresh)
        layout.addWidget(box)

        # ── Master ───────────────────────────────────────────────────────
        master = QGroupBox("Master")
        mform = form_layout(parent=master)
        self.bypass_check = QCheckBox("Bypass whole chain")
        self.monitor_check = QCheckBox("Send to output")
        self.monitor_check.setChecked(True)
        self.monitor_check.setToolTip("Untick to keep analysing without sending any sound out.")
        self.output_gain = LabeledSlider("", from_=-24.0, to=12.0, value=0.0, decimals=1)
        mform.addRow(self.bypass_check)
        mform.addRow(self.monitor_check)
        add_form_row(mform, "Output gain (dB)", self.output_gain)
        layout.addWidget(master)

        # ── Meters ───────────────────────────────────────────────────────
        meters = QGroupBox("Meters")
        meter_form = form_layout(parent=meters)
        self.in_meter = LevelMeter()
        self.out_meter = LevelMeter()
        self.cpu_label = mono_label("-")
        self.latency_label = mono_label("-")
        self.latency_detail = mono_label("")
        self.xrun_label = mono_label("0")
        add_form_row(meter_form, "Input", self.in_meter)
        add_form_row(meter_form, "Output", self.out_meter)
        add_form_row(meter_form, "DSP load", self.cpu_label)
        add_form_row(meter_form, "Latency", self.latency_label)
        add_form_row(meter_form, "", self.latency_detail)
        add_form_row(meter_form, "Dropouts", self.xrun_label)
        layout.addWidget(meters)

        layout.addWidget(InfoLabel(
            "Use headphones: a microphone feeding speakers in the same room will howl.", wraplength=300))
        layout.addStretch(1)
        self.error_label = QLabel("")

    def refresh_devices(self) -> str | None:
        """Fill the device lists. Returns an error message when sounddevice is unusable."""
        keep_in, keep_out = self.input_combo.currentData(), self.output_combo.currentData()
        try:
            self._inputs, self._outputs, default_in, default_out = list_devices()
        except Exception as exc:  # PortAudio missing, no devices...
            return f"Could not list audio devices: {exc}"
        for combo, devices, keep, default in (
            (self.input_combo, self._inputs, keep_in, default_in),
            (self.output_combo, self._outputs, keep_out, default_out),
        ):
            combo.blockSignals(True)
            combo.clear()
            for d in devices:
                combo.addItem(d.label(), d.index)
            wanted = keep if keep is not None else default
            pos = combo.findData(wanted)
            combo.setCurrentIndex(pos if pos >= 0 else 0)
            combo.blockSignals(False)
        self._update_channels()
        return None

    def _update_channels(self) -> None:
        device = next((d for d in self._inputs if d.index == self.input_combo.currentData()), None)
        if device is not None:
            self.channel_spin.setMaximum(max(1, device.max_input))

    def select(self, input_name: str | None, output_name: str | None) -> None:
        """Re-select saved devices by name (indexes change between sessions)."""
        for combo, name in ((self.input_combo, input_name), (self.output_combo, output_name)):
            if name:
                pos = combo.findText(name)
                if pos >= 0:
                    combo.setCurrentIndex(pos)

    def settings(self) -> StreamSettings:
        return StreamSettings(
            input_device=self.input_combo.currentData(),
            output_device=self.output_combo.currentData(),
            sample_rate=int(self.rate_combo.currentData()),
            block_size=int(self.block_combo.currentData()),
            input_channel=int(self.channel_spin.value()),
            latency=self.latency_combo.currentText(),
        )

    def set_stream_controls_enabled(self, enabled: bool) -> None:
        for w in (self.input_combo, self.output_combo, self.channel_spin, self.rate_combo,
                  self.block_combo, self.latency_combo):
            w.setEnabled(enabled)

    def show_latency(self, report: LatencyReport, running: bool) -> None:
        if running:
            self.latency_label.setText(f"{report.total_ms:.1f} ms mic to output")
            self.latency_detail.setText(
                f"driver in {report.input_ms:.1f} + out {report.output_ms:.1f}"
                f" + effects {report.chain_ms:.1f}  (block {report.block_ms:.1f})")
        else:
            self.latency_label.setText("- (start to measure)")
            self.latency_detail.setText(f"effects add {report.chain_ms:.1f} ms")
