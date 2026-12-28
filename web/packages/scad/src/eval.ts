// Runs a script: expressions give values, statements (module calls) give shapes. After SketchCraft's eval.rs (MIT, see
// ../NOTICES.md), with OpenSCAD's dynamic $ variables, children() worked out where it is called, tail calls that don't
// deepen, and what can't be done left out and counted. There is no eval or Function here: this is an interpreter.

import { colorNamed } from "./colors.ts";
import { ScadError } from "./errors.ts";
import { areaOf, boolean2, circleRing, hull2, offsetShape, pointsOf, type MultiPolygon, type Pair, type Ring } from "./flat.ts";
import type { Arg, Binds, Expr, Stmt } from "./parser.ts";
import { Scope } from "./scope.ts";
import * as solid from "./solid.ts";
import { arithmetic, builtin, cosDeg, Func, indexOf, isList, num, Range, scaled, show, sinDeg, truthy, type Value } from "./values.ts";

/**
 * The solid booleans a script needs, on triangle soups (nine numbers a triangle, anticlockwise from outside), each
 * giving its result the same way, or null when there are too many triangles. Rodeo gives it @rodeo.build/vwx/csg.
 */
export interface ScadBooleans {
  union(meshes: Float64Array[]): Float64Array | null;
  subtract(from: Float64Array, cuts: Float64Array[]): Float64Array | null;
  intersect(meshes: Float64Array[]): Float64Array | null;
}

export type Color = readonly [number, number, number, number];
/** what a statement makes: nothing (`lost` when what it would have made was left out), a solid, or a 2D region */
export type Shape =
  | { readonly d: 0; readonly lost?: true }
  | { readonly d: 3; readonly tris: Float64Array; readonly color?: Color | undefined }
  | { readonly d: 2; readonly region: MultiPolygon; readonly color?: Color | undefined };

const NONE: Shape = { d: 0 };
const LOST: Shape = { d: 0, lost: true };
const STEPS = 20_000_000;
const MODULE_DEPTH = 500;
const CALL_DEPTH = 5000;

const solidOf = (tris: Float64Array, color?: Color): Shape => (tris.length ? { d: 3, tris, color } : NONE);
const flatOf = (region: MultiPolygon, color?: Color): Shape => (region.length ? { d: 2, region, color } : NONE);
const colorOf = (s: Shape): Color | undefined => (s.d === 0 ? undefined : s.color);

/** Whether a statement makes something: those are what children() counts. */
export function isGeometry(s: Stmt): boolean {
  if (s.t === "mod") return s.mod !== "*" && isGeometry(s.s);
  if (s.t === "call") return !((s.name === "echo" || s.name === "assert") && !s.children.length);
  return s.t === "if" || s.t === "for" || s.t === "cfor" || s.t === "let";
}

/** A call's arguments worked out. */
interface Given {
  readonly positional: Value[];
  readonly named: Map<string, Value>;
}

export class Run {
  private steps = STEPS;
  private depth = 0;
  private modules = 0;
  private triangles = 0;
  /** what was left out, by kind, with how many */
  readonly skipped: Record<string, number> = {};
  readonly warnings: string[] = [];
  /** what `!` marks */
  readonly roots: { readonly shape: Shape; readonly stmt: Stmt }[] = [];
  private missing = false;
  private line = 1;
  private readonly booleans: ScadBooleans;

  constructor(booleans: ScadBooleans) {
    this.booleans = booleans;
  }

  skip(kind: string): void {
    this.skipped[kind] = (this.skipped[kind] ?? 0) + 1;
  }

  missingFile(what: string): void {
    this.missing = true;
    const [, word, path] = /^(\w+) <(.*)>$/.exec(what) ?? [];
    this.skip(`${word} of ${path}`);
  }

  private spend = (n = 1): void => {
    if ((this.steps -= n) < 0) throw new ScadError("the script did too much work: stopped after 20 million steps", this.line);
  };

  private made(tris: Float64Array): Float64Array {
    this.triangles += tris.length / 9;
    solid.checkSize(this.triangles);
    return tris;
  }

  // ---- values ----

  eval = (e: Expr, scope: Scope): Value => {
    this.spend();
    switch (e.t) {
      case "lit":
        return e.v;
      case "var":
        return scope.get(e.name, this.eval);
      case "vec": {
        const out: Value[] = [];
        for (const item of e.items) this.element(item, scope, out);
        return out;
      }
      case "range": {
        const from = num(this.eval(e.from, scope));
        const step = e.step ? num(this.eval(e.step, scope)) : 1;
        const to = num(this.eval(e.to, scope));
        return from === undefined || step === undefined || to === undefined ? undefined : new Range(from, step, to);
      }
      case "un": {
        const v = this.eval(e.x, scope);
        return e.op === "!" ? !truthy(v) : e.op === "-" ? scaled(v, -1) : v;
      }
      case "bin":
        if (e.op === "&&") return truthy(this.eval(e.a, scope)) && truthy(this.eval(e.b, scope));
        if (e.op === "||") return truthy(this.eval(e.a, scope)) || truthy(this.eval(e.b, scope));
        return arithmetic(e.op, this.eval(e.a, scope), this.eval(e.b, scope), this.spend);
      case "index":
        return indexOf(this.eval(e.on, scope), this.eval(e.at, scope));
      case "lambda":
        return new Func(e.params, e.body, scope);
      case "cond":
      case "let":
      case "call":
      case "apply":
      case "assert":
      case "echo":
        return this.tail(e, scope);
      default: {
        const out: Value[] = [];
        this.element(e, scope, out);
        return out;
      }
    }
  };

  /** An expression's value, going round again rather than deeper for what is in tail position. */
  private tail(start: Expr, from: Scope): Value {
    let e = start;
    let scope = from;
    const depth = this.depth;
    try {
      for (;;) {
        this.spend();
        if (e.t === "cond") e = truthy(this.eval(e.c, scope)) ? e.a : e.b;
        else if (e.t === "let") {
          scope = this.bind(e.binds, scope);
          e = e.body;
        } else if (e.t === "assert") {
          this.assert(this.given(e.args, scope), e.line);
          e = e.body;
        } else if (e.t === "echo") {
          this.echo(e.args, scope);
          e = e.body;
        } else if (e.t === "call" || e.t === "apply") {
          this.line = e.line;
          let f: Func | undefined;
          if (e.t === "call") {
            const named = scope.func(e.name);
            if (named) f = new Func(named.def.params, named.def.body, named.scope);
            else {
              const v = scope.get(e.name, this.eval);
              if (v instanceof Func) f = v;
              else {
                const b = builtin(e.name, e.args.map((a) => this.eval(a.value, scope)), this.spend);
                if (!b.known) this.skip(`use of unknown function ${e.name}()`);
                return b.value;
              }
            }
          } else {
            const v = this.eval(e.on, scope);
            if (!(v instanceof Func)) return undefined;
            f = v;
          }
          if (this.depth === depth && ++this.depth > CALL_DEPTH) throw new ScadError("recursion goes too deep", e.line);
          // a tail call takes the place of the one before it, unless that one has $ variables to hand down
          const inTail = scope !== from && ![...scope.vars.keys()].some((k) => k[0] === "$");
          const frame: Scope = new Scope(f.scope, inTail ? (scope.caller ?? from) : scope);
          this.apply(f.params, this.given(e.args, scope), scope, frame);
          scope = frame;
          e = f.body;
        } else return this.eval(e, scope);
      }
    } finally {
      this.depth = depth;
    }
  }

  private element(e: Expr, scope: Scope, out: Value[]): void {
    switch (e.t) {
      case "for":
        this.each(e.binds, scope, (s) => this.element(e.body, s, out));
        break;
      case "cfor":
        this.cfor(e.init, e.c, e.next, scope, (s) => this.element(e.body, s, out));
        break;
      case "iflist":
        if (truthy(this.eval(e.c, scope))) this.element(e.a, scope, out);
        else if (e.b) this.element(e.b, scope, out);
        break;
      case "letlist":
        this.element(e.body, this.bind(e.binds, scope), out);
        break;
      case "each": {
        const inner: Value[] = [];
        this.element(e.x, scope, inner);
        for (const v of inner) {
          if (isList(v)) {
            this.spend(v.length);
            for (const x of v) out.push(x);
          } else if (v instanceof Range) for (let i = 0; i < v.count; i++) (this.spend(), out.push(v.at(i)));
          else if (typeof v === "string") out.push(...v);
          else out.push(v);
        }
        break;
      }
      default:
        this.spend();
        out.push(this.eval(e, scope));
    }
  }

  private bind(binds: Binds, scope: Scope): Scope {
    const inner = new Scope(scope, scope);
    for (const [name, e] of binds) inner.vars.set(name, this.eval(e, inner));
    return inner;
  }

  /** `for`: every combination of the bindings' values. */
  private each(binds: Binds, scope: Scope, f: (s: Scope) => void, i = 0): void {
    if (i === binds.length) return f(scope);
    const [name, e] = binds[i]!;
    const v = this.eval(e, scope);
    const count = v instanceof Range ? v.count : isList(v) || typeof v === "string" ? v.length : v === undefined ? 0 : 1;
    for (let k = 0; k < count; k++) {
      this.spend();
      const inner = new Scope(scope, scope);
      inner.vars.set(name, v instanceof Range ? v.at(k) : isList(v) || typeof v === "string" ? v[k] : v);
      this.each(binds, inner, f, i + 1);
    }
  }

  private cfor(init: Binds, c: Expr, next: Binds, scope: Scope, f: (s: Scope) => void): void {
    let cur = this.bind(init, scope);
    while (truthy(this.eval(c, cur))) {
      this.spend();
      f(cur);
      const step = new Scope(cur, cur);
      for (const [name, e] of next) step.vars.set(name, this.eval(e, step));
      const fresh = new Scope(scope, scope);
      for (const [name] of init) fresh.vars.set(name, step.get(name, this.eval));
      for (const [name] of next) fresh.vars.set(name, step.get(name, this.eval));
      cur = fresh;
    }
  }

  private given(args: readonly Arg[], scope: Scope): Given {
    const positional: Value[] = [];
    const named = new Map<string, Value>();
    for (const a of args) {
      const v = this.eval(a.value, scope);
      if (a.name === null) positional.push(v);
      else named.set(a.name, v);
    }
    return { positional, named };
  }

  private apply(params: readonly { name: string; value: Expr | null }[], given: Given, caller: Scope, frame: Scope): void {
    for (const [name, v] of given.named) if (name[0] === "$") frame.vars.set(name, v);
    params.forEach((p, i) => {
      const v = given.named.has(p.name) ? given.named.get(p.name) : i < given.positional.length ? given.positional[i] : p.value ? this.eval(p.value, frame.parent ?? caller) : undefined;
      frame.vars.set(p.name, v);
    });
  }

  private echo(args: readonly Arg[], scope: Scope): void {
    const parts = args.map((a) => (a.name === null ? "" : `${a.name} = `) + show(this.eval(a.value, scope), true));
    if (this.warnings.length < 100) this.warnings.push(`ECHO: ${parts.join(", ").slice(0, 500)}`);
  }

  private assert(given: Given, line: number): void {
    const condition = given.named.has("condition") ? given.named.get("condition") : given.positional[0];
    if (truthy(condition)) return;
    // what a missing file would have set may be all that fails it
    if (this.missing) return this.skip("failed assert");
    const message = given.named.get("message") ?? given.positional[1];
    throw new ScadError(`an assert failed${message === undefined ? "" : `: ${show(message).slice(0, 200)}`}`, line);
  }

  // ---- shapes ----

  /** A statement list in a scope of its own: the shape of each statement that makes one. */
  private block(stmts: readonly Stmt[], parent: Scope, caller: Scope = parent): Shape[] {
    return this.in(stmts, new Scope(parent, caller).hoist(stmts));
  }

  private in(stmts: readonly Stmt[], scope: Scope): Shape[] {
    scope.settle(this.eval);
    const out: Shape[] = [];
    for (const s of stmts) {
      const shape = this.statement(s, scope);
      if (shape) out.push(shape);
    }
    return out;
  }

  /** What a statement makes, or null for one that only says something. */
  statement(s: Stmt, scope: Scope): Shape | null {
    switch (s.t) {
      case "assign":
      case "function":
      case "module":
      case "empty":
        return null;
      case "file":
        this.missingFile(s.what);
        return null;
      case "mod": {
        if (s.mod === "*" || s.mod === "%") return null;
        const shape = this.statement(s.s, scope);
        if (s.mod === "!" && shape) this.roots.push({ shape, stmt: s.s });
        return shape;
      }
    }
    this.spend();
    switch (s.t) {
      case "if": {
        const stmts = truthy(this.eval(s.c, scope)) ? s.a : s.b;
        return this.union(this.block(stmts, scope));
      }
      case "let":
        return this.union(this.block(s.body, this.bind(s.binds, scope)));
      case "for": {
        const parts: Shape[] = [];
        this.line = s.line;
        this.each(s.binds, scope, (inner) => parts.push(this.union(this.block(s.body, inner))));
        return s.intersect ? this.intersection(parts) : this.union(parts);
      }
      case "cfor": {
        const parts: Shape[] = [];
        this.cfor(s.init, s.c, s.next, scope, (inner) => parts.push(this.union(this.block(s.body, inner))));
        return this.union(parts);
      }
      case "call":
        break;
    }
    this.line = s.line;
    const user = scope.mod(s.name);
    if (user) {
      if (++this.modules > MODULE_DEPTH) throw new ScadError(`recursion goes too deep in module ${s.name}`, s.line);
      const frame = new Scope(user.scope, scope);
      this.apply(user.def.params, this.given(s.args, scope), scope, frame);
      frame.kids = { stmts: s.children, scope };
      frame.vars.set("$children", s.children.filter(isGeometry).length);
      const out = this.union(this.block(user.def.body, frame));
      this.modules--;
      return out;
    }
    return this.builtinModule(s, scope);
  }

  private fragments(scope: Scope, r: number): number {
    const at = (name: string, fallback: number): number => num(scope.get(name, this.eval)) ?? fallback;
    const fn = at("$fn", 0);
    if (!(r > 1e-6) || !Number.isFinite(fn)) return 3;
    // the manual's rule for how many sides a circle has
    if (fn > 0) return Math.min(10_000, Math.max(3, Math.floor(fn)));
    return Math.min(10_000, Math.ceil(Math.max(Math.min(360 / Math.max(at("$fa", 12), 0.01), (r * 2 * Math.PI) / Math.max(at("$fs", 2), 0.01)), 5)));
  }

  private builtinModule(s: Extract<Stmt, { t: "call" }>, outer: Scope): Shape | null {
    const given = this.given(s.args, outer);
    let scope = outer;
    for (const [name, v] of given.named) {
      if (name[0] !== "$") continue;
      if (scope === outer) scope = new Scope(outer, outer);
      scope.vars.set(name, v);
    }
    const arg = (name: string, at = -1): Value => (given.named.has(name) ? given.named.get(name) : given.positional[at]);
    const number = (name: string, at: number, fallback: number): number => {
      const v = arg(name, at);
      return typeof v === "number" && Number.isFinite(v) ? v : fallback;
    };
    const vector = (v: Value, fill: number): [number, number, number] | undefined => {
      if (typeof v === "number") return [v, v, v];
      if (!isList(v)) return undefined;
      const at = (i: number): number => num(v[i]) ?? fill;
      return [at(0), at(1), at(2)];
    };
    const radius = (fallback: number, r = "r", d = "d", at = 0): number => {
      const across = num(given.named.get(d));
      return across !== undefined ? across / 2 : number(r, at, fallback);
    };
    const kids = (): Shape[] => this.block(s.children, scope);
    const group = (): Shape => this.union(kids());
    const flat = (): { region: MultiPolygon; color?: Color | undefined } | null => {
      const g = group();
      if (g.d === 2) return g;
      if (g.d === 3) this.skip(`3D shape given to ${s.name}`);
      return null;
    };
    const moved = (m: solid.Affine): Shape => this.move(group(), m);
    const points = (v: Value): Pair[] => (isList(v) ? v.map((p): Pair => (isList(p) ? [num(p[0]) ?? 0, num(p[1]) ?? 0] : [0, 0])) : []);
    const lists = (v: Value): number[][] | undefined =>
      isList(v) ? v.map((l) => (isList(l) ? l.map((i) => (typeof i === "number" ? Math.floor(i) : -1)) : [])) : undefined;
    const circle = (r: number): Ring => circleRing(r, this.fragments(scope, r), 0, 0, cosDeg, sinDeg);

    switch (s.name) {
      case "union":
      case "group":
      case "render":
        return group();
      case "difference":
        return this.difference(kids());
      case "intersection":
        return this.intersection(kids());
      case "assign": {
        const inner = new Scope(scope, scope);
        for (const [name, v] of given.named) inner.vars.set(name, v);
        return this.union(this.block(s.children, inner));
      }
      case "echo":
        this.echo(s.args, outer);
        return s.children.length ? group() : null;
      case "assert":
        this.assert(given, s.line);
        return s.children.length ? group() : null;
      case "children":
        return this.childrenOf(outer, given.positional[0]);

      case "translate": {
        const [x, y, z] = vector(arg("v", 0), 0) ?? [0, 0, 0];
        return moved([1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z]);
      }
      case "scale": {
        const [x, y, z] = vector(arg("v", 0), 1) ?? [1, 1, 1];
        return moved([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0]);
      }
      case "rotate":
        return moved(rotation(arg("a", 0), vector(arg("v", 1), 0)));
      case "mirror": {
        const [x, y, z] = vector(arg("v", 0), 0) ?? [1, 0, 0];
        const n = Math.hypot(x, y, z);
        if (!(n > 0)) return group();
        const [a, b, c] = [x / n, y / n, z / n];
        return moved([1 - 2 * a * a, -2 * a * b, -2 * a * c, 0, -2 * a * b, 1 - 2 * b * b, -2 * b * c, 0, -2 * a * c, -2 * b * c, 1 - 2 * c * c, 0]);
      }
      case "multmatrix": {
        const m = arg("m", 0);
        const rows = isList(m) ? m : [];
        const out = [...solid.IDENTITY] as number[];
        for (let r = 0; r < 3; r++) {
          const row = rows[r];
          if (isList(row)) for (let c = 0; c < 4; c++) out[4 * r + c] = num(row[c]) ?? out[4 * r + c]!;
        }
        return moved(out as unknown as solid.Affine);
      }
      case "resize":
        return this.resize(group(), vector(arg("newsize", 0), 0) ?? [0, 0, 0], arg("auto", 1));
      case "color": {
        const c = arg("c", 0);
        let rgba = typeof c === "string" ? colorNamed(c) : isList(c) ? ([num(c[0]) ?? 0, num(c[1]) ?? 0, num(c[2]) ?? 0, num(c[3]) ?? 1] as [number, number, number, number]) : undefined;
        const alpha = num(arg("alpha", 1));
        const g = group();
        if (!rgba || g.d === 0) return g;
        if (alpha !== undefined) rgba = [rgba[0], rgba[1], rgba[2], alpha];
        return { ...g, color: rgba };
      }

      case "cube": {
        const [x, y, z] = vector(arg("size", 0), 1) ?? [1, 1, 1];
        return solidOf(this.made(solid.cube(x, y, z, truthy(arg("center", 1)))));
      }
      case "sphere": {
        const r = radius(1);
        const n = this.fragments(scope, r);
        this.spend(n * n);
        return solidOf(this.made(solid.sphere(r, n)));
      }
      case "cylinder": {
        const both = num(given.named.get("d")) !== undefined || num(given.named.get("r")) !== undefined ? radius(1, "r", "d", -1) : undefined;
        const r1 = radius(both ?? 1, "r1", "d1", 1);
        const r2 = radius(both ?? 1, "r2", "d2", 2);
        const n = this.fragments(scope, Math.max(r1, r2));
        return solidOf(this.made(solid.cylinder(number("h", 0, 1), r1, r2, n, truthy(arg("center", 3)))));
      }
      case "polyhedron": {
        const p = arg("points", 0);
        const pts = isList(p) ? p.map((q) => vector(q, 0) ?? ([0, 0, 0] as [number, number, number])) : [];
        const faces = lists(given.named.get("faces") ?? given.named.get("triangles") ?? given.positional[1]) ?? [];
        if (faces.some((f) => f.some((i) => pts[i] === undefined))) this.skip("polyhedron face naming a point that isn't there");
        this.spend(faces.length);
        return solidOf(this.made(solid.polyhedron(pts, faces)));
      }

      case "square": {
        const size = arg("size", 0);
        const [x, y] = typeof size === "number" ? [size, size] : isList(size) ? [num(size[0]) ?? 1, num(size[1]) ?? 1] : [1, 1];
        if (!(x! > 0 && y! > 0)) return NONE;
        const [ox, oy] = truthy(arg("center", 1)) ? [-x! / 2, -y! / 2] : [0, 0];
        return flatOf([[[[ox!, oy!], [ox! + x!, oy!], [ox! + x!, oy! + y!], [ox!, oy! + y!]]]]);
      }
      case "circle": {
        const r = radius(1);
        return r > 0 ? flatOf([[circle(r)]]) : NONE;
      }
      case "polygon": {
        const pts = points(arg("points", 0));
        const paths = lists(arg("paths", 1));
        this.spend(pts.length);
        const rings = (paths?.length ? paths.map((path) => path.flatMap((i) => (pts[i] ? [pts[i]!] : []))) : [pts]).filter((r) => r.length > 2);
        // a path inside another is a hole in it
        return flatOf(boolean2(rings.length > 1 ? "xor" : "union", rings.map((r): [Ring] => [r])));
      }
      case "text":
        this.skip("text");
        return NONE;
      case "import":
      case "surface": {
        const file = arg("file", 0);
        this.skip(`use of ${s.name}("${typeof file === "string" ? file : ""}")`);
        this.missing = true;
        return LOST;
      }

      case "linear_extrude": {
        const g = flat();
        if (!g) return NONE;
        const height = arg("height", 0) === undefined ? 100 : number("height", 0, 0);
        const reach = pointsOf(g.region).reduce((m, p) => Math.max(m, Math.hypot(p[0], p[1])), 0);
        const twist = number("twist", -1, 0);
        const around = this.fragments(scope, reach);
        const slices = Math.min(10_000, Math.max(1, Math.floor(number("slices", -1, Math.ceil((around * Math.abs(twist)) / 360)))));
        const sc = arg("scale");
        const [sx, sy] = typeof sc === "number" ? [sc, sc] : isList(sc) ? [num(sc[0]) ?? 1, num(sc[1]) ?? 1] : [1, 1];
        this.spend(pointsOf(g.region).length * slices);
        const most = (2 * Math.PI * reach) / around;
        return solidOf(this.made(solid.linearExtrude(g.region, height, truthy(arg("center")), twist, slices, Math.max(0, sx!), Math.max(0, sy!), most)), g.color);
      }
      case "rotate_extrude": {
        const g = flat();
        if (!g) return NONE;
        let region = g.region;
        const xs = pointsOf(region).map((p) => p[0]);
        const [low, high] = [xs.reduce((a, b) => Math.min(a, b), 0), xs.reduce((a, b) => Math.max(a, b), 0)];
        if (low < -1e-9 && high > 1e-9) {
          this.skip("part of a rotate_extrude profile across the axis");
          const far = 1 + pointsOf(region).reduce((m, p) => Math.max(m, Math.abs(p[1])), high);
          region = boolean2("intersection", [region, [[[0, -far], [far, -far], [far, far], [0, far]]]]);
        }
        const angle = number("angle", 0, 360);
        if (angle === 0) return NONE;
        const n = this.fragments(scope, Math.max(high, -low));
        const steps = Math.max(Math.abs(angle) >= 360 ? 3 : 1, Math.ceil((n * Math.min(Math.abs(angle), 360)) / 360 - 1e-9));
        this.spend(pointsOf(region).length * steps);
        return solidOf(this.made(solid.rotateExtrude(region, angle, steps)), g.color);
      }
      case "projection": {
        const g = group();
        if (g.d !== 3) return g;
        this.spend(g.tris.length / 9);
        return flatOf(truthy(arg("cut", 0)) ? solid.section(g.tris) : solid.shadow(g.tris), g.color);
      }
      case "offset": {
        const g = flat();
        if (!g) return NONE;
        const delta = num(given.named.get("delta"));
        const r = delta ?? number("r", 0, 1);
        const n = this.fragments(scope, Math.abs(r));
        this.spend(pointsOf(g.region).length * n);
        return flatOf(offsetShape(g.region, r, delta === undefined, truthy(arg("chamfer")), n, cosDeg, sinDeg), g.color);
      }
      case "hull":
        return this.hull(kids());
      case "minkowski":
        return this.minkowski(kids());
    }
    this.skip(`use of unknown module ${s.name}()`);
    return LOST;
  }

  private childrenOf(scope: Scope, which: Value): Shape {
    const kids = scope.children();
    if (!kids) return NONE;
    const stmts = kids.stmts.filter(isGeometry);
    const pick =
      which === undefined
        ? null
        : (typeof which === "number" ? [which] : isList(which) ? which : which instanceof Range ? Array.from({ length: Math.min(which.count, 10_000) }, (_, i) => which.at(i)) : [])
            .flatMap((i) => (typeof i === "number" && stmts[Math.floor(i)] ? [stmts[Math.floor(i)]!] : []));
    // worked out here, so that the $ variables set around the call reach them
    const inner = new Scope(kids.scope, scope).hoist(kids.stmts);
    return this.union(this.in(pick ?? stmts, inner));
  }

  /** The shapes of one kind: 3D and 2D don't mix, and the first one says which it is. */
  private alike(shapes: readonly Shape[]): { solids: Float64Array[]; regions: MultiPolygon[]; color: Color | undefined } {
    const solids: Float64Array[] = [];
    const regions: MultiPolygon[] = [];
    let color: Color | undefined;
    let kind = 0;
    for (const s of shapes) {
      if (s.d === 0) continue;
      kind ||= s.d;
      if (s.d !== kind) this.skip("2D shape mixed with 3D");
      else if (s.d === 3) solids.push(s.tris);
      else regions.push(s.region);
      color ??= s.color;
    }
    return { solids, regions, color };
  }

  private done(tris: Float64Array | null): Float64Array {
    if (!tris) throw new ScadError("the script makes too many triangles for its solids to be combined", this.line);
    solid.checkSize(tris.length / 9);
    return tris;
  }

  union(shapes: readonly Shape[]): Shape {
    if (shapes.length === 1) return shapes[0]!;
    const { solids, regions, color } = this.alike(shapes);
    if (regions.length) return flatOf(regions.length === 1 ? regions[0]! : boolean2("union", regions), color);
    if (!solids.length) return shapes.some((s) => s.d === 0 && s.lost) ? LOST : NONE;
    if (solids.length === 1) return solidOf(solids[0]!, color);
    return solidOf(solid.join(solid.touching(solids).map((g) => this.unite(g))), color);
  }

  /** Solids that may overlap, joined two at a time, then the results two at a time: each boolean stays small. */
  private unite(meshes: Float64Array[]): Float64Array {
    if (meshes.length === 1) return meshes[0]!;
    const half = Math.ceil(meshes.length / 2);
    return this.done(this.booleans.union([this.unite(meshes.slice(0, half)), this.unite(meshes.slice(half))]));
  }

  private difference(shapes: readonly Shape[]): Shape {
    const first = shapes.findIndex((s) => s.d !== 0);
    // with what was to be cut left out, what cuts it must not stand in for it
    if (first < 0 || shapes.slice(0, first).some((s) => s.d === 0 && s.lost)) return shapes.some((s) => s.d === 0 && s.lost) ? LOST : NONE;
    const { solids, regions, color } = this.alike(shapes.slice(first));
    if (regions.length) return flatOf(regions.length === 1 ? regions[0]! : boolean2("difference", regions), color);
    const [from, ...rest] = solids;
    const box = solid.bounds(from!);
    const cuts = rest.filter((c) => {
      const b = solid.bounds(c);
      return [0, 1, 2].every((k) => b[k]! <= box[k + 3]! + 1e-7 && box[k]! <= b[k + 3]! + 1e-7);
    });
    return solidOf(cuts.length ? this.done(this.booleans.subtract(from!, cuts)) : from!, color);
  }

  private intersection(shapes: readonly Shape[]): Shape {
    if (shapes.some((s) => s.d === 0 && s.lost)) return LOST;
    const { solids, regions, color } = this.alike(shapes);
    if (regions.length) return flatOf(regions.length === 1 ? regions[0]! : boolean2("intersection", regions), color);
    if (!solids.length) return NONE;
    return solidOf(solids.length === 1 ? solids[0]! : this.done(this.booleans.intersect(solids)), color);
  }

  private move(shape: Shape, m: solid.Affine): Shape {
    if (shape.d === 3) return Math.abs(solid.determinant(m)) < 1e-12 ? NONE : solidOf(solid.transform(shape.tris, m), shape.color);
    if (shape.d !== 2) return shape;
    this.spend(pointsOf(shape.region).length);
    const at = (p: Pair): Pair => {
      const q = solid.apply(m, p[0], p[1], 0);
      return [q[0], q[1]];
    };
    // the union rights the rings a mirror turned round
    return flatOf(boolean2("union", [shape.region.map((poly) => poly.map((r) => r.map(at)))].flat()), shape.color);
  }

  private resize(shape: Shape, size: readonly [number, number, number], auto: Value): Shape {
    if (shape.d === 0) return shape;
    const b = shape.d === 3 ? solid.bounds(shape.tris) : solid.bounds(pointsOf(shape.region).flatMap((p) => [p[0], p[1], 0]));
    const factors = [0, 1, 2].map((k) => (size[k]! > 0 && b[k + 3]! > b[k]! ? size[k]! / (b[k + 3]! - b[k]!) : 0));
    // `auto` scales an axis given as 0 with the largest of the rest
    const wanted = factors.find((f, k) => f > 0 && size[k] === Math.max(...size)) ?? 1;
    const [x, y, z] = factors.map((f, k) => (f > 0 ? f : (isList(auto) ? truthy(auto[k]) : truthy(auto)) ? wanted : 1));
    return this.move(shape, [x!, 0, 0, 0, 0, y!, 0, 0, 0, 0, z!, 0]);
  }

  private hull(shapes: readonly Shape[]): Shape {
    const color = shapes.map(colorOf).find((c) => c);
    const made = shapes.filter((s) => s.d !== 0);
    if (!made.length) return NONE;
    if (made.every((s) => s.d === 2)) {
      const pts = made.flatMap((s) => (s.d === 2 ? pointsOf(s.region) : []));
      this.spend(pts.length);
      return flatOf([[hull2(pts)]], color);
    }
    const pts = solid.join(made.map((s) => (s.d === 3 ? s.tris : Float64Array.from(pointsOf((s as { region: MultiPolygon }).region).flatMap((p) => [p[0], p[1], 0])))));
    this.spend(pts.length / 3);
    return solidOf(this.made(solid.hull3(pts)), color);
  }

  /** The minkowski sum of convex shapes: the hull of their points added in pairs. */
  private minkowski(shapes: readonly Shape[]): Shape {
    const made = shapes.filter((s) => s.d !== 0);
    let out: Shape = made[0] ?? NONE;
    for (const next of made.slice(1)) {
      if (out.d === 3 && next.d === 3) {
        const [a, b] = [corners(out.tris), corners(next.tris)];
        const convex = (t: Float64Array, v: Float64Array): boolean => Math.abs(solid.volume(solid.hull3(v)) - solid.volume(t)) <= 0.001 * Math.max(Math.abs(solid.volume(t)), 1e-9);
        this.spend((a.length / 3) * (b.length / 3));
        if (!convex(out.tris, a) || !convex(next.tris, b)) {
          this.skip("minkowski of a shape that isn't convex");
          continue;
        }
        const sums = new Float64Array((a.length / 3) * b.length);
        for (let i = 0, at = 0; i < a.length; i += 3) for (let j = 0; j < b.length; j += 3) for (let k = 0; k < 3; k++) sums[at++] = a[i + k]! + b[j + k]!;
        out = solidOf(this.made(solid.hull3(sums)), out.color);
      } else if (out.d === 2 && next.d === 2) {
        const [a, b] = [pointsOf(out.region), pointsOf(next.region)];
        const convex = (r: MultiPolygon, v: Pair[]): boolean => Math.abs(areaOf([[hull2(v)]]) - areaOf(r)) <= 0.001 * Math.abs(areaOf(r));
        this.spend(a.length * b.length);
        if (!convex(out.region, a) || !convex(next.region, b)) {
          this.skip("minkowski of a shape that isn't convex");
          continue;
        }
        out = flatOf([[hull2(a.flatMap((p) => b.map((q): Pair => [p[0] + q[0], p[1] + q[1]])))]], out.color);
      } else this.skip("2D shape mixed with 3D");
    }
    return out;
  }
}

/** A mesh's points, each once. */
function corners(tris: Float64Array): Float64Array {
  const seen = new Map<string, number>();
  const out: number[] = [];
  for (let i = 0; i < tris.length; i += 3) {
    const key = `${tris[i]!.toPrecision(12)},${tris[i + 1]!.toPrecision(12)},${tris[i + 2]!.toPrecision(12)}`;
    if (seen.has(key)) continue;
    seen.set(key, i);
    out.push(tris[i]!, tris[i + 1]!, tris[i + 2]!);
  }
  return Float64Array.from(out);
}

/** `rotate(a)`, `rotate([x, y, z])` or `rotate(a, v)`. */
function rotation(a: Value, axis: readonly [number, number, number] | undefined): solid.Affine {
  const about = (deg: number, x: number, y: number, z: number): solid.Affine => {
    const n = Math.hypot(x, y, z);
    if (!(n > 0)) return about(deg, 0, 0, 1);
    const [u, v, w] = [x / n, y / n, z / n];
    const [c, s] = [cosDeg(deg), sinDeg(deg)];
    const k = 1 - c;
    return [c + u * u * k, u * v * k - w * s, u * w * k + v * s, 0, v * u * k + w * s, c + v * v * k, v * w * k - u * s, 0, w * u * k - v * s, w * v * k + u * s, c + w * w * k, 0];
  };
  if (typeof a === "number") return Number.isFinite(a) ? about(a, ...(axis ?? [0, 0, 1])) : solid.IDENTITY;
  if (!isList(a)) return solid.IDENTITY;
  const [x, y, z] = [num(a[0]) ?? 0, num(a[1]) ?? 0, num(a[2]) ?? 0];
  return solid.compose(about(z, 0, 0, 1), solid.compose(about(y, 0, 1, 0), about(x, 1, 0, 0)));
}
