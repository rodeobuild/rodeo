"""RhinoScript (VBScript 5, the .rvb files) translated to Python that calls rhinoscriptsyntax.

translate(text) gives (python_text, where): the Python text, and for each of its lines the RhinoScript
line it came from (0 for the lines the translator adds). The Python text starts by importing this
module's runtime into its own globals, so it runs as it is: exec(compile(python_text, name, "exec"), g).
Its whole body sits in one try, so an error in the script comes out as a VsError naming the RhinoScript
line (the runner reads that line from the exception, as it does for Vectorscript).

Pipeline: lex (case-insensitive words, comments, continuation lines, numbers, "" strings) -> parse to a
tree of tuples -> find the procedures that write their ByRef arguments (those hand the new values back
in a tuple) -> generate Python. Names are folded to lower case and prefixed: v_ for variables, p_ for
Sub and Function, fn_ for the built-in functions, vb_ for the runtime helpers.
"""

import datetime as _dt
import math as _math
import os as _os
import random as _random
import time as _time

# ---- errors -----------------------------------------------------------------------------------------


class VsError(Exception):
    """A script error with the RhinoScript line it is at. The runner reports the line of a VsError."""

    def __init__(self, message, line=None):
        Exception.__init__(self, message)
        self.line = line


def _syntax(message, line):
    return VsError("RhinoScript: " + message, line)


# ---- lexer ------------------------------------------------------------------------------------------

_SYMS2 = ("<>", "<=", ">=")
_SYMS1 = "+-*/\\^&().,=<>:"


def _lex(src):
    """The tokens of a script: (kind, value, line, raw). Kinds: id (value lower-cased), num, str, sym, eol, eof."""
    toks = []
    if src.startswith("﻿"):
        src = src[1:]
    i, line, n = 0, 1, len(src)
    while i < n:
        c = src[i]
        if c == "\n":
            if not toks or toks[-1][0] != "eol":
                toks.append(("eol", None, line, "\n"))
            line += 1
            i += 1
        elif c in " \t\r\f\v ":
            i += 1
        elif c == "'":
            j = src.find("\n", i)
            i = n if j < 0 else j
        elif c == '"':
            j, buf = i + 1, []
            while True:
                if j >= n or src[j] == "\n":
                    raise _syntax("a string isn't closed", line)
                if src[j] == '"':
                    if j + 1 < n and src[j + 1] == '"':
                        buf.append('"')
                        j += 2
                        continue
                    break
                buf.append(src[j])
                j += 1
            toks.append(("str", "".join(buf), line, src[i:j + 1]))
            i = j + 1
        elif c.isdigit() or (c == "." and i + 1 < n and src[i + 1].isdigit()):
            j = i
            while j < n and src[j].isdigit():
                j += 1
            is_float = False
            if j < n and src[j] == "." and j + 1 < n and src[j + 1].isdigit():
                is_float = True
                j += 1
                while j < n and src[j].isdigit():
                    j += 1
            if j < n and src[j] in "eEdD":
                k = j + 1
                if k < n and src[k] in "+-":
                    k += 1
                if k < n and src[k].isdigit():
                    is_float = True
                    while k < n and src[k].isdigit():
                        k += 1
                    j = k
            text = src[i:j].replace("d", "e").replace("D", "e")
            toks.append(("num", float(text) if is_float else int(text), line, src[i:j]))
            i = j
        elif c == "&" and i + 1 < n and src[i + 1] in "hHoO" and i + 2 < n and src[i + 2] in "0123456789abcdefABCDEF":
            j = i + 2
            base = 16 if src[i + 1] in "hH" else 8
            digits = "0123456789abcdefABCDEF" if base == 16 else "01234567"
            while j < n and src[j] in digits:
                j += 1
            value = int(src[i + 2:j], base)
            if j < n and src[j] == "&":
                j += 1  # the Long type mark, as in &H23&
            toks.append(("num", value, line, src[i:j]))
            i = j
        elif c == "#":
            raise _syntax("date literals (#...#) aren't translated yet", line)
        elif c.isalpha() or c == "_":
            j = i
            while j < n and (src[j].isalnum() or src[j] == "_"):
                j += 1
            word = src[i:j]
            if word == "_":
                # line continuation: only a comment or spaces may follow the underscore
                k = j
                while k < n and src[k] in " \t\r":
                    k += 1
                if k < n and src[k] == "'":
                    k = src.find("\n", k)
                    k = n if k < 0 else k
                if k >= n or src[k] != "\n":
                    raise _syntax("the line continuation _ must end its line", line)
                i = k + 1
                line += 1
                continue
            low = word.lower()
            if low == "rem" and (not toks or toks[-1][0] == "eol" or toks[-1][:2] == ("sym", ":")):
                k = src.find("\n", j)
                i = n if k < 0 else k
                continue
            toks.append(("id", low, line, word))
            i = j
        else:
            two = src[i:i + 2]
            if two in _SYMS2:
                toks.append(("sym", two, line, two))
                i += 2
            elif c in _SYMS1:
                # a ( after a space is recorded, for a statement like Rhino.Print (a) & b
                spaced = c == "(" and i > 0 and src[i - 1] in " \t"
                toks.append(("sym", c, line, " (" if spaced else c))
                i += 1
            else:
                raise _syntax("unexpected character %r" % c, line)
    toks.append(("eol", None, line, ""))
    toks.append(("eof", None, line, ""))
    return toks


# ---- parser -----------------------------------------------------------------------------------------
# Nodes are tuples whose first item is a tag. Items inside Dim/Redim/Const etc. carry their own tags so
# that a tree walk never mistakes a name for a node.

_RESERVED = set((
    "then else elseif end loop next wend to step case while until is in and or xor eqv imp mod "
    "preserve explicit byval byref optional"
).split())



class _Parser(object):
    def __init__(self, toks):
        self.t = toks
        self.p = 0
        self.withs = []
        self.nwith = 0

    # token helpers
    def peek(self, k=0):
        return self.t[min(self.p + k, len(self.t) - 1)]

    def next(self):
        tok = self.t[self.p]
        if self.p < len(self.t) - 1:
            self.p += 1
        return tok

    def is_id(self, *words, k=0):
        tok = self.peek(k)
        return tok[0] == "id" and tok[1] in words

    def is_sym(self, s, k=0):
        tok = self.peek(k)
        return tok[0] == "sym" and tok[1] == s

    def err(self, message, tok=None):
        return _syntax(message, (tok or self.peek())[2])

    def want_sym(self, s):
        if not self.is_sym(s):
            raise self.err("expected %s, found %s" % (s, self.describe()))
        return self.next()

    def want_id(self, *words):
        if not self.is_id(*words):
            raise self.err("expected %s, found %s" % (" or ".join(words), self.describe()))
        return self.next()

    def describe(self):
        tok = self.peek()
        if tok[0] == "eol":
            return "the end of the line"
        if tok[0] == "eof":
            return "the end of the script"
        return repr(tok[3])

    def name_tok(self):
        tok = self.peek()
        if tok[0] != "id" or tok[1] in _RESERVED:
            raise self.err("expected a name, found %s" % self.describe())
        return self.next()

    def at_end(self):
        tok = self.peek()
        return tok[0] in ("eol", "eof") or (tok[0] == "sym" and tok[1] == ":") or (tok[0] == "id" and tok[1] == "else")

    def end_statement(self):
        if not self.at_end():
            raise self.err("unexpected %s at the end of a statement" % self.describe())

    def skip_separators(self):
        while True:
            tok = self.peek()
            if tok[0] == "eol" or (tok[0] == "sym" and tok[1] == ":"):
                self.next()
            else:
                return

    # program and blocks
    def program(self):
        body, procs = [], []
        while True:
            self.skip_separators()
            tok = self.peek()
            if tok[0] == "eof":
                break
            if self.is_id("public", "private") and self.is_id("sub", "function", k=1):
                self.next()
                continue
            if self.is_id("sub", "function"):
                procs.append(self.procedure())
            else:
                body.append(self.statement())
        return body, procs

    def block(self, terms, opened):
        out = []
        while True:
            self.skip_separators()
            tok = self.peek()
            if tok[0] == "eof":
                raise self.err("the block that starts on line %d has no end" % opened, tok)
            if tok[0] == "id" and tok[1] in terms:
                return out
            out.append(self.statement())

    def procedure(self):
        kw = self.next()
        line = kw[2]
        name = self.name_tok()
        params = []
        if self.is_sym("("):
            self.next()
            while not self.is_sym(")"):
                byref, optional = True, False
                while self.is_id("byval", "byref", "optional"):
                    word = self.next()[1]
                    if word == "byval":
                        byref = False
                    elif word == "optional":
                        optional = True
                pt = self.name_tok()
                params.append(("param", pt[1], pt[3], byref, optional, pt[2]))
                if self.is_sym(","):
                    self.next()
                elif not self.is_sym(")"):
                    raise self.err("expected , or ) in the parameters, found %s" % self.describe())
            self.next()
        self.end_statement()
        body = self.block(("end",), line)
        self.next()
        self.want_id(kw[1])
        return ("proc", kw[1], name[1], name[3], params, body, line)

    # statements
    def statement(self):
        tok = self.peek()
        line = tok[2]
        if tok[0] == "sym" and tok[1] == ".":
            return self.simple_statement()
        if tok[0] != "id":
            raise self.err("expected a statement, found %s" % self.describe())
        w = tok[1]
        if w in ("dim", "public", "private"):
            if self.is_id("const", k=1):
                self.next()
                return self.const_stmt()
            return self.dim_stmt()
        if w == "const":
            return self.const_stmt()
        if w == "redim":
            return self.redim_stmt()
        if w == "erase":
            self.next()
            items = [("item", self.name_tok()[1], None, None, line)]
            while self.is_sym(","):
                self.next()
                items.append(("item", self.name_tok()[1], None, None, line))
            self.end_statement()
            return ("erase", items, line)
        if w == "option":
            self.next()
            self.want_id("explicit")
            self.end_statement()
            return ("nop", line)
        if w == "call":
            self.next()
            expr = self.postfix()
            self.end_statement()
            return ("callstmt", expr, line)
        if w in ("set", "let"):
            self.next()
            target = self.postfix()
            self.want_sym("=")
            value = self.expr()
            self.end_statement()
            return ("assign", target, value, line)
        if w == "if":
            return self.if_stmt()
        if w == "select":
            return self.select_stmt()
        if w == "for":
            return self.for_stmt()
        if w == "do":
            return self.do_stmt()
        if w == "while":
            self.next()
            cond = self.expr()
            self.end_statement()
            body = self.block(("wend",), line)
            self.next()
            return ("while", cond, body, line)
        if w == "with":
            self.next()
            obj = self.expr()
            self.end_statement()
            self.nwith += 1
            wid = self.nwith
            self.withs.append(wid)
            body = self.block(("end",), line)
            self.withs.pop()
            self.next()
            self.want_id("with")
            return ("with", wid, obj, body, line)
        if w == "exit":
            self.next()
            kind = self.want_id("for", "do", "sub", "function")[1]
            return ("exit", kind, line)
        if w == "on":
            self.next()
            self.want_id("error")
            if self.is_id("resume"):
                self.next()
                self.want_id("next")
                self.end_statement()
                return ("onerror", "resume", line)
            self.want_id("goto")
            neg = False
            if self.is_sym("-"):
                self.next()
                neg = True
            num = self.peek()
            if num[0] != "num" or num[1] not in (0, 1):
                raise self.err("On Error GoTo takes 0 or -1; jumping to a label isn't supported")
            self.next()
            self.end_statement()
            return ("onerror", "goto0", line)
        if w == "end":
            self.next()
            if self.is_id("if", "select", "with", "sub", "function"):
                raise self.err("End %s without its block" % self.peek()[3])
            self.end_statement()
            return ("stop", line)
        if w in ("sub", "function"):
            raise self.err("%s can only be defined at the top of the script, not inside a block" % w.capitalize())
        if w == "class":
            raise self.err("Class blocks aren't supported in Rodeo yet")
        if w in ("loop", "next", "wend", "else", "elseif", "case"):
            raise self.err("%s without its matching block" % w.capitalize())
        if w in ("goto", "resume", "stop"):
            raise self.err("%s isn't supported in Rodeo yet" % w.capitalize())
        return self.simple_statement()

    def dim_stmt(self):
        line = self.next()[2]
        items = []
        while True:
            nm = self.name_tok()
            dims = None
            if self.is_sym("("):
                self.next()
                if self.is_sym(")"):
                    dims = "dyn"
                else:
                    dims = [self.expr()]
                    while self.is_sym(","):
                        self.next()
                        dims.append(self.expr())
                self.want_sym(")")
            items.append(("item", nm[1], nm[3], dims, nm[2]))
            if not self.is_sym(","):
                break
            self.next()
        self.end_statement()
        return ("dim", items, line)

    def redim_stmt(self):
        line = self.next()[2]
        preserve = False
        if self.is_id("preserve"):
            self.next()
            preserve = True
        items = []
        while True:
            nm = self.name_tok()
            self.want_sym("(")
            dims = [self.expr()]
            while self.is_sym(","):
                self.next()
                dims.append(self.expr())
            self.want_sym(")")
            items.append(("item", nm[1], nm[3], dims, nm[2]))
            if not self.is_sym(","):
                break
            self.next()
        self.end_statement()
        return ("redim", preserve, items, line)

    def const_stmt(self):
        line = self.next()[2]
        items = []
        while True:
            nm = self.name_tok()
            self.want_sym("=")
            items.append(("item", nm[1], nm[3], self.expr(), nm[2]))
            if not self.is_sym(","):
                break
            self.next()
        self.end_statement()
        return ("const", items, line)

    def simple_statement(self):
        line = self.peek()[2]
        target = self.postfix(bare=True)
        if self.is_sym("="):
            self.next()
            value = self.expr()
            self.end_statement()
            return ("assign", target, value, line)
        if target[0] == "call":
            self.end_statement()
            return ("callstmt", target, line)
        if target[0] not in ("name", "member"):
            raise self.err("expected = or a procedure call, found %s" % self.describe())
        args = []
        if not self.at_end():
            args.append(self.bare_arg())
            while self.is_sym(","):
                self.next()
                args.append(self.bare_arg())
        self.end_statement()
        return ("callstmt", ("call", target, args) if args else target, line)

    def bare_arg(self):
        if self.is_sym(",") or self.at_end():
            return ("omitted", self.peek()[2])
        return self.expr()

    def if_stmt(self):
        line = self.next()[2]
        cond = self.expr()
        self.want_id("then")
        branches, els = [], None
        if self.at_end():
            branches.append((cond, self.block(("elseif", "else", "end"), line)))
            while True:
                if self.is_id("elseif"):
                    self.next()
                    c = self.expr()
                    self.want_id("then")
                    branches.append((c, self.block(("elseif", "else", "end"), line)))
                elif self.is_id("else"):
                    self.next()
                    els = self.block(("end",), line)
                else:
                    break
            self.want_id("end")
            self.want_id("if")
            self.end_statement()
        else:
            branches.append((cond, self.single_line(line)))
            if self.is_id("else"):
                self.next()
                els = self.single_line(line)
        return ("if", branches, els, line)

    def single_line(self, line):
        out = []
        while True:
            out.append(self.statement())
            if self.is_sym(":") and not self.is_id("else", k=1):
                self.next()
                if self.is_id("else"):
                    break
                continue
            break
        return out

    def select_stmt(self):
        line = self.next()[2]
        self.want_id("case")
        subject = self.expr()
        self.end_statement()
        cases, els = [], None
        while True:
            self.skip_separators()
            if self.is_id("case"):
                self.next()
                if self.is_id("else"):
                    self.next()
                    els = self.block(("case", "end"), line)
                    continue
                tests = []
                while True:
                    if self.is_id("is"):
                        self.next()
                        op = self.peek()
                        if op[0] != "sym" or op[1] not in ("=", "<>", "<", ">", "<=", ">="):
                            raise self.err("Case Is needs a comparison, found %s" % self.describe())
                        self.next()
                        tests.append(("is", op[1], self.expr()))
                    else:
                        first = self.expr()
                        if self.is_id("to"):
                            self.next()
                            tests.append(("range", first, self.expr()))
                        else:
                            tests.append(("eq", first))
                    if not self.is_sym(","):
                        break
                    self.next()
                first = []
                if not self.at_end():
                    first = self.single_line(line)
                self.skip_separators()
                cases.append(("case", tests, first + self.block(("case", "end"), line)))
            elif self.is_id("end"):
                self.next()
                self.want_id("select")
                self.end_statement()
                break
            else:
                raise self.err("expected Case or End Select, found %s" % self.describe())
        return ("select", subject, cases, els, line)

    def for_stmt(self):
        line = self.next()[2]
        if self.is_id("each"):
            self.next()
            var = self.name_tok()
            self.want_id("in")
            coll = self.expr()
            self.end_statement()
            body = self.block(("next",), line)
            self.next()
            if self.peek()[0] == "id":
                self.next()
            self.end_statement()
            return ("foreach", var[1], coll, body, line)
        var = self.name_tok()
        self.want_sym("=")
        start = self.expr()
        self.want_id("to")
        end = self.expr()
        step = None
        if self.is_id("step"):
            self.next()
            step = self.expr()
        self.end_statement()
        body = self.block(("next",), line)
        self.next()
        if self.peek()[0] == "id":
            self.next()
        self.end_statement()
        return ("for", var[1], start, end, step, body, line)

    def do_stmt(self):
        line = self.next()[2]
        kind, cond, when = None, None, None
        if self.is_id("while", "until"):
            kind = self.next()[1]
            cond = self.expr()
            when = "pre"
        self.end_statement()
        body = self.block(("loop",), line)
        self.next()
        if self.is_id("while", "until"):
            if when is not None:
                raise self.err("a Do loop can't test its condition at both ends")
            kind = self.next()[1]
            cond = self.expr()
            when = "post"
        self.end_statement()
        return ("do", kind, cond, body, when, line)

    # expressions, lowest precedence first
    def expr(self):
        a = self.xor_level()
        while self.is_id("eqv", "imp"):
            op = self.next()[1]
            a = ("bin", op, a, self.xor_level())
        return a

    def xor_level(self):
        a = self.or_level()
        while self.is_id("xor"):
            self.next()
            a = ("bin", "xor", a, self.or_level())
        return a

    def or_level(self):
        a = self.and_level()
        while self.is_id("or"):
            self.next()
            a = ("bin", "or", a, self.and_level())
        return a

    def and_level(self):
        a = self.not_level()
        while self.is_id("and"):
            self.next()
            a = ("bin", "and", a, self.not_level())
        return a

    def not_level(self):
        if self.is_id("not"):
            self.next()
            return ("un", "not", self.not_level())
        return self.cmp_level()

    def cmp_level(self):
        a = self.concat_level()
        while True:
            if self.is_id("is"):
                self.next()
                a = ("is", a, self.concat_level())
            elif self.peek()[0] == "sym" and self.peek()[1] in ("=", "<>", "<", ">", "<=", ">="):
                op = self.next()[1]
                a = ("bin", op, a, self.concat_level())
            else:
                return a

    def concat_level(self):
        a = self.add_level()
        while self.is_sym("&"):
            self.next()
            a = ("bin", "&", a, self.add_level())
        return a

    def add_level(self):
        a = self.mod_level()
        while self.is_sym("+") or self.is_sym("-"):
            op = self.next()[1]
            a = ("bin", op, a, self.mod_level())
        return a

    def mod_level(self):
        a = self.idiv_level()
        while self.is_id("mod"):
            self.next()
            a = ("bin", "mod", a, self.idiv_level())
        return a

    def idiv_level(self):
        a = self.mult_level()
        while self.is_sym("\\"):
            self.next()
            a = ("bin", "\\", a, self.mult_level())
        return a

    def mult_level(self):
        a = self.unary()
        while self.is_sym("*") or self.is_sym("/"):
            op = self.next()[1]
            a = ("bin", op, a, self.unary())
        return a

    def unary(self):
        if self.is_sym("-"):
            self.next()
            return ("un", "neg", self.unary())
        if self.is_sym("+"):
            self.next()
            return self.unary()
        return self.power()

    def power(self):
        a = self.postfix()
        while self.is_sym("^"):
            self.next()
            # left to right: 2 ^ 3 ^ 2 is (2 ^ 3) ^ 2; a sign may stand in front of the exponent
            b = self.unary() if (self.is_sym("-") or self.is_sym("+")) else self.postfix()
            a = ("bin", "^", a, b)
        return a

    def postfix(self, bare=False):
        """A primary with its ( ) calls and . members. In a bare call statement a ( after a space starts the argument."""
        node = self.primary()
        while True:
            if self.is_sym("(") and not (bare and self.peek()[3] == " ("):
                node = ("call", node, self.arglist())
            elif self.is_sym("."):
                self.next()
                nm = self.peek()
                if nm[0] != "id":
                    raise self.err("expected a member name after ., found %s" % self.describe())
                self.next()
                node = ("member", node, nm[1], nm[3])
            else:
                return node

    def arglist(self):
        self.next()
        args = []
        if self.is_sym(")"):
            self.next()
            return args
        while True:
            if self.is_sym(",") or self.is_sym(")"):
                args.append(("omitted", self.peek()[2]))
            else:
                args.append(self.expr())
            if self.is_sym(","):
                self.next()
                continue
            self.want_sym(")")
            return args

    def primary(self):
        tok = self.peek()
        kind, val, line = tok[0], tok[1], tok[2]
        if kind == "num":
            self.next()
            return ("num", val)
        if kind == "str":
            self.next()
            return ("str", val)
        if kind == "sym" and val == "(":
            self.next()
            e = self.expr()
            self.want_sym(")")
            return e
        if kind == "sym" and val == ".":
            if not self.withs:
                raise self.err("a line that starts with . needs a With block")
            self.next()
            nm = self.peek()
            if nm[0] != "id":
                raise self.err("expected a member name after ., found %s" % self.describe())
            self.next()
            return ("member", ("withvar", self.withs[-1]), nm[1], nm[3])
        if kind == "id":
            if val == "true":
                self.next()
                return ("lit", True)
            if val == "false":
                self.next()
                return ("lit", False)
            if val in ("null", "empty", "nothing"):
                self.next()
                return ("lit", None)
            if val == "new":
                self.next()
                cls = self.name_tok()
                return ("call", ("name", "createobject", "CreateObject", line), [("str", cls[3])])
            if val in _RESERVED:
                raise self.err("expected an expression, found %s" % self.describe())
            self.next()
            return ("name", val, tok[3], line)
        raise self.err("expected an expression, found %s" % self.describe())


def _parse(src):
    return _Parser(_lex(src)).program()


# ---- what the tree says -------------------------------------------------------------------------------

def _walk(x):
    """Every tagged node under x, the node itself first."""
    if isinstance(x, tuple):
        if x and isinstance(x[0], str):
            yield x
        for c in x:
            if isinstance(c, (tuple, list)):
                yield from _walk(c)
    elif isinstance(x, list):
        for c in x:
            yield from _walk(c)


# the built-in functions: the translator calls fn_<name>, which the runtime defines
_BUILTINS = set((
    "isnull isarray isempty isnumeric isobject isdate ismissing vartype typename array ubound lbound "
    "join split filter len left right mid instr instrrev replace ucase lcase trim ltrim rtrim space "
    "string strcomp strreverse chr asc cstr cint clng cdbl csng cbool int fix round abs sgn sqr sin "
    "cos tan atn exp log rnd randomize hex oct formatnumber formatpercent now date time timer year "
    "month day hour minute second msgbox inputbox createobject rgb chrw cbyte cdate ccur getobject "
    "execute executeglobal eval"
).split())

# constants inlined where they are used (VBScript's values; colours are BGR integers as in VB)
_CONSTS = {
    "vbcrlf": "\r\n", "vbnewline": "\r\n", "vbcr": "\r", "vblf": "\n", "vbtab": "\t",
    "vbnullstring": "", "vbnullchar": "\x00", "vbbinarycompare": 0, "vbtextcompare": 1,
    "vbusedefault": -2, "vbtrue": -1, "vbfalse": 0,
    "vbokonly": 0, "vbokcancel": 1, "vbabortretryignore": 2, "vbyesnocancel": 3, "vbyesno": 4,
    "vbretrycancel": 5, "vbcritical": 16, "vbquestion": 32, "vbexclamation": 48, "vbinformation": 64,
    "vbdefaultbutton1": 0, "vbdefaultbutton2": 256, "vbdefaultbutton3": 512,
    "vbok": 1, "vbcancel": 2, "vbabort": 3, "vbretry": 4, "vbignore": 5, "vbyes": 6, "vbno": 7,
    "vbempty": 0, "vbnull": 1, "vbinteger": 2, "vblong": 3, "vbsingle": 4, "vbdouble": 5,
    "vbcurrency": 6, "vbdate": 7, "vbstring": 8, "vbobject": 9, "vberror": 10, "vbboolean": 11,
    "vbvariant": 12, "vbdataobject": 13, "vbdecimal": 14, "vbbyte": 17, "vbarray": 8192,
    "vbblack": 0, "vbred": 255, "vbgreen": 65280, "vbyellow": 65535, "vbblue": 16711680,
    "vbmagenta": 16711935, "vbcyan": 16776960, "vbwhite": 16777215,
    "forreading": 1, "forwriting": 2, "forappending": 8,
}

_OBJECTS = {"rhino": "Rhino", "err": "vb_err"}

_PY_OPS = {"=": "==", "<>": "!=", "<": "<", ">": ">", "<=": "<=", ">=": ">="}
_BIN_HELPERS = {
    "+": "vb_add", "-": "vb_sub", "*": "vb_mul", "/": "vb_div", "\\": "vb_idiv", "mod": "vb_mod",
    "^": "vb_pow", "&": "vb_cat", "and": "vb_and", "or": "vb_or", "xor": "vb_xor", "eqv": "vb_eqv",
    "imp": "vb_imp",
}


class _Proc(object):
    def __init__(self, node):
        self.kind = node[1]
        self.lname = node[2]
        self.raw = node[3]
        self.params = [(p[1], p[3], p[4]) for p in node[4]]
        self.pindex = dict((p[1], i) for i, p in enumerate(node[4]))
        self.body = node[5]
        self.line = node[6]
        self.wb = []  # indices of the ByRef parameters this procedure writes: handed back in its result

    @property
    def func(self):
        return self.kind == "function"


class _Ctx(object):
    def __init__(self, proc):
        self.proc = proc
        self.func = proc.lname if proc is not None and proc.func else None
        self.touched = set()
        self.written = set()  # names given a whole new value (rebound), which a global must declare
        self.loops = []
        self.onerr = False


class _Gen(object):
    def __init__(self, body, procs):
        self.body = body
        self.procs = {}
        for node in procs:
            p = _Proc(node)
            if p.lname in self.procs:
                raise VsError("RhinoScript: %s is defined twice" % p.raw, p.line)
            self.procs[p.lname] = p
        self.ntmp = 0
        self.lines = []  # (indent, text, RhinoScript line)
        self.ctx = None
        self.ref_declared = set()  # names declared or assigned anywhere (a name called with ( ) is then an array)
        self.script_names = set()
        self._collect()
        self._writebacks()

    # ---- analysis
    def _collect(self):
        for node in _walk(self.body):
            self._declares(node, self.script_names)
        self.ref_declared |= self.script_names
        for p in self.procs.values():
            for prm in p.pindex:
                self.ref_declared.add(prm)
            for node in _walk(p.body):
                self._declares(node, self.ref_declared)

    def _declares(self, node, into):
        tag = node[0]
        if tag in ("dim", "const", "redim", "erase"):
            items = node[1] if tag != "redim" else node[2]
            for it in items:
                into.add(it[1])
        elif tag == "assign":
            t = node[1]
            if t[0] == "name":
                into.add(t[1])
            elif t[0] == "call" and t[1][0] == "name":
                into.add(t[1][1])
        elif tag in ("for", "foreach"):
            into.add(node[1])

    def _writebacks(self):
        changed = True
        while changed:
            changed = False
            for p in self.procs.values():
                wrote = set()
                for node in _walk(p.body):
                    tag = node[0]
                    if tag == "assign" and node[1][0] == "name" and node[1][1] in p.pindex:
                        wrote.add(p.pindex[node[1][1]])
                    elif tag == "redim":
                        for it in node[2]:
                            if it[1] in p.pindex:
                                wrote.add(p.pindex[it[1]])
                    elif tag == "erase":
                        for it in node[1]:
                            if it[1] in p.pindex:
                                wrote.add(p.pindex[it[1]])
                    elif tag in ("for", "foreach") and node[1] in p.pindex:
                        wrote.add(p.pindex[node[1]])
                    elif tag == "call" and node[1][0] == "name" and node[1][1] in self.procs:
                        q = self.procs[node[1][1]]
                        for i, a in enumerate(node[2]):
                            if i in q.wb and a[0] == "name" and a[1] in p.pindex:
                                wrote.add(p.pindex[a[1]])
                wrote = set(i for i in wrote if p.params[i][1]) if p.params else set()
                new = sorted(wrote)
                if new != p.wb:
                    p.wb = new
                    changed = True

    # ---- output
    def emit(self, ind, text, line):
        self.lines.append((ind, text, line))

    def tmp(self, stem="_t"):
        self.ntmp += 1
        return "%s%d" % (stem, self.ntmp)

    def touch(self, lname):
        if self.ctx is not None:
            self.ctx.touched.add(lname)

    def rebind(self, lname):
        self.touch(lname)
        if self.ctx is not None:
            self.ctx.written.add(lname)

    def generate(self):
        base = 1
        for n in sorted(self.script_names):
            self.emit(base, "v_%s = None" % n, 0)
        for p in self.procs.values():
            self.gen_proc(p, base)
        self.ctx = _Ctx(None)
        for st in self.body:
            self.stmt(st, base)
        return self.assemble()

    def gen_proc(self, p, base):
        self.ctx = _Ctx(p)
        start = len(self.lines)
        if p.func:
            self.ctx.touched.add(p.lname)
        ret = "v_%s" % p.lname if p.func else "None"
        if p.wb:
            ret = "(%s)" % ", ".join([ret] + ["v_%s" % p.params[i][0] for i in p.wb])
        for st in p.body:
            self.stmt(st, base + 1)
        self.emit(base + 1, "return " + ret, p.line)
        body = self.lines[start:]
        del self.lines[start:]
        params = []
        for lname, byref, optional in p.params:
            params.append("v_%s" % lname + (" = vb_missing" if optional else ""))
        head = [(base, "def p_%s(%s):" % (p.lname, ", ".join(params)), p.line)]
        declared = set(prm[0] for prm in p.params) | set([p.lname] if p.func else [])
        for node in _walk(p.body):
            if node[0] == "dim" or node[0] == "const":
                for it in node[1]:
                    declared.add(it[1])
        pnames = set(prm[0] for prm in p.params)
        # a script-level name the procedure doesn't declare itself is the script's: global when written,
        # and left alone when only read
        is_global = lambda n: n in self.script_names and n not in declared and n not in pnames
        gl = sorted(n for n in self.ctx.written if is_global(n))
        locs = sorted(n for n in self.ctx.touched if n not in pnames and not is_global(n))
        if gl:
            head.append((base + 1, "global " + ", ".join("v_" + n for n in gl), p.line))
        for n in locs:
            head.append((base + 1, "v_%s = None" % n, p.line))
        self.lines.extend(head + body)
        self.ctx = None

    def assemble(self):
        header = ["import _rvb as _vbr", "globals().update(_vbr.runtime())", "_VB_WHERE = None"]
        out = [(0, h, 0) for h in header]
        out.append((0, "try:", 0))
        out.extend(self.lines)
        out.append((0, "except Exception as _e:", 0))
        out.append((1, "raise _vbr.vb_fail(_e, globals())", 0))
        lines = []
        where = []
        for ind, text, line in out:
            lines.append("    " * ind + text)
            where.append(line)
        # the mapping, one entry per Python line, goes in line 3 as a literal
        lines[2] = "_VB_WHERE = " + repr(where)
        return "\n".join(lines) + "\n", where

    # ---- statements
    def stmt(self, s, ind):
        tag = s[0]
        if tag in ("assign", "callstmt", "dim", "redim", "erase", "const"):
            self.simple(s, ind)
        elif tag == "if":
            self.gen_if(s, ind)
        elif tag == "select":
            self.gen_select(s, ind)
        elif tag == "for":
            self.gen_for(s, ind)
        elif tag == "foreach":
            self.gen_foreach(s, ind)
        elif tag == "do":
            self.gen_do(s, ind)
        elif tag == "while":
            c = self.expr(s[1])
            self.emit(ind, "while %s:" % c, s[3])
            self.loop_body(s[2], ind, "do", s[3])
        elif tag == "with":
            self.emit(ind, "_w%d = %s" % (s[1], self.expr(s[2])), s[4])
            for st in s[3]:
                self.stmt(st, ind)
        elif tag == "exit":
            self.gen_exit(s, ind)
        elif tag == "onerror":
            self.ctx.onerr = s[1] == "resume"
        elif tag == "stop":
            self.emit(ind, "raise SystemExit(0)", s[1])
        elif tag == "nop":
            pass
        else:
            raise VsError("RhinoScript: can't translate %s" % tag, None)

    def simple(self, s, ind):
        """A statement that is one step: under On Error Resume Next it is run inside a try that records the error."""
        lines = self.simple_lines(s)
        line = s[-1]
        if self.ctx is not None and self.ctx.onerr:
            self.emit(ind, "try:", line)
            for text in lines:
                self.emit(ind + 1, text, line)
            self.emit(ind, "except Exception as _e:", line)
            self.emit(ind + 1, "vb_onerr(_e)", line)
        else:
            for text in lines:
                self.emit(ind, text, line)

    def simple_lines(self, s):
        tag = s[0]
        if tag == "assign":
            return [self.assign(s[1], s[2], s[3])]
        if tag == "callstmt":
            return [self.expr(s[1])]
        if tag == "dim":
            out = []
            for it in s[1]:
                name, dims = it[1], it[3]
                self.touch(name)
                if dims is None:
                    continue
                if dims == "dyn":
                    out.append("v_%s = None" % name)
                    self.rebind(name)
                else:
                    out.append("v_%s = vb_arr([%s])" % (name, ", ".join(self.expr(d) for d in dims)))
                    self.rebind(name)
            return out or ["pass"]
        if tag == "redim":
            out = []
            for it in s[2]:
                name = it[1]
                self.rebind(name)
                dims = ", ".join(self.expr(d) for d in it[3])
                if s[1]:
                    out.append("v_%s = vb_redim_keep(v_%s, [%s])" % (name, name, dims))
                else:
                    out.append("v_%s = vb_arr([%s])" % (name, dims))
            return out
        if tag == "erase":
            out = []
            for it in s[1]:
                self.rebind(it[1])
                out.append("v_%s = vb_erase(v_%s)" % (it[1], it[1]))
            return out
        if tag == "const":
            out = []
            for it in s[1]:
                self.rebind(it[1])
                out.append("v_%s = %s" % (it[1], self.expr(it[3])))
            return out
        raise VsError("RhinoScript: can't translate %s" % tag, None)

    def assign(self, target, value, line):
        v = self.expr(value)
        if target[0] == "name":
            self.rebind(target[1])
            return "v_%s = %s" % (target[1], v)
        if target[0] == "call":
            base = target[1]
            if base[0] == "name":
                self.touch(base[1])
                idx = "".join("[%s]" % self.expr(a) for a in target[2])
                if base[1] not in self.ref_declared and base[1] not in _BUILTINS:
                    raise VsError("RhinoScript: %s isn't an array in this script" % base[2], line)
                return "v_%s%s = %s" % (base[1], idx, v)
            if base[0] == "member":
                args = [self.expr(a) for a in target[2]]
                return "vb_call(%s, %r, %s)" % (self.expr(base[1]), "set_" + base[3].lower(),
                                                 ", ".join(args + [v]))
            return "%s[%s] = %s" % (self.expr(base), ", ".join(self.expr(a) for a in target[2]), v)
        if target[0] == "member":
            return "vb_set(%s, %r, %s)" % (self.expr(target[1]), target[3], v)
        raise VsError("RhinoScript: this can't be given a value", line)

    def gen_block(self, stmts, ind, line):
        start = len(self.lines)
        for st in stmts:
            self.stmt(st, ind)
        if len(self.lines) == start:
            self.emit(ind, "pass", line)

    def gen_if(self, s, ind):
        for k, (cond, body) in enumerate(s[1]):
            self.emit(ind, ("if " if k == 0 else "elif ") + self.expr(cond) + ":", s[3])
            self.gen_block(body, ind + 1, s[3])
        if s[2] is not None:
            self.emit(ind, "else:", s[3])
            self.gen_block(s[2], ind + 1, s[3])

    def gen_select(self, s, ind):
        t = self.tmp("_sc")
        self.emit(ind, "%s = %s" % (t, self.expr(s[1])), s[4])
        first = True
        for case in s[2]:
            tests = []
            for te in case[1]:
                if te[0] == "is":
                    tests.append("(%s %s %s)" % (t, _PY_OPS[te[1]], self.expr(te[2])))
                elif te[0] == "range":
                    tests.append("(%s <= %s <= %s)" % (self.expr(te[1]), t, self.expr(te[2])))
                else:
                    tests.append("(%s == %s)" % (t, self.expr(te[1])))
            self.emit(ind, ("if " if first else "elif ") + " or ".join(tests) + ":", s[4])
            first = False
            self.gen_block(case[2], ind + 1, s[4])
        if s[3] is not None:
            if first:
                self.gen_block(s[3], ind, s[4])
            else:
                self.emit(ind, "else:", s[4])
                self.gen_block(s[3], ind + 1, s[4])

    def gen_for(self, s, ind):
        var, start, end, step, body, line = s[1], s[2], s[3], s[4], s[5], s[6]
        self.rebind(var)
        fe = self.tmp("_fe")
        self.emit(ind, "v_%s = %s" % (var, self.expr(start)), line)
        self.emit(ind, "%s = %s" % (fe, self.expr(end)), line)
        lit = None
        if step is None:
            lit = 1
        elif step[0] == "num":
            lit = step[1]
        elif step[0] == "un" and step[1] == "neg" and step[2][0] == "num":
            lit = -step[2][1]
        if lit is not None:
            op = ">=" if lit < 0 else "<="
            self.emit(ind, "while v_%s %s %s:" % (var, op, fe), line)
            inc = repr(lit)
        else:
            fs = self.tmp("_fs")
            self.emit(ind, "%s = %s" % (fs, self.expr(step)), line)
            self.emit(ind, "while (%s >= 0 and v_%s <= %s) or (%s < 0 and v_%s >= %s):"
                      % (fs, var, fe, fs, var, fe), line)
            inc = fs
        self.loop_body(body, ind, "for", line, after="v_%s = v_%s + %s" % (var, var, inc))

    def loop_body(self, body, ind, kind, line, after=None):
        self.ctx.loops.append(kind)
        start = len(self.lines)
        for st in body:
            self.stmt(st, ind + 1)
        if after is not None:
            self.emit(ind + 1, after, line)
        if len(self.lines) == start:
            self.emit(ind + 1, "pass", line)
        self.ctx.loops.pop()

    def gen_foreach(self, s, ind):
        var = s[1]
        self.rebind(var)
        self.emit(ind, "for v_%s in vb_each(%s):" % (var, self.expr(s[2])), s[4])
        self.loop_body(s[3], ind, "for", s[4])

    def gen_do(self, s, ind):
        kind, cond, body, when, line = s[1], s[2], s[3], s[4], s[5]
        if when == "post":
            self.emit(ind, "while True:", line)
            self.ctx.loops.append("do")
            start = len(self.lines)
            for st in body:
                self.stmt(st, ind + 1)
            c = self.expr(cond)
            self.emit(ind + 1, ("if not (%s): break" if kind == "while" else "if %s: break") % c, line)
            self.ctx.loops.pop()
            return
        if cond is None:
            self.emit(ind, "while True:", line)
        else:
            c = self.expr(cond)
            self.emit(ind, ("while %s:" if kind == "while" else "while not (%s):") % c, line)
        self.loop_body(body, ind, "do", line)

    def gen_exit(self, s, ind):
        kind, line = s[1], s[2]
        if kind in ("for", "do"):
            loops = self.ctx.loops
            if not loops or loops[-1] != kind:
                raise VsError("RhinoScript: Exit %s is only translated when it sits in the innermost %s loop"
                              % (kind.capitalize(), "For" if kind == "for" else "Do"), line)
            self.emit(ind, "break", line)
            return
        if self.ctx.proc is None:
            self.emit(ind, "raise SystemExit(0)", line)
            return
        if (kind == "sub") == self.ctx.proc.func:
            raise VsError("RhinoScript: Exit %s inside a %s" % (kind.capitalize(), self.ctx.proc.kind), line)
        self.emit(ind, "return " + self.proc_ret(), line)

    def proc_ret(self):
        p = self.ctx.proc
        ret = "v_%s" % p.lname if p.func else "None"
        if p.wb:
            ret = "(%s)" % ", ".join([ret] + ["v_%s" % p.params[i][0] for i in p.wb])
        return ret

    # ---- expressions
    def expr(self, n):
        tag = n[0]
        if tag == "num":
            return repr(n[1])
        if tag == "str":
            return repr(n[1])
        if tag == "lit":
            return repr(n[1])
        if tag == "name":
            return self.name_value(n)
        if tag == "member":
            return "vb_get(%s, %r)" % (self.expr(n[1]), n[3])
        if tag == "withvar":
            return "_w%d" % n[1]
        if tag == "omitted":
            return "vb_missing"
        if tag == "call":
            return self.call(n)
        if tag == "un":
            if n[1] == "neg":
                return "vb_neg(%s)" % self.expr(n[2])
            return "vb_not(%s)" % self.expr(n[2])
        if tag == "bin":
            op = n[1]
            a, b = self.expr(n[2]), self.expr(n[3])
            if op in _PY_OPS:
                return "(%s %s %s)" % (a, _PY_OPS[op], b)
            return "%s(%s, %s)" % (_BIN_HELPERS[op], a, b)
        if tag == "is":
            return "(%s is %s)" % (self.expr(n[1]), self.expr(n[2]))
        raise VsError("RhinoScript: can't translate %s" % tag, None)

    def name_value(self, n):
        """A name read with no ( ): a variable, a constant, or a function called with no arguments."""
        lname, line = n[1], n[3]
        if self.ctx is not None and self.ctx.func == lname:
            self.touch(lname)
            return "v_%s" % lname
        if lname in self.procs:
            return self.user_call(self.procs[lname], [], line)
        if lname in self.ref_declared:
            self.touch(lname)
            return "v_%s" % lname
        if lname in _CONSTS:
            return repr(_CONSTS[lname])
        if lname in _BUILTINS:
            return "fn_%s()" % lname
        if lname in _OBJECTS:
            return _OBJECTS[lname]
        self.touch(lname)
        return "v_%s" % lname

    def call(self, n):
        target, args = n[1], n[2]
        if target[0] == "name":
            return self.named_call(target, args)
        if target[0] == "member":
            codes = [self.expr(a) for a in args]
            return "vb_call(%s)" % ", ".join([self.expr(target[1]), repr(target[3])] + codes)
        return "vb_ci(%s)" % ", ".join([self.expr(target)] + [self.expr(a) for a in args])

    def named_call(self, target, args):
        lname, line = target[1], target[3]
        if self.ctx is not None and self.ctx.func == lname and args:
            return self.user_call(self.procs[lname], args, line)
        if lname in self.procs:
            return self.user_call(self.procs[lname], args, line)
        if lname in self.ref_declared:
            self.touch(lname)
            return "v_%s%s" % (lname, "".join("[%s]" % self.expr(a) for a in args))
        if lname in _BUILTINS:
            codes = ["None" if a[0] == "omitted" else self.expr(a) for a in args]
            return "fn_%s(%s)" % (lname, ", ".join(codes))
        # a routine the script calls but doesn't define (it lives in another file): VBScript fails when it is reached
        return "vb_undefined(%r)" % target[2]

    def user_call(self, p, args, line):
        codes = [self.expr(a) for a in args]
        if len(args) > len(p.params):
            # VBScript finds a wrong argument count when the call runs, not before
            return "vb_badargs(%r, %d, %d)" % (p.raw, len(p.params), len(args))
        if not p.wb:
            return "p_%s(%s)" % (p.lname, ", ".join(codes))
        t = self.tmp()
        parts = ["(%s := p_%s(%s))" % (t, p.lname, ", ".join(codes))]
        for k, i in enumerate(p.wb):
            if i >= len(args):
                continue
            a = args[i]
            src = "%s[%d]" % (t, k + 1)
            if a[0] == "name" and a[1] in self.ref_declared:
                self.rebind(a[1])
                parts.append("(v_%s := %s)" % (a[1], src))
            elif a[0] == "call" and a[1][0] == "name" and a[1][1] in self.ref_declared:
                self.touch(a[1][1])
                parts.append("vb_setat(v_%s, %s%s)" % (a[1][1], src,
                                                     "".join(", " + self.expr(x) for x in a[2])))
        parts.append("%s[0]" % t)
        return "(%s)[-1]" % ", ".join(parts)


def translate(src, files=None, extra=None):
    """The Python for a RhinoScript file, and the RhinoScript line of each of its Python lines."""
    body, procs = _parse(src)
    gen = _Gen(body, procs)
    return gen.generate()


def rhino_members(src):
    """The names of the Rhino.<name> members a script uses, as (lower-case name, line): for the census."""
    toks = _lex(src)
    out = []
    for i in range(len(toks) - 2):
        if toks[i][0] == "id" and toks[i][1] == "rhino" and toks[i + 1][:2] == ("sym", ".") and toks[i + 2][0] == "id":
            out.append((toks[i + 2][1], toks[i + 2][2]))
    return out


# ---- runtime ----------------------------------------------------------------------------------------

class _Missing(object):
    def __repr__(self):
        return "vb_missing"


vb_missing = _Missing()


def _num(x):
    """A value as a number, the way VBScript reads it in arithmetic: Empty and Null as 0, True as -1."""
    if x is None:
        return 0
    if isinstance(x, bool):
        return -1 if x else 0
    if isinstance(x, (int, float)):
        return x
    if isinstance(x, str):
        s = x.strip()
        try:
            return int(s)
        except ValueError:
            pass
        try:
            return float(s)
        except ValueError:
            raise TypeError("Type mismatch: %r is not a number" % x)
    raise TypeError("Type mismatch: a %s is not a number" % type(x).__name__)


def _fmt_float(x):
    if x == int(x) and abs(x) < 1e15:
        return str(int(x))
    return ("%.15g" % x).replace("e", "E")


def _text(x):
    """A value as text, as CStr gives it: Empty and Null as an empty string, True as True."""
    if x is None:
        return ""
    if isinstance(x, bool):
        return "True" if x else "False"
    if isinstance(x, int):
        return str(x)
    if isinstance(x, float):
        return _fmt_float(x)
    if isinstance(x, str):
        return x
    if isinstance(x, _dt.datetime):
        return x.strftime("%m/%d/%Y %H:%M:%S")
    if isinstance(x, (list, tuple)):
        raise TypeError("Type mismatch: an array can't be made into text")
    return str(x)


def _int(x):
    if x is None:
        return 0
    if isinstance(x, bool):
        return -1 if x else 0
    if isinstance(x, (int, float)):
        return int(round(x))
    return int(round(_num(x)))


def vb_add(a, b):
    if isinstance(a, str) and isinstance(b, str):
        return a + b
    return _num(a) + _num(b)


def vb_sub(a, b):
    return _num(a) - _num(b)


def vb_mul(a, b):
    return _num(a) * _num(b)


def vb_div(a, b):
    return _num(a) / _num(b)


def vb_idiv(a, b):
    a, b = _int(a), _int(b)
    q = abs(a) // abs(b)
    return q if (a >= 0) == (b >= 0) else -q


def vb_mod(a, b):
    a, b = _int(a), _int(b)
    return a - b * vb_idiv(a, b)


def vb_pow(a, b):
    return _math.pow(_num(a), _num(b))


def vb_neg(a):
    return -_num(a)


def vb_cat(a, b):
    return _text(a) + _text(b)


def vb_and(a, b):
    if isinstance(a, bool) and isinstance(b, bool):
        return a and b
    return _int(a) & _int(b)


def vb_or(a, b):
    if isinstance(a, bool) and isinstance(b, bool):
        return a or b
    return _int(a) | _int(b)


def vb_xor(a, b):
    if isinstance(a, bool) and isinstance(b, bool):
        return a != b
    return _int(a) ^ _int(b)


def vb_eqv(a, b):
    return ~(_int(a) ^ _int(b))


def vb_imp(a, b):
    return ~_int(a) | _int(b)


def vb_not(a):
    if isinstance(a, bool):
        return not a
    return ~_int(a)


def _attr(obj, name):
    """A member by the name the script wrote; a Python object's own members are lower-case, so that is the fallback."""
    try:
        return getattr(obj, name)
    except AttributeError:
        return getattr(obj, name.lower())


def vb_get(obj, name):
    """obj.name read with no arguments: a property, or a method called with none."""
    v = _attr(obj, name)
    if callable(v) and not isinstance(v, type):
        return v()
    return v


def vb_set(obj, name, value):
    setattr(obj, name.lower(), value)


def vb_call(obj, name, *args):
    return _attr(obj, name)(*args)


def vb_ci(x, *args):
    """x(args) where x is not a name: a call of a function, else indexing into an array."""
    if callable(x) and not isinstance(x, (list, tuple, str)):
        return x(*args)
    for a in args:
        x = x[int(a)]
    return x


def vb_setat(c, value, *ix):
    for k in ix[:-1]:
        c = c[int(k)]
    c[int(ix[-1])] = value


def vb_arr(ubs):
    """A VBScript array with the given upper bounds: each dimension is a nested list of Empty (None)."""
    shape = [int(u) + 1 for u in ubs]

    def make(i):
        if i == len(shape) - 1:
            return [None] * shape[i]
        return [make(i + 1) for _ in range(shape[i])]

    return make(0)


def _copy_into(dst, src):
    for i in range(min(len(dst), len(src))):
        if isinstance(dst[i], list) and isinstance(src[i], list):
            _copy_into(dst[i], src[i])
        else:
            dst[i] = src[i]


def vb_redim_keep(old, ubs):
    new = vb_arr(ubs)
    if isinstance(old, list):
        _copy_into(new, old)
    return new


def _zero(x):
    return [_zero(e) if isinstance(e, list) else None for e in x]


def vb_erase(x):
    return _zero(x) if isinstance(x, list) else None


def vb_each(c):
    if c is None:
        return []
    if isinstance(c, _Dict):
        return c.items()
    if isinstance(c, (list, tuple)):
        return c
    return [c]


class _ErrObj(object):
    """The Err object: set by an error in a region that has On Error Resume Next."""

    def __init__(self):
        self.number = 0
        self.description = ""
        self.source = ""

    def clear(self):
        self.number = 0
        self.description = ""
        self.source = ""

    def raise_(self, number=5, source=None, description=None):
        raise VsError(description or "Application-defined or object-defined error")


setattr(_ErrObj, "raise", _ErrObj.raise_)
vb_err = _ErrObj()

_VB_NUMBERS = (
    (ZeroDivisionError, 11, "Division by zero"),
    (IndexError, 9, "Subscript out of range"),
    (KeyError, 32811, "Element not found"),
    (TypeError, 13, "Type mismatch"),
    (ValueError, 13, "Type mismatch"),
    (AttributeError, 438, "Object doesn't support this property or method"),
    (NotImplementedError, 438, "Object doesn't support this property or method"),
)


def _vb_error(e):
    """(number, description) for a Python exception, as an Err object shows it."""
    if isinstance(e, VsError):
        return 5, str(e)
    for kind, number, text in _VB_NUMBERS:
        if isinstance(e, kind):
            return number, "%s: %s" % (text, e) if str(e) else text
    return 5, str(e)


def vb_onerr(e):
    number, desc = _vb_error(e)
    vb_err.number = number
    vb_err.description = desc
    vb_err.source = type(e).__name__


def vb_fail(e, g):
    """The error to raise out of a translated script: its message, and the RhinoScript line it was at."""
    line = None
    tb = e.__traceback__
    while tb is not None:
        if tb.tb_frame.f_globals is g:
            line = tb.tb_lineno
        tb = tb.tb_next
    where = g.get("_VB_WHERE") or []
    vb_line = where[line - 1] if line and 0 < line <= len(where) and where[line - 1] else None
    if isinstance(e, VsError):
        return VsError(str(e), e.line if e.line is not None else vb_line)
    if isinstance(e, NotImplementedError):
        return VsError(str(e), vb_line)
    number, desc = _vb_error(e)
    return VsError(desc, vb_line)


def fn_isnull(x):
    return x is None


def fn_isempty(x):
    return x is None


def fn_isarray(x):
    return isinstance(x, (list, tuple))


def fn_isnumeric(x):
    if isinstance(x, (int, float)):
        return True
    if isinstance(x, str):
        try:
            _num(x)
            return True
        except TypeError:
            return False
    return False


def fn_isobject(x):
    return not (x is None or isinstance(x, (bool, int, float, str, list, tuple, _dt.datetime)))


def fn_isdate(x):
    return isinstance(x, _dt.datetime)


def fn_ismissing(x):
    return x is vb_missing


def fn_vartype(x):
    if x is None:
        return 0
    if isinstance(x, bool):
        return 11
    if isinstance(x, int):
        return 2 if -32768 <= x <= 32767 else 3
    if isinstance(x, float):
        return 5
    if isinstance(x, str):
        return 8
    if isinstance(x, (list, tuple)):
        return 8204
    if isinstance(x, _dt.datetime):
        return 7
    return 9


def fn_typename(x):
    return {0: "Empty", 11: "Boolean", 2: "Integer", 3: "Long", 5: "Double", 8: "String",
            7: "Date", 8204: "Variant()", 9: "Object"}[fn_vartype(x)]


def fn_array(*items):
    return list(items)


def fn_ubound(arr, dim=1):
    x = arr
    for _ in range(int(dim) - 1):
        x = x[0]
    return len(x) - 1


def fn_lbound(arr, dim=1):
    return 0


def fn_join(arr, delim=" "):
    return _text(delim).join(_text(x) for x in arr)


def fn_split(s, delim=" ", limit=-1, compare=0):
    text = _text(s)
    if text == "":
        return []
    d = _text(delim)
    if d == "":
        return [text]
    if int(limit) > 0:
        return text.split(d, int(limit) - 1)
    return text.split(d)


def fn_filter(arr, match, include=True, compare=0):
    m = _text(match)
    return [x for x in arr if (m in _text(x)) == bool(include)]


def fn_len(s):
    return len(_text(s))


def fn_left(s, n):
    return _text(s)[:int(n)]


def fn_right(s, n):
    t, n = _text(s), int(n)
    return t[len(t) - n:] if n > 0 else ""


def fn_mid(s, start, length=None):
    t = _text(s)
    i = int(start) - 1
    if length is None:
        return t[i:]
    return t[i:i + int(length)]


def fn_instr(*args):
    """InStr([start,] string1, string2[, compare])."""
    start = 1
    if len(args) >= 3 and isinstance(args[0], (int, float)) and not isinstance(args[0], bool):
        start, s1, s2 = int(args[0]), args[1], args[2]
        compare = args[3] if len(args) > 3 else 0
    else:
        s1, s2 = args[0], args[1]
        compare = args[2] if len(args) > 2 else 0
    if s1 is None or s2 is None:
        return None
    a, b = _text(s1), _text(s2)
    if int(compare) == 1:
        a, b = a.lower(), b.lower()
    if b == "":
        return start
    return a.find(b, start - 1) + 1


def fn_instrrev(s1, s2, start=-1, compare=0):
    a, b = _text(s1), _text(s2)
    if int(compare) == 1:
        a, b = a.lower(), b.lower()
    end = len(a) if int(start) == -1 else int(start)
    return a.rfind(b, 0, end) + 1


def fn_replace(s, find, repl, start=1, count=-1, compare=0):
    t = _text(s)
    head, tail = t[:int(start) - 1], t[int(start) - 1:]
    if int(count) == -1:
        return head + tail.replace(_text(find), _text(repl))
    return head + tail.replace(_text(find), _text(repl), int(count))


def fn_ucase(s):
    return _text(s).upper()


def fn_lcase(s):
    return _text(s).lower()


def fn_trim(s):
    return _text(s).strip(" ")


def fn_ltrim(s):
    return _text(s).lstrip(" ")


def fn_rtrim(s):
    return _text(s).rstrip(" ")


def fn_space(n):
    return " " * int(n)


def fn_string(n, c):
    ch = chr(int(c)) if isinstance(c, (int, float)) and not isinstance(c, bool) else _text(c)[:1]
    return ch * int(n)


def fn_strcomp(a, b, compare=0):
    x, y = _text(a), _text(b)
    if int(compare) == 1:
        x, y = x.lower(), y.lower()
    return -1 if x < y else (1 if x > y else 0)


def fn_strreverse(s):
    return _text(s)[::-1]


def fn_chr(n):
    return chr(int(n))


def fn_asc(s):
    t = _text(s)
    if not t:
        raise VsError("Invalid procedure call or argument")
    return ord(t[0])


def fn_cstr(x):
    return _text(x)


def fn_cint(x):
    return _int(x)


def fn_clng(x):
    return _int(x)


def fn_cdbl(x):
    return float(_num(x))


def fn_csng(x):
    return float(_num(x))


def fn_cbool(x):
    if isinstance(x, str) and x.strip().lower() in ("true", "false"):
        return x.strip().lower() == "true"
    return _num(x) != 0


def fn_int(x):
    return int(_math.floor(_num(x)))


def fn_fix(x):
    return int(_num(x))


def fn_round(x, digits=0):
    if int(digits) == 0:
        return int(round(_num(x)))
    return round(float(_num(x)), int(digits))


def fn_abs(x):
    return abs(_num(x))


def fn_sgn(x):
    v = _num(x)
    return (v > 0) - (v < 0)


def fn_sqr(x):
    return _math.sqrt(_num(x))


def fn_sin(x):
    return _math.sin(_num(x))


def fn_cos(x):
    return _math.cos(_num(x))


def fn_tan(x):
    return _math.tan(_num(x))


def fn_atn(x):
    return _math.atan(_num(x))


def fn_exp(x):
    return _math.exp(_num(x))


def fn_log(x):
    return _math.log(_num(x))


def fn_rnd(n=1):
    return _random.random()


def fn_randomize(seed=None):
    if seed is not None:
        _random.seed(_num(seed))
    return None


def fn_hex(n):
    return "%X" % _int(n)


def fn_oct(n):
    return "%o" % _int(n)


def fn_formatnumber(x, digits=-1, leading=-1, parens=-2, grouping=-2):
    d = 2 if int(digits) < 0 else int(digits)
    v = float(_num(x))
    body = ("{:,.%df}" if int(grouping) != 0 else "{:.%df}") % d
    s = body.format(abs(v))
    if v < 0:
        return "(" + s + ")" if int(parens) == -1 else "-" + s
    return s


def fn_formatpercent(x, digits=2, leading=-1, parens=-2, grouping=-2):
    d = 2 if int(digits) < 0 else int(digits)
    return "{:.{}f}%".format(float(_num(x)) * 100, d)


def fn_now():
    return _dt.datetime.now()


def fn_date():
    return _dt.datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)


def fn_time():
    return _dt.datetime.now()


def fn_timer():
    return _time.time() % 86400


def fn_year(d):
    return d.year


def fn_month(d):
    return d.month


def fn_day(d):
    return d.day


def fn_hour(d):
    return d.hour


def fn_minute(d):
    return d.minute


def fn_second(d):
    return d.second


def fn_msgbox(prompt, buttons=0, title=""):
    import rhinoscriptsyntax as _rs
    if not hasattr(_rs, "MessageBox"):
        raise NotImplementedError("MsgBox isn't available in Rodeo yet")
    return _rs.MessageBox(_text(prompt), int(buttons), _text(title))


def fn_inputbox(prompt, title=None, default=None, x=None, y=None):
    import rhinoscriptsyntax as _rs
    if not hasattr(_rs, "StringBox"):
        raise NotImplementedError("InputBox isn't available in Rodeo yet")
    r = _rs.StringBox(_text(prompt), None if default is None else _text(default),
                      None if title is None else _text(title))
    return "" if r is None else r


def fn_rgb(r, g, b):
    return int(_int(r)) + 256 * int(_int(g)) + 65536 * int(_int(b))


class _Dict(object):
    """Scripting.Dictionary: keys compare as they are (case-sensitive), as the default CompareMode does."""

    def __init__(self):
        self._d = {}

    def add(self, key, item):
        if key in self._d:
            raise VsError("This key is already associated with an element of this collection")
        self._d[key] = item

    def exists(self, key):
        return key in self._d

    def item(self, key):
        return self._d.get(key)

    def set_item(self, key, item):
        self._d[key] = item

    def keys(self):
        return list(self._d.keys())

    def items(self):
        return list(self._d.values())

    def remove(self, key):
        if key not in self._d:
            raise VsError("Application-defined or object-defined error")
        del self._d[key]

    def removeall(self):
        self._d.clear()

    def key(self, old, new):
        if old in self._d:
            self._d[new] = self._d.pop(old)

    def __getitem__(self, key):
        return self.item(key)

    def __setitem__(self, key, item):
        self._d[key] = item

    @property
    def count(self):
        return len(self._d)


class _TextFile(object):
    """A TextStream: ForReading reads the whole file; ForWriting and ForAppending write to it."""

    def __init__(self, path, iomode, create=False):
        self._path = path
        self._buf = ""
        self._pos = 0
        self._f = None
        if int(iomode) == 1:
            if not _os.path.isfile(path):
                if not create:
                    raise VsError("File not found: %s" % path)
                open(path, "w", encoding="utf-8").close()
            with open(path, encoding="utf-8", errors="replace") as fh:
                self._buf = fh.read()
        else:
            self._f = open(path, "a" if int(iomode) == 8 else "w", encoding="utf-8")

    @property
    def atendofstream(self):
        return self._pos >= len(self._buf)

    def readline(self):
        if self.atendofstream:
            raise VsError("Input past end of file")
        j = self._buf.find("\n", self._pos)
        if j < 0:
            line, self._pos = self._buf[self._pos:], len(self._buf)
        else:
            line, self._pos = self._buf[self._pos:j], j + 1
        return line.rstrip("\r")

    def readall(self):
        s = self._buf[self._pos:]
        self._pos = len(self._buf)
        return s

    def write(self, s):
        self._f.write(_text(s))

    def writeline(self, s=""):
        self._f.write(_text(s) + "\n")

    def close(self):
        if self._f is not None:
            self._f.close()
            self._f = None


class _FSO(object):
    """Scripting.FileSystemObject: the file calls a Rhino script uses."""

    def fileexists(self, path):
        return _os.path.isfile(_text(path))

    def folderexists(self, path):
        return _os.path.isdir(_text(path))

    def opentextfile(self, path, iomode=1, create=False, fmt=0):
        return _TextFile(_text(path), iomode, bool(create))

    def createtextfile(self, path, overwrite=True, unicode=False):
        return _TextFile(_text(path), 2, True)


def fn_createobject(name):
    n = _text(name).lower()
    if n == "scripting.dictionary":
        return _Dict()
    if n == "scripting.filesystemobject":
        return _FSO()
    raise VsError("CreateObject(%s) isn't available in Rodeo: only Scripting.Dictionary and "
                  "Scripting.FileSystemObject exist here" % _text(name))


def fn_chrw(n):
    return chr(int(n))


def fn_cbyte(x):
    return _int(x)


def fn_cdate(x):
    return x if isinstance(x, _dt.datetime) else _dt.datetime.now()


def fn_ccur(x):
    return float(_num(x))


def fn_getobject(*args):
    raise VsError("GetObject isn't available in Rodeo: there are no COM or WMI objects here")


def fn_execute(*args):
    raise VsError("Execute isn't available in Rodeo yet: a script can't run code it reads at run time")


fn_executeglobal = fn_execute
fn_eval = fn_execute


def vb_badargs(name, want, got):
    raise VsError("Wrong number of arguments or invalid property assignment: %s takes %d, not %d"
                  % (name, want, got))


def vb_undefined(name):
    raise VsError("Sub or Function not defined: %s (it is not in this script)" % name)


def runtime():
    """The names a translated script runs with: the helpers, the built-in functions and the Rhino object."""
    from _rvb_rhino import Rhino
    g = {}
    for k, v in globals().items():
        if k.startswith("vb_") or k.startswith("fn_"):
            g[k] = v
    g["Rhino"] = Rhino
    return g
