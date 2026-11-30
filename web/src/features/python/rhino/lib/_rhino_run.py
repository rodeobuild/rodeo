"""Runs a Rhino Python script: where an old (Python 2) script is turned into Python 3, and what runs after it.

prepare(code, file) gives the code to run. It is the code itself when it compiles. Otherwise the same
code with the Python 2 forms this file knows how to change is tried, and that is used when it
compiles. When it still doesn't compile, the ORIGINAL SyntaxError is raised, so the user sees their
own line.

The changes keep every line where it was (a line's text may change, but a line never moves), so
the line numbers in an error are the ones in the user's file.

Changed: print statements (also print >>f, and the trailing comma), except E, e:, raise E, "msg",
backticks, <> , 0777 octal and 10L long literals, exec code in ns, dict.has_key(k), xrange,
raw_input, unicode, and .iteritems() / .itervalues() / .iterkeys(). Tabs in indentation are expanded
to 8 columns (Python 2's count) before the file is read.

finish(globals) runs after the script's code: a script with __commandname__ and a callable RunCommand
gets RunCommand(True), which is how Rhino runs a command.
"""

import io as _io
import re as _re
import tokenize as _tk

_SKIP = (_tk.NL, _tk.COMMENT)
_OPEN = ("(", "[", "{")
_CLOSE = (")", "]", "}")
# Python 2 forms that compile in Python 3 but fail or mean something else when run
_RUNTIME_PY2 = _re.compile(r"^[ \t]*print[ \t]*>>|\b(xrange|raw_input|unicode|iteritems|itervalues|iterkeys|has_key)\b", _re.M)
_NAMES = {"xrange": "range", "raw_input": "input", "unicode": "str"}
_ATTRS = {"iteritems": "items", "itervalues": "values", "iterkeys": "keys"}


# How a RhinoScript starts when its file name doesn't say (Option Explicit, a Sub or Function, Dim, Call).
_RVB_START = _re.compile(r"^(?:\s|'[^\n]*\n|rem\b[^\n]*\n)*(option\s+explicit|sub\s+\w|function\s+\w+\s*\(|dim\s+\w|call\s+\w)", _re.I)


def prepare(code, file):
    """The code to run for a script's text: as it is when it compiles, else converted from Python 2 when that compiles.

    A script with print >>f, x (which compiles in Python 3 as a tuple), or with a name that only fails when
    it runs (xrange, raw_input, unicode, iteritems...), is converted even though it compiles.
    """
    # RhinoScript (VBScript): translated to Python that calls rhinoscriptsyntax (_rvb.py)
    if file.lower().endswith(".rvb") or _RVB_START.match(code):
        import _rvb
        return _rvb.translate(code)[0]
    try:
        compile(code, file, "exec")
        original = None
        if not _RUNTIME_PY2.search(code):
            return code
    except SyntaxError as err:
        original = err
    fixed = None
    try:
        fixed = _convert(code)
        compile(fixed, file, "exec")
    except Exception:
        fixed = None
    if fixed is None:
        if original is None:
            return code
        raise original
    return fixed


def finish(globals_dict):
    """Runs after a script's code: a command (__commandname__ and RunCommand) is run as Rhino runs it."""
    if "__commandname__" in globals_dict and callable(globals_dict.get("RunCommand")):
        globals_dict["RunCommand"](True)


# ---- the converter: token passes over the text ------------------------------------------------------

def _convert(code):
    """The Python 3 text of a Python 2 script, or None when the text can't be read as Python tokens."""
    src = _re.sub(r"^[ \t]+", lambda m: m.group(0).expandtabs(8), code, flags=_re.M)
    try:
        for _ in range(50):
            before = src
            for p in (_numbers, _operators, _backticks, _names, _has_key, _prints, _execs, _excepts, _raises):
                src = _apply(src, p)
            if src == before:
                break
    except Exception:
        return None
    return src


def _tokens(src):
    return list(_tk.generate_tokens(_io.StringIO(src).readline))


def _line_starts(src):
    """The offset where each line starts (line n is at index n - 1)."""
    starts = [0]
    i = src.find("\n")
    while i >= 0:
        starts.append(i + 1)
        i = src.find("\n", i + 1)
    return starts


def _at(starts, rc):
    """The offset in the text of a token's (row, column)."""
    return starts[rc[0] - 1] + rc[1]


def _edit(starts, a, b, text):
    return (_at(starts, a), _at(starts, b), text)


def _apply(src, fn):
    """Runs one pass: fn gives (start, end, text) edits on this text, which are made from the end back."""
    toks = _tokens(src)
    edits = fn(src, toks, _line_starts(src))
    for a, b, text in sorted(edits, key=lambda e: (e[0], e[1]), reverse=True):
        src = src[:a] + text + src[b:]
    return src


def _numbers(src, toks, starts):
    out = []
    for i, t in enumerate(toks):
        if t.type != _tk.NUMBER:
            continue
        if _re.fullmatch(r"0+[1-9][0-9]*", t.string):
            out.append(_edit(starts, t.start, t.end, "0o" + t.string.lstrip("0")))
        if i + 1 < len(toks):
            n = toks[i + 1]
            if n.type == _tk.NAME and n.string in ("L", "l") and n.start == t.end:
                out.append(_edit(starts, n.start, n.end, ""))
    return out


def _operators(src, toks, starts):
    out = []
    for i, t in enumerate(toks[:-1]):
        n = toks[i + 1]
        if t.type != _tk.OP:
            continue
        if t.string == "<>":
            out.append(_edit(starts, t.start, t.end, "!="))
        elif t.string == "<" and n.type == _tk.OP and n.string == ">" and n.start == t.end:
            out.append(_edit(starts, t.start, n.end, "!="))
    return out


def _backticks(src, toks, starts):
    ticks = [t for t in toks if t.string == "`" and t.type in (_tk.OP, _tk.ERRORTOKEN)]
    out = []
    for k in range(0, len(ticks) - 1, 2):
        out.append(_edit(starts, ticks[k].start, ticks[k].end, "repr("))
        out.append(_edit(starts, ticks[k + 1].start, ticks[k + 1].end, ")"))
    return out


def _names(src, toks, starts):
    out = []
    for i, t in enumerate(toks):
        if t.type != _tk.NAME:
            continue
        after_dot = i > 0 and toks[i - 1].type == _tk.OP and toks[i - 1].string == "."
        if after_dot and t.string in _ATTRS:
            out.append(_edit(starts, t.start, t.end, _ATTRS[t.string]))
        elif not after_dot and t.string in _NAMES:
            out.append(_edit(starts, t.start, t.end, _NAMES[t.string]))
    return out


def _has_key(src, toks, starts):
    """obj.has_key(key) as (key in obj): one call per pass, the first one found."""
    for i, t in enumerate(toks):
        if not (t.type == _tk.NAME and t.string == "has_key" and i >= 2 and toks[i - 1].string == "."):
            continue
        if i + 1 >= len(toks) or toks[i + 1].string != "(":
            continue
        # the object: a dotted name, not something called or indexed
        j = i - 2
        if toks[j].type != _tk.NAME:
            continue
        while j >= 2 and toks[j - 1].type == _tk.OP and toks[j - 1].string == "." and toks[j - 2].type == _tk.NAME:
            j -= 2
        before = toks[j - 1] if j > 0 else None
        if before is not None and before.type == _tk.OP and before.string in (".", ")", "]"):
            continue
        depth = 0
        k = i + 1
        while k < len(toks):
            if toks[k].type == _tk.OP and toks[k].string in _OPEN:
                depth += 1
            elif toks[k].type == _tk.OP and toks[k].string in _CLOSE:
                depth -= 1
                if depth == 0:
                    break
            k += 1
        if k >= len(toks):
            continue
        arg = src[_at(starts, toks[i + 1].end): _at(starts, toks[k].start)].strip()
        obj = src[_at(starts, toks[j].start): _at(starts, toks[i - 2].end)]
        return [_edit(starts, toks[j].start, toks[k].end, "(%s in %s)" % (arg, obj))]
    return []


def _statement_starts(toks):
    """Indexes of the tokens that begin a statement: after a line end, an indent, a ';' or a ':' at depth 0."""
    out = []
    depth = 0
    prev = None
    for i, t in enumerate(toks):
        if t.type in _SKIP:
            continue
        if prev is None or prev.type in (_tk.NEWLINE, _tk.INDENT, _tk.DEDENT) or (
            prev.type == _tk.OP and (prev.string == ";" or (prev.string == ":" and depth == 0))
        ):
            out.append(i)
        if t.type == _tk.OP and t.string in _OPEN:
            depth += 1
        elif t.type == _tk.OP and t.string in _CLOSE:
            depth -= 1
        prev = t
    return out


def _statement_end(toks, i):
    """Index of the token that ends the statement starting at i (its line end, a ';' or a comment); None if unbalanced."""
    depth = 0
    for j in range(i + 1, len(toks)):
        t = toks[j]
        if t.type == _tk.OP and t.string in _OPEN:
            depth += 1
        elif t.type == _tk.OP and t.string in _CLOSE:
            depth -= 1
        elif depth == 0 and (t.type in (_tk.NEWLINE, _tk.ENDMARKER, _tk.COMMENT) or (t.type == _tk.OP and t.string == ";")):
            return j
        elif t.type in (_tk.NEWLINE, _tk.ENDMARKER):
            return None
    return None


def _top(toks, i, j):
    """Indexes of the tokens strictly between i and j that sit at depth 0 (inside no brackets)."""
    out = []
    depth = 0
    for k in range(i + 1, j):
        t = toks[k]
        if t.type == _tk.OP and t.string in _OPEN:
            depth += 1
        elif t.type == _tk.OP and t.string in _CLOSE:
            depth -= 1
        elif depth == 0:
            out.append(k)
    return out


def _is_op(t, s):
    return t.type == _tk.OP and t.string == s


def _close_of(toks, i):
    """Index of the bracket that closes the one opened at i, or None."""
    depth = 0
    for k in range(i, len(toks)):
        if toks[k].type == _tk.OP and toks[k].string in _OPEN:
            depth += 1
        elif toks[k].type == _tk.OP and toks[k].string in _CLOSE:
            depth -= 1
            if depth == 0:
                return k
    return None


def _body_edit(src, toks, starts, i, j, new):
    """Replaces the text between the keyword at i and the statement end at j by new, keeping its trailing space and its line count."""
    a = _at(starts, toks[i].end)
    b = _at(starts, toks[j].start)
    body = src[a:b]
    trail = body[len(body.rstrip()):]
    if new.count("\n") != body.count("\n"):
        return None
    return (a, b, new + trail)


def _print_new(src, toks, starts, i, j):
    a = _at(starts, toks[i].end)
    b = _at(starts, toks[j].start)
    rest_ops = i + 1 < j and _is_op(toks[i + 1], ">>")
    if rest_ops:
        commas = [k for k in _top(toks, i + 1, j) if _is_op(toks[k], ",")]
        if commas:
            file_text = src[_at(starts, toks[i + 1].end): _at(starts, toks[commas[0]].start)]
            rest = src[_at(starts, toks[commas[0]].end): b]
        else:
            file_text = src[_at(starts, toks[i + 1].end): b]
            rest = ""
        rest = rest.strip()
        soft = rest.endswith(",")
        if soft:
            rest = rest[:-1].rstrip()
        args = ([rest] if rest else []) + ["file=" + file_text.strip()]
    else:
        text = src[a:b].strip()
        soft = text.endswith(",")
        if soft:
            text = text[:-1].rstrip()
        if not text and not soft:
            args = []
        elif not text:
            return None
        else:
            args = [text]
    if soft:
        args.append('end=" "')
    return "(" + ", ".join(args) + ")"


def _prints(src, toks, starts):
    out = []
    for i in _statement_starts(toks):
        t = toks[i]
        if t.type != _tk.NAME or t.string != "print" or i + 1 >= len(toks):
            continue
        n = toks[i + 1]
        if n.type == _tk.OP and n.string == "(":
            # print(x) means the same in both; print (a), b is a Python 2 print statement, so only a lone group is left
            c = _close_of(toks, i + 1)
            if c is None or c + 1 >= len(toks) or toks[c + 1].type in (_tk.NEWLINE, _tk.ENDMARKER, _tk.COMMENT) or _is_op(toks[c + 1], ";"):
                continue
        elif not (n.type in (_tk.NAME, _tk.NUMBER, _tk.STRING, _tk.NEWLINE, _tk.ENDMARKER, _tk.COMMENT)
                  or (n.type == _tk.OP and n.string in (">>", "-", "+", "[", "{", "~", ";"))):
            continue
        j = _statement_end(toks, i)
        if j is None:
            continue
        new = _print_new(src, toks, starts, i, j)
        if new is None:
            continue
        edit = _body_edit(src, toks, starts, i, j, new)
        if edit:
            out.append(edit)
    return out


def _execs(src, toks, starts):
    out = []
    for i in _statement_starts(toks):
        t = toks[i]
        if t.type != _tk.NAME or t.string != "exec" or i + 1 >= len(toks):
            continue
        n = toks[i + 1]
        if not (n.type in (_tk.NAME, _tk.STRING, _tk.NUMBER) or (n.type == _tk.OP and n.string in ("[", "{", "-"))):
            continue
        j = _statement_end(toks, i)
        if j is None:
            continue
        ins = [k for k in _top(toks, i, j) if toks[k].type == _tk.NAME and toks[k].string == "in"]
        a = _at(starts, toks[i].end)
        b = _at(starts, toks[j].start)
        if ins:
            k = ins[0]
            code = src[a: _at(starts, toks[k].start)].strip()
            ns = src[_at(starts, toks[k].end): b].strip()
            if not code or not ns:
                continue
            new = "(%s, %s)" % (code, ns)
        else:
            code = src[a:b].strip()
            if not code:
                continue
            new = "(%s)" % code
        edit = _body_edit(src, toks, starts, i, j, new)
        if edit:
            out.append(edit)
    return out


def _excepts(src, toks, starts):
    """except E, e: becomes except E as e:."""
    out = []
    for i in _statement_starts(toks):
        t = toks[i]
        if t.type != _tk.NAME or t.string != "except":
            continue
        j = _statement_end(toks, i)
        if j is None:
            continue
        colons = [k for k in _top(toks, i, j) if _is_op(toks[k], ":")]
        if not colons:
            continue
        commas = [k for k in _top(toks, i, colons[0]) if _is_op(toks[k], ",")]
        if len(commas) == 1:
            c = toks[commas[0]]
            out.append(_edit(starts, c.start, c.end, " as"))
    return out


def _raises(src, toks, starts):
    """raise E, "msg" becomes raise E("msg"): one comma, two parts."""
    out = []
    for i in _statement_starts(toks):
        t = toks[i]
        if t.type != _tk.NAME or t.string != "raise":
            continue
        j = _statement_end(toks, i)
        if j is None:
            continue
        commas = [k for k in _top(toks, i, j) if _is_op(toks[k], ",")]
        if len(commas) != 1:
            continue
        c = toks[commas[0]]
        c_end = _at(starts, c.end)
        spaces = len(src[c_end:]) - len(src[c_end:].lstrip(" \t"))
        body_a = _at(starts, toks[i].end)
        end = body_a + len(src[body_a: _at(starts, toks[j].start)].rstrip())
        out.append((_at(starts, c.start), c_end + spaces, "("))
        out.append((end, end, ")"))
    return out
