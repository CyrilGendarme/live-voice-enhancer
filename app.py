"""Live Voice Enhancer: run with `python app.py`."""

import sys

import src.gui  # noqa: F401 - puts libs/tkinter-ui-kit on sys.path when not pip-installed
from src.gui.main_window import main

if __name__ == "__main__":
    sys.exit(main())
