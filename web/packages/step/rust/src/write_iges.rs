//! ../src/igesWrite.ts's exportIges in Rust (op 51), step for step: the entities added in the TypeScript's order (a
//! colour (314) when a body first needs it, the patch (128) before the face (510) that holds it, the 406 name before
//! the entity it names), the directory and parameter sections written as the TypeScript lays them out, and the
//! Hollerith text made of each UTF-16 unit past printable ASCII as "?". The model is gathered in TypeScript (write.rs).

use crate::bodies::{closes, face_plane, object_bodies, sub, Face, V3};
use crate::write::{utc_fields, Lines, ModelIn};
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

/// Directory entry status numbers: visible, then independent or physically dependent, the use flag, top-down.
const INDEPENDENT: &str = "00000000";
const DEPENDENT: &str = "00010000";
/// a curve in a surface's parameter space
const PARAMETRIC: &str = "00010500";
/// a definition (a colour)
const DEFINITION: &str = "00000200";

/// An IGES real: always with a point, an exponent as E.
fn real(v: f64) -> String {
    let r = js::round(v * 1e6) / 1e6;
    let r = if r == 0.0 { 0.0 } else { r };
    let s = js::num_to_string(r);
    if let Some((m, e)) = s.split_once('e') {
        return format!("{}E{}", if m.contains('.') { m.to_string() } else { format!("{m}.0") }, e);
    }
    if s.contains('.') {
        s
    } else {
        format!("{s}.0")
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

fn real3(p: V3) -> [String; 3] {
    [real(p[0]), real(p[1]), real(p[2])]
}

struct Entity {
    typ: i64,
    form: i64,
    params: Vec<String>,
    status: &'static str,
    level: i64,
    color: i64,
}

/// `tokens` joined by commas and ended by a semicolon, in lines of at most `width` that don't split a token.
fn wrap(tokens: &[String], width: usize) -> Vec<String> {
    let mut lines = Vec::new();
    let mut cur = String::new();
    let n = tokens.len();
    for (i, t) in tokens.iter().enumerate() {
        let piece = format!("{}{}", t, if i == n - 1 { ";" } else { "," });
        if !cur.is_empty() && js::utf16_len(&cur) + js::utf16_len(&piece) > width {
            lines.push(std::mem::take(&mut cur));
        }
        cur.push_str(&piece);
    }
    if !cur.is_empty() {
        lines.push(cur);
    }
    lines
}

fn seq(letter: char, n: usize) -> String {
    format!("{letter}{n:>7}")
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
    ents: Vec<Entity>,
    colours: HashMap<String, i64>,
}

impl Writer {
    /// Adds an entity, returning its directory entry's pointer (2 n - 1); `props` are property entities it carries.
    fn add(&mut self, typ: i64, params: Vec<String>, form: i64, status: &'static str, level: i64, color: i64, props: &[i64]) -> i64 {
        let mut p = params;
        if !props.is_empty() {
            p.push("0".to_string());
            p.push(props.len().to_string());
            p.extend(props.iter().map(|x| x.to_string()));
        }
        self.ents.push(Entity { typ, form, params: p, status, level, color });
        2 * self.ents.len() as i64 - 1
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
        let mut params = Vec::new();
        for k in 0..3 {
            let v = u8::from_str_radix(&hex[2 * k..2 * k + 2], 16).unwrap_or(0);
            params.push(real(f64::from(v) / 255.0 * 100.0));
        }
        params.push(holl(css));
        let c = self.add(314, params, 0, DEFINITION, 0, 0, &[]);
        self.colours.insert(css.to_string(), c);
        c
    }

    /// A degree-1 NURBS curve through `points` (closed when its ends meet), in the plane square to `normal`.
    fn polyline(&mut self, points: &[V3], normal: V3, status: &'static str, level: i64) -> i64 {
        let k = points.len() - 1;
        let mut knots: Vec<f64> = vec![0.0];
        knots.extend((0..=k).map(|i| i as f64));
        knots.push(k as f64);
        let ends = sub(points[0], points[k]);
        let mut params: Vec<String> = vec![k.to_string(), "1".into(), "1".into(), if dot(ends, ends) < 1e-18 { "1".into() } else { "0".into() }, "1".into(), "0".into()];
        params.extend(knots.iter().map(|&x| real(x)));
        params.extend(points.iter().map(|_| "1.0".to_string()));
        for p in points {
            params.extend(real3(*p));
        }
        params.push("0.0".into());
        params.push(real(k as f64));
        params.extend(real3(normal));
        self.add(126, params, 0, status, level, 0, &[])
    }

    fn named(&mut self, name: &str) -> Vec<i64> {
        if name.is_empty() {
            Vec::new()
        } else {
            vec![self.add(406, vec!["1".into(), holl(name)], 15, DEPENDENT, 0, 0, &[])]
        }
    }

    /// The flat NURBS patch over a face's box (its normal the face's front), with the face's corners in its parameters:
    /// (the surface's pointer, the corners' (u, v) in the box's units).
    fn patch(&mut self, b: &FaceBox, level: i64) -> (i64, Vec<(f64, f64)>) {
        let at = |u: f64, v: f64| -> Vec<String> { (0..3).map(|k| real(b.o[k] + u * b.x[k] + v * b.y[k])).collect() };
        let mut params: Vec<String> = ["1", "1", "1", "1", "0", "0", "1", "0", "0", "0.0", "0.0", "1.0", "1.0", "0.0", "0.0", "1.0", "1.0", "1.0", "1.0", "1.0", "1.0"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        params.extend(at(b.u0, b.v0));
        params.extend(at(b.u1, b.v0));
        params.extend(at(b.u0, b.v1));
        params.extend(at(b.u1, b.v1));
        params.extend(["0.0", "1.0", "0.0", "1.0"].iter().map(|s| s.to_string()));
        let surface = self.add(128, params, 0, DEPENDENT, level, 0, &[]);
        let params = b.uv.iter().map(|&(u, v)| ((u - b.u0) / (b.u1 - b.u0), (v - b.v0) / (b.v1 - b.v0))).collect();
        (surface, params)
    }
}

/// The exportIges body: the file in pieces and its counts, as the TypeScript gives them.
pub fn export_iges(model: &ModelIn, trimmed: bool, base: &str, now_ms: f64) -> Result<Value, String> {
    let fields = utc_fields(now_ms)?;
    let title = if base.is_empty() { "drawing" } else { base };
    let mut w = Writer { ents: Vec::new(), colours: HashMap::new() };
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
                let colour_name = |i: usize| ob.colours[i].clone();
                let boxes: Vec<Option<FaceBox>> = body.iter().map(|f| box_of(f, pts)).collect();
                if !trimmed && closes(body) && boxes.iter().all(|b| b.is_some()) {
                    // a solid: its vertices and edges listed once, its faces bounded by loops of them
                    let mut vertex: HashMap<usize, usize> = HashMap::new();
                    let mut vertex_keys: Vec<usize> = Vec::new();
                    for f in body {
                        for &v in &f.v {
                            if !vertex.contains_key(&v) {
                                vertex_keys.push(v);
                                vertex.insert(v, vertex_keys.len());
                            }
                        }
                    }
                    let mut vparams = vec![vertex_keys.len().to_string()];
                    for &v in &vertex_keys {
                        vparams.extend(real3(pts[v]));
                    }
                    let vertices = w.add(502, vparams, 1, DEPENDENT, level, 0, &[]);
                    // edges: (key as (min, max), from, line pointer), in the order first met
                    let mut edges: Vec<((usize, usize), usize, i64)> = Vec::new();
                    let mut edge_at: HashMap<(usize, usize), usize> = HashMap::new();
                    for f in body {
                        for (k, &a) in f.v.iter().enumerate() {
                            let b = f.v[(k + 1) % f.v.len()];
                            let key = if a < b { (a, b) } else { (b, a) };
                            if !edge_at.contains_key(&key) {
                                let mut params = real3(pts[a]).to_vec();
                                params.extend(real3(pts[b]));
                                let line = w.add(110, params, 0, DEPENDENT, level, 0, &[]);
                                edges.push((key, a, line));
                                edge_at.insert(key, edges.len());
                            }
                        }
                    }
                    let mut lparams = vec![edges.len().to_string()];
                    for &((lo, hi), from, line) in &edges {
                        let to = if from == lo { hi } else { lo };
                        lparams.push(line.to_string());
                        lparams.push(vertices.to_string());
                        lparams.push(vertex[&from].to_string());
                        lparams.push(vertices.to_string());
                        lparams.push(vertex[&to].to_string());
                    }
                    let list = w.add(504, lparams, 1, DEPENDENT, level, 0, &[]);
                    let mut face_ids: Vec<i64> = Vec::new();
                    for (i, f) in body.iter().enumerate() {
                        let mut loop_params = vec![f.v.len().to_string()];
                        for (k, &a) in f.v.iter().enumerate() {
                            let b = f.v[(k + 1) % f.v.len()];
                            let key = if a < b { (a, b) } else { (b, a) };
                            let e = edge_at[&key];
                            let (_, from, _) = edges[e - 1];
                            loop_params.push("0".into());
                            loop_params.push(list.to_string());
                            loop_params.push(e.to_string());
                            loop_params.push(if from == a { "1".into() } else { "0".into() });
                            loop_params.push("0".into());
                        }
                        let loop_id = w.add(508, loop_params, 1, DEPENDENT, level, 0, &[]);
                        let (surface, _) = w.patch(boxes[i].as_ref().expect("every box"), level);
                        let color = if f.color == main { 0 } else { -w.colour_of(&colour_name(f.color)) };
                        let id = w.add(510, vec![surface.to_string(), "1".into(), "1".into(), loop_id.to_string()], 1, DEPENDENT, level, color, &[]);
                        face_ids.push(id);
                    }
                    let mut shell_params = vec![face_ids.len().to_string()];
                    for &id in &face_ids {
                        shell_params.push(id.to_string());
                        shell_params.push("1".into());
                    }
                    let shell = w.add(514, shell_params, 1, DEPENDENT, level, 0, &[]);
                    let color = -w.colour_of(&colour_name(main));
                    let named = w.named(&obj.name);
                    w.add(186, vec![shell.to_string(), "1".into(), "0".into()], 0, INDEPENDENT, level, color, &named);
                    solids += 1;
                    faces_count += face_ids.len();
                    continue;
                }
                // surfaces: each face a trimmed surface bounded by its outline (a face too thin for a plane left out)
                for (i, f) in body.iter().enumerate() {
                    let Some(b) = &boxes[i] else { continue };
                    let (surface, params) = w.patch(b, level);
                    let ring: Vec<usize> = f.v.iter().copied().chain(std::iter::once(f.v[0])).collect();
                    let in_params: Vec<V3> = (0..ring.len()).map(|k| {
                        let p = params[k % f.v.len()];
                        [p.0, p.1, 0.0]
                    }).collect();
                    let in_params = w.polyline(&in_params, [0.0, 0.0, 1.0], PARAMETRIC, level);
                    let in_model: Vec<V3> = ring.iter().map(|&v| pts[v]).collect();
                    let in_model = w.polyline(&in_model, b.n, DEPENDENT, level);
                    let bound = w.add(142, vec!["1".into(), surface.to_string(), in_params.to_string(), in_model.to_string(), "2".into()], 0, DEPENDENT, level, 0, &[]);
                    let color = -w.colour_of(&colour_name(f.color));
                    let named = w.named(&obj.name);
                    w.add(144, vec![surface.to_string(), "1".into(), "0".into(), bound.to_string()], 0, INDEPENDENT, level, color, &named);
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
        real(extent),
        "".into(),
        "".into(),
        "11".into(),
        "0".into(),
        holl(&stamp),
    ];
    let global = wrap(&tokens, 72);
    // each entity's parameter lines, which its directory entry counts
    let param_lines: Vec<Vec<String>> = w
        .ents
        .iter()
        .map(|e| {
            let mut t = vec![e.typ.to_string()];
            t.extend(e.params.iter().cloned());
            wrap(&t, 64)
        })
        .collect();
    let mut lines = Lines::new();
    for (i, l) in start.iter().enumerate() {
        lines.line(&format!("{:<72}{}", l, seq('S', i + 1)));
    }
    for (i, l) in global.iter().enumerate() {
        lines.line(&format!("{:<72}{}", l, seq('G', i + 1)));
    }
    let field = |s: &str| format!("{s:>8}");
    let mut first = 1usize;
    for (i, e) in w.ents.iter().enumerate() {
        let d1 = [e.typ.to_string(), first.to_string(), "0".into(), "0".into(), e.level.to_string(), "0".into(), "0".into(), "0".into(), e.status.to_string()];
        lines.line(&format!("{}{}", d1.iter().map(|s| field(s)).collect::<String>(), seq('D', 2 * i + 1)));
        let d2 = [e.typ.to_string(), "0".into(), e.color.to_string(), param_lines[i].len().to_string(), e.form.to_string(), "".into(), "".into(), "".into(), "0".into()];
        lines.line(&format!("{}{}", d2.iter().map(|s| field(s)).collect::<String>(), seq('D', 2 * i + 2)));
        first += param_lines[i].len();
    }
    let mut p = 0usize;
    for (i, pl) in param_lines.iter().enumerate() {
        for line in pl {
            p += 1;
            lines.line(&format!("{:<64} {:>7}{}", line, 2 * i + 1, seq('P', p)));
        }
    }
    let counts = format!("{}{}{}{}", seq('S', start.len()), seq('G', global.len()), seq('D', 2 * w.ents.len()), seq('P', p));
    lines.line(&format!("{:<72}{}", counts, seq('T', 1)));
    let parts = lines.done();
    Ok(Value::from(
        Obj::new()
            .set("parts", Value::Arr(parts.into_iter().map(Value::Str).collect()))
            .set("solids", solids as f64)
            .set("surfaces", surfaces as f64)
            .set("faces", faces_count as f64),
    ))
}
