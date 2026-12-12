//! ../src/igesWrite.ts's exportIges in Rust (op 51), step for step: the entities added in the TypeScript's order (a
//! colour (314) when a body first needs it, the patch (128) before the face (510) that holds it, the 406 name before
//! the entity it names), the directory and parameter sections written as the TypeScript lays them out, and the
//! Hollerith text made of each UTF-16 unit past printable ASCII as "?". The model is gathered in TypeScript (write.rs).
//!
//! Each entity's parameters are written into one text as they are made (a token a line, each ended by a newline), and
//! its directory entry and parameter lines are written the moment it is added: every pointer and count they carry is
//! known then, and the file's order (start, global, directory, parameters, terminator) is put together at the end.

use crate::bodies::{closes, face_plane, object_bodies, sub, Face, V3};
use crate::fx::FxMap;
use crate::write::{utc_fields, Lines, ModelIn};
use rodeo_format::{js, Obj, Value};

/// Directory entry status numbers: visible, then independent or physically dependent, the use flag, top-down.
const INDEPENDENT: &str = "00000000";
const DEPENDENT: &str = "00010000";
/// a curve in a surface's parameter space
const PARAMETRIC: &str = "00010500";
/// a definition (a colour)
const DEFINITION: &str = "00000200";

/// Appends an IGES real (igesWrite.ts's real): always with a point, an exponent as E.
fn put_real(buf: &mut String, v: f64) {
    let r = js::round(v * 1e6) / 1e6;
    let r = if r == 0.0 { 0.0 } else { r };
    let start = buf.len();
    js::push_num(buf, r);
    let (mut at_e, mut dot) = (None, false);
    for (p, &b) in buf.as_bytes()[start..].iter().enumerate() {
        match b {
            b'e' => at_e = Some(start + p),
            b'.' => dot = true,
            _ => {}
        }
    }
    match at_e {
        Some(at) => {
            if dot {
                buf.replace_range(at..at + 1, "E");
            } else {
                buf.replace_range(at..at + 1, ".0E");
            }
        }
        None => {
            if !dot {
                buf.push_str(".0");
            }
        }
    }
}

/// Text with each UTF-16 unit past printable ASCII as "?" (the TypeScript's regex is per code unit).
fn ascii_units(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        if (' '..='~').contains(&ch) {
            out.push(ch);
        } else {
            for _ in 0..ch.len_utf16() {
                out.push('?');
            }
        }
    }
    out
}

/// An IGES Hollerith string: printable ASCII, at most 60 units (one parameter line).
fn holl(s: &str) -> String {
    let a: String = ascii_units(s).chars().take(60).collect();
    if a.is_empty() {
        String::new()
    } else {
        format!("{}H{}", a.len(), a)
    }
}

fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// Appends a signed whole number, right-aligned in `width` (String.padStart), without a String of its own.
fn push_pad_int(buf: &mut String, width: usize, n: i64) {
    let mut digits = [0u8; 24];
    let mut i = digits.len();
    let mut m = n.unsigned_abs();
    loop {
        i -= 1;
        digits[i] = b'0' + (m % 10) as u8;
        m /= 10;
        if m == 0 {
            break;
        }
    }
    if n < 0 {
        i -= 1;
        digits[i] = b'-';
    }
    let len = digits.len() - i;
    for _ in len..width {
        buf.push(' ');
    }
    buf.push_str(std::str::from_utf8(&digits[i..]).unwrap_or(""));
}

/// Appends text right-aligned in `width` (String.padStart).
fn push_pad_str(buf: &mut String, width: usize, s: &str) {
    for _ in s.len()..width {
        buf.push(' ');
    }
    buf.push_str(s);
}

/// Appends a section letter and its sequence number, the number right-aligned in seven places (seq in igesWrite.ts).
fn push_seq(buf: &mut String, letter: char, n: usize) {
    buf.push(letter);
    push_pad_int(buf, 7, n as i64);
}

/// A new entity's parameter text, its type as the first token.
fn entity(typ: i64) -> String {
    let mut t = String::with_capacity(128);
    push_pad_int(&mut t, 0, typ);
    t.push('\n');
    t
}

/// Appends a token (a text, a whole number or a real) to an entity's parameter text.
fn tt(t: &mut String, s: &str) {
    t.push_str(s);
    t.push('\n');
}

fn ti(t: &mut String, n: i64) {
    push_pad_int(t, 0, n);
    t.push('\n');
}

fn tr(t: &mut String, v: f64) {
    put_real(t, v);
    t.push('\n');
}

/// The lines of an entity's tokens (each ended by a newline) wrapped as igesWrite.ts's wrap: a comma after each token and a
/// semicolon after the last, lines of at most `width` that don't split a token. Each line goes to `emit`; the count is returned.
fn wrap_tokens(body: &str, width: usize, mut emit: impl FnMut(&str)) -> usize {
    let mut cur = String::new();
    let mut n = 0;
    let mut toks = body.split_terminator('\n').peekable();
    while let Some(t) = toks.next() {
        let last = toks.peek().is_none();
        if !cur.is_empty() && cur.len() + t.len() + 1 > width {
            emit(&cur);
            n += 1;
            cur.clear();
        }
        cur.push_str(t);
        cur.push(if last { ';' } else { ',' });
    }
    if !cur.is_empty() {
        emit(&cur);
        n += 1;
    }
    n
}

/// A box of a face in its plane: its origin, x, y, normal, its extent in x and y and its corners' (x, y) in order.
struct FaceBox {
    o: V3,
    x: V3,
    y: V3,
    n: V3,
    u0: f64,
    u1: f64,
    v0: f64,
    v1: f64,
    uv: Vec<(f64, f64)>,
}

fn box_of(f: &Face, pts: &[V3]) -> Option<FaceBox> {
    let (n, x) = face_plane(f, pts)?;
    let y = cross(n, x);
    let o = pts[f.v[0]];
    let uv: Vec<(f64, f64)> = f
        .v
        .iter()
        .map(|&i| {
            let d = sub(pts[i], o);
            (dot(d, x), dot(d, y))
        })
        .collect();
    let us: Vec<f64> = uv.iter().map(|p| p.0).collect();
    let vs: Vec<f64> = uv.iter().map(|p| p.1).collect();
    let (u0, u1) = (js::min_of(&us), js::max_of(&us));
    let (v0, v1) = (js::min_of(&vs), js::max_of(&vs));
    if u1 - u0 > 1e-6 && v1 - v0 > 1e-6 {
        Some(FaceBox { o, x, y, n, u0, u1, v0, v1, uv })
    } else {
        None
    }
}

struct Writer {
    /// the directory entries, two lines an entity, as written
    dbuf: String,
    /// the parameter lines, as written
    pbuf: String,
    /// entities so far, and parameter lines so far
    n: usize,
    p: usize,
    /// the first parameter line of the next entity
    first: usize,
    colours: FxMap<String, i64>,
}

impl Writer {
    /// Adds an entity given its parameter text (its type first), with its `props` appended as properties; returns its
    /// directory entry's pointer (2 n - 1).
    fn add(&mut self, typ: i64, mut t: String, form: i64, status: &'static str, level: i64, color: i64, props: &[i64]) -> i64 {
        if !props.is_empty() {
            tt(&mut t, "0");
            ti(&mut t, props.len() as i64);
            for &p in props {
                ti(&mut t, p);
            }
        }
        self.n += 1;
        let ptr = 2 * self.n as i64 - 1;
        // the parameter lines, numbered after those before them
        let (pbuf, p_seq) = (&mut self.pbuf, &mut self.p);
        let count = wrap_tokens(&t, 64, |line| {
            *p_seq += 1;
            pbuf.push_str(line);
            for _ in line.len()..64 {
                pbuf.push(' ');
            }
            pbuf.push(' ');
            push_pad_int(pbuf, 7, ptr);
            push_seq(pbuf, 'P', *p_seq);
            pbuf.push('\n');
        });
        // the directory entry's two lines: the first parameter line, then the count of the lines
        let first = self.first;
        let dbuf = &mut self.dbuf;
        for v in [typ, first as i64, 0, 0, level, 0, 0, 0] {
            push_pad_int(dbuf, 8, v);
        }
        push_pad_str(dbuf, 8, status);
        push_seq(dbuf, 'D', ptr as usize);
        dbuf.push('\n');
        for v in [typ, 0, color, count as i64, form] {
            push_pad_int(dbuf, 8, v);
        }
        for _ in 0..3 {
            push_pad_str(dbuf, 8, "");
        }
        push_pad_int(dbuf, 8, 0);
        push_seq(dbuf, 'D', ptr as usize + 1);
        dbuf.push('\n');
        self.first += count;
        ptr
    }

    /// The colour definition (a 314) of a #rrggbb, made once; grey when it is not one.
    fn colour_of(&mut self, css: &str) -> i64 {
        if let Some(&c) = self.colours.get(css) {
            return c;
        }
        let hex = match css.strip_prefix('#') {
            Some(h) if h.len() == 6 && h.bytes().all(|b| b.is_ascii_hexdigit()) => h,
            _ => "808080",
        };
        let mut t = entity(314);
        for k in 0..3 {
            let v = u8::from_str_radix(&hex[2 * k..2 * k + 2], 16).unwrap_or(0);
            tr(&mut t, f64::from(v) / 255.0 * 100.0);
        }
        tt(&mut t, &holl(css));
        let c = self.add(314, t, 0, DEFINITION, 0, 0, &[]);
        self.colours.insert(css.to_string(), c);
        c
    }

    /// A degree-1 NURBS curve through `points` (closed when its ends meet), in the plane square to `normal`.
    fn polyline(&mut self, points: &[V3], normal: V3, status: &'static str, level: i64) -> i64 {
        let k = points.len() - 1;
        let ends = sub(points[0], points[k]);
        let mut t = entity(126);
        ti(&mut t, k as i64);
        for s in ["1", "1", if dot(ends, ends) < 1e-18 { "1" } else { "0" }, "1", "0"] {
            tt(&mut t, s);
        }
        // the knots: 0, 0 to k, k
        tr(&mut t, 0.0);
        for i in 0..=k {
            tr(&mut t, i as f64);
        }
        tr(&mut t, k as f64);
        for _ in points {
            tt(&mut t, "1.0");
        }
        for p in points {
            for c in p {
                tr(&mut t, *c);
            }
        }
        tt(&mut t, "0.0");
        tr(&mut t, k as f64);
        for c in normal {
            tr(&mut t, c);
        }
        self.add(126, t, 0, status, level, 0, &[])
    }

    /// The 406 name of an object, when it has one (as the TypeScript's named()): its pointers, for the entity that names it.
    fn named(&mut self, name: &str) -> Vec<i64> {
        if name.is_empty() {
            Vec::new()
        } else {
            let mut t = entity(406);
            ti(&mut t, 1);
            tt(&mut t, &holl(name));
            vec![self.add(406, t, 15, DEPENDENT, 0, 0, &[])]
        }
    }

    /// The flat NURBS patch over a face's box (its normal the face's front), with the face's corners in its parameters:
    /// (the surface's pointer, the corners' (u, v) in the box's units).
    fn patch(&mut self, b: &FaceBox, level: i64) -> (i64, Vec<(f64, f64)>) {
        let mut t = entity(128);
        for s in ["1", "1", "1", "1", "0", "0", "1", "0", "0", "0.0", "0.0", "1.0", "1.0", "0.0", "0.0", "1.0", "1.0", "1.0", "1.0", "1.0", "1.0"] {
            tt(&mut t, s);
        }
        for (u, v) in [(b.u0, b.v0), (b.u1, b.v0), (b.u0, b.v1), (b.u1, b.v1)] {
            for k in 0..3 {
                tr(&mut t, b.o[k] + u * b.x[k] + v * b.y[k]);
            }
        }
        for s in ["0.0", "1.0", "0.0", "1.0"] {
            tt(&mut t, s);
        }
        let surface = self.add(128, t, 0, DEPENDENT, level, 0, &[]);
        let params = b.uv.iter().map(|&(u, v)| ((u - b.u0) / (b.u1 - b.u0), (v - b.v0) / (b.v1 - b.v0))).collect();
        (surface, params)
    }
}

/// The exportIges body: the file in pieces and its counts, as the TypeScript gives them.
pub fn export_iges(model: &ModelIn, trimmed: bool, base: &str, now_ms: f64) -> Result<Value, String> {
    let fields = utc_fields(now_ms)?;
    let title = if base.is_empty() { "drawing" } else { base };
    let mut w = Writer { dbuf: String::new(), pbuf: String::new(), n: 0, p: 0, first: 1, colours: FxMap::default() };
    let mut solids = 0usize;
    let mut surfaces = 0usize;
    let mut faces_count = 0usize;
    let mut extent = 0.0f64;
    for (li, layer) in model.layers.iter().enumerate() {
        let level = li as i64 + 1;
        for obj in &layer.objects {
            let ob = object_bodies(&obj.pieces);
            for p in &ob.pts {
                let m = js::max_of(&[p[0].abs(), p[1].abs(), p[2].abs()]);
                extent = js::max(extent, m);
            }
            let pts = &ob.pts;
            for body in &ob.bodies {
                // the body's colour indices (its main colour's: the first to most faces)
                let mut counts: Vec<(usize, usize)> = Vec::new();
                for f in body {
                    match counts.iter_mut().find(|e| e.0 == f.color) {
                        Some(e) => e.1 += 1,
                        None => counts.push((f.color, 1)),
                    }
                }
                let mut main = counts[0];
                for &e in &counts[1..] {
                    if e.1 > main.1 {
                        main = e;
                    }
                }
                let main = main.0;
                let boxes: Vec<Option<FaceBox>> = body.iter().map(|f| box_of(f, pts)).collect();
                if !trimmed && closes(body) && boxes.iter().all(|b| b.is_some()) {
                    // a solid: its vertices and edges listed once, its faces bounded by loops of them
                    let mut vertex: FxMap<usize, usize> = FxMap::default();
                    let mut vertex_keys: Vec<usize> = Vec::new();
                    for f in body {
                        for &v in &f.v {
                            if !vertex.contains_key(&v) {
                                vertex_keys.push(v);
                                vertex.insert(v, vertex_keys.len());
                            }
                        }
                    }
                    let mut t = entity(502);
                    ti(&mut t, vertex_keys.len() as i64);
                    for &v in &vertex_keys {
                        for c in pts[v] {
                            tr(&mut t, c);
                        }
                    }
                    let vertices = w.add(502, t, 1, DEPENDENT, level, 0, &[]);
                    // edges: (key as (min, max), from, line pointer), in the order first met; edge_at holds 1 + the index
                    let mut edges: Vec<((usize, usize), usize, i64)> = Vec::new();
                    let mut edge_at: FxMap<(usize, usize), usize> = FxMap::default();
                    for f in body {
                        for (k, &a) in f.v.iter().enumerate() {
                            let b = f.v[(k + 1) % f.v.len()];
                            let key = if a < b { (a, b) } else { (b, a) };
                            if !edge_at.contains_key(&key) {
                                let mut t = entity(110);
                                for c in pts[a].into_iter().chain(pts[b]) {
                                    tr(&mut t, c);
                                }
                                let line = w.add(110, t, 0, DEPENDENT, level, 0, &[]);
                                edges.push((key, a, line));
                                edge_at.insert(key, edges.len());
                            }
                        }
                    }
                    let mut t = entity(504);
                    ti(&mut t, edges.len() as i64);
                    for &((lo, hi), from, line) in &edges {
                        let to = if from == lo { hi } else { lo };
                        ti(&mut t, line);
                        ti(&mut t, vertices);
                        ti(&mut t, vertex[&from] as i64);
                        ti(&mut t, vertices);
                        ti(&mut t, vertex[&to] as i64);
                    }
                    let list = w.add(504, t, 1, DEPENDENT, level, 0, &[]);
                    let mut face_ids: Vec<i64> = Vec::new();
                    for (i, f) in body.iter().enumerate() {
                        let mut t = entity(508);
                        ti(&mut t, f.v.len() as i64);
                        for (k, &a) in f.v.iter().enumerate() {
                            let b = f.v[(k + 1) % f.v.len()];
                            let key = if a < b { (a, b) } else { (b, a) };
                            let index = edge_at[&key];
                            let from = edges[index - 1].1;
                            tt(&mut t, "0");
                            ti(&mut t, list);
                            ti(&mut t, index as i64);
                            ti(&mut t, if from == a { 1 } else { 0 });
                            tt(&mut t, "0");
                        }
                        let loop_id = w.add(508, t, 1, DEPENDENT, level, 0, &[]);
                        let (surface, _) = w.patch(boxes[i].as_ref().expect("every box"), level);
                        let color = if f.color == main { 0 } else { -w.colour_of(&ob.colours[f.color]) };
                        let mut t = entity(510);
                        ti(&mut t, surface);
                        ti(&mut t, 1);
                        ti(&mut t, 1);
                        ti(&mut t, loop_id);
                        face_ids.push(w.add(510, t, 1, DEPENDENT, level, color, &[]));
                    }
                    let mut t = entity(514);
                    ti(&mut t, face_ids.len() as i64);
                    for &id in &face_ids {
                        ti(&mut t, id);
                        ti(&mut t, 1);
                    }
                    let shell = w.add(514, t, 1, DEPENDENT, level, 0, &[]);
                    let color = -w.colour_of(&ob.colours[main]);
                    let named = w.named(&obj.name);
                    let mut t = entity(186);
                    ti(&mut t, shell);
                    ti(&mut t, 1);
                    ti(&mut t, 0);
                    w.add(186, t, 0, INDEPENDENT, level, color, &named);
                    solids += 1;
                    faces_count += face_ids.len();
                    continue;
                }
                // surfaces: each face a trimmed surface bounded by its outline (a face too thin for a plane left out)
                for (i, f) in body.iter().enumerate() {
                    let Some(b) = &boxes[i] else { continue };
                    let (surface, params) = w.patch(b, level);
                    let ring: Vec<usize> = f.v.iter().copied().chain(std::iter::once(f.v[0])).collect();
                    let in_params: Vec<V3> = (0..ring.len())
                        .map(|k| {
                            let p = params[k % f.v.len()];
                            [p.0, p.1, 0.0]
                        })
                        .collect();
                    let in_params = w.polyline(&in_params, [0.0, 0.0, 1.0], PARAMETRIC, level);
                    let in_model: Vec<V3> = ring.iter().map(|&v| pts[v]).collect();
                    let in_model = w.polyline(&in_model, b.n, DEPENDENT, level);
                    let mut t = entity(142);
                    ti(&mut t, 1);
                    ti(&mut t, surface);
                    ti(&mut t, in_params);
                    ti(&mut t, in_model);
                    ti(&mut t, 2);
                    let bound = w.add(142, t, 0, DEPENDENT, level, 0, &[]);
                    let color = -w.colour_of(&ob.colours[f.color]);
                    let named = w.named(&obj.name);
                    let mut t = entity(144);
                    ti(&mut t, surface);
                    ti(&mut t, 1);
                    ti(&mut t, 0);
                    ti(&mut t, bound);
                    w.add(144, t, 0, INDEPENDENT, level, color, &named);
                    surfaces += 1;
                    faces_count += 1;
                }
            }
        }
    }
    // the start, global, directory, parameter and terminator sections, as the TypeScript lays them out
    let stamp = format!("{:04}{:02}{:02}.{:02}{:02}{:02}", fields.0, fields.1, fields.2, fields.3, fields.4, fields.5);
    let start: Vec<String> = vec![ascii_units(&format!("Rodeo IGES export of {title}, millimetres, z up")).chars().take(72).collect()];
    let extent = if extent == 0.0 || extent.is_nan() { 1.0 } else { extent };
    let tokens: Vec<String> = vec![
        "1H,".into(),
        "1H;".into(),
        holl(title),
        holl(&format!("{title}.igs")),
        holl("Rodeo"),
        holl("Rodeo IGES 5.3"),
        "32".into(),
        "38".into(),
        "6".into(),
        "308".into(),
        "15".into(),
        holl(title),
        "1.0".into(),
        "2".into(),
        "2HMM".into(),
        "1".into(),
        "1.0".into(),
        holl(&stamp),
        "1.0E-4".into(),
        {
            let mut s = String::new();
            put_real(&mut s, extent);
            s
        },
        "".into(),
        "".into(),
        "11".into(),
        "0".into(),
        holl(&stamp),
    ];
    let mut body = String::new();
    for tok in &tokens {
        tt(&mut body, tok);
    }
    let mut global: Vec<String> = Vec::new();
    wrap_tokens(&body, 72, |l| global.push(l.to_string()));
    let mut lines = Lines::new();
    for (i, l) in start.iter().enumerate() {
        lines.line(&format!("{:<72}{}", l, sequence('S', i + 1)));
    }
    for (i, l) in global.iter().enumerate() {
        lines.line(&format!("{:<72}{}", l, sequence('G', i + 1)));
    }
    for seg in w.dbuf.split_terminator('\n') {
        lines.line(seg);
    }
    for seg in w.pbuf.split_terminator('\n') {
        lines.line(seg);
    }
    let mut counts = String::new();
    for (letter, n) in [('S', start.len()), ('G', global.len()), ('D', 2 * w.n), ('P', w.p)] {
        push_seq(&mut counts, letter, n);
    }
    let counts = format!("{:<72}{}", counts, sequence('T', 1));
    lines.line(&counts);
    let parts = lines.done();
    Ok(Value::from(
        Obj::new()
            .set("parts", Value::Arr(parts.into_iter().map(Value::Str).collect()))
            .set("solids", solids as f64)
            .set("surfaces", surfaces as f64)
            .set("faces", faces_count as f64),
    ))
}

/// seq() in igesWrite.ts: the letter and the number right-aligned in seven places.
fn sequence(letter: char, n: usize) -> String {
    let mut s = String::new();
    push_seq(&mut s, letter, n);
    s
}
