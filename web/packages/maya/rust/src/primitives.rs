//! mayaPrimitives.ts: Maya's polygon primitives, made from their attributes where a file keeps the history and not the
//! vertices. The arithmetic is the TypeScript's, in its order; counts are f64 loops so a NaN count makes none, as in
//! JavaScript.

use rodeo_format::js;
use std::collections::HashMap;

/// The polygons of one primitive: its vertices as x, y, z triples, and each polygon as its vertex indexes.
pub struct PrimitiveMesh {
    pub vertices: Vec<f64>,
    pub polygons: Vec<Vec<f64>>,
}

/// Reads one attribute of the primitive, by its Maya name, with its default.
pub type AttrReader<'a> = &'a dyn Fn(&str, f64) -> f64;

/// A count of loop steps: a whole number from zero to `x`, none when `x` is NaN (JavaScript's `i < x` is false then).
fn steps(x: f64) -> usize {
    if x.is_nan() || x <= 0.0 {
        0
    } else {
        x as usize
    }
}

/// The key a vertex is shared by: its position rounded to a billionth, as the TypeScript's string key gives it
/// (-0 and 0 are one key, and every NaN is).
fn key_bits(x: f64) -> u64 {
    let r = js::round(x * 1e9);
    if r == 0.0 {
        0
    } else if r.is_nan() {
        f64::NAN.to_bits()
    } else {
        r.to_bits()
    }
}

/// A growing mesh whose vertices are shared when they have the same position (so a cube's corners are one each).
#[derive(Default)]
struct Builder {
    vertices: Vec<f64>,
    polygons: Vec<Vec<f64>>,
    index: HashMap<(u64, u64, u64), usize>,
}

impl Builder {
    fn vertex(&mut self, [x, y, z]: [f64; 3]) -> f64 {
        let key = (key_bits(x), key_bits(y), key_bits(z));
        if let Some(&i) = self.index.get(&key) {
            return i as f64;
        }
        let i = self.vertices.len() / 3;
        self.vertices.extend_from_slice(&[x, y, z]);
        self.index.insert(key, i);
        i as f64
    }

    /// A vertex with its own index (no sharing: the rings of a sphere are made with them).
    fn unshared(&mut self, x: f64, y: f64, z: f64) -> f64 {
        let i = self.vertices.len() / 3;
        self.vertices.extend_from_slice(&[x, y, z]);
        i as f64
    }

    fn polygon(&mut self, indexes: &[f64]) {
        if indexes.len() >= 3 {
            self.polygons.push(indexes.to_vec());
        }
    }

    fn done(self) -> PrimitiveMesh {
        PrimitiveMesh { vertices: self.vertices, polygons: self.polygons }
    }
}

/// The primitive a polyX node makes, or None when this reader does not make it. Errors are the TypeScript's
/// TypeErrors, where a count the file gives as NaN leaves it with nothing to index.
pub fn make_primitive(type_: &str, attr: AttrReader) -> Result<Option<PrimitiveMesh>, String> {
    let div = |a: f64| js::max(1.0, js::round(a));
    Ok(Some(match type_ {
        "polyCube" => cube(attr("w", 1.0), attr("h", 1.0), attr("d", 1.0), div(attr("sw", 1.0)), div(attr("sh", 1.0)), div(attr("sd", 1.0))),
        "polyPlane" => plane(attr("w", 1.0), attr("h", 1.0), div(attr("sw", 1.0)), div(attr("sh", 1.0))),
        "polySphere" => sphere(attr("r", 1.0), js::max(3.0, js::round(attr("sa", 20.0))), js::max(2.0, js::round(attr("sh", 20.0)))),
        "polyCylinder" => cylinder(attr("r", 1.0), attr("h", 2.0), js::max(3.0, js::round(attr("sa", 20.0))), div(attr("sh", 1.0)), false)?,
        "polyCone" => cylinder(attr("r", 1.0), attr("h", 2.0), js::max(3.0, js::round(attr("sa", 20.0))), div(attr("sh", 1.0)), true)?,
        "polyTorus" => torus(attr("r", 1.0), attr("sr", 0.5), js::max(3.0, js::round(attr("sa", 8.0))), js::max(3.0, js::round(attr("sh", 12.0)))),
        _ => return Ok(None),
    }))
}

/// The quads of one grid face: nu by nv, each corner from `at(u, v)`, the vertices made in the order a, c, e, g.
fn grid(b: &mut Builder, nu: f64, nv: f64, at: impl Fn(f64, f64) -> [f64; 3]) {
    let mut v = 0.0;
    while v < nv {
        let mut u = 0.0;
        while u < nu {
            let a = b.vertex(at(u, v));
            let c = b.vertex(at(u + 1.0, v));
            let e = b.vertex(at(u + 1.0, v + 1.0));
            let g = b.vertex(at(u, v + 1.0));
            b.polygon(&[a, c, e, g]);
            u += 1.0;
        }
        v += 1.0;
    }
}

/// A box centred on the origin, each face a grid of sw by sh (or sh by sd, sw by sd) quads.
fn cube(w: f64, h: f64, d: f64, sw: f64, sh: f64, sd: f64) -> PrimitiveMesh {
    let mut b = Builder::default();
    let hw = w / 2.0;
    let hh = h / 2.0;
    let hd = d / 2.0;
    grid(&mut b, sw, sh, |u, v| [-hw + (w * u) / sw, -hh + (h * v) / sh, hd]); // front
    grid(&mut b, sw, sh, |u, v| [hw - (w * u) / sw, -hh + (h * v) / sh, -hd]); // back
    grid(&mut b, sd, sh, |u, v| [hw, -hh + (h * v) / sh, hd - (d * u) / sd]); // right
    grid(&mut b, sd, sh, |u, v| [-hw, -hh + (h * v) / sh, -hd + (d * u) / sd]); // left
    grid(&mut b, sw, sd, |u, v| [-hw + (w * u) / sw, hh, -hd + (d * v) / sd]); // top
    grid(&mut b, sw, sd, |u, v| [-hw + (w * u) / sw, -hh, hd - (d * v) / sd]); // bottom
    b.done()
}

/// A flat grid on the XZ plane (Maya's polyPlane lies flat), w across and h deep, centred on the origin.
fn plane(w: f64, h: f64, sw: f64, sh: f64) -> PrimitiveMesh {
    let mut b = Builder::default();
    grid(&mut b, sw, sh, |u, v| [-w / 2.0 + (w * u) / sw, 0.0, -h / 2.0 + (h * v) / sh]);
    b.done()
}

/// A UV sphere on the Y axis: a triangle fan at each pole and sh - 2 rings of quads between.
fn sphere(r: f64, sa: f64, sh: f64) -> PrimitiveMesh {
    let mut b = Builder::default();
    let top = b.unshared(0.0, r, 0.0);
    let (sa_n, sh_n) = (steps(sa), steps(sh));
    let mut rings: Vec<Vec<f64>> = Vec::new();
    for j in 1..sh_n {
        let theta = (std::f64::consts::PI * j as f64) / sh;
        let mut ring = Vec::new();
        for i in 0..sa_n {
            let phi = (2.0 * std::f64::consts::PI * i as f64) / sa;
            ring.push(b.unshared(r * js::sin(theta) * js::cos(phi), r * js::cos(theta), r * js::sin(theta) * js::sin(phi)));
        }
        rings.push(ring);
    }
    let bottom = b.unshared(0.0, -r, 0.0);
    if rings.is_empty() {
        return b.done();
    }
    for i in 0..sa_n {
        b.polygon(&[top, rings[0][(i + 1) % sa_n], rings[0][i]]);
    }
    for j in 0..rings.len() - 1 {
        for i in 0..sa_n {
            let i2 = (i + 1) % sa_n;
            b.polygon(&[rings[j][i], rings[j][i2], rings[j + 1][i2], rings[j + 1][i]]);
        }
    }
    let last = rings[rings.len() - 1].clone();
    for i in 0..sa_n {
        b.polygon(&[bottom, last[i], last[(i + 1) % sa_n]]);
    }
    b.done()
}

/// A cylinder (or, with `cone`, a cone with its apex on top) on the Y axis, centred on the origin, with sa sides and
/// sh rows of quads up its height. Its caps are single n-gons (sc is not divided).
fn cylinder(r: f64, h: f64, sa: f64, sh: f64, cone: bool) -> Result<PrimitiveMesh, String> {
    let mut b = Builder::default();
    let sa_n = steps(sa);
    let mut rows: Vec<Vec<f64>> = Vec::new();
    let mut row = 0.0;
    while row <= sh {
        if cone && row == sh {
            break;
        }
        let y = -h / 2.0 + (h * row) / sh;
        let radius = if cone { r * (1.0 - row / sh) } else { r };
        let mut ring = Vec::new();
        for i in 0..sa_n {
            let phi = (2.0 * std::f64::consts::PI * i as f64) / sa;
            ring.push(b.unshared(radius * js::cos(phi), y, radius * js::sin(phi)));
        }
        rows.push(ring);
        row += 1.0;
    }
    for k in 0..rows.len().saturating_sub(1) {
        for i in 0..sa_n {
            let i2 = (i + 1) % sa_n;
            b.polygon(&[rows[k][i], rows[k][i2], rows[k + 1][i2], rows[k + 1][i]]);
        }
    }
    if cone {
        let apex = b.unshared(0.0, h / 2.0, 0.0);
        if rows.is_empty() && sa_n > 0 {
            // rows[-1] is undefined, and its first corner is read
            return Err("Cannot read properties of undefined (reading '0')".into());
        }
        let last = rows.last().cloned().unwrap_or_default();
        for i in 0..sa_n {
            b.polygon(&[apex, last[i], last[(i + 1) % sa_n]]);
        }
    }
    let Some(first) = rows.first() else {
        return Err("undefined is not iterable (cannot read property Symbol(Symbol.iterator))".into());
    };
    b.polygon(&first.clone());
    if !cone {
        let mut last = rows[rows.len() - 1].clone();
        last.reverse();
        b.polygon(&last);
    }
    Ok(b.done())
}

/// A torus about the Y axis: r is the distance from the axis to the tube's centre, sr the tube's radius.
fn torus(r: f64, sr: f64, sa: f64, sh: f64) -> PrimitiveMesh {
    let mut b = Builder::default();
    let (sa_n, sh_n) = (steps(sa), steps(sh));
    let mut grid_v: Vec<Vec<f64>> = Vec::new();
    for i in 0..sa_n {
        let theta = (2.0 * std::f64::consts::PI * i as f64) / sa;
        let mut row = Vec::new();
        for j in 0..sh_n {
            let phi = (2.0 * std::f64::consts::PI * j as f64) / sh;
            let rho = r + sr * js::cos(phi);
            row.push(b.unshared(rho * js::cos(theta), sr * js::sin(phi), rho * js::sin(theta)));
        }
        grid_v.push(row);
    }
    for i in 0..sa_n {
        let i2 = (i + 1) % sa_n;
        for j in 0..sh_n {
            let j2 = (j + 1) % sh_n;
            b.polygon(&[grid_v[i][j], grid_v[i2][j], grid_v[i2][j2], grid_v[i][j2]]);
        }
    }
    b.done()
}
