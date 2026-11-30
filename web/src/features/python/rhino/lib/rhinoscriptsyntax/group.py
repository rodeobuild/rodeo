"""rhinoscriptsyntax groups: named sets an object can be in more than one of.

Rodeo's groups are nested and each object is in one, so the named groups are kept by the script for its run
(a table of name to object ids). Partly: when an object joins a named group and is in no Rodeo group yet, a
Rodeo group is also made of the objects that join at once, so the drawing shows them together; a later
change to the names doesn't change the drawing's groups. Hiding and locking groups aren't in Rodeo yet.
"""

import vs as _vs

from . import _core as _c

__all__ = [
    "AddGroup", "AddObjectToGroup", "AddObjectsToGroup", "DeleteGroup", "GroupCount", "GroupNames",
    "HideGroup", "IsGroup", "IsGroupEmpty", "LockGroup", "ObjectTopGroup", "RemoveObjectFromAllGroups",
    "RemoveObjectFromGroup", "RemoveObjectsFromGroup", "RenameGroup", "ShowGroup", "UnlockGroup",
]


def _table():
    """The run's named groups: {name: [object id, ...]}, kept on the vs state."""
    s = _vs._S
    if not hasattr(s, "rhino_groups"):
        s.rhino_groups = {}
    return s.rhino_groups


def _live(members):
    """The members still in the drawing, in order."""
    return [i for i in members if i in _vs._S.objs]


def _join(group_name, ids):
    """Adds ids to a named group; a Rodeo group of those that are in no Rodeo group yet is also made."""
    table = _table()
    members = table.setdefault(group_name, [])
    added = []
    for i in ids:
        o = _vs._S.objs.get(i)
        if o is None or i in members:
            continue
        members.append(i)
        added.append(i)
    free = [i for i in added if _vs._S.objs[i].get("parent") is None]
    if len(free) >= 2:
        _vs._group(free)
    return len(added)


def AddGroup(group_name=None):
    """Adds a named group and returns its name; None when a group of that name is already there.

    With no name, the next free "Group nn" is used.
    """
    table = _table()
    if group_name is None:
        k = 1
        while "Group %02d" % k in table:
            k += 1
        group_name = "Group %02d" % k
    name = str(group_name)
    if name in table:
        return None
    table[name] = []
    return name


def AddObjectsToGroup(object_ids, group_name):
    """Adds objects to a group (made if need be); returns how many were added."""
    name = str(group_name)
    if name not in _table():
        AddGroup(name)
    ids = [str(i) for i in object_ids]
    for i in ids:
        _c.need(i, "AddObjectsToGroup")
    return _join(name, ids)


def AddObjectToGroup(object_id, group_name):
    """Adds one object to a group (made if need be); True when it was added."""
    name = str(group_name)
    if name not in _table():
        AddGroup(name)
    _c.need(object_id, "AddObjectToGroup")
    return _join(name, [str(object_id)]) == 1


def DeleteGroup(group_name):
    """Deletes a group's name. The objects in it stay in the drawing. True when the group was there."""
    table = _table()
    name = str(group_name)
    if name not in table:
        return False
    del table[name]
    return True


def GroupCount():
    """How many named groups there are."""
    return len(_table())


def GroupNames():
    """The names of the named groups, or None when there are none."""
    names = list(_table().keys())
    return names if names else None


def HideGroup(group_name):
    """Hiding a group isn't in Rodeo yet: raises NotImplementedError."""
    raise NotImplementedError("HideGroup: hiding a group isn't in Rodeo yet")


def ShowGroup(group_name):
    """Showing a group isn't in Rodeo yet: raises NotImplementedError."""
    raise NotImplementedError("ShowGroup: showing a group isn't in Rodeo yet")


def LockGroup(group_name):
    """Locking a group isn't in Rodeo yet: raises NotImplementedError."""
    raise NotImplementedError("LockGroup: locking a group isn't in Rodeo yet")


def UnlockGroup(group_name):
    """Unlocking a group isn't in Rodeo yet: raises NotImplementedError."""
    raise NotImplementedError("UnlockGroup: unlocking a group isn't in Rodeo yet")


def IsGroup(group_name):
    """True when a group of this name exists."""
    return str(group_name) in _table()


def IsGroupEmpty(group_name):
    """True when the group has no objects in the drawing; None when there's no such group."""
    name = str(group_name)
    if name not in _table():
        return None
    return len(_live(_table()[name])) == 0


def ObjectTopGroup(object_id):
    """The name of the first group the object is in, or None when it is in none."""
    i = str(object_id)
    for name, members in _table().items():
        if i in members:
            return name
    return None


def RemoveObjectFromAllGroups(object_id):
    """Takes an object out of every group; True when it was in one."""
    i = str(object_id)
    found = False
    for members in _table().values():
        if i in members:
            members.remove(i)
            found = True
    return found


def RemoveObjectFromGroup(object_id, group_name):
    """Takes an object out of a group; True when it was in it."""
    members = _table().get(str(group_name))
    i = str(object_id)
    if members is None or i not in members:
        return False
    members.remove(i)
    return True


def RemoveObjectsFromGroup(object_ids, group_name):
    """Takes objects out of a group; returns how many were taken out, or None when there's no such group."""
    members = _table().get(str(group_name))
    if members is None:
        return None
    n = 0
    for i in [str(x) for x in object_ids]:
        if i in members:
            members.remove(i)
            n += 1
    return n


def RenameGroup(old_name, new_name):
    """Renames a group and returns the new name; None when there's no such group or the new name is taken."""
    table = _table()
    old, new = str(old_name), str(new_name)
    if old not in table or new in table:
        return None
    table[new] = table.pop(old)
    return new
