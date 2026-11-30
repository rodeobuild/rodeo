"""rhinoscriptsyntax user data: text kept with objects, and with the document.

Object user text is a Rodeo data record named "Rhino User Text", with one text field per key. A field's name is
at most 20 characters (Rodeo's limit), so a longer key raises NotImplementedError. Setting a key to "" (or to None)
removes it. Attach-to-geometry isn't a separate thing in Rodeo: it's the same record.

Document user text and document data are kept for the run only: Rodeo doesn't save them in the drawing yet.
"""

import vs as _vs

from . import _core as _c

__all__ = [
    "DeleteDocumentData", "DocumentDataCount", "DocumentUserTextCount", "GetDocumentData", "GetDocumentUserText",
    "GetUserText", "IsDocumentData", "IsDocumentUserText", "IsUserText", "SetDocumentData", "SetDocumentUserText",
    "SetUserText",
]

_RECORD = "Rhino User Text"
_TEXT_FIELD = 4
_KEY_MAX = 20


def _fields(o):
    """The user text of an object as {key: value}."""
    return dict((o.get("records") or {}).get(_RECORD, {}))


def _doc_text():
    s = _vs._S
    if not hasattr(s, "rhino_doc_text"):
        s.rhino_doc_text = {}
    return s.rhino_doc_text


def _doc_data():
    s = _vs._S
    if not hasattr(s, "rhino_doc_data"):
        s.rhino_doc_data = {}
    return s.rhino_doc_data


def SetUserText(object_id, key, value=None, attach_to_geometry=False):
    """Sets a piece of text on an object under key. A value of None or "" removes the key. Returns True.

    A key longer than 20 characters raises NotImplementedError. attach_to_geometry is accepted and changes nothing.
    """
    o = _c.need(object_id, "SetUserText")
    name = str(key)
    if len(name) > _KEY_MAX:
        raise NotImplementedError("SetUserText: a key longer than %d characters isn't in Rodeo yet" % _KEY_MAX)
    h = _c.handle(o)
    text = "" if value is None else str(value)
    if text == "":
        if name in _fields(o):
            _vs.SetRField(h, _RECORD, name, "")
            o["records"][_RECORD][name] = ""
        return True
    _vs.NewField(_RECORD, name, "", _TEXT_FIELD, 0)
    _vs.SetRecord(h, _RECORD)
    _vs.SetRField(h, _RECORD, name, text)
    return True


def GetUserText(object_id, key=None, attached_to_geometry=False):
    """The text under key on an object (None when there is none), or with key left out, the keys the object has."""
    o = _c.need(object_id, "GetUserText")
    fields = dict((k, v) for k, v in _fields(o).items() if v != "")
    if key is None:
        return list(fields.keys())
    return fields.get(str(key))


def IsUserText(object_id):
    """True when the object has any user text."""
    o = _c.obj(object_id)
    return o is not None and any(v != "" for v in _fields(o).values())


def SetDocumentUserText(key, value=None):
    """Sets document text under key (removed when value is None or ""). Kept for this run only. Returns True."""
    table = _doc_text()
    name = str(key)
    if value is None or str(value) == "":
        table.pop(name, None)
    else:
        table[name] = str(value)
    return True


def GetDocumentUserText(key=None):
    """The document text under key, or with key left out, the list of keys."""
    table = _doc_text()
    if key is None:
        return list(table.keys())
    return table.get(str(key))


def IsDocumentUserText():
    """True when the document has any user text (this run)."""
    return len(_doc_text()) > 0


def DocumentUserTextCount():
    """How many document user text keys there are (this run)."""
    return len(_doc_text())


def SetDocumentData(section, entry, value):
    """Sets document data under a section and entry (kept for this run). Returns True."""
    _doc_data().setdefault(str(section), {})[str(entry)] = str(value)
    return True


def GetDocumentData(section=None, entry=None):
    """The document data: the value of an entry, the entries of a section, or with no section, the section names."""
    data = _doc_data()
    if section is None:
        return list(data.keys())
    sec = data.get(str(section))
    if sec is None:
        return None
    if entry is None:
        return list(sec.keys())
    return sec.get(str(entry))


def DeleteDocumentData(section=None, entry=None):
    """Deletes an entry, a whole section, or with nothing given, all the document data. True when something was deleted."""
    data = _doc_data()
    if section is None:
        found = bool(data)
        data.clear()
        return found
    sec = data.get(str(section))
    if sec is None:
        return False
    if entry is None:
        del data[str(section)]
        return True
    if str(entry) in sec:
        del sec[str(entry)]
        return True
    return False


def IsDocumentData():
    """True when the document has any data (this run)."""
    return len(_doc_data()) > 0


def DocumentDataCount():
    """How many sections of document data there are (this run)."""
    return len(_doc_data())
