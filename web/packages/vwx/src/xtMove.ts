// Moves a solid's Parasolid part (section 19 of its body, type 114) with it: a binary XT file changed in place, every
// point, axis and vertex of it carried through a map of 3D points. The part is read whole first, node by node to its last
// byte, and left as it was when anything in it isn't known: what isn't known could be a length.
//
// The file (docs/formats/x_t.md): big-endian; "PS" and two zero bytes, a text, the schema's name, the highest type and the
// size of the user's fields, then nodes. A node is its type (u16), the type's layout the first time it comes (0xff for the
// layout of schema 13006, else the count of its fields and how they differ), the count of its last field's values when
// that varies, its number, and its fields. Type 1 ends it. Lengths are in 10 m (1 mm is 1e-4).
//
// The Rust is rust/src/xt_move.rs: the same steps in the same order, so the same bytes (vwxNurbsSurface.check.ts).

/** A map of 3D points, in mm: the three rows of its linear part, then its shift. x' = m[0] x + m[1] y + m[2] z + m[9]. */
export type Map3 = readonly number[];

/** Why a part can't go through a map: it holds something not known here ("unread"), or arcs that a stretch would leave no arcs ("round"). */
export type XtRefusal = "unread" | "round";

const SCALE = 1e-4;
/** a number left out */
const UNSET = -31415800000000;
const TWO_PI = 2 * Math.PI;
/** a NURBS surface's or curve's shape: not said */
const FORM_UNSET = 1;

const BODY = 12;
const FACE = 14;
const EDGE = 16;
const VERTEX = 18;
const POINT = 29;
const LINE = 30;
const CIRCLE = 31;
const ELLIPSE = 32;
const VERTICES = 45;
const PLANE = 50;
const CYLINDER = 51;
const CONE = 52;
const SPHERE = 53;
const TORUS = 54;
const ATTRIB_DEF = 80;
const B_SURFACE = 124;
const NURBS_SURF = 126;
const TRIMMED_CURVE = 133;
const B_CURVE = 134;
const NURBS_CURVE = 136;
const SP_CURVE = 137;

/**
 * Each type's fields in schema 13006, in order. A letter is what one holds: d an i32, p another node's number, f an f64,
 * v three, i two, n and w 16 bits, c, l and u a byte. A number after it is so many such fields, one after a colon so many
 * values in one field, and a star as many as the node says. An x is one whose size isn't known: every schema seen leaves
 * those out, and a part that has one isn't read.
 */
export const XT_FIELDS: Readonly<Record<number, string>> = {
  12: "d p6 f2 p3 u p u2 p7",
  13: "d p8",
  14: "d p f p5 c p5",
  15: "d p4",
  16: "d p f p7",
  17: "p9 c",
  18: "d p5 f p",
  19: "d p5 c",
  29: "d p4 v",
  30: "d p5 c v2",
  31: "d p5 c v3 f",
  32: "d p5 c v3 f2",
  45: "*f",
  50: "d p5 c v3",
  51: "d p5 c v2 f v",
  52: "d p5 c v2 f3 v",
  53: "d p5 c v f v2",
  54: "d p5 c v2 f2 v",
  70: "d p3 x d2 x p",
  74: "d p *p",
  79: "*c",
  80: "p2 d u:8 p l:14 *u",
  81: "d p6 *p",
  82: "*d",
  83: "*f",
  84: "*c",
  98: "*w",
  124: "d p5 c p2",
  125: "i4 c13 p4",
  126: "l2 n2 d2 u2 d2 l3 u n p5",
  127: "*n",
  128: "*f",
  133: "d p5 c p v2 f2",
  134: "d p5 c p2",
  135: "c p",
  136: "n d n d u l3 u p3",
  137: "d p5 c p3 f",
  141: "p4",
};
/** the types whose fields a later schema has changed in the files seen, none of which hold a place */
const CHANGED: ReadonlySet<number> = new Set([BODY, 19, 70, 74, ATTRIB_DEF]);
const SIZE: Readonly<Record<string, number>> = { d: 4, f: 8, v: 24, i: 16, c: 1, l: 1, u: 1, n: 2, w: 2 };

/** one field: its letter, how many values it holds (0 as many as the node says), and which of the base layout's it is (-1 none) */
interface Field {
  letter: string;
  times: number;
  base: number;
}

interface Node {
  type: number;
  /** how many values its last field holds */
  n: number;
  /** where each of the base layout's fields is, -1 one its schema left out */
  at: number[];
}

function fieldsOf(spec: string): Field[] {
  const out: Field[] = [];
  for (const word of spec.split(" ")) {
    const star = word[0] === "*";
    const letter = star ? word[1]! : word[0]!;
    const rest = star ? "" : word.slice(1);
    const array = rest[0] === ":";
    const times = star ? 0 : array ? Number(rest.slice(1)) : 1;
    const count = array || rest === "" ? 1 : Number(rest);
    for (let i = 0; i < count; i++) out.push({ letter, times, base: out.length });
  }
  return out;
}

const layoutsOf = new Map<number, Field[]>();
function baseLayout(type: number): Field[] | undefined {
  const known = layoutsOf.get(type);
  if (known) return known;
  const spec = XT_FIELDS[type];
  if (spec === undefined) return undefined;
  const made = fieldsOf(spec);
  layoutsOf.set(type, made);
  return made;
}

/** The nodes of a part by number, or null when it doesn't read whole. */
function readNodes(xt: Uint8Array, v: DataView): Map<number, Node> | null {
  const end = xt.length;
  let p = 0;
  let bad = false;
  // each reader stops at the end of the data: the walk checks `bad` before it uses what it got
  const has = (n: number): boolean => {
    if (n >= 0 && p + n <= end) return true;
    bad = true;
    return false;
  };
  const u8 = (): number => (has(1) ? xt[p++]! : 0);
  const u16 = (): number => {
    if (!has(2)) return 0;
    p += 2;
    return v.getUint16(p - 2);
  };
  const i32 = (): number => {
    if (!has(4)) return 0;
    p += 4;
    return v.getInt32(p - 4);
  };
  const text = (n: number): string => {
    if (!has(n)) return "";
    let s = "";
    for (let i = 0; i < n; i++) s += String.fromCharCode(xt[p + i]!);
    p += n;
    return s;
  };
  /** a node's number: past 32767 in two halves, the first below 0 */
  const pointer = (): number => {
    if (!has(2)) return 0;
    const lo = v.getInt16(p);
    p += 2;
    if (lo >= 0) return lo;
    if (!has(2)) return 0;
    const hi = v.getInt16(p);
    p += 2;
    return -lo - 1 + 32767 * hi;
  };
  if (end < 4 || xt[0] !== 0x50 || xt[1] !== 0x53 || xt[2] !== 0 || xt[3] !== 0) return null;
  p = 4;
  text(u16());
  const schema = text(i32());
  u16();
  const user = i32();
  if (bad || !schema.endsWith("_13006") || !has(user)) return null;
  p += user;
  const layouts = new Map<number, Field[]>();
  const nodes = new Map<number, Node>();
  for (;;) {
    const type = u16();
    if (bad) return null;
    if (type === 1) {
      pointer();
      return !bad && p === end ? nodes : null;
    }
    const base = baseLayout(type);
    if (!base) return null;
    let layout = layouts.get(type);
    if (!layout) {
      const count = u8();
      if (count === 0xff) layout = base;
      else {
        if (!CHANGED.has(type)) return null;
        layout = [];
        let k = 0;
        for (;;) {
          const edit = text(1);
          if (bad) return null;
          if (edit === "Z") break;
          if (edit === "C") {
            const f = base[k++];
            if (!f) return null;
            layout.push(f);
          } else if (edit === "D") k++;
          else if (edit === "I" || edit === "A") {
            const name = text(u8());
            const kind = u16();
            const values = u16();
            const letter = kind === 0 ? text(u8()) : "p";
            if (bad || (letter !== "p" && SIZE[letter] === undefined)) return null;
            // the owners an attribute can have are one byte fewer than the layout says, in each schema that changed them
            const times = name === "legal_owners" ? values - 1 : values;
            if (times < 1) return null;
            layout.push({ letter, times, base: -1 });
          } else return null;
        }
        // (only the last field's count of values varies)
        const many = layout.findIndex((f) => f.times === 0);
        if (count === 0 || layout.length !== count || (many >= 0 && many < count - 1)) return null;
      }
      layouts.set(type, layout);
    }
    const last = layout[layout.length - 1]!;
    const n = last.times === 0 ? i32() : 1;
    const index = pointer();
    if (bad || n < 0 || nodes.has(index)) return null;
    const at: number[] = new Array(base.length).fill(-1);
    for (const f of layout) {
      if (f.base >= 0) at[f.base] = p;
      const times = f.times === 0 ? n : f.times;
      if (f.letter === "p") {
        for (let i = 0; i < times && !bad; i++) pointer();
      } else {
        const size = SIZE[f.letter];
        if (size === undefined || !has(size * times)) return null;
        p += size * times;
      }
      if (bad) return null;
    }
    nodes.set(index, { type, n, at });
  }
}

/** True when a map keeps lengths: its rows are at right angles, each of length 1. */
function isRigid(m: Map3): boolean {
  for (let i = 0; i < 3; i++) {
    for (let j = i; j < 3; j++) {
      const dot = m[3 * i]! * m[3 * j]! + m[3 * i + 1]! * m[3 * j + 1]! + m[3 * i + 2]! * m[3 * j + 2]!;
      if (!(Math.abs(dot - (i === j ? 1 : 0)) <= 1e-9)) return false;
    }
  }
  return true;
}

/** True when a map only shifts. */
export function onlyShifts(m: Map3): boolean {
  return m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 0 && m[4] === 1 && m[5] === 0 && m[6] === 0 && m[7] === 0 && m[8] === 1;
}

/**
 * Carries a Parasolid part through m, in place: null when it has gone, else why it can't, its bytes as they were. A mirror
 * leaves a sheet facing the other way, as its edges still run round it the way they did; a solid would be inside out, so
 * only sheets are mirrored.
 */
export function moveXt(xt: Uint8Array, m: Map3): XtRefusal | null {
  if (m.length !== 12 || !m.every(Number.isFinite)) return "unread";
  const v = new DataView(xt.buffer, xt.byteOffset, xt.length);
  const nodes = readNodes(xt, v);
  if (!nodes) return "unread";
  const rigid = isRigid(m);
  const turns = !onlyShifts(m);
  // the cofactors of the linear part, which carry a normal; their first row across the first row of m is its determinant
  const c = [
    m[4]! * m[8]! - m[5]! * m[7]!,
    m[5]! * m[6]! - m[3]! * m[8]!,
    m[3]! * m[7]! - m[4]! * m[6]!,
    m[2]! * m[7]! - m[1]! * m[8]!,
    m[0]! * m[8]! - m[2]! * m[6]!,
    m[1]! * m[6]! - m[0]! * m[7]!,
    m[1]! * m[5]! - m[2]! * m[4]!,
    m[2]! * m[3]! - m[0]! * m[5]!,
    m[0]! * m[4]! - m[1]! * m[3]!,
  ];
  const mirrors = m[0]! * c[0]! + m[1]! * c[1]! + m[2]! * c[2]! < 0;
  const shift = [m[9]! * SCALE, m[10]! * SCALE, m[11]! * SCALE];

  const f = (at: number): number => v.getFloat64(at);
  const triple = (at: number): number[] => [v.getFloat64(at), v.getFloat64(at + 8), v.getFloat64(at + 16)];
  const put = (at: number, q: readonly number[]): void => {
    v.setFloat64(at, q[0]!);
    v.setFloat64(at + 8, q[1]!);
    v.setFloat64(at + 16, q[2]!);
  };
  const linear = (r: readonly number[], q: readonly number[]): number[] => [
    r[0]! * q[0]! + r[1]! * q[1]! + r[2]! * q[2]!,
    r[3]! * q[0]! + r[4]! * q[1]! + r[5]! * q[2]!,
    r[6]! * q[0]! + r[7]! * q[1]! + r[8]! * q[2]!,
  ];
  const size = (q: readonly number[]): number => Math.sqrt(q[0]! * q[0]! + q[1]! * q[1]! + q[2]! * q[2]!);
  const unit = (q: readonly number[]): number[] => {
    const s = size(q);
    return [q[0]! / s, q[1]! / s, q[2]! / s];
  };
  const dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const pointer = (at: number): number => {
    const lo = v.getInt16(at);
    return lo >= 0 ? lo : -lo - 1 + 32767 * v.getInt16(at + 2);
  };
  // (a place or direction left out stays so)
  const sameWay = (at: number): void => {
    if (turns && f(at) !== UNSET) put(at, unit(linear(m, triple(at))));
  };
  const asNormal = (at: number): void => {
    if (turns && f(at) !== UNSET) put(at, unit(linear(c, triple(at))));
  };
  const place = (at: number): void => {
    if (f(at) === UNSET) return;
    const q = linear(m, triple(at));
    put(at, [q[0]! + shift[0]!, q[1]! + shift[1]!, q[2]! + shift[2]!]);
  };

  // what can't go, before anything is changed
  for (const node of nodes.values()) {
    if (!rigid && (node.type === CIRCLE || node.type === ELLIPSE || (node.type >= CYLINDER && node.type <= TORUS))) return "round";
    if (mirrors && node.type === BODY && (node.at[14]! < 0 || xt[node.at[14]!] !== 3)) return "unread";
    // an attribute that wants to hear of a turn, a scale, a move or a mirror
    if (node.type === ATTRIB_DEF && (xt[node.at[3]!] !== 0 || xt[node.at[3]! + 1] !== 0 || xt[node.at[3]! + 2] !== 0 || xt[node.at[3]! + 3] !== 0)) return "unread";
  }
  // the vertices of each NURBS curve and surface, and how: "3" in space, "2" on a surface, by that surface's node
  const spaces = new Map<number, { node: Node; n: number; dim: number; rational: boolean; on: Node | null }>();
  const vertices = (owner: Node | undefined, dimField: number, rationalField: number, first: number, on: Node | null): boolean => {
    if (!owner) return false;
    const dim = v.getInt16(owner.at[dimField]!);
    const rational = xt[owner.at[rationalField]!] !== 0;
    const at = pointer(owner.at[first]!);
    const node = nodes.get(at);
    if (!node || node.type !== VERTICES || spaces.has(at) || dim - (rational ? 1 : 0) !== (on ? 2 : 3) || node.n % dim !== 0) return false;
    spaces.set(at, { node, n: node.n / dim, dim, rational, on });
    return true;
  };
  const onSurface = new Set<number>();
  for (const node of nodes.values()) {
    if (node.type !== SP_CURVE) continue;
    const surface = nodes.get(pointer(node.at[7]!));
    const at = pointer(node.at[8]!);
    const curve = nodes.get(at);
    if (!surface || !(surface.type === B_SURFACE || (surface.type >= PLANE && surface.type <= TORUS)) || curve?.type !== B_CURVE) return "unread";
    onSurface.add(at);
    const nurbs = nodes.get(pointer(curve.at[7]!));
    if (nurbs?.type !== NURBS_CURVE || !vertices(nurbs, 2, 7, 9, surface)) return "unread";
  }
  for (const [at, node] of nodes) {
    if (node.type === B_CURVE && !onSurface.has(at)) {
      const nurbs = nodes.get(pointer(node.at[7]!));
      if (nurbs?.type !== NURBS_CURVE || !vertices(nurbs, 2, 7, 9, null)) return "unread";
    } else if (node.type === B_SURFACE) {
      const nurbs = nodes.get(pointer(node.at[7]!));
      if (nurbs?.type !== NURBS_SURF || !vertices(nurbs, 14, 10, 15, null)) return "unread";
    }
  }
  for (const [at, node] of nodes) if (node.type === VERTICES && !spaces.has(at)) return "unread";

  // vertices first: those on a plane need it as it was
  for (const { node, n, dim, rational, on } of spaces.values()) {
    const from = node.at[0]!;
    if (!on) {
      for (let i = 0; i < n; i++) {
        const at = from + 8 * dim * i;
        // a rational curve's are held times their weight
        const w = rational ? f(at + 24) : 1;
        const q = linear(m, triple(at));
        put(at, [q[0]! + shift[0]! * w, q[1]! + shift[1]! * w, q[2]! + shift[2]! * w]);
      }
      continue;
    }
    if (on.type === PLANE) {
      // a plane's own x and y (its normal across its x) keep their lengths and angle but for a stretch
      if (rigid) continue;
      const normal = triple(on.at[8]!);
      const x = triple(on.at[9]!);
      const y = [normal[1]! * x[2]! - normal[2]! * x[1]!, normal[2]! * x[0]! - normal[0]! * x[2]!, normal[0]! * x[1]! - normal[1]! * x[0]!];
      const ax = linear(m, x);
      const ay = linear(m, y);
      const along = size(ax);
      const x1 = unit(ax);
      const skew = dot(ay, x1);
      const rest = [ay[0]! - skew * x1[0]!, ay[1]! - skew * x1[1]!, ay[2]! - skew * x1[2]!];
      const across = size(rest);
      for (let i = 0; i < n; i++) {
        const at = from + 8 * dim * i;
        const [u, w] = [f(at), f(at + 8)];
        v.setFloat64(at, u * along + w * skew);
        v.setFloat64(at + 8, w * across);
      }
    } else if (mirrors && on.type !== B_SURFACE) {
      // mirrored, a round surface's angle runs the other way, or its height with its axis turned over; a cone's can't turn over
      for (let i = 0; i < n; i++) {
        const at = from + 8 * dim * i;
        if (on.type === CONE) v.setFloat64(at, TWO_PI * (rational ? f(at + 16) : 1) - f(at));
        else v.setFloat64(at + 8, -f(at + 8));
      }
    }
  }
  // how much longer lengths along each line come out, for the curves cut from it
  const stretch = new Map<number, number>();
  if (!rigid) for (const [at, node] of nodes) if (node.type === LINE) stretch.set(at, size(linear(m, triple(node.at[8]!))));
  // the most a stretch in plan lengthens anything, for the tolerances
  const p1 = m[0]! + m[4]!;
  const q1 = m[3]! - m[1]!;
  const p2 = m[0]! - m[4]!;
  const q2 = m[3]! + m[1]!;
  const most = rigid ? 1 : Math.max(1, (Math.sqrt(p1 * p1 + q1 * q1) + Math.sqrt(p2 * p2 + q2 * q2)) / 2);
  const tolerance = (at: number): void => {
    if (rigid) return;
    const t = f(at);
    if (t !== UNSET) v.setFloat64(at, t * most);
  };
  for (const node of nodes.values()) {
    const at = node.at;
    switch (node.type) {
      case FACE: {
        tolerance(at[2]!);
        // a flat or NURBS surface's normal turns over with a mirror, a round one's doesn't
        const on = mirrors ? nodes.get(pointer(at[7]!)) : undefined;
        if (on && on.type >= CYLINDER && on.type <= TORUS) xt[at[8]!] = xt[at[8]!] === 0x2b ? 0x2d : 0x2b;
        break;
      }
      case EDGE:
        tolerance(at[2]!);
        break;
      case VERTEX:
        tolerance(at[6]!);
        break;
      case POINT:
        place(at[5]!);
        break;
      case LINE:
        place(at[7]!);
        sameWay(at[8]!);
        break;
      case CIRCLE:
      case ELLIPSE:
      case PLANE:
        place(at[7]!);
        asNormal(at[8]!);
        sameWay(at[9]!);
        break;
      case CYLINDER:
        place(at[7]!);
        asNormal(at[8]!);
        sameWay(at[10]!);
        break;
      case CONE:
        place(at[7]!);
        sameWay(at[8]!);
        sameWay(at[12]!);
        break;
      case SPHERE:
        place(at[7]!);
        asNormal(at[9]!);
        sameWay(at[10]!);
        break;
      case TORUS:
        place(at[7]!);
        asNormal(at[8]!);
        sameWay(at[11]!);
        break;
      case TRIMMED_CURVE: {
        place(at[8]!);
        place(at[9]!);
        const k = stretch.get(pointer(at[7]!));
        if (k !== undefined) {
          v.setFloat64(at[10]!, f(at[10]!) * k);
          v.setFloat64(at[11]!, f(at[11]!) * k);
        }
        break;
      }
      case SP_CURVE:
        tolerance(at[10]!);
        break;
      // what a NURBS says it is the shape of: stretched, a round one no longer is
      case NURBS_SURF:
        if (!rigid && xt[at[13]!]! >= 4 && xt[at[13]!]! <= 8) xt[at[13]!] = FORM_UNSET;
        break;
      case NURBS_CURVE:
        if (!rigid && xt[at[8]!] === 4) xt[at[8]!] = FORM_UNSET;
        break;
    }
  }
  return null;
}
