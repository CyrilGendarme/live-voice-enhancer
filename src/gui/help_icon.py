"""A small "?" badge that shows its help text as soon as the mouse is over it."""

from __future__ import annotations

from PyQt6.QtCore import Qt
from PyQt6.QtGui import QCursor
from PyQt6.QtWidgets import QHBoxLayout, QLabel, QToolTip, QWidget

from qt_ui_kit.theme import ACCENT, BG_INPUT, BORDER, FG_DIM, FG_BRIGHT, SPACE_XS

SIZE = 16


class HelpIcon(QLabel):
    def __init__(self, text: str = "", parent: QWidget | None = None) -> None:
        super().__init__("?", parent)
        self.setFixedSize(SIZE, SIZE)
        self.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.setCursor(QCursor(Qt.CursorShape.WhatsThisCursor))
        self.setStyleSheet(
            f"QLabel {{ color: {FG_DIM}; background: {BG_INPUT}; border: 1px solid {BORDER};"
            f" border-radius: {SIZE // 2}px; font-size: 10px; font-weight: bold; padding: 0; }}"
            f"QLabel:hover {{ color: {FG_BRIGHT}; border-color: {ACCENT}; }}")
        self.set_help(text)

    def set_help(self, text: str) -> None:
        self.setToolTip(_wrap(text))
        self.setVisible(bool(text))

    def enterEvent(self, event) -> None:  # noqa: N802, ANN001 (Qt API)
        # Show at once instead of after Qt's tooltip delay.
        if self.toolTip():
            QToolTip.showText(QCursor.pos(), self.toolTip(), self)
        super().enterEvent(event)


def _wrap(text: str) -> str:
    # Rich text makes Qt wrap long tooltips instead of one very wide line.
    if not text:
        return ""
    return f"<div style='max-width: 360px'>{text}</div>"


def with_help(widget: QWidget | str, text: str, stretch: bool = True) -> QWidget:
    """`widget` (or a label for a string) followed by a "?" with `text`, on one line."""
    row = QWidget()
    layout = QHBoxLayout(row)
    layout.setContentsMargins(0, 0, 0, 0)
    layout.setSpacing(SPACE_XS + 2)
    if isinstance(widget, str):
        widget = QLabel(widget)
    layout.addWidget(widget, 0 if stretch else 1)
    layout.addWidget(HelpIcon(text))
    if stretch:
        layout.addStretch(1)
    return row
