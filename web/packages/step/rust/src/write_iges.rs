//! ../src/igesWrite.ts's exportIges in Rust (op 51), step for step, so the file is the TypeScript's to the byte: the entities
//! added in the TypeScript's order (a colour (314) when a body first needs it, the patch (128) before the face (510) that
//! holds it, the 406 name before the entity it names), the directory and parameter sections laid out as the TypeScript
//! lays them out, and the Hollerith text made of each UTF-16 unit past printable ASCII as "?". The model is gathered in
//! TypeScript (write.rs).
//!
//! The file is built as bytes, once. Each entity's parameters are written into its own buffer as they are made (a token a
//! line, each ended by a newline) and wrapped into parameter lines when the entity is added; its directory entry and
//! parameter lines are written then too, because every pointer and count they carry is known then. The file's order
//! (start, global, directory, parameters, terminator) is put together at the end, in the parameter buffer itself: the
//! directory is small beside it, so it is put in front of the parameters and nothing is copied twice.
//!
//! The answer is the file's bytes behind three counts (solids, surfaces, faces: u32 little-endian each), as ply's writer
//! hands its bytes: igesWrite.ts reads the counts and the file from the answer's bytes, with no copy of the file in the
//! module or in JavaScript beyond the one the answer makes.

use crate::bodies::{closes, face_plane, object_bodies, sub, Face, V3};
use crate::fx::FxMap;
use crate::write::{utc_fields, ModelIn};
use rodeo_format::{js, wasm::encoded, Value};

/// The answer's header: the tag of a byte string and its length (as ply's and gltf's writers have it).
const ANSWER_HEAD: usize = 5;
/// The three counts the answer holds ahead of the file: solids, surfaces, faces (u32 little-endian each).
pub const COUNTS: usize = 12;

/// The file's bytes per triangle of the model, as room to take before the writing starts (see export_iges).
const ESTIMATE_BYTES_PER_TRIANGLE: usize = 2200;
/// The most room taken that way (a 1.5 GB file's worth: wasm32 has 4 GB).
const MAX_ROOM: usize = 1_610_612_736;
/// The directory's room is this share of the parameter room (its lines are about a tenth of the parameters').
const DIRECTORY_SHARE: usize = 12;

/// Directory entry status numbers: visible, then independent or physically dependent, the use flag, top-down.
const INDEPENDENT: &str = "00000000";
const DEPENDENT: &str = "00010000";
/// a curve in a surface's parameter space
const PARAMETRIC: &str = "00010500";
/// a definition (a colour)
const DEFINITION: &str = "00000200";

/// Spaces, for padding (a copy from here is quicker than a loop of pushes).
const SPACES: [u8; 64] = [b' '; 64];

/// Appends `n` spaces.
fn push_spaces(buf: &mut Vec<u8>, mut n: usize) {
    while n > 0 {
        let k = n.min(SPACES.len());
        buf.extend_from_slice(&SPACES[..k]);
        n -= k;
    }
}

/// Appends `n` in decimal, right-aligned in `width` (String.padStart of its text).
fn push_int(buf: &mut Vec<u8>, width: usize, n: i64) {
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
    push_spaces(buf, width.saturating_sub(len));
    buf.extend_from_slice(&digits[i..]);
}

/// Appends text right-aligned in `width` (String.padStart).
fn push_pad(buf: &mut Vec<u8>, width: usize, s: &[u8]) {
    push_spaces(buf, width.saturating_sub(s.len()));
    buf.extend_from_slice(s);
}

/// Appends a section letter and its sequence number, the number right-aligned in seven places (seq in igesWrite.ts).
fn push_seq(buf: &mut Vec<u8>, letter: u8, n: usize) {
    buf.push(letter);
    push_int(buf, 7, n as i64);
}

/// Appends an IGES real (igesWrite.ts's real): always with a point, an exponent as E. `num` is the number's own text.
fn put_real(buf: &mut Vec<u8>, num: &mut String, v: f64) {
    let r = js::round(v * 1e6) / 1e6;
    let r = if r == 0.0 { 0.0 } else { r };
    num.clear();
    js::push_num(num, r);
    match num.find('e') {
        Some(at) => {
            let (mantissa, exponent) = (&num[..at], &num[at + 1..]);
            buf.extend_from_slice(mantissa.as_bytes());
            buf.extend_from_slice(if mantissa.contains('.') { b"E" } else { b".0E" });
            buf.extend_from_slice(exponent.as_bytes());
        }
        None => {
            buf.extend_from_slice(num.as_bytes());
            if !num.contains('.') {
                buf.extend_from_slice(b".0");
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

/// An entity's parameter text: its tokens, each ended by a newline, the type first. `num` is scratch for the reals.
struct Tk {
    b: Vec<u8>,
    num: String,
}

impl Tk {
    fn new(typ: i64) -> Tk {
        let mut t = Tk { b: Vec::with_capacity(256), num: String::new() };
        push_int(&mut t.b, 0, typ);
        t.b.push(b'\n');
        t
    }

    /// A token as text.
    fn tt(&mut self, s: &str) {
        self.b.extend_from_slice(s.as_bytes());
        self.b.push(b'\n');
    }

    /// A token as a whole number.
    fn ti(&mut self, n: i64) {
        push_int(&mut self.b, 0, n);
        self.b.push(b'\n');
    }

    /// A token as an IGES real.
    fn tr(&mut self, v: f64) {
        put_real(&mut self.b, &mut self.num, v);
        self.b.push(b'\n');
    }
}

/// The lines of an entity's tokens wrapped as igesWrite.ts's wrap: a comma after each token and a semicolon after the
/// last, lines of at most `width` that don't split a token. Each line goes to `emit`; the count is returned.
fn wrap_tokens(body: &[u8], width: usize, mut emit: impl FnMut(&[u8])) -> usize {
    let mut cur: Vec<u8> = Vec::new();
    let mut n = 0;
    if body.is_empty() {
        return 0;
    }
    // the tokens are the pieces of `body` between its newlines, the last newline ending the last one (split_terminator)
    let inner = body.strip_suffix(b"\n").unwrap_or(body);
    let mut toks = inner.split(|&b| b == b'\n').peekable();
    while let Some(t) = toks.next() {
        let last = toks.peek().is_none();
        if !cur.is_empty() && cur.len() + t.len() + 1 > width {
            emit(&cur);
            n += 1;
            cur.clear();
        }
        cur.extend_from_slice(t);
        cur.push(if last { b';' } else { b',' });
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
    dbuf: Vec<u8>,
    /// the parameter lines, as written
    pbuf: Vec<u8>,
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
    fn add(&mut self, typ: i64, mut t: Tk, form: i64, status: &'static str, level: i64, color: i64, props: &[i64]) -> i64 {
        if !props.is_empty() {
            t.tt("0");
            t.ti(props.len() as i64);
            for &p in props {
                t.ti(p);
            }
        }
        self.n += 1;
        let ptr = 2 * self.n as i64 - 1;
        // the parameter lines, numbered after those before them
        let (pbuf, p_seq) = (&mut self.pbuf, &mut self.p);
        let count = wrap_tokens(&t.b, 64, |line| {
            *p_seq += 1;
            pbuf.extend_from_slice(line);
            push_spaces(pbuf, 64usize.saturating_sub(line.len()));
            pbuf.push(b' ');
            push_int(pbuf, 7, ptr);
            push_seq(pbuf, b'P', *p_seq);
            pbuf.push(b'\n');
        });
        // the directory entry's two lines: the first parameter line, then the count of the lines
        let first = self.first;
        let dbuf = &mut self.dbuf;
        for v in [typ, first as i64, 0, 0, level, 0, 0, 0] {
            push_int(dbuf, 8, v);
        }
        push_pad(dbuf, 8, status.as_bytes());
        push_seq(dbuf, b'D', ptr as usize);
        dbuf.push(b'\n');
        for v in [typ, 0, color, count as i64, form] {
            push_int(dbuf, 8, v);
        }
        for _ in 0..3 {
            push_pad(dbuf, 8, b"");
        }
        push_int(dbuf, 8, 0);
        push_seq(dbuf, b'D', ptr as usize + 1);
        dbuf.push(b'\n');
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
        let mut t = Tk::new(314);
        for k in 0..3 {
            let v = u8::from_str_radix(&hex[2 * k..2 * k + 2], 16).unwrap_or(0);
            t.tr(f64::from(v) / 255.0 * 100.0);
        }
        t.tt(&holl(css));
        let c = self.add(314, t, 0, DEFINITION, 0, 0, &[]);
        self.colours.insert(css.to_string(), c);
        c
    }

    /// A degree-1 NURBS curve through `points` (closed when its ends meet), in the plane square to `normal`.
    fn polyline(&mut self, points: &[V3], normal: V3, status: &'static str, level: i64) -> i64 {
        let k = points.len() - 1;
        let ends = sub(points[0], points[k]);
        let mut t = Tk::new(126);
        t.ti(k as i64);
        for s in ["1", "1", if dot(ends, ends) < 1e-18 { "1" } else { "0" }, "1", "0"] {
            t.tt(s);
        }
        // the knots: 0, 0 to k, k
        t.tr(0.0);
        for i in 0..=k {
            t.tr(i as f64);
        }
        t.tr(k as f64);
        for _ in points {
            t.tt("1.0");
        }
        for p in points {
            for c in p {
                t.tr(*c);
            }
        }
        t.tt("0.0");
        t.tr(k as f64);
        for c in normal {
            t.tr(c);
        }
        self.add(126, t, 0, status, level, 0, &[])
    }

    /// The 406 name of an object, when it has one (as the TypeScript's named()): its pointers, for the entity that names it.
    fn named(&mut self, name: &str) -> Vec<i64> {
        if name.is_empty() {
            Vec::new()
        } else {
            let mut t = Tk::new(406);
            t.ti(1);
            t.tt(&holl(name));
            vec![self.add(406, t, 15, DEPENDENT, 0, 0, &[])]
        }
    }

    /// The flat NURBS patch over a face's box (its normal the face's front), with the face's corners in its parameters:
    /// (the surface's pointer, the corners' (u, v) in the box's units).
    fn patch(&mut self, b: &FaceBox, level: i64) -> (i64, Vec<(f64, f64)>) {
        let mut t = Tk::new(128);
        for s in ["1", "1", "1", "1", "0", "0", "1", "0", "0", "0.0", "0.0", "1.0", "1.0", "0.0", "0.0", "1.0", "1.0", "1.0", "1.0", "1.0", "1.0"] {
            t.tt(s);
        }
        for (u, v) in [(b.u0, b.v0), (b.u1, b.v0), (b.u0, b.v1), (b.u1, b.v1)] {
            for k in 0..3 {
                t.tr(b.o[k] + u * b.x[k] + v * b.y[k]);
            }
        }
        for s in ["0.0", "1.0", "0.0", "1.0"] {
            t.tt(s);
        }
        let surface = self.add(128, t, 0, DEPENDENT, level, 0, &[]);
        let params = b.uv.iter().map(|&(u, v)| ((u - b.u0) / (b.u1 - b.u0), (v - b.v0) / (b.v1 - b.v0))).collect();
        (surface, params)
    }
}

/// The exportIges body: the file's bytes behind its counts, as the answer.
pub fn export_iges(model: &ModelIn, trimmed: bool, base: &str, now_ms: f64) -> Result<Value, String> {
    let fields = utc_fields(now_ms)?;
    let title = if base.is_empty() { "drawing" } else { base };
    // The file's size is about ESTIMATE_BYTES_PER_TRIANGLE for each triangle (measured on the public IFC house, a Wavefront
    // head and a Rhino wheel: 1,800 to 2,200). The parameter lines are put in one buffer of that room, so it never grows by
    // copying: a copy made the old and the new buffer both resident (1.1 GB for a 617 MB file). Room not written costs
    // nothing; a refused reservation (try_reserve) leaves the buffer to grow as it needs.
    let triangles: usize = model.layers.iter().flat_map(|l| l.objects.iter()).flat_map(|o| o.pieces.iter()).map(|p| p.triangles.len() / 9).sum();
    let room = (triangles * ESTIMATE_BYTES_PER_TRIANGLE).min(MAX_ROOM);
    let mut w = Writer { dbuf: Vec::new(), pbuf: Vec::new(), n: 0, p: 0, first: 1, colours: FxMap::default() };
    let _ = w.pbuf.try_reserve_exact(room);
    let _ = w.dbuf.try_reserve_exact(room / DIRECTORY_SHARE);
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
                    let mut t = Tk::new(502);
                    t.ti(vertex_keys.len() as i64);
                    for &v in &vertex_keys {
                        for c in pts[v] {
                            t.tr(c);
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
                                let mut t = Tk::new(110);
                                for c in pts[a].into_iter().chain(pts[b]) {
                                    t.tr(c);
                                }
                                let line = w.add(110, t, 0, DEPENDENT, level, 0, &[]);
                                edges.push((key, a, line));
                                edge_at.insert(key, edges.len());
                            }
                        }
                    }
                    let mut t = Tk::new(504);
                    t.ti(edges.len() as i64);
                    for &((lo, hi), from, line) in &edges {
                        let to = if from == lo { hi } else { lo };
                        t.ti(line);
                        t.ti(vertices);
                        t.ti(vertex[&from] as i64);
                        t.ti(vertices);
                        t.ti(vertex[&to] as i64);
                    }
                    let list = w.add(504, t, 1, DEPENDENT, level, 0, &[]);
                    let mut face_ids: Vec<i64> = Vec::new();
                    for (i, f) in body.iter().enumerate() {
                        let mut t = Tk::new(508);
                        t.ti(f.v.len() as i64);
                        for (k, &a) in f.v.iter().enumerate() {
                            let b = f.v[(k + 1) % f.v.len()];
                            let key = if a < b { (a, b) } else { (b, a) };
                            let index = edge_at[&key];
                            let from = edges[index - 1].1;
                            t.tt("0");
                            t.ti(list);
                            t.ti(index as i64);
                            t.ti(if from == a { 1 } else { 0 });
                            t.tt("0");
                        }
                        let loop_id = w.add(508, t, 1, DEPENDENT, level, 0, &[]);
                        let (surface, _) = w.patch(boxes[i].as_ref().expect("every box"), level);
                        let color = if f.color == main { 0 } else { -w.colour_of(&ob.colours[f.color]) };
                        let mut t = Tk::new(510);
                        t.ti(surface);
                        t.ti(1);
                        t.ti(1);
                        t.ti(loop_id);
                        face_ids.push(w.add(510, t, 1, DEPENDENT, level, color, &[]));
                    }
                    let mut t = Tk::new(514);
                    t.ti(face_ids.len() as i64);
                    for &id in &face_ids {
                        t.ti(id);
                        t.ti(1);
                    }
                    let shell = w.add(514, t, 1, DEPENDENT, level, 0, &[]);
                    let color = -w.colour_of(&ob.colours[main]);
                    let named = w.named(&obj.name);
                    let mut t = Tk::new(186);
                    t.ti(shell);
                    t.ti(1);
                    t.ti(0);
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
                    let mut t = Tk::new(142);
                    t.ti(1);
                    t.ti(surface);
                    t.ti(in_params);
                    t.ti(in_model);
                    t.ti(2);
                    let bound = w.add(142, t, 0, DEPENDENT, level, 0, &[]);
                    let color = -w.colour_of(&ob.colours[f.color]);
                    let named = w.named(&obj.name);
                    let mut t = Tk::new(144);
                    t.ti(surface);
                    t.ti(1);
                    t.ti(0);
                    t.ti(bound);
                    w.add(144, t, 0, INDEPENDENT, level, color, &named);
                    surfaces += 1;
                    faces_count += 1;
                }
            }
        }
    }

    // the start, global, directory, parameter and terminator sections, as the TypeScript lays them out
    let stamp = format!("{:04}{:02}{:02}.{:02}{:02}{:02}", fields.0, fields.1, fields.2, fields.3, fields.4, fields.5);
    let start = ascii_units(&format!("Rodeo IGES export of {title}, millimetres, z up")).chars().take(72).collect::<String>();
    let extent = if extent == 0.0 || extent.is_nan() { 1.0 } else { extent };
    // the global parameters, each token ended by a newline, then wrapped as the TypeScript's wrap does
    let mut num = String::new();
    let mut extent_text: Vec<u8> = Vec::new();
    put_real(&mut extent_text, &mut num, extent);
    let mut body: Vec<u8> = Vec::new();
    let token = |body: &mut Vec<u8>, s: &[u8]| {
        body.extend_from_slice(s);
        body.push(b'\n');
    };
    for s in [b"1H,".as_slice(), b"1H;"] {
        token(&mut body, s);
    }
    for s in [holl(title), holl(&format!("{title}.igs")), holl("Rodeo"), holl("Rodeo IGES 5.3")] {
        token(&mut body, s.as_bytes());
    }
    for s in ["32", "38", "6", "308", "15"] {
        token(&mut body, s.as_bytes());
    }
    token(&mut body, holl(title).as_bytes());
    for s in ["1.0", "2", "2HMM", "1", "1.0"] {
        token(&mut body, s.as_bytes());
    }
    token(&mut body, holl(&stamp).as_bytes());
    token(&mut body, b"1.0E-4");
    token(&mut body, &extent_text);
    token(&mut body, b"");
    token(&mut body, b"");
    token(&mut body, b"11");
    token(&mut body, b"0");
    token(&mut body, holl(&stamp).as_bytes());
    let mut global: Vec<Vec<u8>> = Vec::new();
    wrap_tokens(&body, 72, |l| global.push(l.to_vec()));

    // the file's head (the answer's tag and length, the counts, then the start and global lines, then the directory)
    // comes in front of the parameter lines, the big part, which stay where they were written
    let mut head: Vec<u8> = Vec::with_capacity(w.dbuf.len() + 1024);
    head.resize(ANSWER_HEAD + COUNTS, 0);
    head.extend_from_slice(&pad72(start.as_bytes()));
    push_seq(&mut head, b'S', 1);
    head.push(b'\n');
    for (i, l) in global.iter().enumerate() {
        head.extend_from_slice(&pad72(l));
        push_seq(&mut head, b'G', i + 1);
        head.push(b'\n');
    }
    head.extend_from_slice(&w.dbuf);
    let mut out = std::mem::take(&mut w.pbuf);
    let at = head.len();
    let old = out.len();
    out.resize(old + at, 0);
    out.copy_within(0..old, at);
    out[..at].copy_from_slice(&head);
    drop(head);
    // the terminator: the counts of each section, the start line's one included
    let mut counts: Vec<u8> = Vec::new();
    push_seq(&mut counts, b'S', 1);
    push_seq(&mut counts, b'G', global.len());
    push_seq(&mut counts, b'D', 2 * w.n);
    push_seq(&mut counts, b'P', w.p);
    out.extend_from_slice(&pad72(&counts));
    push_seq(&mut out, b'T', 1);
    out.push(b'\n');

    // the answer: the tag and length, then the counts, then the file
    let n = out.len() - ANSWER_HEAD;
    out[0] = 8;
    out[1..ANSWER_HEAD].copy_from_slice(&(n as u32).to_le_bytes());
    out[ANSWER_HEAD..ANSWER_HEAD + 4].copy_from_slice(&(solids as u32).to_le_bytes());
    out[ANSWER_HEAD + 4..ANSWER_HEAD + 8].copy_from_slice(&(surfaces as u32).to_le_bytes());
    out[ANSWER_HEAD + 8..ANSWER_HEAD + 12].copy_from_slice(&(faces_count as u32).to_le_bytes());
    if cfg!(target_arch = "wasm32") {
        Ok(encoded(out))
    } else {
        out.drain(..ANSWER_HEAD);
        Ok(Value::Bytes(out))
    }
}

/// `line` padded with spaces to 72 characters (String.padEnd), as the bytes of a global or start line.
fn pad72(line: &[u8]) -> Vec<u8> {
    let mut v = line.to_vec();
    v.resize(v.len().max(72), b' ');
    v
}
