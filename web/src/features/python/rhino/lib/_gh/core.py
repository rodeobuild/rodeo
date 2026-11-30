"""The evaluator: a definition (the JSON gh-json.ts writes) in, a report out.

solve(definition, overrides=None, run_scripts=True, full=False) -> dict

Steps:
1. The graph. Every object is a node. An input port's sources are the ids of the output ports (or of the
   parameters and relays) it is wired from; a port with no sources uses its persistent values. Relays, panels and
   parameters with no ports take their sources from the wires into the object itself.
2. Order. A topological order over the object graph. Objects on a cycle get status "error" (the cycle is named);
   objects that depend on a cycle are "skipped".
3. Solve, in order, one object at a time (see _run). Overrides replace an object's output before anything runs.

Matching (the rules the components follow, see _call_component):
- Each input is an item, list or tree access (components/__init__.py P). A tree input is passed whole, once per call.
- The item and list inputs are matched by branch INDEX: call k takes branch k of each. An input with fewer
  branches repeats its last branch (the longest-list rule at the branch level). The driving path of call k is the
  longest path among the matched branches (the first wins a tie).
- Within a call, the item inputs are iterated with the LONGEST-LIST rule: J = the longest item list; call j takes
  item j of each item input, a shorter list repeats its last item. List inputs get the whole branch every time.
- Output placement, for a call with driving path p and iteration j (J calls in all):
    a single item      -> appended to branch p
    a list             -> its items appended to branch p when J == 1; to branch p + (j,) when J > 1
                          (Divide Curve over a list of curves gives {0;0}, {0;1}, ... as Grasshopper does)
    a DataTree         -> merged in as it is (its paths are the component's own)
    None               -> nothing
  A call with no item or list inputs (only tree inputs) has no driving path: its results are {0}, or as a DataTree.

Statuses: "ok", "warning" (a required input had no data: "Input parameter X failed to collect data"; the outputs
are empty), "error" (an exception in the component, with its message), "skipped" (an input comes from an object
that did not run, or the object is disabled, or it is a script with run_scripts off), "unknown component" (no
evaluator for it yet; the report lists these by typeName).
Anything other than "ok" upstream makes the object downstream "skipped", and the rest of the definition still runs.
"""

from . import params as _params
from .components import Ctx, Unsupported, find
from .convert import ConversionError, Colour, Opaque, convert, is_item, text_of, to_json, from_json
from .tree import DataTree, flatten, graft, path_text, reverse, simplify

FIRST_ITEMS = 5
SINK_NAMES = {"Scribble", "Group", "Sketch"}
SCRIPT_NAMES = {"GhPython Script", "Python Script"}
NOT_OK = {"warning", "error", "skipped", "unknown component", "cycle"}


def solve(definition, overrides=None, run_scripts=True, full=False):
    """Solves a definition (a dict as gh-json writes it). overrides: {object id: value} (a JSON value: a number,
    text, boolean, a list of items, a list of lists for branches, or {"point": [x, y, z]} and the like).
    run_scripts=False marks script components skipped (the census never runs a file's code). full=True adds
    every item of each output (text and JSON form) to the report."""
    if not isinstance(definition, dict) or "objects" not in definition:
        raise ValueError("solve: the definition has no objects (did the file read? %s)" % (
            definition.get("error") if isinstance(definition, dict) else type(definition).__name__))
    return _Solver(definition, overrides or {}, run_scripts, full).run()


def _override_tree(value):
    """An override value as a tree: a list of lists is one branch per inner list ({0}, {1}, ...), a list is one
    branch {0}, anything else one item in {0}."""
    if isinstance(value, DataTree):
        return value
    if isinstance(value, list) and value and all(isinstance(v, list) for v in value):
        t = DataTree()
        for i, inner in enumerate(value):
            t.extend([from_json(x) for x in inner], (i,))
        return t
    if isinstance(value, list):
        return DataTree.from_list([from_json(x) for x in value])
    if value is None:
        return DataTree()
    return DataTree.from_item(from_json(value))


class _SkipCall(Exception):
    """A call whose inputs could not be converted: its outputs are left out and the object carries a warning."""


def _holds_opaque(v):
    if isinstance(v, Opaque):
        return True
    if isinstance(v, DataTree):
        return any(_holds_opaque(x) for _, items in v for x in items)
    if not is_item(v):
        return any(_holds_opaque(x) for x in v)
    return False


def _path_of(raw):
    p = tuple(int(i) for i in (raw or []))
    return p if p else (0,)


class _Solver(object):
    def __init__(self, d, overrides, run_scripts, full):
        self.d = d
        self.overrides = {str(k): v for k, v in overrides.items()}
        self.run_scripts = run_scripts
        self.full = full
        self.nodes = {}
        self.file_index = {}
        self.providers = {}     # output key (port id, or object id for a port-less object) -> object id
        self.wires_to = {}      # object id -> the ids wired into the object itself
        self.outs = {}          # object id -> {output key: DataTree}
        self.status = {}        # object id -> status
        self.messages = {}      # object id -> [message]
        self.order = []
        self.unknown = {}
        self.shown = {}         # panel id -> summary of what it receives
        for i, o in enumerate(d.get("objects") or []):
            nid = str(o.get("id"))
            if nid in self.nodes:
                continue
            self.nodes[nid] = o
            self.file_index[nid] = i
            outputs = o.get("outputs") or []
            if outputs:
                for p in outputs:
                    self.providers[str(p.get("id"))] = nid
            else:
                self.providers[nid] = nid
        for w in d.get("wires") or []:
            self.wires_to.setdefault(str(w.get("to")), []).append(str(w.get("from")))

    # ---- the graph -----------------------------------------------------------------------------
    def _sources_of(self, nid):
        node = self.nodes[nid]
        ports = node.get("inputs") or []
        if ports:
            return [str(s) for p in ports for s in (p.get("sources") or [])]
        return self.wires_to.get(nid, [])

    def _order(self):
        deps = {}
        for nid in self.nodes:
            if nid in self.overrides:
                deps[nid] = set()
            else:
                deps[nid] = {self.providers[s] for s in self._sources_of(nid) if s in self.providers}
        indeg = {n: len(ds) for n, ds in deps.items()}
        users = {n: [] for n in deps}
        for n, ds in deps.items():
            for dnode in ds:
                users[dnode].append(n)
        ready = sorted([n for n in deps if indeg[n] == 0], key=lambda n: self.file_index[n])
        order = []
        while ready:
            n = ready.pop(0)
            order.append(n)
            for u in sorted(users[n], key=lambda x: self.file_index[x]):
                indeg[u] -= 1
                if indeg[u] == 0:
                    ready.append(u)
                    ready.sort(key=lambda x: self.file_index[x])
        left = [n for n in deps if n not in set(order)]
        left_set = set(left)
        for n in sorted(left, key=lambda x: self.file_index[x]):
            if self._on_cycle(n, deps, left_set):
                self._set(n, "cycle", "error", "this object feeds itself through a loop of wires")
            else:
                self._set(n, "depends on a cycle", "skipped", "an object it depends on is in a loop")
        return order

    def _on_cycle(self, start, deps, allowed):
        seen = set()
        stack = [x for x in deps[start] if x in allowed]
        while stack:
            x = stack.pop()
            if x == start:
                return True
            if x in seen:
                continue
            seen.add(x)
            stack.extend(y for y in deps[x] if y in allowed)
        return False

    def _set(self, nid, _why, status, message=None):
        self.status[nid] = status
        if message:
            self.messages.setdefault(nid, []).append(message)

    def _msg(self, nid, message):
        lst = self.messages.setdefault(nid, [])
        if message not in lst:
            lst.append(message)

    # ---- data from sources and values -----------------------------------------------------------
    def _from_sources(self, sources):
        """(tree, bad): the merged trees of the sources; bad when a source's object did not run ok."""
        tree = DataTree()
        bad = False
        for s in sources:
            owner = self.providers.get(s)
            if owner is None:
                continue
            if owner not in self.status or self.status[owner] != "ok":
                bad = True
                continue
            t = self.outs.get(owner, {}).get(s)
            if t is not None:
                for p, items in t:
                    tree.extend(items, p)
        return tree, bad

    def _values_tree(self, values):
        tree = DataTree()
        for v in values or []:
            tree.add(_params.value_of(v), _path_of(v.get("path")))
        return tree

    def _convert_tree(self, nid, tree, hint):
        """The tree with each item converted to hint; items that don't convert are dropped with a warning."""
        if hint in (None, "generic"):
            return tree
        out = DataTree()
        for p, items in tree:
            for it in items:
                try:
                    out.add(convert(it, hint), p)
                except ConversionError as e:
                    self._msg(nid, "Warning: %s" % e)
        return out

    def _modifiers(self, nid, tree, mods):
        if not mods:
            return tree
        if mods.get("expression"):
            tree = self._expression_modifier(nid, tree, mods["expression"])
        if mods.get("flatten"):
            tree = flatten(tree)
        elif mods.get("graft"):
            tree = graft(tree)
        if mods.get("simplify"):
            tree = simplify(tree)
        if mods.get("reverse"):
            tree = reverse(tree)
        return tree

    def _expression_modifier(self, nid, tree, text):
        from .components import maths  # the expression engine lives with the Expression components
        out = DataTree()
        for p, items in tree:
            for it in items:
                try:
                    out.add(maths.evaluate(text, {"x": it}), p)
                except Exception as e:  # an expression that doesn't evaluate keeps the item, with a warning
                    self._msg(nid, "Warning: expression modifier %r: %s" % (text, e))
                    out.add(it, p)
        return out

    # ---- the run -------------------------------------------------------------------------------
    def run(self):
        self.order = self._order()
        for nid in self.order:
            if nid in self.status:
                continue
            try:
                self._run(nid)
            except Exception as e:  # a bug in the evaluator must not stop the definition: it becomes this object's error
                self._set(nid, "internal", "error", "evaluator error: %s: %s" % (type(e).__name__, e))
        return self._report()

    def _run(self, nid):
        node = self.nodes[nid]
        name = node.get("typeName") or ""
        kind = node.get("kind") or ""
        if nid in self.overrides:
            self.outs[nid] = {nid: _override_tree(self.overrides[nid])}
            for p in node.get("outputs") or []:
                self.outs[nid][str(p.get("id"))] = self.outs[nid][nid] if str(p.get("id")) == nid else DataTree()
            self._set(nid, "override", "ok", "value set by the caller")
            return
        if node.get("enabled") is False:
            self._set(nid, "disabled", "skipped", "disabled: does not run")
            return
        if name in SINK_NAMES:
            self._set(nid, "display", "ok")
            return
        if kind == "panel":
            return self._panel(nid, node)
        if kind == "slider":
            return self._slider(nid, node)
        if kind == "toggle":
            return self._single(nid, DataTree.from_item(bool(node.get("toggle"))))
        if kind == "button":
            return self._single(nid, DataTree.from_item(False))
        if kind == "valuelist":
            return self._valuelist(nid, node)
        if kind == "colour":
            c = node.get("colour")
            if c is None:
                return self._single(nid, DataTree())
            return self._single(nid, DataTree.from_item(Colour(c.get("A", 255), c.get("R", 0), c.get("G", 0), c.get("B", 0))))
        if kind in ("relay", "param"):
            return self._pass_through(nid, node, kind)
        if kind == "cluster":
            self.unknown[name or "Cluster"] = self.unknown.get(name or "Cluster", 0) + 1
            self._set(nid, "cluster", "unknown component", "a cluster is not evaluated yet")
            return
        if kind == "scribble" or kind == "group":
            self._set(nid, "display", "ok")
            return
        return self._component(nid, node, name, kind)

    def _single(self, nid, tree):
        key = nid
        self.outs[nid] = {key: tree}
        self._set(nid, "value", "ok")

    def _slider(self, nid, node):
        s = node.get("slider") or {}
        value = s.get("value", 0)
        if s.get("integer"):
            tree = DataTree.from_item(int(round(float(value))))
        else:
            tree = DataTree.from_item(float(value))
        self._single(nid, tree)

    def _valuelist(self, nid, node):
        chosen = [c for c in node.get("choices") or [] if c.get("selected")]
        if not chosen:
            self._single(nid, DataTree())
            return
        self._single(nid, DataTree.from_item(_params.literal(chosen[0].get("expression", ""))))

    def _pass_through(self, nid, node, kind):
        """A relay, or a parameter fed from a source; a parameter with no source gives its persistent values."""
        sources = self.wires_to.get(nid, [])
        if sources:
            tree, bad = self._from_sources(sources)
            if bad:
                self._set(nid, "input", "skipped", "its input did not run")
                return
        else:
            tree = DataTree()
        if kind == "param":
            ports = node.get("outputs") or []
            values = ports[0].get("values") if ports else []
            if not sources:
                tree = self._values_tree(values)
                hint = _params.hint_of_param(node.get("typeName") or "")
                tree = self._convert_tree(nid, tree, hint)
        if kind == "relay" or sources or kind == "param":
            self.outs[nid] = {nid: tree}
        self._set(nid, "value", "ok")

    def _panel(self, nid, node):
        sources = self.wires_to.get(nid, [])
        if sources:
            tree, bad = self._from_sources(sources)
            if bad:
                self._set(nid, "input", "skipped", "its input did not run")
                return
            self.shown[nid] = self._summary(tree, full=self.full)
            self._set(nid, "shows", "ok")
            return
        lines = _params.panel_items(node.get("text") or "")
        tree = DataTree.from_list(lines) if lines else DataTree()
        self.outs[nid] = {nid: tree}
        self._set(nid, "text", "ok")

    def _component(self, nid, node, name, kind):
        script = node.get("script")
        if (kind == "script" or name in SCRIPT_NAMES) and script and script.get("language") in ("csharp", "vb"):
            label = "VB" if script.get("language") == "vb" else "C#"
            self._unknown(nid, name, "%s script components can't run in Rodeo" % label)
            return
        entry = find(node.get("typeId"), name)
        if entry is None:
            self._unknown(nid, name, "%s: no evaluator for this component yet" % (name or "unnamed component"))
            return
        if name in SCRIPT_NAMES and not self.run_scripts:
            self._set(nid, "script", "skipped", "scripts not run in the census")
            return
        ports_in = node.get("inputs") or []
        ports_out = node.get("outputs") or []
        out_nicks = [str(p.get("nickname") or p.get("name") or "") for p in ports_out]
        in_nicks = [str(p.get("nickname") or p.get("name") or "") for p in ports_in]
        ctx = None
        if entry.ctx:
            ctx = Ctx(name, node.get("nickname") or "", in_nicks, out_nicks,
                      expression=node.get("expression"), script=script if name in SCRIPT_NAMES else None,
                      run_scripts=self.run_scripts)
        entry.script = name in SCRIPT_NAMES
        if entry.dynamic:
            specs = [_dyn_spec(p) for p in ports_in]
            out_names = out_nicks
        else:
            specs = entry.inputs
            out_names = entry.outputs
        try:
            if entry.variable:
                self._call_variable(nid, node, entry, ctx, ports_in, ports_out)
            else:
                self._call_matched(nid, node, entry, ctx, specs, out_names, ports_in, ports_out)
        except Unsupported as e:
            self._unknown(nid, name, str(e) or "not built")
            self.outs.pop(nid, None)
            return
        except Exception as e:
            self.outs.pop(nid, None)
            self._set(nid, "call", "error", "%s: %s: %s" % (name, type(e).__name__, e))
            return
        if ctx is not None:
            for w in ctx.warnings:
                self._msg(nid, w)
        if self.status.get(nid) is None:
            self._set(nid, "call", "ok")

    def _unknown(self, nid, name, message):
        key = name or "(unnamed)"
        self.unknown[key] = self.unknown.get(key, 0) + 1
        self._set(nid, "unknown", "unknown component", message)

    def _input_trees(self, nid, node, ports_in, specs, tree_only_missing):
        """(trees, missing names, skipped name): the trees of the spec inputs, after modifiers and defaults."""
        trees = []
        missing = []
        for i, p in enumerate(specs):
            port = ports_in[i] if i < len(ports_in) else None
            if port is None:
                tree = DataTree()
            else:
                sources = [str(s) for s in (port.get("sources") or [])]
                if sources:
                    tree, bad = self._from_sources(sources)
                    if bad:
                        if p.optional:
                            tree = DataTree()
                        else:
                            return None, None, p.name
                else:
                    tree = self._values_tree(port.get("values"))
                tree = self._modifiers(nid, tree, port.get("modifiers"))
            if tree.is_empty() and p.default is not None:
                tree = DataTree.from_item(p.default)
            elif tree.is_empty() and p.optional and p.access == "item":
                tree = DataTree.from_item(None)
            if tree.is_empty() and not p.optional:
                missing.append(p.name)
            trees.append(tree)
        return trees, missing, None

    def _out_key(self, ports_out, i):
        if i < len(ports_out) and ports_out[i].get("id") is not None:
            return str(ports_out[i]["id"])
        return None

    def _call_variable(self, nid, node, entry, ctx, ports_in, ports_out):
        pairs = []
        for port in ports_in:
            sources = [str(s) for s in (port.get("sources") or [])]
            if sources:
                tree, bad = self._from_sources(sources)
                if bad:
                    self._set(nid, "input", "skipped", "an input did not run")
                    return
            else:
                tree = self._values_tree(port.get("values"))
            tree = self._modifiers(nid, tree, port.get("modifiers"))
            pairs.append((str(port.get("nickname") or port.get("name") or ""), tree))
        res = entry.fn(ctx, pairs) if entry.ctx else entry.fn(pairs)
        self._store(nid, ports_out, entry.outputs if not entry.dynamic else [], res, None, 0)

    def _call_matched(self, nid, node, entry, ctx, specs, out_names, ports_in, ports_out):
        trees, missing, skipped = self._input_trees(nid, node, ports_in, specs, False)
        if skipped is not None:
            self._set(nid, "input", "skipped", "input %s comes from an object that did not run" % skipped)
            return
        if missing:
            for m in missing:
                self._msg(nid, "Input parameter %s failed to collect data" % m)
            self._set(nid, "input", "warning")
            return
        # the item and list inputs are matched by branch index
        iter_idx = [i for i, p in enumerate(specs) if p.access != "tree"]
        item_idx = [i for i in iter_idx if specs[i].access == "item"]
        if not iter_idx:
            # tree inputs only: one call with the whole trees
            args = [self._convert_whole(nid, trees[i], specs[i]) for i in range(len(specs))]
            try:
                res = self._invoke(entry, ctx, args)
            except _SkipCall as e:
                self._msg(nid, "Warning: %s" % e)
                return
            self._store(nid, ports_out, out_names, res, None, 0)
            return
        n_calls = max(trees[i].branch_count for i in iter_idx)
        for k in range(n_calls):
            segs = {}
            driving = None
            best = -1
            for i in iter_idx:
                paths = trees[i].paths()
                if paths:
                    p = paths[min(k, len(paths) - 1)]
                    items = trees[i].branch(p)
                else:
                    p, items = (0,), []
                segs[i] = (p, items)
                if len(p) > best:
                    best = len(p)
                    driving = p
            J = max([max(len(segs[i][1]), 1) for i in item_idx] or [1])
            for j in range(J):
                args = []
                failed = False
                for i, p in enumerate(specs):
                    if p.access == "tree":
                        args.append(self._convert_whole(nid, trees[i], p))
                        continue
                    _, items = segs[i]
                    if p.access == "item":
                        v = items[min(j, len(items) - 1)] if items else None
                        try:
                            args.append(convert(v, p.hint))
                        except ConversionError as e:
                            self._msg(nid, "Warning: %s" % e)
                            failed = True
                            break
                    else:
                        conv = []
                        for it in items:
                            try:
                                conv.append(convert(it, p.hint))
                            except ConversionError as e:
                                self._msg(nid, "Warning: %s" % e)
                        args.append(conv)
                if failed:
                    continue
                try:
                    res = self._invoke(entry, ctx, args)
                except _SkipCall as e:
                    self._msg(nid, "Warning: %s" % e)
                    continue
                self._store(nid, ports_out, out_names, res, driving, j, J)

    def _convert_whole(self, nid, tree, spec):
        if spec.hint in (None, "generic"):
            return tree
        return self._convert_tree(nid, tree, spec.hint)

    def _invoke(self, entry, ctx, args):
        try:
            if entry.ctx:
                return entry.fn(ctx, *args)
            return entry.fn(*args)
        except ConversionError as e:
            # a value a component converts itself (with convert(..)) that doesn't convert: the call is skipped
            raise _SkipCall(str(e))
        except (AttributeError, TypeError, ValueError) as e:
            # a component that was given geometry the file holds but the evaluator doesn't read: not built, not an error
            if not entry.script and any(_holds_opaque(a) for a in args):
                raise Unsupported("the file's geometry is not read by this evaluator (%s)" % type(e).__name__)
            raise

    def _store(self, nid, ports_out, out_names, res, driving, j, J=1):
        """Places one call's results in the object's output trees (the placement rules in the module docstring)."""
        nout = len(out_names)
        if nout == 0:
            return
        if nout == 1:
            values = (res,)
        else:
            if res is None:
                values = (None,) * nout
            elif isinstance(res, tuple) and len(res) == nout:
                values = res
            else:
                raise TypeError("the component returned %s for %d outputs (return a tuple of %d)" % (
                    type(res).__name__, nout, nout))
        bucket = self.outs.setdefault(nid, {})
        for i in range(nout):
            key = self._out_key(ports_out, i)
            if key is None:
                continue
            tree = bucket.setdefault(key, DataTree())
            v = values[i]
            if v is None:
                continue
            if isinstance(v, DataTree):
                for p, items in v:
                    tree.extend(items, p)
                continue
            if driving is None:
                base = (0,)
            elif not is_item(v) and J > 1:
                base = driving + (j,)
            else:
                base = driving
            if not is_item(v):
                tree.extend([x for x in v if x is not None], base)
            else:
                tree.add(v, base)
        self._set_ok_outputs(nid)

    def _set_ok_outputs(self, nid):
        if self.status.get(nid) is None:
            self.status[nid] = "ok"

    def _apply_output_modifiers(self, nid, ports_out):
        bucket = self.outs.get(nid)
        if not bucket:
            return
        for p in ports_out:
            key = str(p.get("id"))
            if key in bucket and p.get("modifiers"):
                bucket[key] = self._modifiers(nid, bucket[key], p["modifiers"])

    # ---- the report ----------------------------------------------------------------------------
    def _summary(self, tree, full):
        branches = []
        for p, items in tree:
            entry = {"path": path_text(p), "count": len(items), "first": [text_of(x) for x in items[:FIRST_ITEMS]]}
            if self.full or full:
                entry["path_list"] = list(p)
                entry["items"] = [text_of(x) for x in items]
                entry["values"] = [to_json(x) for x in items]
            branches.append(entry)
        return branches

    def _report(self):
        objs = []
        counts = {}
        for nid in sorted(self.nodes, key=lambda n: self.file_index[n]):
            node = self.nodes[nid]
            if nid not in self.status:
                self.status[nid] = "skipped"
                self._msg(nid, "not reached")
            self._apply_output_modifiers(nid, node.get("outputs") or [])
            st = self.status[nid]
            counts[st] = counts.get(st, 0) + 1
            keys = [str(p.get("id")) for p in (node.get("outputs") or [])] or [nid]
            nicks = {str(p.get("id")): str(p.get("nickname") or p.get("name") or "") for p in (node.get("outputs") or [])}
            outputs = []
            for key in keys:
                tree = self.outs.get(nid, {}).get(key)
                if tree is None and not (node.get("outputs") or []):
                    continue
                branches = self._summary(tree, self.full) if tree is not None else []
                outputs.append({"key": key, "nickname": nicks.get(key, node.get("nickname") or ""), "branches": branches})
            entry = {
                "id": nid,
                "name": node.get("typeName") or "",
                "nickname": node.get("nickname") or "",
                "kind": node.get("kind") or "",
                "status": st,
                "messages": list(self.messages.get(nid, [])),
                "outputs": outputs,
            }
            if nid in self.shown:
                entry["shows"] = self.shown[nid]
            objs.append(entry)
        return {
            "objects": objs,
            "order": list(self.order),
            "counts": counts,
            "unknown": dict(sorted(self.unknown.items(), key=lambda kv: (-kv[1], kv[0]))),
        }


def _dyn_spec(port):
    """The spec of a dynamic component's input: its file port, named by nickname, with the file's access. The
    file's Optional flag is not read by the reader yet, so these inputs are optional: an empty one is passed as None
    (or an empty list or tree) instead of failing the component."""
    from .components import P
    access = port.get("access") or "item"
    return P(str(port.get("nickname") or port.get("name") or "input"), access, optional=True)
