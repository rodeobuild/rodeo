"""rhinoscriptsyntax blocks: block definitions (Rodeo symbols) and their instances.

A block is a Rodeo symbol definition. Its instances are symbol objects, placed in plan. Partly: a block can
only be placed at scale 1 and turned about the vertical axis; deleting or renaming a block, and exploding an
instance into its pieces, aren't in Rodeo yet. Linked blocks don't exist in Rodeo, so the linked-block
answers are fixed. A block made in this run keeps its contents; a block already in the drawing lists no
contents here (the drawing's symbol contents aren't read by the library yet).
"""

import math as _math

import vs as _vs

from . import _core as _c
from .curve import _out, _p3

__all__ = [
    "AddBlock", "BlockCount", "BlockDescription", "BlockInstanceCount", "BlockInstanceInsertPoint",
    "BlockInstanceName", "BlockInstanceXform", "BlockInstances", "BlockNames", "BlockObjectCount", "BlockObjects",
    "BlockPath", "BlockStatus", "DeleteBlock", "ExplodeBlockInstance", "InsertBlock", "InsertBlock2",
    "IsBlock", "IsBlockEmbedded", "IsBlockInstance", "IsBlockInUse", "IsBlockReference", "RenameBlock",
]


def _names():
    return list(_vs._S.symbols.values())


def _index(block_name):
    """The symbol index of a block name, or None when the drawing has no such block."""
    name = str(block_name)
    for i, n in _vs._S.symbols.items():
        if n == name:
            return i
    return None


def _descriptions():
    s = _vs._S
    if not hasattr(s, "rhino_block_desc"):
        s.rhino_block_desc = {}
    return s.rhino_block_desc


def AddBlock(object_ids, base_point, name=None, delete_input=False):
    """Makes a block definition from objects, with base_point as its origin, and returns its name.

    The objects stay where they are unless delete_input. None when the name is already a block's (or there's
    nothing to make the block from). A base point with a z other than 0 raises NotImplementedError.
    """
    ids = [str(i) for i in object_ids]
    for i in ids:
        _c.need(i, "AddBlock")
    b = _p3(base_point, "AddBlock")
    if abs(b[2]) > 1e-12:
        raise NotImplementedError("AddBlock: a base point off the plane isn't in Rodeo yet")
    if name is None:
        k = 1
        while "Block %02d" % k in _names():
            k += 1
        name = "Block %02d" % k
    name = str(name)
    if name in _names():
        return None
    _vs.BeginSym(name)
    try:
        _vs._duplicate(ids, _c.mm(-b[0]), _c.mm(-b[1]))
    except Exception:
        _vs._R.sym_open = None
        raise
    _vs.EndSym()
    if delete_input:
        _c.delete(ids)
    return name


def BlockNames(sort=False):
    """The names of every block definition in the drawing, sorted when sort is True."""
    names = _names()
    return sorted(names) if sort else names


def BlockCount():
    """How many block definitions the drawing has."""
    return len(_names())


def IsBlock(block_name):
    """True when a block definition of this name exists."""
    return _index(block_name) is not None


def InsertBlock(block_name, insertion_point, scale=(1, 1, 1), angle_degrees=0, rotation_normal=(0, 0, 1)):
    """Places an instance of a block at a point, turned by angle_degrees about the vertical axis; returns its id.

    Only a scale of 1 and turning about the vertical axis are in Rodeo: other scales or a normal other than z
    raise NotImplementedError. An unknown block name raises ValueError.
    """
    if _index(block_name) is None:
        raise ValueError("InsertBlock: the drawing has no block named %s" % block_name)
    if any(abs(float(v) - 1.0) > 1e-12 for v in scale):
        raise NotImplementedError("InsertBlock: a block scale other than 1 isn't in Rodeo yet")
    if _c.pt(rotation_normal) not in (None, (0.0, 0.0, 1.0)):
        raise NotImplementedError("InsertBlock: a rotation about an axis other than z isn't in Rodeo yet")
    p = _p3(insertion_point, "InsertBlock")
    if abs(p[2]) > 1e-12:
        raise NotImplementedError("InsertBlock: a block off the plane isn't in Rodeo yet")
    _vs.Symbol(str(block_name), p[0], p[1], float(angle_degrees))
    return _c.guid(_vs._S.last_new)


def InsertBlock2(block_name, xform):
    """Places a block from a 4x4 matrix (rows as lists): its move and its turn in plan. Returns its id.

    A matrix that scales or turns the plane raises NotImplementedError (see InsertBlock).
    """
    m = [[float(v) for v in row] for row in xform]
    scale_x = _math.hypot(m[0][0], m[1][0])
    scale_y = _math.hypot(m[0][1], m[1][1])
    if abs(scale_x - 1.0) > 1e-9 or abs(scale_y - 1.0) > 1e-9:
        raise NotImplementedError("InsertBlock2: a scale in the matrix isn't in Rodeo yet")
    angle = _math.degrees(_math.atan2(m[1][0], m[0][0]))
    return InsertBlock(block_name, (m[0][3], m[1][3], m[2][3]), (1, 1, 1), angle)


def BlockDescription(block_name, description=None):
    """The block's description: the current one when description is left out, else the previous one (after setting it)."""
    if _index(block_name) is None:
        return None
    table = _descriptions()
    name = str(block_name)
    previous = table.get(name, "")
    if description is not None:
        table[name] = str(description)
        return previous
    return previous


def _instances(index):
    return [o for o in _vs._S.objs.values() if o["type"] == 15 and o.get("sym") == index]


def BlockInstanceCount(block_name, where_to_look=0):
    """How many instances of the block are in the drawing."""
    index = _index(block_name)
    return 0 if index is None else len(_instances(index))


def BlockInstances(block_name, where_to_look=0):
    """The ids of the instances of a block in the drawing."""
    index = _index(block_name)
    return [] if index is None else [_c.guid(o["id"]) for o in _instances(index)]


def IsBlockInstance(object_id):
    """True for an instance of a block (a symbol object)."""
    o = _c.obj(object_id)
    return o is not None and o["type"] == 15 and o.get("sym") is not None


def BlockInstanceName(object_id):
    """The name of the block an instance is of, or None when the object isn't an instance."""
    o = _c.obj(object_id)
    if o is None or o["type"] != 15:
        return None
    return _vs._S.symbols.get(o.get("sym"))


def BlockInstanceInsertPoint(object_id):
    """The insertion point of an instance, or None when the object isn't an instance."""
    o = _c.obj(object_id)
    if o is None or o["type"] != 15 or o.get("ins") is None:
        return None
    return _out((_c.un(o["ins"][0]), _c.un(o["ins"][1]), 0.0))


def BlockInstanceXform(object_id):
    """An instance's place as a 4x4 matrix (rows as lists): its turn about z and its insertion point. None for a non-instance.

    Partly: a Rhino Transform isn't in the library yet, so this is the matrix as rows.
    """
    o = _c.obj(object_id)
    if o is None or o["type"] != 15 or o.get("ins") is None:
        return None
    a = _math.radians(float(o.get("turned") or 0.0))
    c, s = _math.cos(a), _math.sin(a)
    x, y = _c.un(o["ins"][0]), _c.un(o["ins"][1])
    return [[c, -s, 0.0, x], [s, c, 0.0, y], [0.0, 0.0, 1.0, 0.0], [0.0, 0.0, 0.0, 1.0]]


def ExplodeBlockInstance(object_id, explode_nested_instances=False):
    """Breaks an instance into its objects. Not in Rodeo yet: the instance's pieces can't be listed here."""
    _c.need(object_id, "ExplodeBlockInstance")
    raise NotImplementedError("ExplodeBlockInstance: exploding an instance isn't in Rodeo yet")


def _contents(index):
    """The objects of a block made in this run (the definition's box), by id."""
    box = "symdef:%d" % index
    return [o["id"] for o in _vs._walk(box, True)]


def BlockObjects(block_name):
    """The ids of the objects that make up a block made in this run (an empty list for one already in the drawing)."""
    index = _index(block_name)
    if index is None:
        return None
    return [_c.guid(i) for i in _contents(index)]


def BlockObjectCount(block_name):
    """How many objects make up a block made in this run."""
    index = _index(block_name)
    return None if index is None else len(_contents(index))


def DeleteBlock(block_name):
    """Deleting a block definition isn't in Rodeo yet: raises NotImplementedError."""
    raise NotImplementedError("DeleteBlock: deleting a block definition isn't in Rodeo yet")


def RenameBlock(block_name, new_name):
    """Renaming a block definition isn't in Rodeo yet: raises NotImplementedError."""
    raise NotImplementedError("RenameBlock: renaming a block definition isn't in Rodeo yet")


def IsBlockEmbedded(block_name):
    """True for a block of the drawing: every Rodeo block is embedded (no linked blocks)."""
    return IsBlock(block_name)


def IsBlockInUse(block_name, where_to_look=0):
    """True when some instance of the block is in the drawing."""
    return BlockInstanceCount(block_name) > 0


def IsBlockReference(block_name):
    """Always False: Rodeo has no reference blocks."""
    return False


def BlockPath(block_name):
    """Always None: a block has no linked file path in Rodeo."""
    return None


def BlockStatus(block_name):
    """-3, Rhino's code for a block that isn't linked: every Rodeo block is in the drawing."""
    return -3
