//! binary.ts in Rust (slice F3c of the GDL port): a library part's 3D model kept as binary data in its own file (the .gsm's 3DBN
//! section), read as the B-rep GDL's VERT, EDGE and PGON statements would make, body by body (see binary.ts's header for the
//! layouts). The section reader (binaryLayoutProblem, readBinary3d) is pure and gives the TypeScript's bodies to the bit (probes
//! 326 and 327). BINARY itself draws the part's model, which the host's runs carry; a run without it hands over to the
//! TypeScript (Rt::hand); `draw` is the command's drawing for when the run is given the section.

use super::ast::Expr;
use super::primitives::{brep_faces, Edge};
use super::prisms::emit_body;
use super::runtime::{Rt, Vec3};
use rodeo_format::{js, Value};

/// One body of a binary model: its corners, its edges (0-based corners) and its polygons (signed 1-based edges, 0 opening a hole).
pub struct BinaryBody {
    pub verts: Vec<Vec3>,
    pub edges: Vec<Edge>,
    pub pgons: Vec<Vec<f64>>,
}

/// A part's binary model: its bodies in the order the section lists them (a line body has no polygons).
pub struct Binary3d {
    pub bodies: Vec<BinaryBody>,
}

#[derive(Clone, Copy)]
struct Layout {
    header: usize,
    body_record: usize,
    /// where the five ranges sit in a body record
    ranges: usize,
    pgon: usize,
    /// the polygon's first and last polygon edge, as word indices in its record
    pgon_first: usize,
    edge: usize,
    /// the edge's first corner, as a word index in its record (the second corner and the polygons follow)
    edge_a: usize,
}

fn layout_of(layout: u32) -> Option<Layout> {
    match layout {
        4020 => Some(Layout { header: 0x54, body_record: 136, ranges: 0x30, pgon: 32, pgon_first: 4, edge: 24, edge_a: 2 }),
        4012 => Some(Layout { header: 0x4c, body_record: 76, ranges: 0x24, pgon: 28, pgon_first: 3, edge: 20, edge_a: 1 }),
        _ => None,
    }
}

fn u32_at(s: &[u8], o: usize) -> u32 {
    u32::from_le_bytes([s[o], s[o + 1], s[o + 2], s[o + 3]])
}

fn i32_at(s: &[u8], o: usize) -> i32 {
    u32_at(s, o) as i32
}

fn f64_at(s: &[u8], o: usize) -> f64 {
    let mut b = [0u8; 8];
    b.copy_from_slice(&s[o..o + 8]);
    f64::from_le_bytes(b)
}

/// Why a section was not read, for the run's warning; None when it was.
pub fn binary_layout_problem(section: &[u8]) -> Option<String> {
    if section.len() < 0x30 {
        return Some("too short".to_string());
    }
    if &section[0..4] != b"NBD3" {
        return Some("not a 3D binary section".to_string());
    }
    let layout = u32_at(section, 0x10);
    if layout_of(layout).is_some() {
        None
    } else {
        Some(format!("layout {layout}"))
    }
}

/// Reads a part's 3DBN section; None when it isn't one of the layouts known or doesn't hold together.
pub fn read_binary3d(section: &[u8]) -> Option<Binary3d> {
    if binary_layout_problem(section).is_some() {
        return None;
    }
    let l = layout_of(u32_at(section, 0x10))?;
    let n_bodies = u32_at(section, 0x18) as f64;
    let n_pgon = u32_at(section, 0x1c) as f64;
    let n_pedge = u32_at(section, 0x20) as f64;
    let n_edge = u32_at(section, 0x24) as f64;
    let n_vert = u32_at(section, 0x28) as f64;
    let n_norm = u32_at(section, 0x2c) as f64;
    let pgon_at = l.header as f64 + n_bodies * l.body_record as f64;
    let pedge_at = pgon_at + n_pgon * l.pgon as f64;
    let edge_at = pedge_at + n_pedge * 4.0;
    let vert_at = edge_at + n_edge * l.edge as f64;
    let end = vert_at + n_vert * 24.0 + n_norm * 24.0;
    if n_bodies > 100_000.0 || end > section.len() as f64 {
        return None;
    }
    let (pgon_at, pedge_at, edge_at, vert_at) = (pgon_at as usize, pedge_at as usize, edge_at as usize, vert_at as usize);
    let mut bodies: Vec<BinaryBody> = Vec::new();
    for b in 0..n_bodies as usize {
        let r = l.header + b * l.body_record + l.ranges;
        let range = |k: usize| -> (f64, f64) { (i32_at(section, r + 8 * k) as f64, i32_at(section, r + 8 * k + 4) as f64) };
        let ((p0, p1), (e0, e1), (g0, g1), (v0, v1)) = (range(0), range(1), range(2), range(3));
        // a line body (no polygons) is not drawn
        if !(p0 >= 1.0 && p1 >= p0 && p1 <= n_pgon) {
            bodies.push(BinaryBody { verts: Vec::new(), edges: Vec::new(), pgons: Vec::new() });
            continue;
        }
        if !(e0 >= 1.0 && e1 >= e0 - 1.0 && e1 <= n_pedge && g0 >= 1.0 && g1 >= g0 - 1.0 && g1 <= n_edge && v0 >= 1.0 && v1 >= v0 - 1.0 && v1 <= n_vert) {
            return None;
        }
        let mut verts: Vec<Vec3> = Vec::new();
        let mut k = v0 - 1.0;
        while k < v1 {
            let o = vert_at + 24 * k as usize;
            verts.push([f64_at(section, o), f64_at(section, o + 8), f64_at(section, o + 16)]);
            k += 1.0;
        }
        let mut edges: Vec<Edge> = Vec::new();
        let mut k = g0 - 1.0;
        while k < g1 {
            let o = edge_at + l.edge * k as usize + 4 * l.edge_a;
            let a = i32_at(section, o) as f64;
            let c = i32_at(section, o + 4) as f64;
            if a < 0.0 || c < 0.0 || a >= verts.len() as f64 || c >= verts.len() as f64 {
                return None;
            }
            edges.push(Edge { a, b: c });
            k += 1.0;
        }
        let n_body_pedges = e1 - e0 + 1.0;
        let mut pgons: Vec<Vec<f64>> = Vec::new();
        let mut k = p0 - 1.0;
        while k < p1 {
            let o = pgon_at + l.pgon * k as usize + 4 * l.pgon_first;
            let first = i32_at(section, o) as f64;
            let last = i32_at(section, o + 4) as f64;
            if first < 0.0 || last < first || last >= n_body_pedges {
                return None;
            }
            let mut signed: Vec<f64> = Vec::new();
            let mut j = first;
            while j <= last {
                let s = i32_at(section, pedge_at + 4 * (e0 - 1.0 + j) as usize) as f64;
                if s.abs() > edges.len() as f64 {
                    return None;
                }
                signed.push(s);
                j += 1.0;
            }
            pgons.push(signed);
            k += 1.0;
        }
        bodies.push(BinaryBody { verts, edges, pgons });
    }
    Some(Binary3d { bodies })
}

/// The binary model as the TypeScript's readBinary3d gives it: { bodies: [{ verts, edges: [{a, b}], pgons }] }.
fn binary_value(m: &Binary3d) -> Value {
    let bodies = m
        .bodies
        .iter()
        .map(|b| {
            Value::Obj(vec![
                ("verts".into(), Value::Arr(b.verts.iter().map(|p| Value::Nums(p.to_vec())).collect())),
                ("edges".into(), Value::Arr(b.edges.iter().map(|e| Value::Obj(vec![("a".into(), Value::Num(e.a)), ("b".into(), Value::Num(e.b))])).collect())),
                ("pgons".into(), Value::Arr(b.pgons.iter().map(|p| Value::Nums(p.clone())).collect())),
            ])
        })
        .collect();
    Value::Obj(vec![("bodies".into(), Value::Arr(bodies))])
}

/// The section's bytes from the probe's input.
fn section_of(input: &Value) -> &[u8] {
    input.as_bytes().unwrap_or(&[])
}

/// Probes: 326 binaryLayoutProblem(bytes) → the problem's text, or null; 327 readBinary3d(bytes) → the model or null.
pub fn probe(op: u32, input: &Value) -> Result<Value, String> {
    let s = section_of(input);
    Ok(match op {
        326 => match binary_layout_problem(s) {
            Some(p) => Value::Str(p),
            None => Value::Null,
        },
        327 => match read_binary3d(s) {
            Some(m) => binary_value(&m),
            None => Value::Null,
        },
        _ => return Err(format!("no binary operation {op}")),
    })
}

/// BINARY's drawing of a part's model (binary.ts's BINARY command, given the model): mode 1 section, and the body numbered (from
/// 1) or all of them. Mode 0 draws in the current material as the TypeScript does.
pub fn draw(rt: &mut dyn Rt, model: &Binary3d, args: &[Expr]) {
    let v = rt.numbers(args, 0);
    let section = if v.len() > 1 { v[1] } else { 1.0 };
    if section != 1.0 {
        super::prisms::warn(rt, &format!("BINARY: section {}", js::num_to_string(section)));
        return;
    }
    let which = js::round(if v.len() > 2 { v[2] } else { 0.0 });
    let count = model.bodies.len() as f64;
    let bodies: Vec<&BinaryBody> = if which > 0.0 {
        let lo = (which - 1.0) as usize;
        model.bodies.iter().skip(lo).take(1).collect()
    } else {
        model.bodies.iter().collect()
    };
    if which > count {
        super::prisms::warn(rt, &format!("BINARY: body {} of {}", js::num_to_string(which), js::num_to_string(count)));
    }
    let material = rt.rt().state.material;
    for b in bodies {
        if b.pgons.is_empty() {
            continue;
        }
        let made = brep_faces(&b.verts, &b.edges, &b.pgons, material);
        if made.broken > 0 {
            super::prisms::warn(rt, &format!("BINARY: {} polygons refer to missing edges or corners", made.broken));
        }
        if !made.faces.is_empty() {
            emit_body(rt, &made.faces, made.closed);
        }
    }
}

/// BINARY: draws the running part's or macro's binary model. A run whose caller doesn't say whether the part has one (the
/// probes' runs of a script alone) is the TypeScript's.
fn binary_cmd(rt: &mut dyn Rt, args: &[Expr]) {
    match rt.binary() {
        None => rt.hand("BINARY: the part's binary model is drawn by the TypeScript"),
        Some(None) => super::prisms::warn(rt, "BINARY: no binary 3D data in the part"),
        Some(Some(model)) => draw(rt, &model, args),
    }
}

/// The binary command by name (binary.ts's registerCommands).
pub fn command_of(name: &str) -> Option<super::runtime::Command> {
    if name == "BINARY" {
        Some(binary_cmd as super::runtime::Command)
    } else {
        None
    }
}
