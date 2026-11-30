"""Eto.Forms: the dialogs and controls a Rhino script builds with Eto, shown in the editor.

A dialog's controls are read when ShowModal is called. Then ONE editor dialog (a vs layout dialog) is
shown with them in the order the layout gives: rows top to bottom, cells left to right, a nested
layout as a block at its place. The DefaultButton and AbortButton become the dialog's OK and Cancel
buttons. The values and events are kept in step with the editor's dialog after each event: a Click
runs the button's handlers, a change runs the control's changed handlers, and a handler may read the
other controls or call Close(result), which ends the dialog with that result.

Not the same as Eto, and why:
- Show() is modal too: Rodeo has no dialogs that stay open while the script runs.
- A Slider is a number field; a ColorPicker, DateTimePicker, Spinner, ProgressBar show their value as
  text; an ImageView is an empty frame; a GridView's rows are text lines; a TabControl shows each page
  under its title, one after another; a GroupBox is its title over its contents; a RadioButtonList is
  a list where one item is chosen; a ComboBox is a drop-down list.
- Sizes, padding and spacing are not used: the editor lays the controls out.
Anything not listed here is shown as a label that says what it is.
"""

import enum as _enum

import vs as _vs

from Eto.Drawing import Color, Padding, Point, Size, Font, SystemColors, SystemFont

_OK = 1
_CANCEL = 2
_FIRST_ID = 100


class EventArgs(object):
    """The arguments of an event that carries nothing."""

    Empty = None


class _Event(object):
    """An event: handlers added and removed with += and -=, run by the control with fire(sender, args)."""

    def __init__(self):
        self.handlers = []

    def __iadd__(self, handler):
        self.handlers.append(handler)
        return self

    def __isub__(self, handler):
        if handler in self.handlers:
            self.handlers.remove(handler)
        return self

    def fire(self, sender, args=None):
        for h in list(self.handlers):
            h(sender, args if args is not None else EventArgs())


class Orientation(_enum.IntEnum):
    Horizontal = 0
    Vertical = 1


class VerticalAlignment(_enum.IntEnum):
    Stretch = 0
    Top = 1
    Center = 2
    Bottom = 3


class HorizontalAlignment(_enum.IntEnum):
    Stretch = 0
    Left = 1
    Center = 2
    Right = 3


class DialogResult(_enum.IntEnum):
    """What a dialog closed with, as Eto names them. None is no result (the dialog was closed)."""

    None_ = 0
    Ok = 1
    Cancel = 2
    Abort = 3
    Retry = 4
    Ignore = 5
    Yes = 6
    No = 7


class Keys(_enum.IntEnum):
    """Keys a script may name. Rodeo's editor sends Enter to the default button and Escape to the abort button."""

    None_ = 0
    Enter = 13
    Escape = 27
    Space = 32


class Binding(object):
    """Binding.Delegate[type, type](function): a function that gives a list item's text or key."""

    class _Delegates(object):
        def __getitem__(self, types):
            return _DelegateBinding

    Delegate = _Delegates()


class _DelegateBinding(object):
    """A binding made from a function of the item."""

    def __init__(self, function):
        self.function = function

    def __call__(self, item):
        return self.function(item)


def _text_of(item, binding=None):
    """An item's text: from its text binding when there is one, its Text or the item itself."""
    if binding is not None:
        return str(binding(item))
    if isinstance(item, ListItem):
        return item.Text
    if hasattr(item, "Text") and not callable(getattr(item, "Text")):
        return str(item.Text)
    return str(item)


class ListItem(object):
    """A line of a list: its text, its key and a tag."""

    def __init__(self, text="", key=None, tag=None):
        self.Text = str(text)
        self.Key = key if key is not None else self.Text
        self.Tag = tag


class _Items(object):
    """The items of a list, drop-down or grid: Add, Insert, Remove, Clear, Count, and iteration."""

    def __init__(self):
        self._items = []

    def Add(self, item):
        self._items.append(item)
        return len(self._items) - 1

    def Insert(self, index, item):
        self._items.insert(int(index), item)

    def Remove(self, item):
        if item in self._items:
            self._items.remove(item)

    def RemoveAt(self, index):
        del self._items[int(index)]

    def Clear(self):
        self._items = []

    @property
    def Count(self):
        return len(self._items)

    def __len__(self):
        return len(self._items)

    def __iter__(self):
        return iter(self._items)

    def __getitem__(self, index):
        return self._items[index]


class _Control(object):
    """What every control has: enabled and visible flags, a tag, the size and font (kept, not drawn), its events."""

    _label = "Control"

    def __init__(self):
        self.Enabled = True
        self.Visible = True
        self.Tag = None
        self.ToolTip = ""
        self.Font = None
        self.BackgroundColor = None
        self.TextColor = None
        self.Size = None
        self.Width = None
        self.Height = None
        self.Parent = None
        self._item = None
        self._seen = None
        self.Shown = _Event()
        self.Closed = _Event()

    def _rows(self):
        """The rows this control holds (a container's contents), or None for a control that is one item."""
        return None


class Label(_Control):
    """A line of text."""

    _label = "Label"

    def __init__(self, text=""):
        _Control.__init__(self)
        self.Text = str(text)
        self.TextAlignment = None


class TextBox(_Control):
    """A line of text the person edits. TextChanged runs when it changes."""

    _label = "TextBox"

    def __init__(self, text=""):
        _Control.__init__(self)
        self.Text = str(text)
        self.PlaceholderText = ""
        self.ReadOnly = False
        self.TextChanged = _Event()


class PasswordBox(TextBox):
    """A line of text shown as dots."""

    _label = "PasswordBox"


class TextArea(TextBox):
    """Several lines of text."""

    _label = "TextArea"
    AcceptsReturn = True
    AcceptsTab = False
    Wrap = False


class NumericUpDown(_Control):
    """A number the person types or steps. Value, MinValue, MaxValue, DecimalPlaces; ValueChanged runs on change."""

    _label = "NumericUpDown"

    def __init__(self, value=0.0):
        _Control.__init__(self)
        self.Value = float(value)
        self.MinValue = None
        self.MaxValue = None
        self.Increment = 1.0
        self.DecimalPlaces = 0
        self.ValueChanged = _Event()

    def _integer(self):
        return int(self.DecimalPlaces or 0) == 0


class NumericStepper(NumericUpDown):
    """The same as NumericUpDown in Eto's older name."""

    _label = "NumericStepper"


class Slider(NumericUpDown):
    """Shown as a number field: MinValue to MaxValue, the value kept within them."""

    _label = "Slider"

    def __init__(self, value=0):
        NumericUpDown.__init__(self, value)
        self.MinValue = 0
        self.MaxValue = 100
        self.DecimalPlaces = 0


class CheckBox(_Control):
    """A tick box: Checked, and CheckedChanged when it changes."""

    _label = "CheckBox"

    def __init__(self, text=""):
        _Control.__init__(self)
        self.Text = str(text)
        self.Checked = False
        self.ThreeState = False
        self.CheckedChanged = _Event()


class RadioButton(CheckBox):
    """A round button. Shown as a tick box: radio buttons with one parent are not grouped in the editor."""

    _label = "RadioButton"


class RadioButtonList(_Control):
    """A list of choices where one is chosen: SelectedIndex, Items; shown as a list box."""

    _label = "RadioButtonList"

    def __init__(self, items=None):
        _Control.__init__(self)
        self.Items = _Items()
        self.SelectedIndex = -1
        self.SelectedIndexChanged = _Event()
        self.Orientation = Orientation.Vertical
        for t in items or []:
            self.Items.Add(ListItem(t) if not isinstance(t, ListItem) else t)
        if self.Items.Count:
            self.SelectedIndex = 0

    @property
    def SelectedValue(self):
        return self.Items[self.SelectedIndex].Key if 0 <= self.SelectedIndex < self.Items.Count else None


class DropDown(_Control):
    """A drop-down list: Items, SelectedIndex, SelectedValue, SelectedIndexChanged."""

    _label = "DropDown"

    def __init__(self):
        _Control.__init__(self)
        self.Items = _Items()
        self.SelectedIndex = -1
        self.DataStore = None
        self.ItemTextBinding = None
        self.ItemKeyBinding = None
        self.SelectedIndexChanged = _Event()

    @property
    def SelectedValue(self):
        return self.Items[self.SelectedIndex].Key if 0 <= self.SelectedIndex < self.Items.Count else None

    @property
    def SelectedKey(self):
        return self.SelectedValue


class ComboBox(DropDown):
    """A drop-down list with the choices typed in as well: shown as a drop-down list."""

    _label = "ComboBox"
    Text = ""


class ListBox(_Control):
    """A list of items: Items, DataStore (with ItemTextBinding), SelectedIndex, SelectedValue, SelectionMode."""

    _label = "ListBox"

    def __init__(self):
        _Control.__init__(self)
        self.Items = _Items()
        self.DataStore = None
        self.ItemTextBinding = None
        self.ItemKeyBinding = None
        self.SelectedIndex = -1
        self.SelectionMode = "Single"
        self.SelectedIndexChanged = _Event()
        self.SelectedValueChanged = _Event()
        self._picked = []

    @property
    def SelectedValue(self):
        return self.Items[self.SelectedIndex].Key if 0 <= self.SelectedIndex < self.Items.Count else None

    @property
    def SelectedValues(self):
        """The keys of every item chosen (as of the last event or pull)."""
        return [self.Items[i].Key for i in self._picked if 0 <= i < self.Items.Count]

    @property
    def SelectedIndices(self):
        return list(self._picked)


class Button(_Control):
    """A button: Text, and Click (sender, args) when it is pressed."""

    _label = "Button"

    def __init__(self, text=""):
        _Control.__init__(self)
        self.Text = str(text)
        self.Click = _Event()
        self.Image = None


class ImageView(_Control):
    """A picture. Not read from a file: an empty frame of the size given."""

    _label = "ImageView"

    def __init__(self):
        _Control.__init__(self)
        self.Image = None


class ColorPicker(_Control):
    """A colour. Shown as its value in hex (a label)."""

    _label = "ColorPicker"

    def __init__(self, color=None):
        _Control.__init__(self)
        self.Value = color if color is not None else Color(0, 0, 0)
        self.ValueChanged = _Event()


class DateTimePicker(_Control):
    """A date and time. Shown as its value in text."""

    _label = "DateTimePicker"

    def __init__(self):
        _Control.__init__(self)
        self.Value = None
        self.ValueChanged = _Event()


class Spinner(_Control):
    """A busy indicator. Shown as a line of text."""

    _label = "Spinner"

    def __init__(self):
        _Control.__init__(self)
        self.Enabled = False

    def Start(self):
        pass

    def Stop(self):
        pass


class ProgressBar(_Control):
    """A progress bar. Shown as a line of text with its value as a percentage."""

    _label = "ProgressBar"

    def __init__(self):
        _Control.__init__(self)
        self.Value = 0
        self.MinValue = 0
        self.MaxValue = 100


class GridColumn(object):
    """A column of a GridView: HeaderText, and DataCell (a Binding or None: the item's text is used)."""

    def __init__(self, header_text="", data_cell=None):
        self.HeaderText = str(header_text)
        self.DataCell = data_cell


class GridView(_Control):
    """A table of rows: DataStore (items), Columns. Shown as one text line for each row."""

    _label = "GridView"

    def __init__(self):
        _Control.__init__(self)
        self.DataStore = None
        self.Columns = _Items()
        self.SelectedRow = -1

    def _lines(self):
        lines = []
        for item in self.DataStore or []:
            cells = []
            for col in self.Columns:
                binding = getattr(col, "DataCell", None)
                if binding is not None and callable(binding):
                    cells.append(str(binding(item)))
                else:
                    cells.append(_text_of(item))
            lines.append("  |  ".join(cells) if cells else _text_of(item))
        return lines


class Separator(_Control):
    """A dividing line."""

    _label = "Separator"


class Panel(_Control):
    """A container of one control or one layout."""

    _label = "Panel"

    def __init__(self):
        _Control.__init__(self)
        self.Content = None

    def _rows(self):
        return _rows_of(self.Content)


class Scrollable(Panel):
    """A container that scrolls: shown as its content."""

    _label = "Scrollable"


class GroupBox(Panel):
    """A group: its Text over its content."""

    _label = "GroupBox"

    def __init__(self, text=""):
        Panel.__init__(self)
        self.Text = str(text)

    def _rows(self):
        return [[Label(self.Text)]] + _rows_of(self.Content)


class TabPage(Panel):
    """A page of a TabControl: its Text over its content."""

    _label = "TabPage"

    def __init__(self, text=""):
        Panel.__init__(self)
        self.Text = str(text)

    def _rows(self):
        return [[Label(self.Text)]] + _rows_of(self.Content)


class TabControl(_Control):
    """A set of pages: Pages, one after another under their titles."""

    _label = "TabControl"

    def __init__(self):
        _Control.__init__(self)
        self.Pages = []
        self.SelectedIndex = 0

    def _rows(self):
        rows = []
        for page in self.Pages:
            rows.extend(page._rows())
        return rows


# ---- layouts -----------------------------------------------------------------------------------------

class _Layout(object):
    """A layout: rows of cells. Cells are controls, nested layouts or None (a spacer)."""

    def __init__(self):
        self.Padding = Padding(0)
        self.Spacing = Size(0, 0)
        self.Enabled = True

    def _rows(self):
        return []


class TableCell(object):
    """A cell of a TableRow: its Control (or None for a space)."""

    def __init__(self, control=None, scale=False):
        self.Control = control
        self.ScaleWidth = bool(scale)


class TableRow(object):
    """A row of a TableLayout: its Cells, one TableCell or a control for each."""

    def __init__(self, *cells):
        self.Cells = []
        for c in cells:
            self.Cells.append(c if isinstance(c, TableCell) else TableCell(c))
        self.ScaleHeight = False


class TableLayout(_Layout):
    """Rows of cells: Rows (TableRow objects, or lists of controls), in the order given."""

    def __init__(self, *args):
        _Layout.__init__(self)
        self.Rows = _Items()
        for r in args:
            if isinstance(r, (Padding, Size)):
                continue
            self.Rows.Add(r if isinstance(r, TableRow) else TableRow(*(r if isinstance(r, (list, tuple)) else [r])))

    def _rows(self):
        return [[c.Control for c in row.Cells] for row in self.Rows]


class StackLayoutItem(object):
    """An item of a StackLayout: its Control, or a layout, and whether it Expands."""

    def __init__(self, control=None, expand=False):
        self.Control = control
        self.Expand = bool(expand)


class StackLayout(_Layout):
    """Items one after another, down (Vertical) or across (Horizontal)."""

    def __init__(self):
        _Layout.__init__(self)
        self.Items = _Items()
        self.Orientation = Orientation.Vertical

    def _rows(self):
        items = [i.Control if isinstance(i, StackLayoutItem) else i for i in self.Items]
        if self.Orientation == Orientation.Horizontal:
            return [items]
        return [[i] for i in items]


class DynamicLayout(_Layout):
    """Rows added one at a time: AddRow, AddSeparateRow, Add, BeginVertical/EndVertical, BeginHorizontal/EndHorizontal."""

    def __init__(self):
        _Layout.__init__(self)
        self._stack = [[]]
        self._open = None

    def _current(self):
        return self._stack[-1]

    def AddRow(self, *cells):
        """A new row of these cells (None is a space). Returns the layout."""
        self._current().append(list(cells))
        self._open = None
        return self

    def AddSeparateRow(self, *cells):
        return self.AddRow(*cells)

    def Add(self, cell):
        """Adds a cell to the row being built, or starts one."""
        if self._open is None:
            self._open = []
            self._current().append(self._open)
        self._open.append(cell)
        return self

    def BeginVertical(self, padding=None, spacing=None, *args):
        block = _Block(vertical=True)
        self._open = None
        self._current().append([block])
        self._stack.append(block.rows)
        return self

    def EndVertical(self):
        self._stack.pop()
        self._open = None
        return self

    def BeginHorizontal(self, padding=None, spacing=None, *args):
        block = _Block(vertical=False)
        self._open = None
        self._current().append([block])
        self._stack.append(block.rows)
        return self

    def EndHorizontal(self):
        self._stack.pop()
        self._open = None
        return self

    def BeginGroup(self, *args):
        return self.BeginVertical()

    def EndGroup(self, *args):
        return self.EndVertical()

    def _rows(self):
        return self._stack[0]


class _Block(object):
    """A nested layout made by BeginVertical or BeginHorizontal: its rows, down or across."""

    def __init__(self, vertical):
        self.rows = []
        self.vertical = vertical

    def _rows(self):
        if self.vertical:
            return self.rows
        return [[c for row in self.rows for c in row]]


def _rows_of(content):
    """The rows of a container's content: a layout's rows, a control as one cell, None as none."""
    if content is None:
        return []
    if isinstance(content, (_Layout, _Block)):
        return content._rows()
    return [[content]]


# ---- the editor's dialog ---------------------------------------------------------------------------

_NUMBER_KINDS = (NumericUpDown,)


def _display(c):
    """The text a control without an editor control of its own is shown as."""
    if isinstance(c, Label):
        return c.Text
    if isinstance(c, Button):
        return c.Text
    if isinstance(c, ColorPicker):
        return "Colour: %s" % (c.Value.ToHex() if isinstance(c.Value, Color) else c.Value)
    if isinstance(c, DateTimePicker):
        return "Date and time: %s" % (c.Value,)
    if isinstance(c, Spinner):
        return "Working..."
    if isinstance(c, ProgressBar):
        span = (c.MaxValue or 100) - (c.MinValue or 0) or 1
        return "Progress: %d%%" % int(round(100.0 * ((c.Value or 0) - (c.MinValue or 0)) / span))
    if isinstance(c, GridView):
        return "\n".join(c._lines()) or "(no rows)"
    return "%s (not drawn: Rodeo has no %s)" % (type(c).__name__, type(c).__name__)


def _texts(c):
    """The texts of a list's items: from its DataStore when it has one and no Items, else its Items."""
    binding = c.ItemTextBinding
    items = list(c.Items) if c.Items.Count or c.DataStore is None else list(c.DataStore)
    return [_text_of(i, binding) for i in items]


class _Mapper(object):
    """Makes the editor's controls for the Eto controls of a dialog, and keeps their values in step."""

    def __init__(self, d, skip):
        self.d = d
        self.skip = skip
        self.next = _FIRST_ID
        self.bound = []
        self.by_item = {}
        self.seen = {}
        self.first_done = False

    def _new_id(self):
        self.next += 1
        return self.next - 1

    def leaf(self, c):
        """The editor's control for one Eto control (its item id)."""
        i = self._new_id()
        c._item = i
        self.bound.append(c)
        self.by_item[i] = c
        d = self.d
        if isinstance(c, TextBox) and not isinstance(c, TextArea):
            if isinstance(c, PasswordBox):
                _vs.CreateEditPassword(d, i, 30)
            else:
                _vs.CreateEditText(d, i, c.Text, 30)
            _vs.SetItemText(d, i, c.Text)
            if c.ReadOnly:
                _vs.SetTextEditable(d, i, False)
        elif isinstance(c, TextArea):
            _vs.CreateEditTextBox(d, i, c.Text, 40, 6)
            if c.ReadOnly:
                _vs.SetTextEditable(d, i, False)
        elif isinstance(c, NumericUpDown):
            if c._integer():
                _vs.CreateEditInteger(d, i, int(c.Value))
            else:
                _vs.CreateEditReal(d, i, 1, float(c.Value))
        elif isinstance(c, CheckBox):
            _vs.CreateCheckBox(d, i, c.Text)
            _vs.SetBooleanItem(d, i, bool(c.Checked))
        elif isinstance(c, (ListBox, RadioButtonList)):
            multi = isinstance(c, ListBox) and str(c.SelectionMode).lower() == "multiple"
            n = max(1, min(len(_texts(c)), 12)) if isinstance(c, ListBox) else max(1, min(c.Items.Count, 12))
            if multi:
                _vs.CreateListBoxN(d, i, 30, n, True)
            else:
                _vs.CreateListBox(d, i, 30, n)
            texts = _texts(c) if isinstance(c, ListBox) else [it.Text for it in c.Items]
            for t in texts:
                _vs.AddChoice(d, i, t)
        elif isinstance(c, (DropDown, ComboBox)):
            _vs.CreatePullDownMenu(d, i, 30)
            for t in _texts(c):
                _vs.AddChoice(d, i, t)
        elif isinstance(c, Button):
            _vs.CreatePushButton(d, i, c.Text)
        elif isinstance(c, ImageView):
            _vs.CreateImageControl(d, i, 0, 0)
        elif isinstance(c, Separator):
            _vs.CreateSeparator(d, i)
        else:
            _vs.CreateStaticText(d, i, _display(c))
        self.seen[i] = self._value(c)
        return i

    def _value(self, c):
        if isinstance(c, TextBox):
            return c.Text
        if isinstance(c, NumericUpDown):
            return c.Value
        if isinstance(c, CheckBox):
            return bool(c.Checked)
        if isinstance(c, (ListBox, RadioButtonList, DropDown)):
            return c.SelectedIndex
        return None

    def pull(self):
        """The editor's values copied into the Eto controls; the ids whose values changed."""
        changed = []
        d = self.d
        for c in self.bound:
            i = c._item
            if isinstance(c, TextBox):
                c.Text = _vs.GetItemText(d, i)
            elif isinstance(c, NumericUpDown):
                ok, v = _vs.GetEditReal(d, i, 1) if not c._integer() else (True, float(_vs.GetEditInteger(d, i)[1]))
                if ok:
                    c.Value = int(round(v)) if c._integer() else v
            elif isinstance(c, CheckBox):
                c.Checked = bool(_vs.GetBooleanItem(d, i))
            elif isinstance(c, (ListBox, RadioButtonList, DropDown)):
                c.SelectedIndex = _vs.GetSelectedChoiceIndex(d, i, 0)
                if isinstance(c, ListBox):
                    c._picked = _all_chosen(d, i)
            now = self._value(c)
            if now != self.seen.get(i):
                changed.append(i)
            self.seen[i] = now
        return changed

    def push(self):
        """The Eto controls' values copied into the editor's controls."""
        d = self.d
        for c in self.bound:
            i = c._item
            if isinstance(c, TextBox):
                _vs.SetItemText(d, i, c.Text)
            elif isinstance(c, NumericUpDown):
                if c._integer():
                    _vs.SetEditInteger(d, i, int(round(c.Value)))
                else:
                    _vs.SetEditReal(d, i, 1, float(c.Value))
            elif isinstance(c, CheckBox):
                _vs.SetBooleanItem(d, i, bool(c.Checked))
            elif isinstance(c, (ListBox, RadioButtonList, DropDown)):
                for k in range(len(_texts(c)) if isinstance(c, ListBox) else c.Items.Count):
                    _vs.SelectChoice(d, i, k, False)
                if 0 <= c.SelectedIndex:
                    _vs.SelectChoice(d, i, c.SelectedIndex, True)
            elif isinstance(c, Label):
                _vs.SetItemText(d, i, c.Text)
            self.seen[i] = self._value(c)

    def fire_changes(self, ids):
        """Runs the changed handlers of the controls whose values changed."""
        for i in ids:
            c = self.by_item.get(i)
            if c is None:
                continue
            if isinstance(c, TextBox):
                c.TextChanged.fire(c)
            elif isinstance(c, NumericUpDown):
                c.ValueChanged.fire(c)
            elif isinstance(c, CheckBox):
                c.CheckedChanged.fire(c)
            elif isinstance(c, ListBox):
                c.SelectedIndexChanged.fire(c)
                c.SelectedValueChanged.fire(c)
            elif isinstance(c, (RadioButtonList, DropDown)):
                c.SelectedIndexChanged.fire(c)


def _all_chosen(d, i):
    """Every chosen index of a list in the editor's dialog, in order."""
    out = []
    at = 0
    while True:
        k = _vs.GetSelectedChoiceIndex(d, i, at)
        if k < 0:
            return out
        out.append(k)
        at = k + 1


def _place_cell(m, cell, below, right):
    """Places one cell: a control, or a layout or container as a block. (top, bottom) item ids, or None."""
    if cell is None:
        return None
    if isinstance(cell, (_Layout, _Block)) or (isinstance(cell, _Control) and cell._rows() is not None):
        rows = cell._rows()
        return _place_rows(m, rows, below, right)
    if id(cell) in m.skip:
        return None
    i = m.leaf(cell)
    if below is not None:
        _vs.SetBelowItem(m.d, below, i)
    elif right is not None:
        _vs.SetRightItem(m.d, right, i)
    elif not m.first_done:
        _vs.SetFirstLayoutItem(m.d, i)
        m.first_done = True
    return (i, i)


def _place_rows(m, rows, below, right):
    """Places rows under `below` (or the top) and the first cell right of `right`. (top, bottom) or None."""
    top = None
    anchor = below
    for r, row in enumerate(rows):
        row_top = None
        row_anchor = None
        prev = None
        for cell in row:
            if row_anchor is None and prev is None:
                res = _place_cell(m, cell, anchor if r > 0 or below is not None else None, right if r == 0 else None)
            else:
                res = _place_cell(m, cell, None, prev)
            if res is None:
                continue
            first, bottom = res
            if row_top is None:
                row_top = first
                row_anchor = bottom
            prev = first
        if row_top is not None:
            if top is None:
                top = row_top
            anchor = row_anchor
    if top is None:
        return None
    return (top, anchor)


# ---- the windows ------------------------------------------------------------------------------------

class Form(_Control):
    """A window: Title, Content (a layout or a control), ClientSize, Padding, Resizable, DefaultButton,
    AbortButton; ShowModal(parent) runs it until Close(result); Closed when it closes."""

    _label = "Form"

    def __class_getitem__(cls, item):
        return cls

    def __init__(self):
        _Control.__init__(self)
        self.Title = ""
        self.Padding = Padding(0)
        self.Resizable = False
        self.ClientSize = None
        self.Content = None
        self.DefaultButton = None
        self.AbortButton = None
        self.Location = None
        self.Minimizable = False
        self.Maximizable = False
        self._closed = False
        self._result = None

    def Close(self, result=None):
        """Ends the dialog. result is what ShowModal returns."""
        self._closed = True
        self._result = result

    def ShowModal(self, parent=None):
        """Shows the dialog and waits until it is closed. Returns what Close was given (None when it wasn't)."""
        return self._run()

    def Show(self):
        """Shown and waited for, as ShowModal (Rodeo has no dialogs that stay open): returns None."""
        self._run()
        return None

    def _run(self):
        self._closed = False
        self._result = None
        ok_text = self.DefaultButton.Text if self.DefaultButton is not None else "OK"
        cancel_text = self.AbortButton.Text if self.AbortButton is not None else ""
        d = _vs.CreateLayout(str(self.Title or ""), False, ok_text, cancel_text)
        skip = set(id(x) for x in (self.DefaultButton, self.AbortButton) if x is not None)
        m = _Mapper(d, skip)
        _place_rows(m, _rows_of(self.Content), None, None)

        def handler(item, data):
            if item == 12255:
                m.push()
                return 0
            if item == 12256:
                return 0
            m.fire_changes(m.pull())
            if item == _OK:
                if self.DefaultButton is not None:
                    self.DefaultButton.Click.fire(self.DefaultButton)
                else:
                    self.Close(True)
            elif item == _CANCEL:
                if self.AbortButton is not None:
                    self.AbortButton.Click.fire(self.AbortButton)
                if not self._closed:
                    self.Close(None)
            elif item in m.by_item and isinstance(m.by_item[item], Button):
                m.by_item[item].Click.fire(m.by_item[item])
            m.push()
            return _OK if self._closed else 0

        _vs.RunLayoutDialog(d, handler)
        self.Closed.fire(self)
        return self._result


class Dialog(Form):
    """A dialog: a Form that is shown modally. Dialog[bool] is the same class with a result type given."""

    _label = "Dialog"


class UITimer(object):
    """A timer. Rodeo runs no timers in a dialog: Start and Stop keep the state; Elapsed is never raised."""

    def __init__(self):
        self.Interval = 1.0
        self.Elapsed = _Event()
        self.Running = False

    def Start(self):
        self.Running = True

    def Stop(self):
        self.Running = False


__all__ = [
    "Binding", "Button", "CheckBox", "ColorPicker", "ComboBox", "DateTimePicker", "Dialog", "DialogResult",
    "DropDown", "DynamicLayout", "EventArgs", "Form", "GridColumn", "GridView", "GroupBox", "HorizontalAlignment",
    "ImageView", "Keys", "Label", "ListBox", "ListItem", "NumericStepper", "NumericUpDown", "Orientation",
    "Panel", "PasswordBox", "ProgressBar", "RadioButton", "RadioButtonList", "Scrollable", "Separator",
    "Slider", "Spinner", "StackLayout", "StackLayoutItem", "TabControl", "TabPage", "TableCell", "TableLayout",
    "TableRow", "TextArea", "TextBox", "UITimer", "VerticalAlignment",
]
