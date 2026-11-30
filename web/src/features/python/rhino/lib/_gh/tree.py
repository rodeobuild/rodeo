"""DataTree: Grasshopper's data tree, and the tree operations a component or an input modifier uses.

A tree is an ordered map from a path (a tuple of ints, written {0;1} in Grasshopper) to a list of items.
Paths are iterated in sorted order, so {0} comes before {0;0}, and {0;1} before {1}.
An output that is one item is the tree {0} with one item; a list is {0} with many.

Every operation returns a NEW tree (the inputs are never changed), except the methods named add,
extend and set_branch, which are for building a tree.
"""


def GH_Path(*indices):
    """A path from its indices: GH_Path(0, 1) is (0, 1); GH_Path([0, 1]) is the same."""
    if len(indices) == 1 and isinstance(indices[0], (list, tuple)):
        indices = indices[0]
    return tuple(int(i) for i in indices)


def path_text(path):
    """The path as Grasshopper writes it: (0, 1) is "{0;1}"."""
    return "{" + ";".join(str(i) for i in path) + "}"


def parse_path(value):
    """A path from a tuple of ints, a single int, or text like "{0;1}" or "0;1". Raises ValueError otherwise."""
    if isinstance(value, bool):
        raise ValueError("a path is not a boolean")
    if isinstance(value, int):
        return (value,)
    if isinstance(value, (list, tuple)):
        return tuple(int(i) for i in value)
    if isinstance(value, float) and value == int(value):
        return (int(value),)
    if isinstance(value, str):
        body = value.strip().strip("{}").replace(" ", "")
        if body == "":
            return ()
        return tuple(int(p) for p in body.split(";"))
    raise ValueError("not a path: %r" % (value,))


class DataTree(object):
    """Branches of items, keyed by path. Iterating gives (path, items) pairs in path order."""

    def __init__(self, branches=None):
        self._b = {}
        if branches:
            for path, items in dict(branches).items():
                if items:
                    self._b[tuple(path)] = list(items)

    # ---- building -------------------------------------------------------------------------------
    @classmethod
    def from_item(cls, item, path=(0,)):
        """A tree with one item in one branch."""
        t = cls()
        t.add(item, path)
        return t

    @classmethod
    def from_list(cls, items, path=(0,)):
        """A tree with the items in one branch (an empty list gives an empty tree)."""
        t = cls()
        t.extend(items, path)
        return t

    @classmethod
    def from_branches(cls, pairs):
        """A tree from (path, items) pairs; a path given twice keeps the items of both, in order."""
        t = cls()
        for path, items in pairs:
            t.extend(items, path)
        return t

    def add(self, item, path=(0,)):
        """Adds one item at the end of the branch at path (GH's Add(item, path))."""
        self._b.setdefault(parse_path(path), []).append(item)
        return self

    def extend(self, items, path=(0,)):
        """Adds items at the end of the branch at path. Nothing is added (and no empty branch made) for no items."""
        items = list(items)
        if items:
            self._b.setdefault(parse_path(path), []).extend(items)
        return self

    def set_branch(self, path, items):
        """Replaces the branch at path; an empty list removes it."""
        p = parse_path(path)
        if items:
            self._b[p] = list(items)
        else:
            self._b.pop(p, None)
        return self

    # ---- reading --------------------------------------------------------------------------------
    def paths(self):
        """The paths, sorted."""
        return sorted(self._b)

    def branch(self, path):
        """A copy of the items at path ([] when there is no such branch)."""
        return list(self._b.get(parse_path(path), []))

    def items(self):
        """Every item, in path order."""
        out = []
        for p in sorted(self._b):
            out.extend(self._b[p])
        return out

    @property
    def branch_count(self):
        return len(self._b)

    @property
    def count(self):
        """The number of items in all branches."""
        return sum(len(v) for v in self._b.values())

    def is_empty(self):
        return not self._b

    def copy(self):
        return DataTree({p: list(v) for p, v in self._b.items()})

    def __iter__(self):
        for p in sorted(self._b):
            yield p, list(self._b[p])

    def __repr__(self):
        return "DataTree(%s)" % ", ".join("%s:%d" % (path_text(p), len(self._b[p])) for p in sorted(self._b))

    # ---- the Grasshopper script API (DataTree[object]) -------------------------------------------
    def Branch(self, index_or_path):
        """The items of a branch: by its position in path order (an int), or by its path."""
        if isinstance(index_or_path, int) and not isinstance(index_or_path, bool):
            paths = sorted(self._b)
            if not (0 <= index_or_path < len(paths)):
                raise IndexError("DataTree.Branch: no branch %d (there are %d)" % (index_or_path, len(paths)))
            return list(self._b[paths[index_or_path]])
        return self.branch(index_or_path)

    def Path(self, index):
        """The path of the branch at this position in path order."""
        paths = sorted(self._b)
        return paths[index]

    @property
    def Paths(self):
        return self.paths()

    @property
    def BranchCount(self):
        return self.branch_count

    @property
    def DataCount(self):
        return self.count

    def AllData(self):
        return self.items()

    def Add(self, item, path=(0,)):
        return self.add(item, path)

    def Empty(self):
        return self.is_empty()


# ---- operations (each returns a new tree) ---------------------------------------------------------

def flatten(tree, prefix=None):
    """Merges the items of every branch whose path starts with prefix into one branch at prefix.

    prefix None (or ()) merges the whole tree into {0}. Branches that don't start with prefix stay as they are.
    """
    if not prefix:
        return DataTree({(0,): tree.items()}) if not tree.is_empty() else DataTree()
    prefix = tuple(prefix)
    n = len(prefix)
    out = DataTree()
    for p, items in tree:
        target = prefix if p[:n] == prefix else p
        out.extend(items, target)
    return out


def graft(tree):
    """Every item gets a branch of its own: the item at index i of branch p goes to p + (i,)."""
    out = DataTree()
    for p, items in tree:
        for i, item in enumerate(items):
            out.add(item, p + (i,))
    return out


def simplify(tree, front=True):
    """Removes the path elements every branch shares: from the front (front=True) or from the back.

    Only a shared run at the front (or the back) is removed, and never down to an empty path.
    """
    paths = tree.paths()
    if not paths:
        return tree.copy()
    shortest = min(len(p) for p in paths)
    k = 0
    if front:
        while k < shortest - 1 and all(p[k] == paths[0][k] for p in paths):
            k += 1
        cut = lambda p: p[k:]  # noqa: E731
    else:
        while k < shortest - 1 and all(p[-1 - k] == paths[0][-1 - k] for p in paths):
            k += 1
        cut = lambda p: p[: len(p) - k]  # noqa: E731
    if k == 0:
        return tree.copy()
    out = DataTree()
    for p, items in tree:
        out.extend(items, cut(p))
    return out


def reverse(tree):
    """Each branch's items in reverse order (the paths stay)."""
    out = DataTree()
    for p, items in tree:
        out.extend(list(reversed(items)), p)
    return out


def trim(tree, depth):
    """Removes the path element at position depth (counted from the front) from every path.

    Branches whose paths then coincide are merged, in path order. A path too short to have that position is kept.
    """
    out = DataTree()
    for p, items in tree:
        if 0 <= depth < len(p) and len(p) > 1:
            out.extend(items, p[:depth] + p[depth + 1:])
        else:
            out.extend(items, p)
    return out


def shift_paths(tree, offset):
    """Adds offset to the first element of every path. A result below zero raises ValueError."""
    out = DataTree()
    for p, items in tree:
        first = p[0] + int(offset)
        if first < 0:
            raise ValueError("Shift Paths: a path would go below zero")
        out.extend(items, (first,) + p[1:])
    return out


def flip(tree):
    """Reverses every path: {i;j} becomes {j;i} (the matrix transpose for two-element paths)."""
    out = DataTree()
    for p, items in tree:
        out.extend(items, tuple(reversed(p)))
    return out


def merge(trees):
    """The union of the trees: items at the same path are concatenated, in the order of the trees."""
    out = DataTree()
    for t in trees:
        for p, items in t:
            out.extend(items, p)
    return out


def entwine(trees):
    """Tree i goes under the path element i: its path p becomes (i,) + p."""
    out = DataTree()
    for i, t in enumerate(trees):
        for p, items in t:
            out.extend(items, (i,) + p)
    return out


def map_paths(tree, fn):
    """A new tree with fn(path) as each branch's path (branches that collide are merged in path order)."""
    out = DataTree()
    for p, items in tree:
        out.extend(items, tuple(fn(p)))
    return out


def prepend(tree, prefix):
    """Puts prefix in front of every path."""
    prefix = tuple(prefix)
    return map_paths(tree, lambda p: prefix + p)


