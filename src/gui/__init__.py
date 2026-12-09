"""PyQt6 GUI built on the shared qt_ui_kit (git submodule in libs/tkinter-ui-kit)."""

import sys as _sys
from pathlib import Path as _Path

# Make the kit importable even when it was not pip-installed
# (pip install -e "libs/tkinter-ui-kit[qt]"), like the other projects do.
_UI_KIT_DIR = _Path(__file__).resolve().parents[2] / "libs" / "tkinter-ui-kit"
if _UI_KIT_DIR.is_dir() and str(_UI_KIT_DIR) not in _sys.path:
    _sys.path.insert(0, str(_UI_KIT_DIR))
