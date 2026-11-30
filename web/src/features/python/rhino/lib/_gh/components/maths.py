"""Maths components: arithmetic, comparisons, gates, trig, domains and number ranges, and the Expression and
Evaluate components with their expression language.

The expression language is read by a small parser in this file (never Python's eval):
  numbers (2, 0.5, 1e-3), quoted text ("abc"), names (x, Pi, E), operators + - * / % ^ (power), unary - and !,
  comparisons < <= > >= == !=, logic && and ||, parentheses, and the functions
  abs sin cos tan asin acos atan atan2 sqrt exp ln log floor ceil round min max pow sign If(c, a, b).
Names are the input nicknames (or the Variable names of an Evaluate). Booleans count as 1 and 0 in arithmetic.
"""

import math as _math
import random as _random
import re as _re

from . import P, component, Unsupported
from Rhino.Geometry import Interval


def _ret(ctx, *values):
    """The value for a dynamic component: one value when the file has one output, else a tuple."""
    if len(ctx.outputs) == 1:
        return values[0]
    return tuple(values[: len(ctx.outputs)])


def _num(v):
    if isinstance(v, bool):
        return 1.0 if v else 0.0
    return float(v)


# ---- the expression language -----------------------------------------------------------------------

_TOKEN = _re.compile(
    r"""\s*(?:
      (?P<num>\d+\.\d*(?:[eE][-+]?\d+)?|\d+(?:[eE][-+]?\d+)?|\.\d+(?:[eE][-+]?\d+)?)
    | (?P<str>"(?:[^"\\]|\\.)*")
    | (?P<name>[A-Za-z_][A-Za-z_0-9]*)
    | (?P<op>\|\||&&|==|!=|<=|>=|[-+*/%^()<>!,])
    )""",
    _re.VERBOSE,
)

FUNCTIONS = {
    "abs": (1, abs), "sin": (1, _math.sin), "cos": (1, _math.cos), "tan": (1, _math.tan),
    "asin": (1, _math.asin), "acos": (1, _math.acos), "atan": (1, _math.atan), "atan2": (2, _math.atan2),
    "sqrt": (1, _math.sqrt), "exp": (1, _math.exp), "ln": (1, _math.log), "log": (1, _math.log10),
    "floor": (1, _math.floor), "ceil": (1, _math.ceil), "round": (1, lambda x: _math.floor(abs(x) + 0.5) * (1 if x >= 0 else -1)),
    "pow": (2, _math.pow), "sign": (1, lambda x: (x > 0) - (x < 0)),
}
CONSTANTS = {"pi": _math.pi, "e": _math.e}


_SYMBOLS = {"π": "pi", "²": "^2", "³": "^3", "×": "*", "÷": "/", "−": "-"}


def _tokens(text):
    out = []
    pos = 0
    for k, v in _SYMBOLS.items():
        text = text.replace(k, v)
    text = text.rstrip()
    while pos < len(text):
        m = _TOKEN.match(text, pos)
        if not m or m.end() == pos:
            raise ValueError("unexpected character %r at %d" % (text[pos:pos + 1], pos))
        pos = m.end()
        if m.group("num") is not None:
            out.append(("num", float(m.group("num"))))
        elif m.group("str") is not None:
            out.append(("str", m.group("str")[1:-1].replace('\\"', '"')))
        elif m.group("name") is not None:
            out.append(("name", m.group("name")))
        else:
            out.append(("op", m.group("op")))
    return out


class _Parser(object):
    def __init__(self, tokens, variables):
        self.t = tokens
        self.i = 0
        self.vars = variables

    def peek(self):
        return self.t[self.i] if self.i < len(self.t) else (None, None)

    def take(self, value=None):
        tok = self.peek()
        if value is not None and tok[1] != value:
            raise ValueError("expected %r" % value)
        self.i += 1
        return tok

    def parse(self):
        v = self.or_()
        if self.i != len(self.t):
            raise ValueError("unexpected %r" % (self.peek()[1],))
        return v

    def or_(self):
        v = self.and_()
        while self.peek()[1] == "||":
            self.take()
            r = self.and_()
            v = 1.0 if (_truth(v) or _truth(r)) else 0.0
        return v

    def and_(self):
        v = self.eq()
        while self.peek()[1] == "&&":
            self.take()
            r = self.eq()
            v = 1.0 if (_truth(v) and _truth(r)) else 0.0
        return v

    def eq(self):
        v = self.cmp()
        while self.peek()[1] in ("==", "!="):
            op = self.take()[1]
            r = self.cmp()
            same = _same(v, r)
            v = 1.0 if (same if op == "==" else not same) else 0.0
        return v

    def cmp(self):
        v = self.add()
        while self.peek()[1] in ("<", "<=", ">", ">="):
            op = self.take()[1]
            r = self.add()
            a, b = _numbers(v, r)
            v = 1.0 if {"<": a < b, "<=": a <= b, ">": a > b, ">=": a >= b}[op] else 0.0
        return v

    def add(self):
        v = self.mul()
        while self.peek()[1] in ("+", "-"):
            op = self.take()[1]
            r = self.mul()
            if op == "+" and (isinstance(v, str) or isinstance(r, str)):
                v = "%s%s" % (v, r)
            else:
                a, b = _numbers(v, r)
                v = a + b if op == "+" else a - b
        return v

    def mul(self):
        v = self.unary()
        while self.peek()[1] in ("*", "/", "%"):
            op = self.take()[1]
            r = self.unary()
            a, b = _numbers(v, r)
            if op == "*":
                v = a * b
            else:
                if b == 0:
                    raise ValueError("division by zero")
                v = a / b if op == "/" else _math.fmod(a, b)
        return v

    def unary(self):
        if self.peek()[1] == "-":
            self.take()
            return -_numbers(self.unary(), 0.0)[0]
        if self.peek()[1] == "+":
            self.take()
            return _numbers(self.unary(), 0.0)[0]
        if self.peek()[1] == "!":
            self.take()
            return 0.0 if _truth(self.unary()) else 1.0
        return self.power()

    def power(self):
        v = self.primary()
        if self.peek()[1] == "^":
            self.take()
            r = self.unary()
            a, b = _numbers(v, r)
            res = _math.pow(a, b)
            if isinstance(res, complex):
                raise ValueError("power of a negative number to a fraction")
            return res
        return v

    def primary(self):
        kind, val = self.peek()
        if kind == "num":
            self.take()
            return val
        if kind == "str":
            self.take()
            return val
        if kind == "op" and val == "(":
            self.take()
            v = self.or_()
            self.take(")")
            return v
        if kind == "name":
            self.take()
            if self.peek()[1] == "(":
                return self.call(val)
            return self.name(val)
        raise ValueError("expected a value" if kind is None else "unexpected %r" % val)

    def call(self, fname):
        self.take("(")
        args = []
        if self.peek()[1] != ")":
            args.append(self.or_())
            while self.peek()[1] == ",":
                self.take()
                args.append(self.or_())
        self.take(")")
        key = fname.lower()
        if key == "if":
            if len(args) != 3:
                raise ValueError("If takes three values")
            return args[1] if _truth(args[0]) else args[2]
        if key in ("min", "max"):
            if not args:
                raise ValueError("%s takes values" % key)
            nums = [_numbers(a, 0.0)[0] for a in args]
            return min(nums) if key == "min" else max(nums)
        if key not in FUNCTIONS:
            raise ValueError("unknown function %s" % fname)
        arity, fn = FUNCTIONS[key]
        if len(args) != arity:
            raise ValueError("%s takes %d value(s)" % (fname, arity))
        nums = [_numbers(a, 0.0)[0] for a in args]
        try:
            res = fn(*nums)
        except (ValueError, OverflowError) as e:
            raise ValueError("%s: %s" % (fname, e))
        return float(res) if not isinstance(res, float) else res

    def name(self, n):
        if n in self.vars:
            return _value(self.vars[n])
        for k in self.vars:
            if k.lower() == n.lower():
                return _value(self.vars[k])
        if n.lower() in CONSTANTS:
            return CONSTANTS[n.lower()]
        raise ValueError("unknown name %s" % n)


def _value(v):
    if isinstance(v, bool):
        return 1.0 if v else 0.0
    if isinstance(v, (int, float, str)):
        return float(v) if not isinstance(v, str) else v
    raise ValueError("a %s cannot be used in an expression" % type(v).__name__)


def _numbers(a, b):
    if isinstance(a, str) or isinstance(b, str):
        raise ValueError("text cannot be used in arithmetic")
    return float(a), float(b)


def _truth(v):
    return (v != "" and v != 0.0) if isinstance(v, str) else v != 0.0


def _same(a, b):
    if isinstance(a, str) or isinstance(b, str):
        return str(a) == str(b)
    return float(a) == float(b)


def evaluate(text, variables):
    """The value of an expression. variables: {name: value} (numbers, booleans or text). Raises ValueError."""
    if text is None or str(text).strip() == "":
        raise ValueError("empty expression")
    return _Parser(_tokens(str(text)), dict(variables or {})).parse()


# ---- the arithmetic components ----------------------------------------------------------------------

@component("Addition", inputs=[P("A", "item", hint="number"), P("B", "item", hint="number")], outputs=["Result"])
def addition(a, b):
    return a + b


@component("Subtraction", inputs=[P("A", "item", hint="number"), P("B", "item", hint="number")], outputs=["Result"])
def subtraction(a, b):
    return a - b


@component("Multiplication", inputs=[P("A", "item", hint="number"), P("B", "item", hint="number")], outputs=["Result"])
def multiplication(a, b):
    return a * b


@component("Division", inputs=[P("A", "item", hint="number"), P("B", "item", hint="number")], outputs=["Result"], ctx=True)
def division(ctx, a, b):
    if b == 0:
        ctx.warn("Division by zero")
        return None
    return a / b


@component("Negative", inputs=[P("Value", "item", hint="number")], outputs=["Result"])
def negative(x):
    return -x


@component("Absolute", inputs=[P("Value", "item", hint="number")], outputs=["Result"])
def absolute(x):
    return abs(x)


@component("Power", inputs=[P("A", "item", hint="number"), P("B", "item", hint="number")], outputs=["Result"])
def power(a, b):
    res = _math.pow(a, b)
    if isinstance(res, complex):
        raise ValueError("Power of a negative number to a fraction")
    return res


@component("Square", dynamic=True, outputs=["Result"])
def square(ctx, *args):
    """Square (x to x*x) when the file's component has one input. Its other variant, Square grids (plane, size,
    extents), gives the points of the grid and leaves the cells out."""
    from .vector import grid_points, as_plane
    from ..convert import convert
    if len(args) == 1:
        return _ret(ctx, convert(args[0], "number") ** 2)
    ctx.warn("Square grid cells are not built yet (curves are not evaluated): only the points are given")
    plane = as_plane(args[0])
    size, ex, ey = (convert(a, "number") for a in args[1:4])
    return _ret(ctx, None, grid_points(ctx, "square", (plane, size, ex, ey)))


@component("Square Root", inputs=[P("Value", "item", hint="number")], outputs=["Result"], ctx=True)
def square_root(ctx, x):
    if x < 0:
        ctx.warn("Square Root of a negative number")
        return None
    return _math.sqrt(x)


@component("Modulus", inputs=[P("A", "item", hint="number"), P("B", "item", hint="number")], outputs=["Result"], ctx=True)
def modulus(ctx, a, b):
    if b == 0:
        ctx.warn("Modulus by zero")
        return None
    return _math.fmod(a, b)


@component("Integer Division", inputs=[P("A", "item", hint="integer"), P("B", "item", hint="integer")], outputs=["Result"], ctx=True)
def integer_division(ctx, a, b):
    if b == 0:
        ctx.warn("Integer division by zero")
        return None
    return int(a / b)


@component("Mass Addition", inputs=[P("Input", "list", hint="number")], outputs=["Result", "Partial Results"])
def mass_addition(items):
    partial, total = [], 0.0
    for v in items:
        total += v
        partial.append(total)
    return total, partial


@component("Mass Multiplication", inputs=[P("Input", "list", hint="number")], outputs=["Result", "Partial Results"])
def mass_multiplication(items):
    partial, total = [], 1.0
    for v in items:
        total *= v
        partial.append(total)
    return total, partial


@component("Average", inputs=[P("Input", "list", hint="number")], outputs=["Arithmetic mean"])
def average(items):
    return sum(items) / len(items)


@component("Minimum", inputs=[P("A", "item", hint="number"), P("B", "item", hint="number")], outputs=["Result"])
def minimum(a, b):
    return min(a, b)


@component("Maximum", inputs=[P("A", "item", hint="number"), P("B", "item", hint="number")], outputs=["Result"])
def maximum(a, b):
    return max(a, b)


@component("Round", inputs=[P("Number", "item", hint="number")], outputs=["Nearest", "Floor", "Ceiling"])
def round_number(x):
    nearest = _math.copysign(_math.floor(abs(x) + 0.5), x)
    return nearest, float(_math.floor(x)), float(_math.ceil(x))


@component("Sine", inputs=[P("Value", "item", hint="number")], outputs=["Result"])
def sine(x):
    return _math.sin(x)


@component("Cosine", inputs=[P("Value", "item", hint="number")], outputs=["Result"])
def cosine(x):
    return _math.cos(x)


@component("Tangent", inputs=[P("Value", "item", hint="number")], outputs=["Result"])
def tangent(x):
    return _math.tan(x)


@component("ArcSine", inputs=[P("Value", "item", hint="number")], outputs=["Result"])
def arcsine(x):
    return _math.asin(x)


@component("ArcCosine", inputs=[P("Value", "item", hint="number")], outputs=["Result"])
def arccosine(x):
    return _math.acos(x)


@component("ArcTangent", inputs=[P("Value", "item", hint="number")], outputs=["Result"])
def arctangent(x):
    return _math.atan(x)


@component("Pi", inputs=[P("Factor", "item", hint="number", default=1.0, optional=True)], outputs=["Output"])
def pi_factor(n):
    return n * _math.pi


@component("Radians", inputs=[P("Degrees", "item", hint="number")], outputs=["Radians"])
def radians(d):
    return _math.radians(d)


@component("Degrees", inputs=[P("Radians", "item", hint="number")], outputs=["Degrees"])
def degrees(r):
    return _math.degrees(r)


# ---- comparisons and gates -----------------------------------------------------------------------

@component("Smaller Than", inputs=[P("First Number", "item", hint="number"), P("Second Number", "item", hint="number")],
           outputs=["Smaller than", "… or Equal to"])
def smaller_than(a, b):
    return a < b, a <= b


@component("Larger Than", inputs=[P("First Number", "item", hint="number"), P("Second Number", "item", hint="number")],
           outputs=["Larger than", "… or Equal to"])
def larger_than(a, b):
    return a > b, a >= b


@component("Equality", inputs=[P("First Number", "item", hint="number"), P("Second Number", "item", hint="number")],
           outputs=["Equality", "Inequality"])
def equality(a, b):
    return a == b, a != b


@component("Similarity", inputs=[P("First Number", "item", hint="number"), P("Second Number", "item", hint="number"),
                                 P("Threshold", "item", hint="number")],
           outputs=["Similarity", "Absolute difference"])
def similarity(a, b, t):
    # similar when the difference is within t per cent of the larger of the two (the rule as documented; not verified)
    diff = abs(a - b)
    return diff <= abs(t) / 100.0 * max(abs(a), abs(b)), diff


@component("Gate And", inputs=[P("A", "item", hint="boolean"), P("B", "item", hint="boolean")], outputs=["Result"])
def gate_and(a, b):
    return bool(a and b)


@component("Gate Or", inputs=[P("A", "item", hint="boolean"), P("B", "item", hint="boolean")], outputs=["Result"])
def gate_or(a, b):
    return bool(a or b)


@component("Gate Not", inputs=[P("A", "item", hint="boolean")], outputs=["Result"])
def gate_not(a):
    return not a


# ---- domains and ranges --------------------------------------------------------------------------

@component("Construct Domain", inputs=[P("Domain start", "item", hint="number"), P("Domain end", "item", hint="number")],
           outputs=["Domain"])
def construct_domain(a, b):
    return Interval(a, b)


@component("Deconstruct Domain", inputs=[P("Domain", "item", hint="interval")], outputs=["Start", "End"])
def deconstruct_domain(iv):
    return iv.T0, iv.T1


@component("Bounds", inputs=[P("Numbers", "list", hint="number")], outputs=["Domain"])
def bounds(items):
    return Interval(min(items), max(items))


@component("Remap Numbers", inputs=[P("Value", "item", hint="number"), P("Source", "item", hint="interval"),
                                    P("Target", "item", hint="interval")],
           outputs=["Mapped", "Clipped"], ctx=True)
def remap_numbers(ctx, v, src, tgt):
    span = src.T1 - src.T0
    if span == 0:
        ctx.warn("Remap Numbers: the source domain has no length")
        return None, None
    mapped = tgt.T0 + (v - src.T0) * (tgt.T1 - tgt.T0) / span
    lo, hi = min(tgt.T0, tgt.T1), max(tgt.T0, tgt.T1)
    clipped = min(max(mapped, lo), hi)
    return mapped, clipped


@component("Series", inputs=[P("Start", "item", hint="number"), P("Step", "item", hint="number", default=1.0),
                             P("Count", "item", hint="integer", default=10)], outputs=["Series"])
def series(start, step, count):
    return [start + i * step for i in range(max(count, 0))]


@component("Range", inputs=[P("Domain", "item", hint="interval"), P("Steps", "item", hint="integer", default=10)],
           outputs=["Range"])
def range_(dom, steps):
    """Steps + 1 values evenly spaced from the domain's start to its end, both included (the count as documented;
    not verified against Grasshopper)."""
    n = max(steps, 0)
    if n == 0:
        return [dom.T0]
    return [dom.T0 + i * (dom.T1 - dom.T0) / n for i in range(n + 1)]


@component("Random", inputs=[P("Range", "item", hint="interval"), P("Number", "item", hint="integer", default=10),
                             P("Seed", "item", hint="integer", default=0)], outputs=["Random"])
def random_numbers(dom, count, seed):
    """Count numbers in the domain from a seeded generator. The numbers are NOT Grasshopper's own sequence."""
    rng = _random.Random(seed)
    return [rng.uniform(dom.T0, dom.T1) for _ in range(max(count, 0))]


@component("Jitter", inputs=[P("List", "list"), P("Jitter", "item", hint="number", default=0.0),
                             P("Seed", "item", hint="integer", default=0)], outputs=["Values", "Indices", "Range"], ctx=True)
def jitter(ctx, items, amount, seed):
    """The list in a jittered order: each index moved by a random amount up to Jitter, from a seeded generator.
    The order rule is an assumption (Grasshopper's own sequence and rule are not reproduced)."""
    ctx.warn("Jitter order is an approximation of Grasshopper's (not verified)")
    rng = _random.Random(seed)
    keys = [(i + rng.uniform(-amount, amount), i) for i in range(len(items))]
    order = [i for _, i in sorted(keys)]
    return [items[i] for i in order], order, [float(i) for i in order]


# ---- Expression and Evaluate -----------------------------------------------------------------------

def _evaluate_or_unsupported(text, variables):
    """evaluate, where a function or name the language here doesn't have is reported as not built (not as an error)."""
    try:
        return evaluate(text, variables)
    except ValueError as e:
        if str(e).startswith("unknown function") or str(e).startswith("unknown name"):
            raise Unsupported("expression: %s" % e)
        raise


@component("Expression", dynamic=True, outputs=["Result"])
def expression(ctx, *args):
    """The file's expression, with each input's nickname as a variable."""
    variables = dict(zip(ctx.inputs, args))
    v = _evaluate_or_unsupported(ctx.expression, variables) if ctx.expression else None
    return _ret(ctx, _num(v) if isinstance(v, (bool, int, float)) else v)


@component("Evaluate", dynamic=True, outputs=["Result"])
def evaluate_component(ctx, *args):
    """Evaluates the expression in the first input, with the other inputs as variables (named by nickname)."""
    if not args or not isinstance(args[0], str):
        raise ValueError("Evaluate: the first input must be the expression text")
    variables = dict(zip(ctx.inputs[1:], args[1:]))
    v = _evaluate_or_unsupported(args[0], variables)
    return _ret(ctx, _num(v) if isinstance(v, (bool, int, float)) else v)
