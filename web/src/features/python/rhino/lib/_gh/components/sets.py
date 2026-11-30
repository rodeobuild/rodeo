"""List, tree, text and set components: the things that reorder, cull, join or regroup data.

Tree components take the tree whole (tree access). List components take one branch's list (list access) and
run once per branch. Item-access inputs (an index, a flag) are iterated as the core does.
A missing optional input is None, or an empty tree or list.
"""

import re as _re

from . import P, component
from ..tree import DataTree, flatten, graft, merge, entwine, flip, shift_paths, simplify, trim, parse_path, path_text


def _wrap(index, n):
    return index % n if n else index


# ---- lists ---------------------------------------------------------------------------------------

@component("List Item", inputs=[P("List", "list"), P("Index", "item", hint="integer"),
                                P("Wrap", "item", hint="boolean", default=False, optional=True)],
           outputs=["Item", "Item +1"])
def list_item(items, index, wrap):
    n = len(items)
    if n == 0:
        raise IndexError("List Item: the list is empty")
    i = _wrap(index, n) if wrap else index
    if not (0 <= i < n):
        raise IndexError("List Item: index %d is out of range (the list has %d items)" % (index, n))
    nxt = items[(i + 1) % n] if wrap else (items[i + 1] if i + 1 < n else None)
    return items[i], nxt


@component("List Length", inputs=[P("List", "list")], outputs=["Length"])
def list_length(items):
    return len(items)


@component("Reverse List", inputs=[P("List", "list")], outputs=["List"])
def reverse_list(items):
    return list(reversed(items))


@component("Shift List", inputs=[P("List", "list"), P("Shift", "item", hint="integer", default=0),
                                 P("Wrap", "item", hint="boolean", default=False, optional=True)], outputs=["List"])
def shift_list(items, shift, wrap):
    """Item i of the result is item i + shift of the list. Without Wrap, the items shifted off the ends are dropped."""
    n = len(items)
    if n == 0:
        return []
    if wrap:
        return [items[(i + shift) % n] for i in range(n)]
    return [items[i + shift] for i in range(n) if 0 <= i + shift < n]


@component("Sort List", inputs=[P("Keys", "list"), P("Values A", "list", optional=True),
                                P("Values B", "list", optional=True)],
           outputs=["Keys", "Values A", "Values B"])
def sort_list(keys, va, vb):
    n = len(keys)
    order = sorted(range(n), key=lambda i: keys[i])
    va = va or []
    vb = vb or []
    return ([keys[i] for i in order],
            [va[i] for i in order if i < len(va)],
            [vb[i] for i in order if i < len(vb)])


@component("Sub List", inputs=[P("List", "list"), P("Domain", "item", hint="interval"),
                               P("Wrap", "item", hint="boolean", default=False, optional=True)],
           outputs=["List", "Index"])
def sub_list(items, dom, wrap):
    """The items from index Domain.Min to Domain.Max (both included, rounded to whole indices)."""
    n = len(items)
    a, b = int(round(min(dom.T0, dom.T1))), int(round(max(dom.T0, dom.T1)))
    idx = list(range(a, b + 1))
    if wrap and n:
        idx = [_wrap(i, n) for i in idx]
    idx = [i for i in idx if 0 <= i < n]
    return [items[i] for i in idx], idx


@component("Split List", inputs=[P("List", "list"), P("Index", "item", hint="integer")], outputs=["List A", "List B"])
def split_list(items, index):
    k = min(max(index, 0), len(items))
    return items[:k], items[k:]


@component("Partition List", inputs=[P("List", "list"), P("Size", "list", hint="integer")], outputs=["Chunks"])
def partition_list(items, sizes):
    size = sizes[0] if sizes else 1
    if size < 1:
        raise ValueError("Partition List: the size must be at least 1")
    chunks = [items[i:i + size] for i in range(0, len(items), size)]
    return DataTree.from_branches([((k,), c) for k, c in enumerate(chunks)])


@component("Cull Pattern", inputs=[P("List", "list"), P("Cull Pattern", "list", hint="boolean")], outputs=["List"])
def cull_pattern(items, pattern):
    """Keeps the items where the pattern is true. The pattern repeats along the list (no pattern keeps all)."""
    if not pattern:
        return list(items)
    return [it for i, it in enumerate(items) if pattern[i % len(pattern)]]


@component("Cull Index", inputs=[P("List", "list"), P("Indices", "list", hint="integer"),
                                 P("Wrap", "item", hint="boolean", default=False, optional=True)], outputs=["List"])
def cull_index(items, indices, wrap):
    n = len(items)
    drop = set()
    for i in indices:
        j = _wrap(i, n) if wrap else i
        if 0 <= j < n:
            drop.add(j)
    return [it for i, it in enumerate(items) if i not in drop]


@component("Cull Nth", inputs=[P("List", "list"), P("Cull frequency", "item", hint="integer")], outputs=["List"])
def cull_nth(items, n):
    """Culls every n-th item: the 2nd, 4th, ... for n = 2 (a frequency below 1 culls nothing)."""
    if n < 1:
        return list(items)
    return [it for i, it in enumerate(items) if (i + 1) % n != 0]


@component("Dispatch", inputs=[P("List", "list"), P("Dispatch pattern", "list", hint="boolean")],
           outputs=["List A", "List B"])
def dispatch(items, pattern):
    """Each item goes to List A where the pattern is true, else to List B (the pattern repeats)."""
    a, b = [], []
    for i, it in enumerate(items):
        flag = pattern[i % len(pattern)] if pattern else True
        (a if flag else b).append(it)
    return a, b


@component("Weave", inputs=[P("Pattern", "list", hint="integer"), P("Stream 0", "list"), P("Stream 1", "list")],
           outputs=["Weave"])
def weave(pattern, s0, s1):
    """For each pattern value take the next item of stream 0 (value 0) or stream 1 (value 1). A stream that has run
    out gives nothing for its turn."""
    streams = [list(s0), list(s1)]
    pos = [0, 0]
    out = []
    for p in pattern:
        k = int(p) % 2
        if pos[k] < len(streams[k]):
            out.append(streams[k][pos[k]])
            pos[k] += 1
    return out


@component("Insert Items", inputs=[P("List", "list"), P("Item", "list"), P("Indices", "list", hint="integer"),
                                   P("Wrap", "item", hint="boolean", default=False, optional=True)], outputs=["List"])
def insert_items(items, new, indices, wrap):
    """Inserts the new items at the indices, in index order (an index counts the items already inserted before it).
    The insertion order is an approximation of Grasshopper's (not verified)."""
    out = list(items)
    if not new:
        return out
    pairs = sorted((( _wrap(i, len(out) + 1) if wrap else i), k) for k, i in enumerate(indices))
    for shift, (pos, k) in enumerate(pairs):
        out.insert(min(max(pos + shift, 0), len(out)), new[k % len(new)])
    return out


@component("Item Index", inputs=[P("List", "list"), P("Item", "item")], outputs=["Index"])
def item_index(items, item):
    """The index of the first item equal to Item, or -1 when there is none."""
    for i, it in enumerate(items):
        if it == item:
            return i
    return -1


@component("Repeat Data", inputs=[P("Data", "list"), P("Length", "item", hint="integer")], outputs=["Data"])
def repeat_data(items, length):
    if not items:
        return []
    return [items[i % len(items)] for i in range(max(length, 0))]


@component("Duplicate Data", inputs=[P("Data", "list"), P("Number", "item", hint="integer"),
                                     P("Order", "item", hint="boolean", default=False, optional=True)],
           outputs=["Data"])
def duplicate_data(items, number, order):
    """Each item repeated Number times; with Order, the whole list repeated Number times instead (the order rule
    as documented; not verified)."""
    if order:
        return list(items) * max(number, 0)
    return [it for it in items for _ in range(max(number, 0))]


@component("Create Set", inputs=[P("List", "list")], outputs=["Set", "Map"])
def create_set(items):
    uniq = []
    for it in items:
        if it not in uniq:
            uniq.append(it)
    return uniq, [uniq.index(it) for it in items]


@component("Member Index", inputs=[P("Set", "list"), P("Member", "item")], outputs=["Index", "Count"])
def member_index(items, member):
    """The index of Member in the set (-1 when absent), and how many times it occurs (the rule as documented; not verified)."""
    index = items.index(member) if member in items else -1
    return index, sum(1 for it in items if it == member)


# ---- trees ---------------------------------------------------------------------------------------

@component("Merge", variable=True, outputs=["Result"])
def merge_component(pairs):
    """All the inputs merged branch by branch: items at the same path are concatenated in input order."""
    return merge([t for _, t in pairs])


@component("Entwine", variable=True, outputs=["Result"])
def entwine_component(pairs):
    """Input i goes under path element i: its branch {p} becomes {i;p}."""
    return entwine([t for _, t in pairs])


@component("Graft Tree", inputs=[P("Tree", "tree")], outputs=["Tree"])
def graft_tree(tree):
    return graft(tree)


@component("Flatten Tree", inputs=[P("Tree", "tree"), P("Path", "item", default="{0}")], outputs=["Tree"])
def flatten_tree(tree, path):
    return flatten(tree, parse_path(path))


@component("Simplify Tree", inputs=[P("Tree", "tree"), P("Front", "item", hint="boolean", default=True, optional=True)],
           outputs=["Tree"])
def simplify_tree(tree, front):
    return simplify(tree, front=bool(front))


@component("Trim Tree", inputs=[P("Tree", "tree"), P("Depth", "item", hint="integer", default=0)], outputs=["Tree"])
def trim_tree(tree, depth):
    """Removes the path element at position Depth from every path (the position rule as documented; not verified)."""
    return trim(tree, depth)


@component("Shift Paths", inputs=[P("Data", "tree"), P("Offset", "item", hint="integer", default=0)], outputs=["Data"])
def shift_paths_component(tree, offset):
    """Adds Offset to the first path element of every branch (which element is shifted: not verified)."""
    return shift_paths(tree, offset)


@component("Flip Matrix", inputs=[P("Data", "tree")], outputs=["Data"])
def flip_matrix(tree):
    return flip(tree)


@component("Explode Tree", dynamic=True, outputs=["Branch"])
def explode_tree(ctx, tree):
    """One output per output port: output k gives the items of the branch at path {k}, as a list."""
    values = [tree.branch((k,)) for k in range(len(ctx.outputs))]
    return values[0] if len(values) == 1 else tuple(values)


@component("Tree Statistics", inputs=[P("Tree", "tree")], outputs=["Paths", "Length", "Count"])
def tree_statistics(tree):
    """Paths: the path texts; Length: the number of branches; Count: the number of items (the meaning of Length
    as documented; not verified)."""
    return [path_text(p) for p in tree.paths()], tree.branch_count, tree.count


@component("Tree Branch", inputs=[P("Tree", "tree"), P("Path", "item", default="{0}")], outputs=["Branch"])
def tree_branch(tree, path):
    return tree.branch(parse_path(path))


@component("Tree Item", inputs=[P("Tree", "tree"), P("Path", "item", default="{0}"),
                                P("Index", "item", hint="integer"),
                                P("Wrap", "item", hint="boolean", default=False, optional=True)], outputs=["Element"])
def tree_item(tree, path, index, wrap):
    items = tree.branch(parse_path(path))
    if not items:
        raise IndexError("Tree Item: the branch %s is empty or missing" % path)
    i = _wrap(index, len(items)) if wrap else index
    if not (0 <= i < len(items)):
        raise IndexError("Tree Item: index %d is out of range" % index)
    return items[i]


@component("Stream Filter", inputs=[P("Gate", "item", hint="integer"), P("Stream 0", "tree"), P("Stream 1", "tree")],
           outputs=["Stream"])
def stream_filter(gate, s0, s1):
    """The stream the gate selects (0 or 1)."""
    streams = [s0, s1]
    if not (0 <= gate < len(streams)):
        raise IndexError("Stream Filter: the gate %d selects no stream" % gate)
    return streams[gate]


@component("Stream Gate", inputs=[P("Stream", "tree"), P("Gate", "item", hint="integer")], outputs=["Target 0", "Target 1"])
def stream_gate(stream, gate):
    """The stream goes to the target the gate selects; the other target is empty."""
    return (stream if gate == 0 else DataTree()), (stream if gate == 1 else DataTree())


@component("Null Item", inputs=[P("Item", "item", optional=True)], outputs=["Null Flags", "Invalid Flags", "Description"])
def null_item(item):
    is_null = item is None
    invalid = isinstance(item, float) and item != item
    return is_null, invalid, ("Null" if is_null else ("Invalid" if invalid else ""))


@component("Clean Tree", dynamic=True, outputs=["Tree"])
def clean_tree(ctx, *args):
    """The tree input with the nulls (None) and invalid numbers (NaN) taken out when their flags are on."""
    names = list(ctx.inputs)
    tree = args[names.index("T")] if "T" in names else args[-1]
    flag_null = bool(args[names.index("N")]) if "N" in names else False
    flag_invalid = bool(args[names.index("X")]) if "X" in names else False
    out = DataTree()
    for p, items in tree:
        kept = [it for it in items if not (flag_null and it is None) and not (flag_invalid and isinstance(it, float) and it != it)]
        out.extend(kept, p)
    return out


@component("Replace Nulls", inputs=[P("Items", "list"), P("Replacements", "list")], outputs=["Items", "Count"])
def replace_nulls(items, replacements):
    out, count = [], 0
    k = 0
    for it in items:
        if it is None and replacements:
            out.append(replacements[k % len(replacements)])
            k += 1
            count += 1
        else:
            out.append(it)
    return out, count


# ---- text ----------------------------------------------------------------------------------------

@component("Concatenate", inputs=[P("Fragment A", "item", hint="text"), P("Fragment B", "item", hint="text"),
                                  P("Fragment C", "item", hint="text", default="", optional=True)], outputs=["Result"])
def concatenate(a, b, c):
    return "%s%s%s" % (a, b, c or "")


@component("Text Join", inputs=[P("Text", "list", hint="text"), P("Join", "item", hint="text", default="")],
           outputs=["Result"])
def text_join(items, joiner):
    return joiner.join(items)


@component("Text Split", inputs=[P("Text", "item", hint="text"), P("Separators", "item", hint="text", default="")],
           outputs=["Result"])
def text_split(text, seps):
    if not seps:
        return [text]
    return [p for p in _re.split("[" + _re.escape(seps) + "]", text) if p != ""]


@component("Text Length", inputs=[P("Text", "item", hint="text")], outputs=["Length"])
def text_length(text):
    return len(text)


@component("Format", dynamic=True, outputs=["Text"])
def format_text(ctx, *args):
    """A format string with {0}, {1}... for the data inputs (culture is ignored)."""
    fmt = args[0]
    data = args[2:]
    return fmt.format(*data)


@component("Characters", inputs=[P("Text", "item", hint="text")], outputs=["Result", "Unicode"])
def characters(text):
    return list(text), [ord(c) for c in text]
