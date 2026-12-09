"""Middle panel: the chain as a list (drag to reorder, tick to enable) and its edit buttons."""

from __future__ import annotations

from PyQt6.QtCore import Qt, pyqtSignal
from PyQt6.QtWidgets import (
    QAbstractItemView,
    QComboBox,
    QGroupBox,
    QListWidget,
    QListWidgetItem,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from qt_ui_kit import accent_button, danger_button, dim_label, hbox

from src.dsp import MODULE_TYPES, Module, create_module
from src.engine.chain import Chain

from .help_icon import HelpIcon

CATEGORY_ORDER = ("Dynamics", "Filter", "Character", "Pitch", "Time", "Analysis", "Other")


class ChainPanel(QGroupBox):
    module_selected = pyqtSignal(object)  # Module | None
    chain_changed = pyqtSignal()

    def __init__(self, chain: Chain, parent: QWidget | None = None) -> None:
        super().__init__("Effect chain", parent)
        self.chain = chain
        layout = QVBoxLayout(self)

        self.type_combo = QComboBox()
        types = sorted(MODULE_TYPES.values(),
                       key=lambda c: (CATEGORY_ORDER.index(c.category) if c.category in CATEGORY_ORDER else 99,
                                      c.display_name))
        for cls in types:
            self.type_combo.addItem(f"{cls.category}  ·  {cls.display_name}", cls.type_name)
            self.type_combo.setItemData(self.type_combo.count() - 1, cls.description, Qt.ItemDataRole.ToolTipRole)
        self.type_help = HelpIcon()
        self.type_combo.currentIndexChanged.connect(self._update_type_help)
        self._update_type_help()
        add = accent_button("Add", on_click=self._add)
        layout.addLayout(hbox(self.type_combo, self.type_help, add))

        layout.addWidget(dim_label("Input  ↓  (drag to reorder, tick to enable)"))
        self.list = QListWidget()
        self.list.setDragDropMode(QAbstractItemView.DragDropMode.InternalMove)
        self.list.setDefaultDropAction(Qt.DropAction.MoveAction)
        self.list.setSelectionMode(QAbstractItemView.SelectionMode.SingleSelection)
        self.list.model().rowsMoved.connect(self._on_rows_moved)
        self.list.itemChanged.connect(self._on_item_changed)
        self.list.currentItemChanged.connect(self._on_current_changed)
        layout.addWidget(self.list, 1)
        layout.addWidget(dim_label("↓  Output"))

        up = QPushButton("Up")
        up.clicked.connect(lambda: self._move(-1))
        down = QPushButton("Down")
        down.clicked.connect(lambda: self._move(1))
        dup = QPushButton("Duplicate")
        dup.clicked.connect(self._duplicate)
        remove = danger_button("Remove", on_click=self._remove)
        layout.addLayout(hbox(up, down, dup, None, remove))
        self.rebuild()

    def _update_type_help(self) -> None:
        cls = MODULE_TYPES.get(self.type_combo.currentData())
        self.type_help.set_help(f"<b>{cls.display_name}</b><br>{cls.description}" if cls else "")

    # ── Helpers ──────────────────────────────────────────────────────────
    def _module_of(self, item: QListWidgetItem | None) -> Module | None:
        if item is None:
            return None
        uid = item.data(Qt.ItemDataRole.UserRole)
        return next((m for m in self.chain.modules if m.uid == uid), None)

    def _label(self, module: Module) -> str:
        delay_ms = module.latency_samples() / self.chain.sample_rate * 1000.0
        return f"{module.title()}   (+{delay_ms:.1f} ms)" if delay_ms > 0 else module.title()

    def current_module(self) -> Module | None:
        return self._module_of(self.list.currentItem())

    def rebuild(self, select: Module | None = None) -> None:
        self.list.blockSignals(True)
        self.list.clear()
        for module in self.chain.modules:
            item = QListWidgetItem(self._label(module))
            item.setData(Qt.ItemDataRole.UserRole, module.uid)
            item.setToolTip(module.description)
            item.setFlags(item.flags() | Qt.ItemFlag.ItemIsUserCheckable | Qt.ItemFlag.ItemIsDragEnabled)
            item.setFlags(item.flags() & ~Qt.ItemFlag.ItemIsDropEnabled)
            item.setCheckState(Qt.CheckState.Checked if module.enabled else Qt.CheckState.Unchecked)
            self.list.addItem(item)
            if module is select:
                self.list.setCurrentItem(item)
        self.list.blockSignals(False)
        self.module_selected.emit(self.current_module())

    def refresh_item(self, module: Module) -> None:
        for row in range(self.list.count()):
            item = self.list.item(row)
            if item.data(Qt.ItemDataRole.UserRole) == module.uid:
                self.list.blockSignals(True)
                item.setText(self._label(module))
                item.setCheckState(Qt.CheckState.Checked if module.enabled else Qt.CheckState.Unchecked)
                self.list.blockSignals(False)

    # ── Actions ──────────────────────────────────────────────────────────
    def _add(self) -> None:
        module = create_module(self.type_combo.currentData())
        current = self.list.currentRow()
        index = current + 1 if current >= 0 else len(self.chain.modules)
        self.chain.insert(index, module)
        self.rebuild(select=module)
        self.chain_changed.emit()

    def _remove(self) -> None:
        module = self.current_module()
        if module is None:
            return
        row = self.list.currentRow()
        self.chain.remove(module)
        remaining = self.chain.modules
        self.rebuild(select=remaining[min(row, len(remaining) - 1)] if remaining else None)
        self.chain_changed.emit()

    def _move(self, delta: int) -> None:
        module = self.current_module()
        if module is None:
            return
        self.chain.move(module, self.chain.modules.index(module) + delta)
        self.rebuild(select=module)
        self.chain_changed.emit()

    def _duplicate(self) -> None:
        module = self.current_module()
        if module is None:
            return
        copy = create_module(module.type_name, module.enabled, dict(module.params))
        self.chain.insert(self.chain.modules.index(module) + 1, copy)
        self.rebuild(select=copy)
        self.chain_changed.emit()

    # ── List signals ─────────────────────────────────────────────────────
    def _on_rows_moved(self, *_args) -> None:  # noqa: ANN002
        by_uid = {m.uid: m for m in self.chain.modules}
        ordered = [by_uid[self.list.item(r).data(Qt.ItemDataRole.UserRole)] for r in range(self.list.count())]
        self.chain.reorder(ordered)
        self.chain_changed.emit()

    def _on_item_changed(self, item: QListWidgetItem) -> None:
        module = self._module_of(item)
        if module is not None:
            enabled = item.checkState() == Qt.CheckState.Checked
            if enabled != module.enabled:
                module.enabled = enabled
                self.chain_changed.emit()
                self.module_selected.emit(self.current_module())

    def _on_current_changed(self, current: QListWidgetItem | None, _previous) -> None:  # noqa: ANN001
        self.module_selected.emit(self._module_of(current))
