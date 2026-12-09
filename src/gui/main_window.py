"""Main window: I/O on the left, the chain in the middle, the selected module on the right."""

from __future__ import annotations

import json
import logging
import sys
from pathlib import Path

from PyQt6.QtCore import QSettings, Qt, QTimer
from PyQt6.QtWidgets import QApplication, QFileDialog, QMessageBox, QSplitter, QVBoxLayout, QWidget

from qt_ui_kit import AppShell, LogView, LogViewHandler, apply_theme, set_variant

from src.engine.audio_engine import AudioEngine
from src.engine.chain import Chain

from .chain_panel import ChainPanel
from .file_processor import FileProcessorDialog
from .io_panel import IOPanel
from .module_editor import ModuleEditor

logger = logging.getLogger(__name__)

APP_NAME = "Live Voice Enhancer"
VERSION = "0.1.0"
ROOT = Path(__file__).resolve().parents[2]
PRESETS_DIR = ROOT / "presets"
DEFAULT_PRESET = PRESETS_DIR / "clean_voice.json"
STATE_DIR = Path.home() / ".live-voice-enhancer"
LAST_CHAIN = STATE_DIR / "last_chain.json"


class MainWindow(AppShell):
    def __init__(self) -> None:
        super().__init__(APP_NAME, version=VERSION)
        self.chain = Chain()
        self.engine = AudioEngine(self.chain)
        self.qsettings = QSettings("live-voice-enhancer", "live-voice-enhancer")

        self.io_panel = IOPanel()
        self.chain_panel = ChainPanel(self.chain)
        self.editor = ModuleEditor()
        self.log_view = LogView(height=6)

        splitter = QSplitter(Qt.Orientation.Horizontal)
        splitter.addWidget(self.io_panel)
        splitter.addWidget(self.chain_panel)
        splitter.addWidget(self.editor)
        splitter.setStretchFactor(0, 0)
        splitter.setStretchFactor(1, 1)
        splitter.setStretchFactor(2, 2)
        splitter.setSizes([320, 340, 520])

        central = QWidget()
        layout = QVBoxLayout(central)
        layout.setContentsMargins(12, 12, 12, 12)
        vertical = QSplitter(Qt.Orientation.Vertical)
        vertical.addWidget(splitter)
        vertical.addWidget(self.log_view)
        vertical.setStretchFactor(0, 1)
        vertical.setSizes([600, 120])
        layout.addWidget(vertical)
        self.set_central(central)

        # Header buttons are added right to left.
        self.add_header_button("Save preset", self.save_preset, variant=None)
        self.add_header_button("Process file…", self.open_file_processor, variant=None)
        self.add_header_button("Load preset", self.load_preset, variant=None)
        self.start_button = self.add_header_button("Start", self.toggle_stream, variant="success")

        handler = LogViewHandler(self.log_view)
        handler.setFormatter(logging.Formatter("%(asctime)s  %(message)s", "%H:%M:%S"))
        logging.getLogger().addHandler(handler)
        logging.getLogger().setLevel(logging.INFO)

        self.chain_panel.module_selected.connect(self.editor.show_module)
        self.chain_panel.chain_changed.connect(self._on_chain_changed)
        self.editor.module_changed.connect(self.chain_panel.refresh_item)
        self.editor.module_changed.connect(lambda _m: self._show_latency())
        self.io_panel.bypass_check.toggled.connect(self._on_bypass)
        self.io_panel.monitor_check.toggled.connect(lambda on: setattr(self.engine, "monitor", on))
        self.io_panel.output_gain.value_changed.connect(
            lambda db: setattr(self.chain, "output_gain", 10 ** (db / 20.0)))

        self._meter_timer = QTimer(self)
        self._meter_timer.timeout.connect(self._update_meters)
        self._meter_timer.start(40)
        self._readout_timer = QTimer(self)
        self._readout_timer.timeout.connect(self.editor.refresh_readouts)
        self._readout_timer.start(200)
        self._last_error = None

        error = self.io_panel.refresh_devices()
        if error:
            logger.error(error)
        self._restore()

    # ── Stream ───────────────────────────────────────────────────────────
    def toggle_stream(self) -> None:
        if self.engine.running:
            self.engine.stop()
        else:
            try:
                self.engine.start(self.io_panel.settings())
            except Exception as exc:
                logger.error("Could not start audio: %s", exc)
                QMessageBox.warning(self, APP_NAME, f"Could not start audio:\n{exc}")
        running = self.engine.running
        self.start_button.setText("Stop" if running else "Start")
        set_variant(self.start_button, "danger" if running else "success")
        self.io_panel.set_stream_controls_enabled(not running)
        self.set_status("Live." if running else "Stopped.")
        self._show_latency()

    def _show_latency(self) -> None:
        if not self.engine.running:
            self.chain.sample_rate = int(self.io_panel.rate_combo.currentData())
            self.engine.settings.sample_rate = self.chain.sample_rate
        self.io_panel.show_latency(self.engine.latency(), self.engine.running)

    def _update_meters(self) -> None:
        e = self.engine
        decay = 0.85
        if not e.running:
            e.input_peak *= decay
            e.output_peak *= decay
        self.io_panel.in_meter.set_level(e.input_peak)
        self.io_panel.out_meter.set_level(e.output_peak)
        if e.running:
            self.io_panel.cpu_label.setText(
                f"{e.cpu_load * 100:.0f} % of block time (worst {e.cpu_peak * 100:.0f} %)")
            self.io_panel.xrun_label.setText(str(e.xruns))
        if self.chain.last_error is not None and self.chain.last_error != self._last_error:
            self._last_error = self.chain.last_error
            logger.error(self._last_error[1])
            self.chain_panel.rebuild(select=self.chain_panel.current_module())

    def _on_bypass(self, on: bool) -> None:
        self.chain.bypass = on
        self.set_status("Bypassed." if on else ("Live." if self.engine.running else "Stopped."))

    def _on_chain_changed(self) -> None:
        self._save_last_chain()
        self._show_latency()

    # ── Files ────────────────────────────────────────────────────────────
    def open_file_processor(self) -> None:
        if getattr(self, "_file_dialog", None) is None:
            self._file_dialog = FileProcessorDialog(self.chain.to_dict, self)
        self._file_dialog.show()
        self._file_dialog.raise_()
        self._file_dialog.activateWindow()

    # ── Presets ──────────────────────────────────────────────────────────
    def save_preset(self) -> None:
        PRESETS_DIR.mkdir(exist_ok=True)
        path, _ = QFileDialog.getSaveFileName(self, "Save preset", str(PRESETS_DIR), "Preset (*.json)")
        if not path:
            return
        if not path.endswith(".json"):
            path += ".json"
        self.chain.save(Path(path))
        logger.info("Preset saved: %s", path)

    def load_preset(self) -> None:
        path, _ = QFileDialog.getOpenFileName(self, "Load preset", str(PRESETS_DIR), "Preset (*.json)")
        if path:
            self._load_chain(Path(path))

    def _load_chain(self, path: Path) -> None:
        try:
            warnings = self.chain.load(path)
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            logger.error("Could not load %s: %s", path, exc)
            return
        for w in warnings:
            logger.warning(w)
        modules = self.chain.modules
        self.chain_panel.rebuild(select=modules[0] if modules else None)
        logger.info("Loaded %s (%d modules)", path.name, len(modules))
        self._save_last_chain()
        self._show_latency()

    def _save_last_chain(self) -> None:
        try:
            STATE_DIR.mkdir(exist_ok=True)
            self.chain.save(LAST_CHAIN)
        except OSError as exc:
            logger.warning("Could not save the chain: %s", exc)

    # ── Window state ─────────────────────────────────────────────────────
    def _restore(self) -> None:
        geometry = self.qsettings.value("geometry")
        if geometry is not None:
            self.restoreGeometry(geometry)
        else:
            self.resize(1280, 800)
        self.io_panel.select(self.qsettings.value("input"), self.qsettings.value("output"))
        for key, combo in (("rate", self.io_panel.rate_combo), ("block_size", self.io_panel.block_combo)):
            value = self.qsettings.value(key)
            if value is not None and combo.findData(int(value)) >= 0:
                combo.setCurrentIndex(combo.findData(int(value)))
        channel = self.qsettings.value("channel")
        if channel is not None:
            self.io_panel.channel_spin.setValue(int(channel))
        latency = self.qsettings.value("latency")
        if latency in [self.io_panel.latency_combo.itemText(i) for i in range(self.io_panel.latency_combo.count())]:
            self.io_panel.latency_combo.setCurrentText(latency)
        self._load_chain(LAST_CHAIN if LAST_CHAIN.exists() else DEFAULT_PRESET)
        self._show_latency()

    def closeEvent(self, event) -> None:  # noqa: N802, ANN001 (Qt API)
        self.engine.stop()
        self._save_last_chain()
        q = self.qsettings
        q.setValue("geometry", self.saveGeometry())
        q.setValue("input", self.io_panel.input_combo.currentText())
        q.setValue("output", self.io_panel.output_combo.currentText())
        q.setValue("rate", self.io_panel.rate_combo.currentData())
        q.setValue("block_size", self.io_panel.block_combo.currentData())
        q.setValue("channel", self.io_panel.channel_spin.value())
        q.setValue("latency", self.io_panel.latency_combo.currentText())
        super().closeEvent(event)


def main() -> int:
    app = QApplication(sys.argv)
    apply_theme(app)
    window = MainWindow()
    window.show()
    return app.exec()
