"""_gh: the Grasshopper evaluator. It solves a Grasshopper definition, read by web/packages/grasshopper/src and written
as JSON by web/scripts/gh-json.ts, and gives a report of every object's status and outputs.

    from _gh import solve
    report = solve(definition_json, overrides={"<object id>": 5}, run_scripts=True, full=False)

Modules:
  tree.py        DataTree (the data tree) and its operations: flatten, graft, simplify, reverse, trim, shift_paths,
                 flip, merge, entwine, map_paths, prepend.
  convert.py     Values (Colour, Opaque), the conversion table (convert(value, hint)), text_of, to_json, from_json.
  params.py      Persistent values from a file (value_of), the hint of a floating parameter, Value List literals.
  core.py        solve(): the graph, the order, the matching and the report.
  components/    The registry (component, P, Unsupported, Ctx, find) and the families: maths, sets, vector, script.

Status of an object in the report:
  "ok"                 it ran (warnings, if any, are in its messages)
  "warning"            a required input had no data: "Input parameter X failed to collect data"; its outputs are empty
  "error"              an exception in the component; the message names it. Its outputs are empty.
  "skipped"            an input comes from an object that did not run, or it is disabled, or it is a script under
                       run_scripts=False. Everything downstream of a non-ok object is skipped the same way.
  "unknown component"  no evaluator for it yet (listed by typeName in report["unknown"]), or a variant that is not built
  "cycle"              (in a loop of wires: "error" on the object, "skipped" on the objects that depend on it)
The report: {"objects": [ {id, name, nickname, kind, status, messages, outputs:[{key, nickname, branches:[{path,
count, first}]}], shows?} ], "order": [ids], "counts": {status: n}, "unknown": {typeName: n}}. With full=True each
branch also has "items" (text), "values" (to_json) and "path_list".

=== Registering a component ==========================================================================

    from . import component, P, Unsupported   (inside components/*.py; see components/__init__.py)

    @component(name, inputs=[P(...), ...], outputs=[names], names=(typeNames...), type_ids=(GUIDs...),
               variable=False, dynamic=False, ctx=False)
    def f(a, b): ...

  1. name:       the component's name. names: the typeName values it is found by (default (name,)).
  2. inputs:     P(name, access, default=None, hint=None, optional=False). access is "item" (called once per item),
                 "list" (the whole branch's list) or "tree" (the whole DataTree, once per call). hint converts each
                 item (convert.HINTS): P("A", "item", hint="number") turns the text "1.5" into 1.5.
  3. outputs:    the output names, in order. Return one value (one output) or a tuple (several). A Python list is a
                 list of items; a DataTree is merged in as it is; None is nothing.
  4. variable=True: the function gets one argument, a list of (nickname, DataTree) pairs (one per file port), once.
  5. dynamic=True:  inputs and outputs come from the file's own ports (named by nickname, access from the file);
                 the function gets ctx first. ctx=True gives ctx first for a fixed component.
  6. Unsupported("why") makes the object an "unknown component" with that text; any other exception is "error".

  A component is found by typeId first (when registered with type_ids), else by typeName (names).

Worked example (this is the whole of a component family file):

    from . import component, P
    from Rhino.Geometry import Point3d

    @component("Construct Point", inputs=[P("X coordinate", "item", hint="number"),
                                          P("Y coordinate", "item", hint="number"),
                                          P("Z coordinate", "item", hint="number", default=0.0, optional=True)],
               outputs=["Point"])
    def construct_point(x, y, z):
        return Point3d(x, y, z or 0.0)

  Solve a definition with it. Inputs: X is a Number Slider (value 3) and Y a Panel with the text "4", Z is wired
  from nothing. The Panel's "4" is text; the input's hint converts it to 4.0. Z has no data but is optional: it
  is passed as its default, 0.0. The object is "ok" and its output is one item, (3, 4, 0), at path {0}.
  With X = the list 1, 2, 3 (a list in {0}), the call runs three times (the item rule), and the output is the
  list of three points in {0}.

=== Matching (the rules core.py implements) ==========================================================

  - Item and list inputs are matched by branch index: call k takes branch k of each input (an input with fewer
    branches repeats its last branch). A tree input is passed whole to every call.
  - Driving path of call k = the longest path among its matched branches (the first input wins a tie).
  - Item inputs within a call: longest-list rule (J = the longest item list; a shorter list's last item repeats).
  - Output placement for call (k, j): an item goes to the driving path; a list goes to the driving path when J is 1,
    else to driving + (j,) (Divide Curve over a list of curves gives {0;0}, {0;1}, ...); a DataTree is merged as it is.
  - A call with no item or list input (tree inputs only) has no driving path: its list goes to {0}.
  - Merge and Entwine are variable components (the tree rules above are not needed for them).

=== Conversions (convert.py) ==========================================================================
  text -> number "1.5"->1.5; number -> integer (truncated); number/integer <-> boolean (nonzero is True); text from
  any value; text "1,2,3" -> point or vector; point <-> vector (same numbers); Line is a curve. Other pairs fail:
  the item is dropped with the warning "Data conversion failed from X to Y".
"""

from .convert import Colour, Opaque, convert, from_json, text_of, to_json  # noqa: E402,F401
from .core import solve  # noqa: E402,F401
from .tree import DataTree, GH_Path, parse_path, path_text  # noqa: E402,F401

__all__ = ["solve", "DataTree", "GH_Path", "parse_path", "path_text", "Colour", "Opaque", "convert", "text_of", "to_json", "from_json"]
