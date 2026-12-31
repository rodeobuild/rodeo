//! xtMove.ts, step for step: a solid's Parasolid part (section 19 of its body, type 114) carried through a map of 3D
//! points, in place. The part is read whole first, node by node to its last byte, and left as it was when anything in it
//! isn't known. What the file is made of is said at the top of the TypeScript.

use rodeo_format::js;
use std::collections::{HashMap, HashSet};

/// A map of 3D points, in mm: the three rows of its linear part, then its shift.
pub type Map3 = [f64; 12];

/// Why a part can't go through a map: it holds something not known here, or arcs that a stretch would leave no arcs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    Unread,
    Round,
}

const SCALE: f64 = 1e-4;
/// a number left out
const UNSET: f64 = -31415800000000.0;
const TWO_PI: f64 = 2.0 * std::f64::consts::PI;
/// a NURBS surface's or curve's shape: not said
const FORM_UNSET: u8 = 1;

const BODY: u16 = 12;
const FACE: u16 = 14;
const EDGE: u16 = 16;
const VERTEX: u16 = 18;
const POINT: u16 = 29;
const LINE: u16 = 30;
const CIRCLE: u16 = 31;
const ELLIPSE: u16 = 32;
const VERTICES: u16 = 45;
const PLANE: u16 = 50;
const CYLINDER: u16 = 51;
const CONE: u16 = 52;
const SPHERE: u16 = 53;
const TORUS: u16 = 54;
const ATTRIB_DEF: u16 = 80;
const B_SURFACE: u16 = 124;
const NURBS_SURF: u16 = 126;
const TRIMMED_CURVE: u16 = 133;
const B_CURVE: u16 = 134;
const NURBS_CURVE: u16 = 136;
const SP_CURVE: u16 = 137;

/// Each type's fields in schema 13006, in order (XT_FIELDS in the TypeScript, which says how it reads).
fn base_spec(ty: u16) -> Option<&'static str> {
    Some(match ty {
        12 => "d p6 f2 p3 u p u2 p7",
        13 => "d p8",
        14 => "d p f p5 c p5",
        15 => "d p4",
        16 => "d p f p7",
        17 => "p9 c",
        18 => "d p5 f p",
        19 => "d p5 c",
        29 => "d p4 v",
        30 => "d p5 c v2",
        31 => "d p5 c v3 f",
        32 => "d p5 c v3 f2",
        45 => "*f",
        50 => "d p5 c v3",
        51 => "d p5 c v2 f v",
        52 => "d p5 c v2 f3 v",
        53 => "d p5 c v f v2",
        54 => "d p5 c v2 f2 v",
        70 => "d p3 x d2 x p",
        74 => "d p *p",
        79 => "*c",
        80 => "p2 d u:8 p l:14 *u",
        81 => "d p6 *p",
        82 => "*d",
        83 => "*f",
        84 => "*c",
        98 => "*w",
        124 => "d p5 c p2",
        125 => "i4 c13 p4",
        126 => "l2 n2 d2 u2 d2 l3 u n p5",
        127 => "*n",
        128 => "*f",
        133 => "d p5 c p v2 f2",
        134 => "d p5 c p2",
        135 => "c p",
        136 => "n d n d u l3 u p3",
        137 => "d p5 c p3 f",
        141 => "p4",
        _ => return None,
    })
}

/// the types whose fields a later schema has changed in the files seen, none of which hold a place
const CHANGED: [u16; 5] = [BODY, 19, 70, 74, ATTRIB_DEF];

/// how many bytes one value of a letter takes; None for one not known
fn size_of(letter: u8) -> Option<i64> {
    Some(match letter {
        b'd' => 4,
        b'f' => 8,
        b'v' => 24,
        b'i' => 16,
        b'c' | b'l' | b'u' => 1,
        b'n' | b'w' => 2,
        _ => return None,
    })
}

/// One field: its letter, how many values it holds (0 as many as the node says), and which of the base layout's it is.
#[derive(Clone, Copy)]
struct Field {
    letter: u8,
    times: i64,
    base: Option<usize>,
}

struct Node {
    ty: u16,
    /// how many values its last field holds
    n: i64,
    /// where each of the base layout's fields is, None one its schema left out
    at: Vec<Option<usize>>,
}

impl Node {
    /// where a field is; past the data for one left out, which reads as nothing (the types asked have them all)
    fn at(&self, k: usize) -> usize {
        self.at[k].unwrap_or(usize::MAX)
    }
}

fn fields_of(spec: &str) -> Vec<Field> {
    let mut out: Vec<Field> = Vec::new();
    for word in spec.split(' ') {
        let w = word.as_bytes();
        let star = w[0] == b'*';
        let letter = if star { w[1] } else { w[0] };
        let rest = if star { "" } else { &word[1..] };
        let array = rest.starts_with(':');
        let times = if star {
            0
        } else if array {
            rest[1..].parse().unwrap_or(1)
        } else {
            1
        };
        let count: usize = if array || rest.is_empty() { 1 } else { rest.parse().unwrap_or(1) };
        for _ in 0..count {
            out.push(Field { letter, times, base: Some(out.len()) });
        }
    }
    out
}

/// The reader's place in the data; `bad` once something ran past its end.
struct Walk<'a> {
    xt: &'a [u8],
    p: usize,
    bad: bool,
}

impl Walk<'_> {
    fn has(&mut self, n: i64) -> bool {
        if n >= 0 && self.p as i64 + n <= self.xt.len() as i64 {
            return true;
        }
        self.bad = true;
        false
    }
    fn u8(&mut self) -> u8 {
        if !self.has(1) {
            return 0;
        }
        self.p += 1;
        self.xt[self.p - 1]
    }
    fn u16(&mut self) -> u16 {
        if !self.has(2) {
            return 0;
        }
        self.p += 2;
        u16::from_be_bytes([self.xt[self.p - 2], self.xt[self.p - 1]])
    }
    fn i32(&mut self) -> i32 {
        if !self.has(4) {
            return 0;
        }
        self.p += 4;
        i32::from_be_bytes([self.xt[self.p - 4], self.xt[self.p - 3], self.xt[self.p - 2], self.xt[self.p - 1]])
    }
    fn text(&mut self, n: i64) -> &[u8] {
        if !self.has(n) {
            return &[];
        }
        self.p += n as usize;
        &self.xt[self.p - n as usize..self.p]
    }
    /// a node's number: past 32767 in two halves, the first below 0
    fn pointer(&mut self) -> i64 {
        if !self.has(2) {
            return 0;
        }
        let lo = i16::from_be_bytes([self.xt[self.p], self.xt[self.p + 1]]) as i64;
        self.p += 2;
        if lo >= 0 {
            return lo;
        }
        if !self.has(2) {
            return 0;
        }
        let hi = i16::from_be_bytes([self.xt[self.p], self.xt[self.p + 1]]) as i64;
        self.p += 2;
        -lo - 1 + 32767 * hi
    }
}

/// The nodes of a part in the order they come, with where each number's is.
struct Nodes {
    list: Vec<(i64, Node)>,
    by_number: HashMap<i64, usize>,
}

impl Nodes {
    fn get(&self, number: i64) -> Option<&Node> {
        self.by_number.get(&number).map(|i| &self.list[*i].1)
    }
}

/// The nodes of a part by number, or None when it doesn't read whole.
fn read_nodes(xt: &[u8]) -> Option<Nodes> {
    if xt.len() < 4 || xt[0] != 0x50 || xt[1] != 0x53 || xt[2] != 0 || xt[3] != 0 {
        return None;
    }
    let mut w = Walk { xt, p: 4, bad: false };
    let n = w.u16();
    w.text(n as i64);
    let n = w.i32();
    let schema_ok = w.text(n as i64).ends_with(b"_13006");
    w.u16();
    let user = w.i32();
    if w.bad || !schema_ok || !w.has(user as i64) {
        return None;
    }
    w.p += user as usize;
    let mut bases: HashMap<u16, Vec<Field>> = HashMap::new();
    let mut layouts: HashMap<u16, Vec<Field>> = HashMap::new();
    let mut nodes = Nodes { list: Vec::new(), by_number: HashMap::new() };
    loop {
        let ty = w.u16();
        if w.bad {
            return None;
        }
        if ty == 1 {
            w.pointer();
            return if !w.bad && w.p == xt.len() { Some(nodes) } else { None };
        }
        if !bases.contains_key(&ty) {
            bases.insert(ty, fields_of(base_spec(ty)?));
        }
        let base = &bases[&ty];
        if !layouts.contains_key(&ty) {
            let count = w.u8() as usize;
            let layout = if count == 0xff {
                base.clone()
            } else {
                if !CHANGED.contains(&ty) {
                    return None;
                }
                let mut layout: Vec<Field> = Vec::new();
                let mut k = 0;
                loop {
                    let edit = w.u8();
                    if w.bad {
                        return None;
                    }
                    match edit {
                        b'Z' => break,
                        b'C' => {
                            layout.push(*base.get(k)?);
                            k += 1;
                        }
                        b'D' => k += 1,
                        b'I' | b'A' => {
                            let n = w.u8();
                            let owners = w.text(n as i64) == b"legal_owners";
                            let kind = w.u16();
                            let values = w.u16() as i64;
                            let letter = if kind == 0 {
                                let n = w.u8();
                                match w.text(n as i64) {
                                    [one] => *one,
                                    _ => return None,
                                }
                            } else {
                                b'p'
                            };
                            if w.bad || (letter != b'p' && size_of(letter).is_none()) {
                                return None;
                            }
                            // the owners an attribute can have are one byte fewer than the layout says
                            let times = if owners { values - 1 } else { values };
                            if times < 1 {
                                return None;
                            }
                            layout.push(Field { letter, times, base: None });
                        }
                        _ => return None,
                    }
                }
                // (only the last field's count of values varies)
                let many = layout.iter().position(|f| f.times == 0);
                if count == 0 || layout.len() != count || many.is_some_and(|m| m < count - 1) {
                    return None;
                }
                layout
            };
            layouts.insert(ty, layout);
        }
        let layout = &layouts[&ty];
        let n = if layout[layout.len() - 1].times == 0 { w.i32() as i64 } else { 1 };
        let index = w.pointer();
        if w.bad || n < 0 || nodes.by_number.contains_key(&index) {
            return None;
        }
        let mut at: Vec<Option<usize>> = vec![None; base.len()];
        for field in layout {
            if let Some(k) = field.base {
                at[k] = Some(w.p);
            }
            let times = if field.times == 0 { n } else { field.times };
            if field.letter == b'p' {
                let mut i = 0;
                while i < times && !w.bad {
                    w.pointer();
                    i += 1;
                }
            } else {
                let size = size_of(field.letter)?;
                if !w.has(size * times) {
                    return None;
                }
                w.p += (size * times) as usize;
            }
            if w.bad {
                return None;
            }
        }
        nodes.by_number.insert(index, nodes.list.len());
        nodes.list.push((index, Node { ty, n, at }));
    }
}

/// True when a map keeps lengths: its rows are at right angles, each of length 1.
fn is_rigid(m: &Map3) -> bool {
    for i in 0..3 {
        for j in i..3 {
            let dot = m[3 * i] * m[3 * j] + m[3 * i + 1] * m[3 * j + 1] + m[3 * i + 2] * m[3 * j + 2];
            let off = (dot - if i == j { 1.0 } else { 0.0 }).abs();
            // (not a number is no turn either)
            if off.is_nan() || off > 1e-9 {
                return false;
            }
        }
    }
    true
}

/// True when a map only shifts.
pub fn only_shifts(m: &Map3) -> bool {
    m[..9] == [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
}

fn linear(r: &[f64], q: [f64; 3]) -> [f64; 3] {
    [
        r[0] * q[0] + r[1] * q[1] + r[2] * q[2],
        r[3] * q[0] + r[4] * q[1] + r[5] * q[2],
        r[6] * q[0] + r[7] * q[1] + r[8] * q[2],
    ]
}

fn length(q: [f64; 3]) -> f64 {
    (q[0] * q[0] + q[1] * q[1] + q[2] * q[2]).sqrt()
}

fn unit(q: [f64; 3]) -> [f64; 3] {
    let s = length(q);
    [q[0] / s, q[1] / s, q[2] / s]
}

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// The data's numbers, big-endian. Every place asked for was read by read_nodes, so is in it.
fn num(xt: &[u8], at: usize) -> f64 {
    let mut b = [0u8; 8];
    b.copy_from_slice(&xt[at..at + 8]);
    f64::from_be_bytes(b)
}

fn set_num(xt: &mut [u8], at: usize, v: f64) {
    xt[at..at + 8].copy_from_slice(&v.to_be_bytes());
}

fn triple(xt: &[u8], at: usize) -> [f64; 3] {
    [num(xt, at), num(xt, at + 8), num(xt, at + 16)]
}

fn put(xt: &mut [u8], at: usize, q: [f64; 3]) {
    set_num(xt, at, q[0]);
    set_num(xt, at + 8, q[1]);
    set_num(xt, at + 16, q[2]);
}

fn i16_at(xt: &[u8], at: usize) -> i64 {
    i16::from_be_bytes([xt[at], xt[at + 1]]) as i64
}

fn pointer_at(xt: &[u8], at: usize) -> i64 {
    let lo = i16_at(xt, at);
    if lo >= 0 {
        lo
    } else {
        -lo - 1 + 32767 * i16_at(xt, at + 2)
    }
}

/// The vertices of a NURBS curve or surface: where they are, how many, how many numbers each, and the surface they are
/// on (its number), None in space.
struct Space {
    from: usize,
    n: usize,
    dim: usize,
    rational: bool,
    on: Option<i64>,
}

/// The vertices that `owner` names, noted in `spaces`; false when they aren't as they should be.
#[allow(clippy::too_many_arguments)]
fn vertices(
    xt: &[u8],
    nodes: &Nodes,
    spaces: &mut Vec<Space>,
    seen: &mut HashSet<i64>,
    owner: &Node,
    fields: (usize, usize, usize),
    on: Option<i64>,
) -> bool {
    let (dim_field, rational_field, first) = fields;
    let dim = i16_at(xt, owner.at(dim_field));
    let rational = xt[owner.at(rational_field)] != 0;
    let at = pointer_at(xt, owner.at(first));
    let Some(node) = nodes.get(at) else { return false };
    if node.ty != VERTICES
        || seen.contains(&at)
        || dim - i64::from(rational) != if on.is_some() { 2 } else { 3 }
        || node.n % dim != 0
    {
        return false;
    }
    seen.insert(at);
    spaces.push(Space { from: node.at(0), n: (node.n / dim) as usize, dim: dim as usize, rational, on });
    true
}

/// moveXt: carries a Parasolid part through m, in place. None when it has gone, else why it can't, its bytes as they were.
pub fn move_xt(xt: &mut [u8], m: &Map3) -> Option<Refusal> {
    if !m.iter().all(|v| v.is_finite()) {
        return Some(Refusal::Unread);
    }
    let Some(nodes) = read_nodes(xt) else { return Some(Refusal::Unread) };
    let rigid = is_rigid(m);
    let turns = !only_shifts(m);
    // the cofactors of the linear part, which carry a normal; their first row across the first row of m is its determinant
    let c: [f64; 9] = [
        m[4] * m[8] - m[5] * m[7],
        m[5] * m[6] - m[3] * m[8],
        m[3] * m[7] - m[4] * m[6],
        m[2] * m[7] - m[1] * m[8],
        m[0] * m[8] - m[2] * m[6],
        m[1] * m[6] - m[0] * m[7],
        m[1] * m[5] - m[2] * m[4],
        m[2] * m[3] - m[0] * m[5],
        m[0] * m[4] - m[1] * m[3],
    ];
    let mirrors = m[0] * c[0] + m[1] * c[1] + m[2] * c[2] < 0.0;
    let shift = [m[9] * SCALE, m[10] * SCALE, m[11] * SCALE];

    // (a place or direction left out stays so)
    let same_way = |xt: &mut [u8], at: usize| {
        if turns && num(xt, at) != UNSET {
            let q = unit(linear(m, triple(xt, at)));
            put(xt, at, q);
        }
    };
    let as_normal = |xt: &mut [u8], at: usize| {
        if turns && num(xt, at) != UNSET {
            let q = unit(linear(&c, triple(xt, at)));
            put(xt, at, q);
        }
    };
    let place = |xt: &mut [u8], at: usize| {
        if num(xt, at) == UNSET {
            return;
        }
        let q = linear(m, triple(xt, at));
        put(xt, at, [q[0] + shift[0], q[1] + shift[1], q[2] + shift[2]]);
    };

    // what can't go, before anything is changed
    for (_, node) in &nodes.list {
        if !rigid && (node.ty == CIRCLE || node.ty == ELLIPSE || (CYLINDER..=TORUS).contains(&node.ty)) {
            return Some(Refusal::Round);
        }
        if mirrors && node.ty == BODY && !node.at[14].is_some_and(|at| xt[at] == 3) {
            return Some(Refusal::Unread);
        }
        // an attribute that wants to hear of a turn, a scale, a move or a mirror
        if node.ty == ATTRIB_DEF && !node.at[3].is_some_and(|at| xt[at..at + 4] == [0, 0, 0, 0]) {
            return Some(Refusal::Unread);
        }
    }
    // the vertices of each NURBS curve and surface
    let mut spaces: Vec<Space> = Vec::new();
    let mut seen: HashSet<i64> = HashSet::new();
    let mut on_surface: HashSet<i64> = HashSet::new();
    for (_, node) in &nodes.list {
        if node.ty != SP_CURVE {
            continue;
        }
        let surface = pointer_at(xt, node.at(7));
        let at = pointer_at(xt, node.at(8));
        let (Some(under), Some(curve)) = (nodes.get(surface), nodes.get(at)) else { return Some(Refusal::Unread) };
        if !(under.ty == B_SURFACE || (PLANE..=TORUS).contains(&under.ty)) || curve.ty != B_CURVE {
            return Some(Refusal::Unread);
        }
        on_surface.insert(at);
        let Some(nurbs) = nodes.get(pointer_at(xt, curve.at(7))) else { return Some(Refusal::Unread) };
        if nurbs.ty != NURBS_CURVE || !vertices(xt, &nodes, &mut spaces, &mut seen, nurbs, (2, 7, 9), Some(surface)) {
            return Some(Refusal::Unread);
        }
    }
    for (at, node) in &nodes.list {
        let (ty, fields) = if node.ty == B_CURVE && !on_surface.contains(at) {
            (NURBS_CURVE, (2, 7, 9))
        } else if node.ty == B_SURFACE {
            (NURBS_SURF, (14, 10, 15))
        } else {
            continue;
        };
        let Some(nurbs) = nodes.get(pointer_at(xt, node.at(7))) else { return Some(Refusal::Unread) };
        if nurbs.ty != ty || !vertices(xt, &nodes, &mut spaces, &mut seen, nurbs, fields, None) {
            return Some(Refusal::Unread);
        }
    }
    if nodes.list.iter().any(|(at, node)| node.ty == VERTICES && !seen.contains(at)) {
        return Some(Refusal::Unread);
    }

    // vertices first: those on a plane need it as it was
    for s in &spaces {
        let Some(on) = s.on.and_then(|k| nodes.get(k)) else {
            for i in 0..s.n {
                let at = s.from + 8 * s.dim * i;
                // a rational curve's are held times their weight
                let w = if s.rational { num(xt, at + 24) } else { 1.0 };
                let q = linear(m, triple(xt, at));
                put(xt, at, [q[0] + shift[0] * w, q[1] + shift[1] * w, q[2] + shift[2] * w]);
            }
            continue;
        };
        if on.ty == PLANE {
            // a plane's own x and y (its normal across its x) keep their lengths and angle but for a stretch
            if rigid {
                continue;
            }
            let normal = triple(xt, on.at(8));
            let x = triple(xt, on.at(9));
            let y = [normal[1] * x[2] - normal[2] * x[1], normal[2] * x[0] - normal[0] * x[2], normal[0] * x[1] - normal[1] * x[0]];
            let ax = linear(m, x);
            let ay = linear(m, y);
            let along = length(ax);
            let x1 = unit(ax);
            let skew = dot(ay, x1);
            let rest = [ay[0] - skew * x1[0], ay[1] - skew * x1[1], ay[2] - skew * x1[2]];
            let across = length(rest);
            for i in 0..s.n {
                let at = s.from + 8 * s.dim * i;
                let (u, w) = (num(xt, at), num(xt, at + 8));
                set_num(xt, at, u * along + w * skew);
                set_num(xt, at + 8, w * across);
            }
        } else if mirrors && on.ty != B_SURFACE {
            // mirrored, a round surface's angle runs the other way, or its height with its axis turned over; a cone's can't turn over
            for i in 0..s.n {
                let at = s.from + 8 * s.dim * i;
                if on.ty == CONE {
                    let v = TWO_PI * if s.rational { num(xt, at + 16) } else { 1.0 } - num(xt, at);
                    set_num(xt, at, v);
                } else {
                    let v = -num(xt, at + 8);
                    set_num(xt, at + 8, v);
                }
            }
        }
    }
    // how much longer lengths along each line come out, for the curves cut from it
    let mut stretch: HashMap<i64, f64> = HashMap::new();
    if !rigid {
        for (at, node) in &nodes.list {
            if node.ty == LINE {
                stretch.insert(*at, length(linear(m, triple(xt, node.at(8)))));
            }
        }
    }
    // the most a stretch in plan lengthens anything, for the tolerances
    let p1 = m[0] + m[4];
    let q1 = m[3] - m[1];
    let p2 = m[0] - m[4];
    let q2 = m[3] + m[1];
    let most = if rigid { 1.0 } else { js::max(1.0, ((p1 * p1 + q1 * q1).sqrt() + (p2 * p2 + q2 * q2).sqrt()) / 2.0) };
    let tolerance = |xt: &mut [u8], at: usize| {
        if rigid {
            return;
        }
        let t = num(xt, at);
        if t != UNSET {
            set_num(xt, at, t * most);
        }
    };
    for (_, node) in &nodes.list {
        match node.ty {
            FACE => {
                tolerance(xt, node.at(2));
                // a flat or NURBS surface's normal turns over with a mirror, a round one's doesn't
                let on = if mirrors { nodes.get(pointer_at(xt, node.at(7))) } else { None };
                if on.is_some_and(|s| (CYLINDER..=TORUS).contains(&s.ty)) {
                    let at = node.at(8);
                    xt[at] = if xt[at] == 0x2b { 0x2d } else { 0x2b };
                }
            }
            EDGE => tolerance(xt, node.at(2)),
            VERTEX => tolerance(xt, node.at(6)),
            POINT => place(xt, node.at(5)),
            LINE => {
                place(xt, node.at(7));
                same_way(xt, node.at(8));
            }
            CIRCLE | ELLIPSE | PLANE => {
                place(xt, node.at(7));
                as_normal(xt, node.at(8));
                same_way(xt, node.at(9));
            }
            CYLINDER => {
                place(xt, node.at(7));
                as_normal(xt, node.at(8));
                same_way(xt, node.at(10));
            }
            CONE => {
                place(xt, node.at(7));
                same_way(xt, node.at(8));
                same_way(xt, node.at(12));
            }
            SPHERE => {
                place(xt, node.at(7));
                as_normal(xt, node.at(9));
                same_way(xt, node.at(10));
            }
            TORUS => {
                place(xt, node.at(7));
                as_normal(xt, node.at(8));
                same_way(xt, node.at(11));
            }
            TRIMMED_CURVE => {
                place(xt, node.at(8));
                place(xt, node.at(9));
                if let Some(k) = stretch.get(&pointer_at(xt, node.at(7))) {
                    for field in [10, 11] {
                        let v = num(xt, node.at(field)) * k;
                        set_num(xt, node.at(field), v);
                    }
                }
            }
            SP_CURVE => tolerance(xt, node.at(10)),
            // what a NURBS says it is the shape of: stretched, a round one no longer is
            NURBS_SURF => {
                let at = node.at(13);
                if !rigid && (4..=8).contains(&xt[at]) {
                    xt[at] = FORM_UNSET;
                }
            }
            NURBS_CURVE => {
                let at = node.at(8);
                if !rigid && xt[at] == 4 {
                    xt[at] = FORM_UNSET;
                }
            }
            _ => {}
        }
    }
    None
}
