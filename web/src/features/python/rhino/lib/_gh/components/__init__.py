"""The component registry: how a Grasshopper component is written as a Python function, and how the evaluator
finds it.

    from . import component, P, Unsupported

    @component("Addition", inputs=[P("A", "number"), P("B", "number")], outputs=["Result"],
               names=("Addition",))
    def addition(a, b):
        return a + b

See the package docstring (_gh/__init__.py) for the full contract. Families are imported at the bottom of this
file: maths, sets, vector and script. A family file adds its own components with the same decorator.
"""

# how an input or output of a component is read: one item at a time, the whole list at once, or the whole tree
ACCESS = ("item", "list", "tree")


class Unsupported(Exception):
    """Raised by a component (or its variant) that is not built: the object is reported as an unknown component
    with this message, and everything downstream is skipped. Use it instead of a wrong answer."""


class P(object):
    """An input of a component.

    name:     the input's name (the report and a script's variable use it)
    access:   "item" (the function is called once per item, see core.py), "list" (the whole branch's list) or
              "tree" (the whole DataTree, once per call)
    default:  the value used when the input has no data at all (it becomes one item in {0})
    hint:     the type the input converts its items to (convert.HINTS), e.g. "number" turns the text "1.5" into 1.5
    optional: an input with no data is passed as None (or []/an empty tree) and the component still runs
    """

    __slots__ = ("name", "access", "default", "hint", "optional")

    def __init__(self, name, access="item", default=None, hint=None, optional=False):
        if access not in ACCESS:
            raise ValueError("access must be one of %s, not %r" % (ACCESS, access))
        self.name = name
        self.access = access
        self.default = default
        self.hint = hint
        self.optional = optional

    def __repr__(self):
        return "P(%r, %r)" % (self.name, self.access)


class Ctx(object):
    """What a component that asks for it (ctx=True, dynamic=True) is told about the object it runs for."""

    def __init__(self, name, nickname, inputs, outputs, expression=None, script=None, run_scripts=True):
        self.name = name
        self.nickname = nickname
        self.inputs = list(inputs)      # the input nicknames, in order
        self.outputs = list(outputs)    # the output nicknames, in order
        self.expression = expression    # an Expression object's text, else None
        self.script = script            # {"language", "code"} for a script object, else None
        self.run_scripts = run_scripts
        self.warnings = []

    def warn(self, message):
        """A warning on the object: the run goes on, and the object's report shows it."""
        self.warnings.append(str(message))


class Entry(object):
    """A registered component. Built by the decorator; read by core.py."""

    def __init__(self, fn, name, names, inputs, outputs, type_ids, variable, dynamic, ctx):
        self.fn = fn
        self.name = name
        self.names = tuple(names)
        self.inputs = list(inputs)
        self.outputs = list(outputs)
        self.type_ids = tuple(t.lower() for t in type_ids)
        self.variable = variable
        self.dynamic = dynamic
        self.ctx = ctx or dynamic
        self.script = False


_BY_NAME = {}
_BY_ID = {}
ENTRIES = []


def component(name, inputs=(), outputs=(), names=None, type_ids=(), variable=False, dynamic=False, ctx=False):
    """Registers the decorated function as the component `name`.

    inputs:    P(...) objects, one per input, in the file's order
    outputs:   the output names, in order (a list of names only; the file's nicknames are reported)
    names:     the typeName values this component is found by (default: (name,))
    type_ids:  optional GUIDs (the file's typeId); a typeId match wins over a name match
    variable:  the function gets ONE argument: a list of (nickname, DataTree) pairs, one per input port of the file.
               Inputs are trees; the call is made once. Use for Merge, Entwine and the like.
    dynamic:   the inputs are the file's own ports (named by nickname, access from the file); implies ctx.
    ctx:       the function's first argument is a Ctx (name, inputs, outputs, expression, script, warn()).

    The function returns one value per output (a tuple when there is more than one output, the value itself when
    there is one), or a DataTree for a tree result. See _gh/__init__.py.
    """

    def deco(fn):
        entry = Entry(fn, name, names or (name,), inputs, outputs, type_ids, variable, dynamic, ctx)
        for n in entry.names:
            if n in _BY_NAME:
                raise ValueError("component name %r is registered twice" % n)
            _BY_NAME[n] = entry
        for t in entry.type_ids:
            _BY_ID[t] = entry
        ENTRIES.append(entry)
        return fn

    return deco


def find(type_id, type_name):
    """The registered component for a file's object: by typeId when one is registered for it, else by typeName."""
    if type_id and str(type_id).lower() in _BY_ID:
        return _BY_ID[str(type_id).lower()]
    return _BY_NAME.get(type_name)


def registered_names():
    """Every registered typeName, sorted (for the ledger and the docs)."""
    return sorted(_BY_NAME)


from . import curve, display, maths, mesh, script, sets, surface, transform, vector  # noqa: E402,F401  (the families register on import)
