"""Dialog: apply the current effect chain to an audio file and export the result."""

from __future__ import annotations

import logging
import threading
from pathlib import Path
from typing import Any

from PyQt6.QtWidgets import (
    QCheckBox,
    QDialog,
    QDoubleSpinBox,
    QFileDialog,
    QGroupBox,
    QHBoxLayout,
    QLineEdit,
    QProgressBar,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from qt_ui_kit import AudioPreviewPlayer, InfoLabel, accent_button, call_in_ui, form_layout, hbox, set_role
from qt_ui_kit.widgets.layout import add_form_row

from src.engine.offline import (
    INPUT_FILTER,
    OUTPUT_FORMATS,
    RenderCancelled,
    RenderOptions,
    RenderResult,
    default_output_path,
    render_file,
)

from .help_icon import with_help

logger = logging.getLogger(__name__)

HELP = {
    "input": "The recording to process: wav, flac, ogg, mp3 or aiff. Stereo files stay stereo "
             "(each channel gets its own copy of the chain).",
    "output": "Where to save the result. The extension picks the format: "
              + ", ".join(OUTPUT_FORMATS) + ". wav/flac are saved in 24-bit.",
    "tail": "Silence added at the end so reverb and echo tails are not cut off. 0 keeps the exact length.",
    "compensate": "Removes the delay the chain adds (pitch shifter) so the processed file lines up with "
                  "the original, e.g. to put it back under a video.",
    "normalize": "Scales the result so its loudest peak lands exactly at this level.",
}


class FileProcessorDialog(QDialog):
    def __init__(self, chain_snapshot, parent: QWidget | None = None) -> None:  # noqa: ANN001
        super().__init__(parent)
        self.setWindowTitle("Process an audio file")
        self.resize(640, 620)
        #: Callable returning the chain settings to use (read when Process is pressed).
        self._chain_snapshot = chain_snapshot
        self._cancel = threading.Event()
        self._worker: threading.Thread | None = None

        layout = QVBoxLayout(self)
        layout.addWidget(InfoLabel(
            "Runs the effect chain, exactly as it is set in the main window, on a file instead of "
            "the microphone, then saves the result. The live stream is not affected.", wraplength=600))

        files = QGroupBox("Files")
        form = form_layout(parent=files)
        self.input_edit = QLineEdit()
        browse_in = QPushButton("Browse…")
        browse_in.clicked.connect(self._browse_input)
        self.output_edit = QLineEdit()
        browse_out = QPushButton("Browse…")
        browse_out.clicked.connect(self._browse_output)
        add_form_row(form, with_help("Input file", HELP["input"]), hbox(self.input_edit, browse_in))
        add_form_row(form, with_help("Save as", HELP["output"]), hbox(self.output_edit, browse_out))
        layout.addWidget(files)

        options = QGroupBox("Options")
        oform = form_layout(parent=options)
        self.tail_spin = QDoubleSpinBox()
        self.tail_spin.setRange(0.0, 30.0)
        self.tail_spin.setValue(2.0)
        self.tail_spin.setSuffix(" s")
        self.compensate_check = QCheckBox("Remove the chain's delay")
        self.compensate_check.setChecked(True)
        self.normalize_check = QCheckBox("Normalize peak to")
        self.normalize_spin = QDoubleSpinBox()
        self.normalize_spin.setRange(-30.0, 0.0)
        self.normalize_spin.setValue(-1.0)
        self.normalize_spin.setSuffix(" dBFS")
        self.normalize_spin.setEnabled(False)
        self.normalize_check.toggled.connect(self.normalize_spin.setEnabled)
        add_form_row(oform, with_help("Tail", HELP["tail"]), self.tail_spin)
        oform.addRow(with_help(self.compensate_check, HELP["compensate"]))
        row = QHBoxLayout()
        row.addWidget(with_help(self.normalize_check, HELP["normalize"]))
        row.addWidget(self.normalize_spin)
        row.addStretch(1)
        oform.addRow(row)
        layout.addWidget(options)

        self.progress = QProgressBar()
        self.progress.setRange(0, 1000)
        self.progress.setValue(0)
        self.process_button = accent_button("Process", on_click=self._start)
        self.cancel_button = QPushButton("Cancel")
        self.cancel_button.setEnabled(False)
        self.cancel_button.clicked.connect(self._cancel.set)
        layout.addLayout(hbox(self.progress, self.process_button, self.cancel_button))
        self.result_label = InfoLabel("", wraplength=600)
        layout.addWidget(self.result_label)

        self.original_player = AudioPreviewPlayer("Original")
        self.processed_player = AudioPreviewPlayer("Processed")
        layout.addWidget(self.original_player)
        layout.addWidget(self.processed_player)
        layout.addStretch(1)

    # ── Files ────────────────────────────────────────────────────────────
    def _browse_input(self) -> None:
        start = self.input_edit.text() or str(Path.home())
        path, _ = QFileDialog.getOpenFileName(self, "Audio file to process", start, INPUT_FILTER)
        if path:
            self.set_input(Path(path))

    def set_input(self, path: Path) -> None:
        self.input_edit.setText(str(path))
        self.output_edit.setText(str(default_output_path(path)))
        self.original_player.load_audio(path)

    def _browse_output(self) -> None:
        start = self.output_edit.text() or str(Path.home())
        filters = ";;".join(f"{ext[1:].upper()} (*{ext})" for ext in OUTPUT_FORMATS)
        path, _ = QFileDialog.getSaveFileName(self, "Save processed file as", start, filters)
        if path:
            if Path(path).suffix.lower() not in OUTPUT_FORMATS:
                path += ".wav"
            self.output_edit.setText(path)

    # ── Processing ───────────────────────────────────────────────────────
    def options(self) -> RenderOptions:
        return RenderOptions(
            tail_s=self.tail_spin.value(),
            compensate_latency=self.compensate_check.isChecked(),
            normalize_dbfs=self.normalize_spin.value() if self.normalize_check.isChecked() else None,
        )

    def _start(self) -> None:
        source, target = self.input_edit.text().strip(), self.output_edit.text().strip()
        if not source or not Path(source).is_file():
            self._show_result("Choose an existing input file first.", "danger")
            return
        if not target:
            target = str(default_output_path(Path(source)))
            self.output_edit.setText(target)
        chain_data = self._chain_snapshot()
        options = self.options()
        self._cancel.clear()
        self._set_busy(True)
        self._show_result(f"Processing with {sum(m['enabled'] for m in chain_data['modules'])} active modules…", None)
        self.processed_player.stop()
        self._worker = threading.Thread(
            target=self._run, args=(chain_data, Path(source), Path(target), options), daemon=True)
        self._worker.start()

    def _run(self, chain_data: dict[str, Any], source: Path, target: Path, options: RenderOptions) -> None:
        try:
            result = render_file(chain_data, source, target, options,
                                 progress=lambda f: call_in_ui(self._on_progress, f), cancel=self._cancel)
        except RenderCancelled:
            call_in_ui(self._on_done, None, "Cancelled.")
        except Exception as exc:
            logger.exception("File processing failed")
            call_in_ui(self._on_done, None, f"Failed: {exc}")
        else:
            call_in_ui(self._on_done, result, None)

    def _on_progress(self, fraction: float) -> None:
        self.progress.setValue(int(fraction * 1000))

    def _on_done(self, result: RenderResult | None, error: str | None) -> None:
        self._set_busy(False)
        if result is None:
            self.progress.setValue(0)
            self._show_result(error or "", "danger")
            return
        text = (f"Saved {result.output_path.name}: {result.duration_s:.1f} s, {result.channels} ch, "
                f"{result.sample_rate} Hz, peak {result.peak_dbfs:.1f} dBFS.")
        if result.clipped:
            text += " The result went over 0 dBFS and was clipped: add a limiter or tick Normalize."
        self._show_result(text, "warning" if result.clipped else "success")
        logger.info(text)
        self.processed_player.load_audio(result.output_path)

    def _set_busy(self, busy: bool) -> None:
        self.process_button.setEnabled(not busy)
        self.cancel_button.setEnabled(busy)

    def _show_result(self, text: str, role: str | None) -> None:
        self.result_label.setText(text)
        set_role(self.result_label, role)

    def closeEvent(self, event) -> None:  # noqa: N802, ANN001 (Qt API)
        self._cancel.set()
        self.original_player.stop()
        self.processed_player.stop()
        super().closeEvent(event)
