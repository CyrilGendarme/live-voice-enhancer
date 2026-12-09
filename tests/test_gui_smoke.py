"""Builds the window offscreen and drives the chain editor. Needs PyQt6 and the kit submodule."""

import os

import pytest

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
pytest.importorskip("PyQt6")

import src.gui  # noqa: E402,F401
pytest.importorskip("qt_ui_kit")

from PyQt6.QtWidgets import QApplication  # noqa: E402

from qt_ui_kit import apply_theme  # noqa: E402


@pytest.fixture(scope="module")
def app():
    application = QApplication.instance() or QApplication([])
    apply_theme(application)
    return application


@pytest.fixture
def window(app, tmp_path, monkeypatch):
    from src.gui import main_window

    monkeypatch.setattr(main_window, "STATE_DIR", tmp_path)
    monkeypatch.setattr(main_window, "LAST_CHAIN", tmp_path / "last_chain.json")
    w = main_window.MainWindow()
    yield w
    w.close()


def test_default_preset_loaded_and_editable(window):
    chain = window.chain
    assert len(chain.modules) > 3
    panel = window.chain_panel
    panel.list.setCurrentRow(1)
    module = panel.current_module()
    assert window.editor.module is module
    # Change the first float parameter through its control.
    param = next(p for p in module.PARAMS if p.kind == "float")
    control = window.editor._controls[param.name]
    control.spin.setValue(param.maximum)
    assert module.get_param(param.name) == pytest.approx(param.maximum)
    window.editor.refresh_readouts()


def test_add_move_duplicate_remove(window):
    panel = window.chain_panel
    chain = window.chain
    n = len(chain.modules)
    panel.list.setCurrentRow(0)
    panel.type_combo.setCurrentIndex(panel.type_combo.findData("reverb"))
    panel._add()
    assert len(chain.modules) == n + 1 and chain.modules[1].type_name == "reverb"
    panel._move(1)
    assert chain.modules[2].type_name == "reverb"
    panel._duplicate()
    assert [m.type_name for m in chain.modules[2:4]] == ["reverb", "reverb"]
    panel._remove()
    panel._remove()
    assert len(chain.modules) == n
    assert (window.editor.module is None) == (len(chain.modules) == 0)


def test_every_module_editor_builds(window):
    from src.dsp import MODULE_TYPES, create_module

    for type_name in MODULE_TYPES:
        module = create_module(type_name)
        module.prepare(48_000)
        window.editor.show_module(module)
        window.editor.refresh_readouts()
        window.editor._on_reset()


def test_every_parameter_and_io_field_has_help(window):
    from src.dsp import MODULE_TYPES, create_module
    from src.gui.help_icon import HelpIcon

    for type_name in MODULE_TYPES:
        module = create_module(type_name)
        window.editor.show_module(module)
        icons = window.editor._content.findChildren(HelpIcon)
        # one per parameter + the Enabled box, all with text
        assert len([i for i in icons if i.toolTip()]) >= len(module.PARAMS) + 1, type_name
    io_icons = window.io_panel.findChildren(HelpIcon)
    assert len(io_icons) >= 14 and all(i.toolTip() for i in io_icons)
    assert window.chain_panel.type_help.toolTip()


def test_process_file_dialog(window, tmp_path, app):
    import time

    import numpy as np
    sf = pytest.importorskip("soundfile")

    src = tmp_path / "take.wav"
    sf.write(str(src), 0.2 * np.sin(np.linspace(0, 2000, 24_000)), 48_000)
    window.open_file_processor()
    dialog = window._file_dialog
    dialog.set_input(src)
    assert dialog.output_edit.text().endswith("take_processed.wav")
    dialog.tail_spin.setValue(0.5)
    dialog._start()
    deadline = time.time() + 20
    while dialog.cancel_button.isEnabled() and time.time() < deadline:
        app.processEvents()
        time.sleep(0.01)
    assert (tmp_path / "take_processed.wav").is_file(), dialog.result_label.text()
    assert "Saved" in dialog.result_label.text()
    dialog.close()
