//! ../src/read.ts in Rust, step for step: decodeCollada, parseCollada (its visual scene, transforms, geometries and
//! their primitives, materials, effects, textures, cameras, lights and the tree of symbols), parseKmz and parseZae.
//! Each function gives the TypeScript's value to the bit, with the same keys in the same order.

use crate::jsx;
use rodeo_codecs::picture::picture_of;
use rodeo_codecs::unzip::unzip;
use rodeo_codecs::xml::{attr, child, children_named, find_all, parse_xml, XmlNode};
use rodeo_format::{js, tree, Obj, Value};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

type M16 = [f64; 16];
type Picture<'p> = &'p dyn Fn(&str) -> Result<Option<Vec<u8>>, String>;

const IDENTITY: M16 = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];
/// X up turned to y up: x, y, z become z, x, y
const X_UP_TO_Y_UP: M16 = [0.0, 0.0, 1.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0];
/// Y up turned to z up: x, y, z become x, -z, y
const Y_UP_TO_Z_UP: M16 = [1.0, 0.0, 0.0, 0.0, 0.0, 0.0, -1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0];
const SHADING: [&str; 4] = ["phong", "lambert", "blinn", "constant"];
const MAX_DEPTH: usize = 64;
const MAX_HOLED: usize = 1500;
const COLOUR_STEPS: usize = 4;
const MAX_COLOUR_PARTS: usize = 16;
const SKEW_RIGHT_ANGLE: f64 = 1e-6;
const XYZ: [&[&str]; 3] = [&["X"], &["Y"], &["Z"]];
const UV_AXES: [&[&str]; 2] = [&["S", "U"], &["T", "V"]];
const RGB_AXES: [&[&str]; 3] = [&["R"], &["G"], &["B"]];
const RGBA_AXES: [&[&str]; 4] = [&["R"], &["G"], &["B"], &["A"]];

/// Number.isInteger
fn is_int(x: f64) -> bool {
    x.is_finite() && x.trunc() == x
}

/// The comparator value of a sort as JavaScript's sort reads it: NaN counts as equal.
fn cmp_js(d: f64) -> Ordering {
    if d.is_nan() {
        Ordering::Equal
    } else if d < 0.0 {
        Ordering::Less
    } else if d > 0.0 {
        Ordering::Greater
    } else {
        Ordering::Equal
    }
}

/// `Number(x) || d`: a missing, NaN or zero value takes d.
fn or_else(x: f64, d: f64) -> f64 {
    if x.is_nan() || x == 0.0 {
        d
    } else {
        x
    }
}

/// `Number(s)` of an attribute or text that may be missing (undefined is NaN).
fn num_attr(v: Option<&str>) -> f64 {
    v.map_or(f64::NAN, js::to_number)
}

fn clamp01(v: f64) -> f64 {
    if v.is_finite() {
        js::min(1.0, js::max(0.0, v))
    } else {
        0.0
    }
}

/// `Number(text.trim().replace(/(\d),(\d)/g, "$1.$2"))`: a decimal comma between digits reads as a point.
fn number_of(s: &str) -> f64 {
    let t = js::trim(s);
    if !t.contains(',') {
        return js::to_number(t);
    }
    let b = t.as_bytes();
    let mut out = String::with_capacity(t.len());
    let mut i = 0;
    while i < b.len() {
        if i + 2 < b.len() && b[i].is_ascii_digit() && b[i + 1] == b',' && b[i + 2].is_ascii_digit() {
            out.push(b[i] as char);
            out.push('.');
            out.push(b[i + 2] as char);
            i += 3;
        } else {
            let ch = t[i..].chars().next().unwrap_or('\u{fffd}');
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    js::to_number(&out)
}

/// The numbers in a text split on white space (see number_of).
fn numbers(t: &str) -> Vec<f64> {
    let t = js::trim(t);
    if t.is_empty() {
        return Vec::new();
    }
    js::split_ws_iter(t).map(number_of).collect()
}

/// The count of corners in a list of `len` numbers taken `stride` at a time (Math.floor(len / stride)).
fn count_stride(len: usize, stride: f64) -> usize {
    let x = (len as f64 / stride).floor();
    if x.is_finite() && x > 0.0 {
        x as usize
    } else {
        0
    }
}

fn ref_of(url: Option<&str>) -> Option<&str> {
    url.and_then(|u| u.strip_prefix('#'))
}

fn ch<'a>(n: Option<&'a XmlNode>, name: &str) -> Option<&'a XmlNode> {
    n.and_then(|x| child(x, name))
}

fn chn<'a>(n: Option<&'a XmlNode>, name: &str) -> Vec<&'a XmlNode> {
    n.map_or_else(Vec::new, |x| children_named(x, name))
}

fn text_of<'a>(n: Option<&'a XmlNode>) -> &'a str {
    n.map_or("", |x| x.text.as_str())
}

fn nonempty(v: Option<&str>) -> Option<&str> {
    v.filter(|s| !s.is_empty())
}

/// nameOf: the Rodeo writer's kept title, else the name, else the id (each only when not empty).
fn name_of(n: &XmlNode) -> Option<String> {
    let kept = child(n, "extra").and_then(|e| children_named(e, "technique").into_iter().find(|t| attr(t, "profile") == Some("Rodeo")));
    if let Some(title) = ch(kept, "title") {
        if !title.text.is_empty() {
            return Some(title.text.clone());
        }
    }
    nonempty(attr(n, "name")).or(nonempty(attr(n, "id"))).map(String::from)
}

fn ptr(n: &XmlNode) -> usize {
    n as *const XmlNode as usize
}

fn by_id<'a>(list: Vec<&'a XmlNode>) -> HashMap<&'a str, &'a XmlNode> {
    let mut m: HashMap<&'a str, &'a XmlNode> = HashMap::new();
    for n in list {
        if let Some(id) = nonempty(attr(n, "id")) {
            m.entry(id).or_insert(n);
        }
    }
    m
}

fn range_vec(from: usize, n: usize) -> Vec<usize> {
    (from..from + n).collect()
}

fn mul(a: &M16, b: &M16) -> M16 {
    let mut out = [0.0f64; 16];
    for r in 0..4 {
        for c in 0..4 {
            let mut s = 0.0f64;
            for k in 0..4 {
                s += a[4 * r + k] * b[4 * k + c];
            }
            out[4 * r + c] = s;
        }
    }
    out
}

fn det3(m: &M16) -> f64 {
    m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8])
}

fn rotation(x: f64, y: f64, z: f64, degrees: f64) -> M16 {
    let len = js::hypot3(x, y, z);
    if !(len > 0.0) {
        return IDENTITY;
    }
    let ax = x / len;
    let ay = y / len;
    let az = z / len;
    let a = (degrees * std::f64::consts::PI) / 180.0;
    let c = js::cos(a);
    let s = js::sin(a);
    let t = 1.0 - c;
    [
        t * ax * ax + c,
        t * ax * ay - s * az,
        t * ax * az + s * ay,
        0.0,
        t * ax * ay + s * az,
        t * ay * ay + c,
        t * ay * az - s * ax,
        0.0,
        t * ax * az - s * ay,
        t * ay * az + s * ax,
        t * az * az + c,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
    ]
}

fn unit(v: &[f64]) -> Option<[f64; 3]> {
    let n = js::hypot3(v[0], v[1], v[2]);
    if n > 0.0 && n.is_finite() {
        Some([v[0] / n, v[1] / n, v[2] / n])
    } else {
        None
    }
}

fn cross(a: &[f64], b: &[f64]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn look_at(v: &[f64]) -> Option<M16> {
    let eye = [v[0], v[1], v[2]];
    let back = unit(&[eye[0] - v[3], eye[1] - v[4], eye[2] - v[5]]);
    let up = unit(&v[6..9]);
    let (back, up) = (back?, up?);
    let x = unit(&cross(&up, &back))?;
    let y = cross(&back, &x);
    Some([x[0], y[0], back[0], eye[0], x[1], y[1], back[1], eye[1], x[2], y[2], back[2], eye[2], 0.0, 0.0, 0.0, 1.0])
}

fn skew_of(v: &[f64]) -> Option<M16> {
    let along = unit(&v[1..4]);
    let mv = unit(&v[4..7]);
    let (along, mv) = (along?, mv?);
    if (along[0] * mv[0] + along[1] * mv[1] + along[2] * mv[2]).abs() > SKEW_RIGHT_ANGLE {
        return None;
    }
    if !(v[0].abs() < 90.0) {
        return None;
    }
    let t = js::tan((v[0] * std::f64::consts::PI) / 180.0);
    let mut m = IDENTITY;
    for r in 0..3 {
        for c in 0..3 {
            m[4 * r + c] += t * mv[r] * along[c];
        }
    }
    Some(m)
}

fn matrix_of(el: Option<&XmlNode>) -> M16 {
    let v = numbers(text_of(el));
    if v.len() == 16 && v.iter().all(|x| x.is_finite()) {
        let mut m = [0.0; 16];
        m.copy_from_slice(&v);
        m
    } else {
        IDENTITY
    }
}

/// A node's own transform, its transform elements multiplied in the order they are written; a lookat or skew that
/// can't be read is counted and left out.
fn transform_of(node: &XmlNode, skipped: &mut Skipped) -> M16 {
    let mut m = IDENTITY;
    for t in &node.children {
        match t.name.as_str() {
            "matrix" => m = mul(&m, &matrix_of(Some(t))),
            "lookat" | "skew" => {
                let v = numbers(&t.text);
                let is_look = t.name == "lookat";
                let n = if is_look { 9 } else { 7 };
                let made = if v.len() >= n && v[..n].iter().all(|x| x.is_finite()) {
                    if is_look {
                        look_at(&v)
                    } else {
                        skew_of(&v)
                    }
                } else {
                    None
                };
                match made {
                    Some(made) => m = mul(&m, &made),
                    None => skipped.note(if is_look { "unreadable lookat" } else { "unreadable skew" }, 1.0),
                }
            }
            "translate" => {
                let v = numbers(&t.text);
                if v.len() >= 3 && v[..3].iter().all(|x| x.is_finite()) {
                    m = mul(&m, &[1.0, 0.0, 0.0, v[0], 0.0, 1.0, 0.0, v[1], 0.0, 0.0, 1.0, v[2], 0.0, 0.0, 0.0, 1.0]);
                }
            }
            "scale" => {
                let v = numbers(&t.text);
                if v.len() >= 3 && v[..3].iter().all(|x| x.is_finite()) {
                    m = mul(&m, &[v[0], 0.0, 0.0, 0.0, 0.0, v[1], 0.0, 0.0, 0.0, 0.0, v[2], 0.0, 0.0, 0.0, 0.0, 1.0]);
                }
            }
            "rotate" => {
                let v = numbers(&t.text);
                if v.len() >= 4 && v[..4].iter().all(|x| x.is_finite()) {
                    m = mul(&m, &rotation(v[0], v[1], v[2], v[3]));
                }
            }
            _ => {}
        }
    }
    m
}

fn transposed(m: &M16) -> M16 {
    [m[0], m[4], m[8], 0.0, m[1], m[5], m[9], 0.0, m[2], m[6], m[10], 0.0, 0.0, 0.0, 0.0, 1.0]
}

/// A flat list of x, y, z corners put through a 4 × 4, in reverse corner order when the transform mirrors.
fn place_face(face: &[f64], m: &M16, flip: bool) -> Vec<f64> {
    let n = face.len() / 3;
    let mut out = vec![0.0f64; face.len()];
    for i in 0..n {
        let j = 3 * (if flip { n - 1 - i } else { i });
        let x = face[j];
        let y = face[j + 1];
        let z = face[j + 2];
        out[3 * i] = m[0] * x + m[1] * y + m[2] * z + m[3];
        out[3 * i + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
        out[3 * i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
    }
    out
}

fn uv_of(uv: &[f64], flip: bool) -> Vec<f64> {
    let n = uv.len() / 2;
    let mut out = vec![0.0f64; uv.len()];
    for i in 0..n {
        let j = 2 * (if flip { n - 1 - i } else { i });
        out[2 * i] = uv[j];
        out[2 * i + 1] = uv[j + 1];
    }
    out
}

/// The values of a float source, `axes.len()` to each element, read through its accessor's stride and offset. A
/// Float64Array of the length JavaScript gives: a count that does not make whole elements is cut to whole numbers.
fn floats_from(source: Option<&XmlNode>, axes: &[&[&str]]) -> Option<Vec<f64>> {
    let floats = child(source?, "float_array")?;
    let values = numbers(&floats.text);
    let acc = ch(ch(source, "technique_common"), "accessor");
    let dims = axes.len();
    let dimsf = dims as f64;
    let stride = js::max(dimsf, or_else(num_attr(at_attr(acc, "stride")), dimsf));
    let offset = or_else(num_attr(at_attr(acc, "offset")), 0.0);
    let declared = or_else(num_attr(at_attr(acc, "count")), (values.len() as f64 / stride).floor());
    let names: Vec<String> = acc.map_or_else(Vec::new, |a| children_named(a, "param")).iter().map(|p| attr(p, "name").unwrap_or("").to_string()).collect();
    let mut at = vec![0usize; dims];
    for (dflt, aliases) in axes.iter().enumerate() {
        let mut found: Option<usize> = None;
        for a in aliases.iter() {
            if let Some(k) = names.iter().position(|n| n.as_str() == *a) {
                if (k as f64) < stride {
                    found = Some(k);
                    break;
                }
            }
        }
        at[dflt] = found.unwrap_or(dflt);
    }
    let n = js::max(0.0, js::min(declared, ((values.len() as f64 - offset) / stride).floor()));
    let len = (dimsf * n).floor();
    let len = if len.is_finite() && len > 0.0 { len as usize } else { 0 };
    let mut out = vec![0.0f64; len];
    let mut i = 0.0f64;
    while i < n {
        for k in 0..dims {
            let v = js::at(&values, offset + i * stride + at[k] as f64).unwrap_or(f64::NAN);
            let idx = dimsf * i + k as f64;
            if idx < len as f64 {
                out[idx as usize] = v;
            }
        }
        i += 1.0;
    }
    Some(out)
}

fn at_attr<'a>(n: Option<&'a XmlNode>, name: &str) -> Option<&'a str> {
    n.and_then(|x| attr(x, name))
}

/// Whether a planar face is convex: every corner turns the same way as the face's normal (Newell's).
fn convex_face(pos: &[f64]) -> bool {
    let n = pos.len() / 3;
    let mut nv = [0.0f64; 3];
    for i in 0..n {
        let a = 3 * i;
        let b = 3 * ((i + 1) % n);
        nv[0] += (pos[a + 1] - pos[b + 1]) * (pos[a + 2] + pos[b + 2]);
        nv[1] += (pos[a + 2] - pos[b + 2]) * (pos[a] + pos[b]);
        nv[2] += (pos[a] - pos[b]) * (pos[a + 1] + pos[b + 1]);
    }
    let nn = js::hypot3(nv[0], nv[1], nv[2]);
    if !(nn > 0.0) {
        return true;
    }
    for i in 0..n {
        let a = 3 * i;
        let b = 3 * ((i + 1) % n);
        let c = 3 * ((i + 2) % n);
        let e1 = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]];
        let e2 = [pos[c] - pos[b], pos[c + 1] - pos[b + 1], pos[c + 2] - pos[b + 2]];
        let cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        let turn = cr[0] * nv[0] + cr[1] * nv[1] + cr[2] * nv[2];
        if turn < -1e-12 * nn * js::hypot3(cr[0], cr[1], cr[2]) {
            return false;
        }
    }
    true
}

/// A polygon with holes cut into triangles, by ear clipping in the plane the outer ring lies in.
fn triangulate(pos: &[f64], rings: &[Vec<usize>]) -> Option<Vec<[usize; 3]>> {
    let outer = rings.first()?;
    if outer.len() < 3 {
        return None;
    }
    let on = outer.len();
    let (mut nx, mut ny, mut nz) = (0.0f64, 0.0f64, 0.0f64);
    for i in 0..on {
        let a = outer[i];
        let b = outer[(i + 1) % on];
        nx += (pos[3 * a + 1] - pos[3 * b + 1]) * (pos[3 * a + 2] + pos[3 * b + 2]);
        ny += (pos[3 * a + 2] - pos[3 * b + 2]) * (pos[3 * a] + pos[3 * b]);
        nz += (pos[3 * a] - pos[3 * b]) * (pos[3 * a + 1] + pos[3 * b + 1]);
    }
    let (iu, iv) = if nx.abs() >= ny.abs() && nx.abs() >= nz.abs() {
        (1, 2)
    } else if ny.abs() >= nz.abs() {
        (2, 0)
    } else {
        (0, 1)
    };
    let uf = |k: usize| pos[3 * k + iu];
    let vf = |k: usize| pos[3 * k + iv];
    let area = |ring: &[usize]| -> f64 {
        let mut s = 0.0f64;
        for i in 0..ring.len() {
            let a = ring[i];
            let b = ring[(i + 1) % ring.len()];
            s += uf(a) * vf(b) - uf(b) * vf(a);
        }
        s / 2.0
    };
    let sign = js::sign(area(outer));
    if sign == 0.0 {
        return None;
    }
    let orient = |a: usize, b: usize, c: usize| -> f64 { (uf(b) - uf(a)) * (vf(c) - vf(a)) - (vf(b) - vf(a)) * (uf(c) - uf(a)) };
    // holes run against the outer ring, so joining them to it leaves the region between them
    let mut holes: Vec<Vec<usize>> = rings[1..]
        .iter()
        .filter(|r| r.len() >= 3)
        .map(|h| if js::sign(area(h)) == sign { h.iter().rev().copied().collect() } else { h.clone() })
        .collect();
    let furthest = |r: &[usize]| -> f64 {
        let v: Vec<f64> = r.iter().map(|&k| uf(k)).collect();
        js::max_of(&v)
    };
    holes.sort_by(|p, q| cmp_js(furthest(q) - furthest(p)));
    let crosses = |a: usize, b: usize, c: usize, d: usize| -> bool {
        let d1 = orient(c, d, a);
        let d2 = orient(c, d, b);
        let d3 = orient(a, b, c);
        let d4 = orient(a, b, d);
        ((d1 > 0.0 && d2 < 0.0) || (d1 < 0.0 && d2 > 0.0)) && ((d3 > 0.0 && d4 < 0.0) || (d3 < 0.0 && d4 > 0.0))
    };
    let edges_of = |ring: &[usize]| -> Vec<(usize, usize)> { (0..ring.len()).map(|i| (ring[i], ring[(i + 1) % ring.len()])).collect() };

    // each hole joined to the ring by a bridge from its furthest corner to the nearest corner it can see
    let mut merged: Vec<usize> = outer.clone();
    for hi in 0..holes.len() {
        let hole = holes[hi].clone();
        let mut mi = 0;
        for i in 1..hole.len() {
            if uf(hole[i]) > uf(hole[mi]) {
                mi = i;
            }
        }
        let m = hole[mi];
        let mut edges = edges_of(&merged);
        for h in &holes[hi + 1..] {
            edges.extend(edges_of(h));
        }
        let mut best: isize = -1;
        let mut best_d = f64::INFINITY;
        for i in 0..merged.len() {
            let p = merged[i];
            let d = js::pow(uf(p) - uf(m), 2.0) + js::pow(vf(p) - vf(m), 2.0);
            if d >= best_d {
                continue;
            }
            if edges.iter().any(|&(a, b)| a != p && b != p && a != m && b != m && crosses(m, p, a, b)) {
                continue;
            }
            best = i as isize;
            best_d = d;
        }
        if best < 0 {
            return None;
        }
        let best = best as usize;
        let mut rot: Vec<usize> = hole[mi..].to_vec();
        rot.extend_from_slice(&hole[..mi]);
        let mut next: Vec<usize> = merged[..=best].to_vec();
        next.extend_from_slice(&rot);
        next.push(rot[0]);
        next.push(merged[best]);
        next.extend_from_slice(&merged[best + 1..]);
        merged = next;
    }
    if merged.len() > MAX_HOLED {
        return None;
    }

    // ear clipping: a corner whose triangle with its neighbours is convex and holds no other corner
    let coincident = |q: usize, t: usize| uf(q) == uf(t) && vf(q) == vf(t);
    let inside = |q: usize, a: usize, b: usize, c: usize| -> bool {
        let s1 = orient(a, b, q);
        let s2 = orient(b, c, q);
        let s3 = orient(c, a, q);
        (s1 >= 0.0 && s2 >= 0.0 && s3 >= 0.0) || (s1 <= 0.0 && s2 <= 0.0 && s3 <= 0.0)
    };
    let mut tris: Vec<[usize; 3]> = Vec::new();
    let mut ring = merged;
    let mut guard: usize = 0;
    while ring.len() > 3 {
        let g = guard;
        guard += 1;
        if g > ring.len() * ring.len() * 4 + 16 {
            return None;
        }
        let n = ring.len();
        let mut progressed = false;
        let mut i = 0;
        while i < n && !progressed {
            let a = ring[(i + n - 1) % n];
            let b = ring[i];
            let c = ring[(i + 1) % n];
            let o = orient(a, b, c);
            // a corner on a straight line adds no triangle: it is dropped from the outline
            if o == 0.0 {
                ring.remove(i);
                progressed = true;
                break;
            }
            if o * sign < 0.0 {
                i += 1;
                continue;
            }
            let blocked = ring
                .iter()
                .any(|&q| q != a && q != b && q != c && !coincident(q, a) && !coincident(q, b) && !coincident(q, c) && inside(q, a, b, c));
            if blocked {
                i += 1;
                continue;
            }
            tris.push([a, b, c]);
            ring.remove(i);
            progressed = true;
        }
        if !progressed {
            return None;
        }
    }
    if ring.len() == 3 && orient(ring[0], ring[1], ring[2]) != 0.0 {
        tris.push([ring[0], ring[1], ring[2]]);
    }
    Some(tris)
}

#[derive(Clone)]
struct Face {
    /// the corners' flat x, y, z
    pos: Vec<f64>,
    /// for each TEXCOORD set, the flat (u, v) of its corners
    uv: Vec<(f64, Vec<f64>)>,
    rgba: Option<[f64; 4]>,
    group: Option<usize>,
}

#[derive(Clone)]
struct Local {
    symbol: String,
    faces: Vec<Face>,
    lines: Vec<Vec<f64>>,
    colours: Option<Vec<[f64; 4]>>,
}

/// Each corner of a face in `ks`, as a face of its own.
fn sub_face(f: &Face, ks: &[usize]) -> Face {
    let uv = f
        .uv
        .iter()
        .map(|(set, pairs)| {
            let mut next = Vec::with_capacity(ks.len() * 2);
            for &k in ks {
                next.push(pairs[2 * k]);
                next.push(pairs[2 * k + 1]);
            }
            (*set, next)
        })
        .collect();
    let mut pos = Vec::with_capacity(ks.len() * 3);
    for &k in ks {
        pos.extend_from_slice(&f.pos[3 * k..3 * k + 3]);
    }
    Face { pos, uv, rgba: f.rgba, group: None }
}

/// A Local's faces grouped by colour, as the PLY reader does.
fn group_colours(local: &mut Local) {
    let cell_of = |c: &[f64; 4]| -> usize {
        let mut key = 0usize;
        for v in &c[0..3] {
            let step = js::min((COLOUR_STEPS - 1) as f64, (v * COLOUR_STEPS as f64).floor());
            key = key * COLOUR_STEPS + step as usize;
        }
        key
    };
    // key -> (count, sum of r g b a)
    let mut cells: HashMap<usize, (usize, [f64; 4])> = HashMap::new();
    for f in &local.faces {
        let Some(rgba) = f.rgba else { continue };
        let e = cells.entry(cell_of(&rgba)).or_insert((0, [0.0; 4]));
        e.0 += 1;
        for k in 0..4 {
            e.1[k] += rgba[k];
        }
    }
    if cells.is_empty() {
        return;
    }
    let mut ranked: Vec<(usize, usize, [f64; 4])> = cells.into_iter().map(|(k, (n, s))| (k, n, s)).collect();
    ranked.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let kept: Vec<(usize, usize, [f64; 4])> = ranked.iter().take(MAX_COLOUR_PARTS).cloned().collect();
    let mut group_of: HashMap<usize, usize> = HashMap::new();
    for (i, (key, _, _)) in kept.iter().enumerate() {
        group_of.insert(*key, i);
    }
    let means: Vec<[f64; 4]> = kept
        .iter()
        .map(|(_, n, s)| {
            let nf = *n as f64;
            [s[0] / nf, s[1] / nf, s[2] / nf, s[3] / nf]
        })
        .collect();
    for (key, n, s) in ranked.iter().skip(MAX_COLOUR_PARTS) {
        let nf = *n as f64;
        let m = [s[0] / nf, s[1] / nf, s[2] / nf, s[3] / nf];
        let mut best = 0usize;
        let mut best_d = f64::INFINITY;
        for (i, k) in means.iter().enumerate() {
            let d = js::pow(k[0] - m[0], 2.0) + js::pow(k[1] - m[1], 2.0) + js::pow(k[2] - m[2], 2.0);
            if d < best_d {
                best_d = d;
                best = i;
            }
        }
        group_of.insert(*key, best);
    }
    // each group's colour is the mean of the faces that end up in it
    let mut sums: Vec<(usize, [f64; 4])> = means.iter().map(|_| (0usize, [0.0f64; 4])).collect();
    for f in local.faces.iter_mut() {
        let Some(rgba) = f.rgba else { continue };
        let g = group_of[&cell_of(&rgba)];
        f.group = Some(g);
        sums[g].0 += 1;
        for k in 0..4 {
            sums[g].1[k] += rgba[k];
        }
    }
    local.colours = Some(
        sums.iter()
            .map(|(n, s)| {
                let d = js::max(1.0, *n as f64);
                [s[0] / d, s[1] / d, s[2] / d, s[3] / d]
            })
            .collect(),
    );
}

/// Diagnostic counts of what was left out, in the order each kind is first noted.
#[derive(Default)]
pub struct Skipped(Vec<(String, f64)>);

impl Skipped {
    fn note(&mut self, kind: &str, n: f64) {
        if let Some(e) = self.0.iter_mut().find(|(k, _)| k == kind) {
            e.1 += n;
        } else {
            self.0.push((kind.to_string(), n));
        }
    }

    fn to_value(&self) -> Value {
        Value::Obj(self.0.iter().map(|(k, v)| (k.clone().into(), Value::Num(*v))).collect())
    }
}

/// The primitives' shared state for one <mesh>: its sources, its vertices and their sources.
struct MeshCtx<'a> {
    sources: HashMap<&'a str, &'a XmlNode>,
    vertex_source: HashMap<&'a str, &'a str>,
    vertex_colour: HashMap<&'a str, &'a str>,
    cache: HashMap<String, Option<Rc<Vec<f64>>>>,
}

struct Colours {
    values: Rc<Vec<f64>>,
    dims: usize,
}

impl<'a> MeshCtx<'a> {
    fn floats_of(&mut self, id: &str, axes: &[&[&str]]) -> Option<Rc<Vec<f64>>> {
        let key = format!("{}|{}", id, axes.iter().map(|a| a.join("/")).collect::<Vec<_>>().join(","));
        if !self.cache.contains_key(&key) {
            let v = floats_from(self.sources.get(id).copied(), axes).map(Rc::new);
            self.cache.insert(key.clone(), v);
        }
        self.cache.get(&key).cloned().flatten()
    }

    fn positions_of(&mut self, id: &str) -> Option<Rc<Vec<f64>>> {
        let src = self.vertex_source.get(id).copied().unwrap_or(id);
        self.floats_of(src, &XYZ)
    }

    fn uvs_of(&mut self, id: &str) -> Option<Rc<Vec<f64>>> {
        self.floats_of(id, &UV_AXES)
    }

    fn colours_of(&mut self, id: &str) -> Option<Colours> {
        let acc = ch(ch(self.sources.get(id).copied(), "technique_common"), "accessor");
        let names: Vec<String> = acc.map_or_else(Vec::new, |a| children_named(a, "param")).iter().map(|p| attr(p, "name").unwrap_or("").to_string()).collect();
        let stride_attr = or_else(num_attr(at_attr(acc, "stride")), 0.0);
        let four = names.iter().any(|n| n.as_str() == "A") || js::max(names.len() as f64, stride_attr) >= 4.0;
        let values = if four { self.floats_of(id, &RGBA_AXES) } else { self.floats_of(id, &RGB_AXES) };
        values.map(|v| Colours { values: v, dims: if four { 4 } else { 3 } })
    }
}

/// One primitive's set-up: its positions, its stride and slots, its TEXCOORD sets and its colours.
struct UvSet {
    set: f64,
    slot: f64,
    values: Rc<Vec<f64>>,
}

struct Prim {
    pos: Rc<Vec<f64>>,
    stride: f64,
    vslot: f64,
    nv: f64,
    uvs: Vec<UvSet>,
    colours: Option<Colours>,
    colour_slot: f64,
}

struct Tmp {
    pos: Vec<f64>,
    uv: Vec<(f64, Vec<f64>)>,
    rgba: Option<[f64; 4]>,
    vertices: Vec<f64>,
}

/// faceOf: the corners `cs` (indices into the primitive's list p) as a face, or None when an index is out of range.
fn face_of(pr: &Prim, p: &[f64], cs: &[usize]) -> Option<Tmp> {
    let mut corners: Vec<f64> = Vec::with_capacity(cs.len() * 3);
    let mut vertices: Vec<f64> = Vec::with_capacity(cs.len());
    for &c in cs {
        let i = js::at(p, c as f64 * pr.stride + pr.vslot)?;
        if !(is_int(i) && i >= 0.0 && i < pr.nv) {
            return None;
        }
        vertices.push(i);
        let base = 3 * (i as usize);
        corners.extend_from_slice(&pr.pos[base..base + 3]);
    }
    // a set whose index is out of range is left off this face, which then draws untextured
    let mut uv: Vec<(f64, Vec<f64>)> = Vec::new();
    for u in &pr.uvs {
        let mut pairs: Vec<f64> = Vec::with_capacity(cs.len() * 2);
        let mut whole = true;
        for &c in cs {
            match js::at(p, c as f64 * pr.stride + u.slot) {
                Some(k) if is_int(k) && k >= 0.0 && 2.0 * k + 1.0 < u.values.len() as f64 => {
                    let ki = k as usize;
                    pairs.push(u.values[2 * ki]);
                    pairs.push(u.values[2 * ki + 1]);
                }
                _ => {
                    whole = false;
                    break;
                }
            }
        }
        if whole {
            uv.push((u.set, pairs));
        }
    }
    // the face's colour is the mean of its corners'; a corner whose index is out of range leaves the face uncoloured
    let mut rgba: Option<[f64; 4]> = None;
    if let Some(cl) = &pr.colours {
        let mut sum = [0.0f64; 4];
        let mut whole = true;
        for (k, &c) in cs.iter().enumerate() {
            let j = if pr.colour_slot < 0.0 { Some(vertices[k]) } else { js::at(p, c as f64 * pr.stride + pr.colour_slot) };
            let j = match j {
                Some(j) if is_int(j) && j >= 0.0 && (j + 1.0) * cl.dims as f64 <= cl.values.len() as f64 => j as usize,
                _ => {
                    whole = false;
                    break;
                }
            };
            for d in 0..3 {
                sum[d] += cl.values[j * cl.dims + d];
            }
            sum[3] += if cl.dims == 4 { cl.values[j * cl.dims + 3] } else { 1.0 };
        }
        if whole {
            let n = cs.len() as f64;
            rgba = Some([clamp01(sum[0] / n), clamp01(sum[1] / n), clamp01(sum[2] / n), clamp01(sum[3] / n)]);
        }
    }
    Some(Tmp { pos: corners, uv, rgba, vertices })
}

fn add_face(pr: &Prim, p: &[f64], cs: &[usize], triangle: bool, target: &mut Local, skipped: &mut Skipped) {
    if cs.len() < 3 {
        return skipped.note("bad face", 1.0);
    }
    let Some(got) = face_of(pr, p, cs) else {
        return skipped.note("bad face", 1.0);
    };
    // a triangle with a corner repeated is a line or a point, which draws nothing: dropped, not counted
    if triangle {
        let distinct: HashSet<u64> = got.vertices.iter().map(|&v| js::map_key(v)).collect();
        if distinct.len() < 3 {
            return;
        }
    }
    if !got.pos.iter().all(|v| v.is_finite()) {
        return skipped.note("bad face", 1.0);
    }
    let face = Face { pos: got.pos, uv: got.uv, rgba: got.rgba, group: None };
    // a concave polygon is cut into triangles: a fan from one corner would cover what lies outside it
    if cs.len() >= 4 && !convex_face(&face.pos) {
        let rings = vec![range_vec(0, cs.len())];
        let Some(tris) = triangulate(&face.pos, &rings) else {
            return skipped.note("bad face", 1.0);
        };
        for t in tris {
            target.faces.push(sub_face(&face, &t));
        }
        return;
    }
    target.faces.push(face);
}

fn add_line(pr: &Prim, p: &[f64], cs: &[usize], target: &mut Local, skipped: &mut Skipped) {
    let got = if cs.len() >= 2 { face_of(pr, p, cs) } else { None };
    match got {
        Some(g) => target.lines.push(g.pos),
        None => skipped.note("bad face", 1.0),
    }
}

/// A polygon with holes: its outer ring and holes cut into triangles (or kept whole when it has no holes).
fn holed(pr: &Prim, c: &XmlNode, target: &mut Local, skipped: &mut Skipped) {
    let Some(outer_el) = child(c, "p") else {
        return skipped.note("bad face", 1.0);
    };
    let holes_els = children_named(c, "h");
    let stride = pr.stride;
    let mut lists: Vec<Vec<f64>> = Vec::new();
    for el in std::iter::once(outer_el).chain(holes_els.iter().copied()) {
        let v = numbers(&el.text);
        let end = (v.len() as f64 / stride).floor() * stride;
        lists.push(js::slice(&v, 0.0, end));
    }
    if holes_els.is_empty() {
        let n = count_stride(lists[0].len(), stride);
        return add_face(pr, &lists[0], &range_vec(0, n), false, target, skipped);
    }
    let mut all: Vec<f64> = Vec::new();
    let mut rings: Vec<Vec<usize>> = Vec::new();
    let mut total = 0usize;
    for list in &lists {
        let n = count_stride(list.len(), stride);
        rings.push(range_vec(total, n));
        all.extend_from_slice(list);
        total += n;
    }
    let whole = face_of(pr, &all, &range_vec(0, total));
    let tris = whole.as_ref().and_then(|w| triangulate(&w.pos, &rings));
    match (whole, tris) {
        (Some(w), Some(tris)) => {
            let face = Face { pos: w.pos, uv: w.uv, rgba: w.rgba, group: None };
            for t in tris {
                target.faces.push(sub_face(&face, &t));
            }
        }
        _ => skipped.note("bad face", 1.0),
    }
}

/// A mesh's primitives, one Local per material symbol, in the order the symbols first come.
struct Out {
    list: Vec<Local>,
    index: HashMap<String, usize>,
}

impl Out {
    fn local_of(&mut self, symbol: &str) -> usize {
        if let Some(&i) = self.index.get(symbol) {
            return i;
        }
        self.list.push(Local { symbol: symbol.to_string(), faces: Vec::new(), lines: Vec::new(), colours: None });
        let i = self.list.len() - 1;
        self.index.insert(symbol.to_string(), i);
        i
    }
}

fn read_primitive(m: &mut MeshCtx, prim: &XmlNode, out: &mut Out, skipped: &mut Skipped) {
    let inputs = children_named(prim, "input");
    let vertex = inputs.iter().copied().find(|i| attr(i, "semantic") == Some("VERTEX"));
    let pos = match vertex {
        Some(v) => m.positions_of(ref_of(attr(v, "source")).unwrap_or("")),
        None => None,
    };
    let (vertex, pos) = match (vertex, pos) {
        (Some(v), Some(p)) => (v, p),
        _ => return skipped.note("bad face", count_of(prim)),
    };
    // each corner takes one index per input; the vertex index sits at the VERTEX input's offset
    let stride = inputs.iter().fold(1.0f64, |n, i| js::max(n, or_else(num_attr(attr(i, "offset")), 0.0) + 1.0));
    let vslot = or_else(num_attr(attr(vertex, "offset")), 0.0);
    let nv = (pos.len() / 3) as f64;
    let mut uvs: Vec<UvSet> = Vec::new();
    for i in &inputs {
        let set = or_else(num_attr(attr(i, "set")), 0.0);
        if attr(i, "semantic") != Some("TEXCOORD") || uvs.iter().any(|u| u.set == set) {
            continue;
        }
        if let Some(values) = m.uvs_of(ref_of(attr(i, "source")).unwrap_or("")) {
            uvs.push(UvSet { set, slot: or_else(num_attr(attr(i, "offset")), 0.0), values });
        }
    }
    // the primitive's first COLOR input (by set), else the one its <vertices> carries, indexed by vertex
    let mut cols: Vec<&XmlNode> = inputs.iter().copied().filter(|i| attr(i, "semantic") == Some("COLOR")).collect();
    cols.sort_by(|a, b| cmp_js(or_else(num_attr(attr(a, "set")), 0.0) - or_else(num_attr(attr(b, "set")), 0.0)));
    let colour_in = cols.first().copied();
    let vertex_colours: Option<&str> = m.vertex_colour.get(ref_of(attr(vertex, "source")).unwrap_or("")).copied();
    let colour_source: Option<&str> = match colour_in {
        Some(c) => ref_of(attr(c, "source")),
        None => vertex_colours,
    };
    let colours = nonempty(colour_source).and_then(|s| m.colours_of(s));
    let colour_slot = match colour_in {
        Some(c) => or_else(num_attr(attr(c, "offset")), 0.0),
        None => -1.0,
    };
    let ti = out.local_of(attr(prim, "material").unwrap_or(""));
    let pr = Prim { pos: pos.clone(), stride, vslot, nv, uvs, colours, colour_slot };
    let target = &mut out.list[ti];

    match prim.name.as_str() {
        "triangles" => {
            let p = numbers(text_of(child(prim, "p")));
            // count is required by the schema; without it the triangles in p are all there is
            let cap = match attr(prim, "count") {
                None => f64::INFINITY,
                Some(c) => or_else(js::to_number(c), 0.0),
            };
            let n = js::min((p.len() as f64 / (3.0 * stride)).floor(), cap);
            let mut t = 0.0f64;
            while t < n {
                let tt = t as usize;
                add_face(&pr, &p, &[3 * tt, 3 * tt + 1, 3 * tt + 2], true, target, skipped);
                t += 1.0;
            }
        }
        "polylist" => {
            // vcount gives each polygon's corner count; its corners follow the last polygon's in p
            let vcount = numbers(text_of(child(prim, "vcount")));
            let p = numbers(text_of(child(prim, "p")));
            let mut k = 0.0f64;
            for v in vcount {
                let n = js::max(0.0, or_else(v.floor(), 0.0));
                if n > p.len() as f64 {
                    // more corners than p holds: some index is past its end, so the face is bad
                    skipped.note("bad face", 1.0);
                } else {
                    let base = k as usize;
                    let cs: Vec<usize> = (0..n as usize).map(|j| base.saturating_add(j)).collect();
                    add_face(&pr, &p, &cs, n == 3.0, target, skipped);
                }
                k += n;
            }
        }
        "polygons" => {
            // one <p> a polygon; a <ph> one outer ring with holes
            for c in &prim.children {
                if c.name == "p" {
                    let p = numbers(&c.text);
                    let n = count_stride(p.len(), stride);
                    add_face(&pr, &p, &range_vec(0, n), false, target, skipped);
                } else if c.name == "ph" {
                    holed(&pr, c, target, skipped);
                }
            }
        }
        "tristrips" => {
            // each <p> one strip: triangles alternate their winding so every one faces the way the strip runs
            for c in children_named(prim, "p") {
                let p = numbers(&c.text);
                let n = count_stride(p.len(), stride);
                let mut i = 0usize;
                while i + 2 < n {
                    let cs = if i % 2 == 0 { [i, i + 1, i + 2] } else { [i + 1, i, i + 2] };
                    add_face(&pr, &p, &cs, true, target, skipped);
                    i += 1;
                }
            }
        }
        "trifans" => {
            // each <p> one fan around its first corner
            for c in children_named(prim, "p") {
                let p = numbers(&c.text);
                let n = count_stride(p.len(), stride);
                let mut i = 1usize;
                while i + 1 < n {
                    add_face(&pr, &p, &[0, i, i + 1], true, target, skipped);
                    i += 1;
                }
            }
        }
        "lines" => {
            // a list of pairs of corners, one line each
            let p = numbers(text_of(child(prim, "p")));
            let n = count_stride(p.len(), stride);
            let mut i = 0usize;
            while i + 1 < n {
                add_line(&pr, &p, &[i, i + 1], target, skipped);
                i += 2;
            }
        }
        "linestrips" => {
            // each <p> one polyline through its corners
            for c in children_named(prim, "p") {
                let p = numbers(&c.text);
                let n = count_stride(p.len(), stride);
                add_line(&pr, &p, &range_vec(0, n), target, skipped);
            }
        }
        _ => {}
    }
}

fn count_of(el: &XmlNode) -> f64 {
    let n = num_attr(attr(el, "count"));
    if n.is_finite() && n > 0.0 {
        n
    } else {
        1.0
    }
}

/// A mesh's primitives as local faces and lines, one entry per material symbol. Every primitive is read; a curve or a bad index is counted.
fn read_mesh(mesh: &XmlNode, skipped: &mut Skipped) -> Vec<Local> {
    let mut m = MeshCtx { sources: HashMap::new(), vertex_source: HashMap::new(), vertex_colour: HashMap::new(), cache: HashMap::new() };
    for s in children_named(mesh, "source") {
        if let Some(id) = nonempty(attr(s, "id")) {
            m.sources.insert(id, s);
        }
    }
    for v in children_named(mesh, "vertices") {
        let vid = attr(v, "id").unwrap_or("");
        let inputs = children_named(v, "input");
        let position = inputs.iter().copied().find(|i| attr(i, "semantic") == Some("POSITION"));
        m.vertex_source.insert(vid, ref_of(at_attr(position, "source")).unwrap_or(""));
        let colour = inputs.iter().copied().find(|i| attr(i, "semantic") == Some("COLOR"));
        if let Some(c) = colour {
            m.vertex_colour.insert(vid, ref_of(attr(c, "source")).unwrap_or(""));
        }
    }
    let mut out = Out { list: Vec::new(), index: HashMap::new() };
    for prim in &mesh.children {
        match prim.name.as_str() {
            "triangles" | "polylist" | "polygons" | "tristrips" | "trifans" | "lines" | "linestrips" => {
                read_primitive(&mut m, prim, &mut out, skipped);
            }
            _ => {}
        }
    }
    let mut kept: Vec<Local> = out.list.into_iter().filter(|l| !l.faces.is_empty() || !l.lines.is_empty()).collect();
    for l in kept.iter_mut() {
        group_colours(l);
    }
    kept
}

/// A geometry's local faces: its mesh (or convex mesh); None when it is a curve or surface.
fn read_geometry(geom: &XmlNode, skipped: &mut Skipped) -> Option<Vec<Local>> {
    let mesh = child(geom, "mesh").or_else(|| child(geom, "convex_mesh"))?;
    Some(read_mesh(mesh, skipped))
}

/// Each symbol of an instance bound to the target of its instance_material (the first with a symbol and a target wins not; later ones overwrite).
fn bindings_of<'a>(instance: &'a XmlNode) -> HashMap<String, &'a str> {
    let mut out: HashMap<String, &'a str> = HashMap::new();
    for im in find_all(instance, "instance_material") {
        let target = ref_of(attr(im, "target"));
        if let (Some(sym), Some(t)) = (attr(im, "symbol"), target) {
            out.insert(sym.to_string(), t);
        }
    }
    out
}

/// The TEXCOORD set each texture channel of an instance is bound to (the first bind_vertex_input of a channel wins).
fn channel_sets_of(instance: &XmlNode) -> HashMap<String, f64> {
    let mut out: HashMap<String, f64> = HashMap::new();
    for bvi in find_all(instance, "bind_vertex_input") {
        if let Some(channel) = attr(bvi, "semantic") {
            if !out.contains_key(channel) {
                out.insert(channel.to_string(), or_else(num_attr(attr(bvi, "input_set")), 0.0));
            }
        }
    }
    out
}

#[derive(Clone, Copy)]
struct Rgb {
    r: f64,
    g: f64,
    b: f64,
}

/// A material's diffuse colour from its COMMON shading element; None when it is a texture or there is none.
fn diffuse_of(shading: Option<&XmlNode>) -> Option<Rgb> {
    let diffuse = ch(shading, "diffuse")?;
    if child(diffuse, "texture").is_some() {
        return None;
    }
    let v = numbers(text_of(ch(Some(diffuse), "color")));
    if v.len() >= 3 && v[..3].iter().all(|x| x.is_finite()) {
        Some(Rgb { r: clamp01(v[0]), g: clamp01(v[1]), b: clamp01(v[2]) })
    } else {
        None
    }
}

/// A material's opacity from its shading element's transparent colour and transparency factor (see read.ts).
fn opacity_of(shading: Option<&XmlNode>) -> Option<f64> {
    let tr = ch(shading, "transparent")?;
    let f_el = numbers(text_of(ch(ch(shading, "transparency"), "float")));
    let f = if f_el.is_empty() { f64::NAN } else { f_el[0] };
    let factor = if f.is_finite() { f } else { 1.0 };
    let v = numbers(text_of(ch(Some(tr), "color")));
    let c: Vec<f64> = (0..4).map(|i| if v.get(i).is_some_and(|x| x.is_finite()) { v[i] } else { 1.0 }).collect();
    let lum = 0.212671 * c[0] + 0.71516 * c[1] + 0.072169 * c[2];
    let opaque = attr(tr, "opaque").unwrap_or("A_ONE");
    if f.is_finite() && f == 0.0 && opaque == "A_ONE" && c.iter().all(|x| *x >= 1.0) {
        return Some(1.0);
    }
    Some(match opaque {
        "RGB_ZERO" => clamp01((1.0 - lum) * factor),
        "A_ZERO" => clamp01((1.0 - c[3]) * factor),
        "RGB_ONE" => clamp01(lum * factor),
        _ => clamp01(c[3] * factor),
    })
}

/// The text of a Collada file's bytes: UTF-8 (a byte order mark dropped), or UTF-16 with its byte order mark.
pub fn decode_collada(bytes: &[u8]) -> String {
    if bytes.len() >= 2 && bytes[0] == 0xff && bytes[1] == 0xfe {
        return js::decode_utf16(&bytes[2..], false);
    }
    if bytes.len() >= 2 && bytes[0] == 0xfe && bytes[1] == 0xff {
        return js::decode_utf16(&bytes[2..], true);
    }
    js::decode_utf8(bytes)
}

fn mime_of_type(t: &str) -> Option<&'static str> {
    let t = js::trim(t).to_lowercase();
    if t == "image/jpg" {
        return Some("image/jpeg");
    }
    ["image/png", "image/jpeg", "image/gif", "image/bmp", "image/webp"].into_iter().find(|m| *m == t)
}

/// The MIME type of a texture by its file extension (MIME_OF_EXT, looked up by the key only).
fn mime_of_ext(ext: &str) -> Option<&'static str> {
    match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "bmp" => Some("image/bmp"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

fn decoded_path(path: &str) -> String {
    jsx::decode_uri_component(path).unwrap_or_else(|| path.to_string())
}

/// `^data:([^;,]*)(;base64)?,(.*)$`: (the type, whether it is base64, the data).
fn parse_data(path: &str) -> Option<(&str, bool, &str)> {
    let rest = path.strip_prefix("data:")?;
    let idx = rest.find([';', ','])?;
    let ty = &rest[..idx];
    if rest[idx..].starts_with(";base64,") {
        Some((ty, true, &rest[idx + 8..]))
    } else if rest[idx..].starts_with(',') {
        Some((ty, false, &rest[idx + 1..]))
    } else {
        None
    }
}

/// A lookat's or skew's reading is in read.ts; this is the light's, as lightOf gives it.
struct Light {
    kind: &'static str,
    name: Option<String>,
    at: [f64; 3],
    direction: Option<[f64; 3]>,
    color: Option<Rgb>,
    spread: Option<f64>,
}

impl Light {
    fn to_value(&self) -> Value {
        let mut o = Obj::new().set("kind", self.kind).set("on", true).set("brightness", 1.0).set("at", &self.at[..]);
        o = o.set_opt("direction", self.direction.map(|d| d.to_vec()));
        o = o.set_opt("color", self.color.map(rgb_value));
        o = o.set_opt("spread", self.spread);
        o = o.set_opt("name", self.name.clone());
        o.into()
    }
}

fn rgb_value(c: Rgb) -> Value {
    Obj::new().set("r", c.r).set("g", c.g).set("b", c.b).into()
}

/// A library light as a Light placed by `m`, or the reason it is not placed (see read.ts).
fn light_of(def: &XmlNode, m: &M16, name: Option<String>) -> Result<Light, &'static str> {
    let common = ch(Some(def), "technique_common");
    let kind = ["point", "spot", "directional", "ambient"].into_iter().find(|k| ch(common, k).is_some());
    let Some(kind) = kind else {
        return Err("light with no technique");
    };
    if kind == "ambient" {
        return Err("ambient light");
    }
    let shape = ch(common, kind);
    let c = numbers(text_of(ch(shape, "color")));
    let color = if c.len() >= 3 && c[..3].iter().all(|x| x.is_finite()) {
        Some(Rgb { r: clamp01(c[0]), g: clamp01(c[1]), b: clamp01(c[2]) })
    } else {
        None
    };
    // the node's -z axis in the frame: minus the third column of its rotation, which is not scaled
    let col = [m[2], m[6], m[10]];
    let len = js::hypot3(col[0], col[1], col[2]);
    let shine = if len > 0.0 { Some([-col[0] / len, -col[1] / len, -col[2] / len]) } else { None };
    let fall = numbers(text_of(ch(shape, "falloff_angle")));
    let spread = if kind == "spot" && !fall.is_empty() && fall[0].is_finite() && fall[0] > 0.0 {
        Some(js::min(std::f64::consts::PI, (fall[0] * std::f64::consts::PI) / 180.0))
    } else {
        None
    };
    Ok(Light {
        kind: match kind {
            "point" => "point",
            "spot" => "spot",
            _ => "directional",
        },
        name,
        at: [m[3], m[7], m[11]],
        direction: if kind != "point" { shine } else { None },
        color,
        spread,
    })
}

/// A part: one node instance's geometry for one material (read.ts's MeshPart, in its key order).
struct Part {
    name: String,
    /// every face's corners (x, y, z triples) one after another, and where each face starts (format's flatFaces.ts)
    xyz: Vec<f64>,
    starts: Vec<u32>,
    group: Option<String>,
    texture: Option<usize>,
    /// a textured part's places ((u, v) at each corner) one face after another, and where each face's places start
    uvs: Vec<f64>,
    uv_starts: Vec<u32>,
    color: Option<Rgb>,
    opacity: Option<f64>,
    material: Option<String>,
}

impl Part {
    /// Starts a face and gives its corners (x, y, z triples).
    fn push_face(&mut self, corners: &[f64]) {
        self.starts.push(self.xyz.len() as u32);
        self.xyz.extend_from_slice(corners);
    }

    /// Starts a face's places and gives them ((u, v) pairs).
    fn push_uv(&mut self, places: &[f64]) {
        self.uv_starts.push(self.uvs.len() as u32);
        self.uvs.extend_from_slice(places);
    }

    fn to_value(&self) -> Value {
        let mut starts = self.starts.clone();
        starts.push(self.xyz.len() as u32);
        let mut o = Obj::new().set("name", self.name.as_str()).set("xyz", Value::F64s(self.xyz.clone())).set("starts", Value::U32s(starts.clone()));
        o = o.set_opt("group", self.group.clone());
        if let Some(t) = self.texture {
            // the places follow the corners (two a corner) unless a face's do not: then uvStarts says where each starts,
            // as flatPart does
            let mut uv_starts = self.uv_starts.clone();
            uv_starts.push(self.uvs.len() as u32);
            let follows = uv_starts.len() == starts.len() && uv_starts.iter().zip(&starts).all(|(u, s)| *u == s / 3 * 2);
            o = o.set("texture", t as f64).set("uvs", Value::F64s(self.uvs.clone()));
            if !follows {
                o = o.set("uvStarts", Value::U32s(uv_starts));
            }
        } else {
            o = o.set_opt("color", self.color.map(rgb_value));
        }
        o = o.set_opt("opacity", self.opacity);
        o = o.set_opt("material", self.material.clone());
        o.into()
    }
}

struct Inst {
    symbol: usize,
    matrix: [f64; 12],
    name: Option<String>,
    group: Option<String>,
}

impl Inst {
    fn to_value(&self) -> Value {
        let mut o = Obj::new().set("symbol", self.symbol as f64).set("matrix", &self.matrix[..]);
        o = o.set_opt("name", self.name.clone());
        o = o.set_opt("group", self.group.clone());
        o.into()
    }
}

struct MLine {
    points: Vec<f64>,
}

impl MLine {
    fn to_value(&self) -> Value {
        Obj::new().set("points", self.points.clone()).set("closed", false).into()
    }
}

struct Sym {
    name: String,
    parts: Vec<Part>,
    instances: Vec<Inst>,
    lines: Vec<MLine>,
}

struct Texture {
    name: String,
    image: Vec<u8>,
    mime: &'static str,
    size: f64,
}

struct View {
    name: String,
    perspective: bool,
    location: [f64; 3],
    direction: [f64; 3],
    up: [f64; 3],
    right: [f64; 3],
    frustum: [f64; 5],
}

impl View {
    fn to_value(&self) -> Value {
        let f = &self.frustum;
        let frustum = Obj::new().set("left", f[0]).set("right", f[1]).set("bottom", f[2]).set("top", f[3]).set("near", f[4]);
        Obj::new()
            .set("name", self.name.as_str())
            .set("projection", if self.perspective { "perspective" } else { "parallel" })
            .set("location", &self.location[..])
            .set("direction", &self.direction[..])
            .set("up", &self.up[..])
            .set("right", &self.right[..])
            .set("frustum", frustum)
            .set("target", Value::Null)
            .into()
    }
}

/// blendedMorph: a morph controller's shape, its base mesh blended with its targets by their weights. NORMALIZED (the
/// default) gives base × (1 − Σw) + Σ wᵢ × targetᵢ; RELATIVE gives base + Σ wᵢ × targetᵢ. The targets must match the
/// base's parts, faces and corner counts; otherwise None.
fn blended_morph<'a>(morph: &'a XmlNode, geoms: &HashMap<&'a str, &'a XmlNode>, skipped: &mut Skipped) -> Option<Vec<Local>> {
    let base = geoms.get(ref_of(attr(morph, "source")).unwrap_or("")).copied();
    let base_locals = base.and_then(|g| read_geometry(g, skipped))?;
    let sources = children_named(morph, "source");
    let source_named = |id: Option<&str>| -> Option<&'a XmlNode> { sources.iter().copied().find(|s| attr(s, "id") == id) };
    let inputs = chn(child(morph, "targets"), "input");
    let targets_in = inputs.iter().copied().find(|i| attr(i, "semantic") == Some("MORPH_TARGET"));
    let weights_in = inputs.iter().copied().find(|i| attr(i, "semantic") == Some("MORPH_WEIGHT"));
    let targets_source = source_named(ref_of(at_attr(targets_in, "source")));
    let names_el = ch(targets_source, "IDREF_array").or_else(|| ch(targets_source, "Name_array"));
    let names: Vec<String> = match names_el {
        Some(e) => js::split_ws(js::trim(&e.text)).into_iter().map(String::from).collect(),
        None => Vec::new(),
    };
    let weights_src = source_named(ref_of(at_attr(weights_in, "source")));
    let weights: Vec<f64> = js::split_ws(js::trim(text_of(ch(weights_src, "float_array")))).into_iter().map(js::to_number).collect();
    if names.is_empty() || weights.len() != names.len() || !weights.iter().all(|w| w.is_finite()) {
        return None;
    }
    let mut targets: Vec<Vec<Local>> = Vec::new();
    for n in &names {
        let geom = geoms.get(n.as_str()).copied();
        let tl = geom.and_then(|g| read_geometry(g, skipped))?;
        targets.push(tl);
    }
    // the same parts, faces and corners in every target as in the base
    let matches = |local: &Local| -> bool {
        targets.iter().all(|tl| match tl.iter().find(|x| x.symbol == local.symbol) {
            Some(t) => t.faces.len() == local.faces.len() && t.faces.iter().enumerate().all(|(i, f)| f.pos.len() == local.faces[i].pos.len()),
            None => false,
        })
    };
    if !base_locals.iter().all(matches) {
        return None;
    }
    let relative = attr(morph, "method") == Some("RELATIVE");
    let wsum = weights.iter().fold(0.0f64, |a, b| a + b);
    let mut out: Vec<Local> = Vec::with_capacity(base_locals.len());
    for local in &base_locals {
        let mut next = local.clone();
        for (fi, face) in local.faces.iter().enumerate() {
            let mut pos = Vec::with_capacity(face.pos.len());
            for (j, &v) in face.pos.iter().enumerate() {
                let mut acc = if relative { v } else { v * (1.0 - wsum) };
                for (k, tl) in targets.iter().enumerate() {
                    let t = tl.iter().find(|x| x.symbol == local.symbol);
                    let tv = t.map_or(0.0, |t| t.faces[fi].pos[j]);
                    acc += weights[k] * tv;
                }
                pos.push(acc);
            }
            next.faces[fi].pos = pos;
        }
        out.push(next);
    }
    Some(out)
}

/// The reading state of one parseCollada (the TypeScript's closures and their variables).
struct Rd<'a> {
    geometries: HashMap<&'a str, &'a XmlNode>,
    controllers: HashMap<&'a str, &'a XmlNode>,
    nodes: HashMap<&'a str, &'a XmlNode>,
    materials: HashMap<&'a str, &'a XmlNode>,
    effects: HashMap<&'a str, &'a XmlNode>,
    images: HashMap<&'a str, &'a XmlNode>,
    cameras: HashMap<&'a str, &'a XmlNode>,
    light_defs: HashMap<&'a str, &'a XmlNode>,
    pictures: Picture<'a>,
    mm: f64,
    to_z: M16,
    turn: M16,
    tree: bool,
    sole_top: bool,
    skipped: Skipped,
    warnings: Vec<String>,
    textures: Vec<Texture>,
    views: Vec<View>,
    lights: Vec<Light>,
    locals: HashMap<usize, Option<Rc<Vec<Local>>>>,
    colours: HashMap<&'a str, Option<Rgb>>,
    opacities: HashMap<&'a str, Option<f64>>,
    textures_of: HashMap<&'a str, Option<(usize, String)>>,
    image_cache: HashMap<String, i64>,
    parts: Vec<Part>,
    instances: Vec<Inst>,
    lines: Vec<MLine>,
    symbols: Vec<Sym>,
    made: HashMap<usize, i64>,
    building: usize,
}

impl<'a> Rd<'a> {
    fn shading_of(&self, material: Option<&'a XmlNode>) -> Option<&'a XmlNode> {
        let effect = self.effects.get(ref_of(at_attr(ch(material, "instance_effect"), "url")).unwrap_or("")).copied();
        let technique = ch(ch(effect, "profile_COMMON"), "technique");
        technique.and_then(|t| t.children.iter().find(|c| SHADING.contains(&c.name.as_str())))
    }

    fn colour_of(&mut self, id: &'a str) -> Option<Rgb> {
        if let Some(c) = self.colours.get(id) {
            return *c;
        }
        let c = diffuse_of(self.shading_of(self.materials.get(id).copied()));
        self.colours.insert(id, c);
        c
    }

    fn opacity_of_material(&mut self, id: &'a str) -> Option<f64> {
        if let Some(c) = self.opacities.get(id) {
            return *c;
        }
        let o = opacity_of(self.shading_of(self.materials.get(id).copied()));
        self.opacities.insert(id, o);
        o
    }

    /// The image of a texture's init path (imageIndex): the index in `textures`, or -1.
    fn image_index(&mut self, init: &str) -> Result<i64, String> {
        if init.is_empty() {
            return Ok(-1);
        }
        if let Some(&k) = self.image_cache.get(init) {
            return Ok(k);
        }
        // a surface's init_from names an image element; an image's init_from holds its path or data
        let el = self.images.get(init).copied();
        let path: String = match el {
            Some(e) => js::trim(text_of(ch(Some(e), "init_from"))).to_string(),
            None => init.to_string(),
        };
        let fallback = {
            let d = decoded_path(&path);
            let last = d.rsplit('/').next().unwrap_or("").to_string();
            if last.is_empty() {
                "Texture".to_string()
            } else {
                last
            }
        };
        let name = el.and_then(|e| nonempty(attr(e, "name")).or(nonempty(attr(e, "id")))).map(String::from).unwrap_or(fallback);
        let mut image: Option<Vec<u8>>;
        let mut mime: Option<&'static str>;
        if let Some((ty, base64, data)) = parse_data(&path) {
            mime = mime_of_type(ty);
            image = None;
            if base64 && mime.is_some() {
                image = jsx::atob(data);
            }
            if image.is_none() || mime.is_none() {
                self.skipped.note("texture image not in PNG or JPEG", 1.0);
                self.warnings.push(format!("texture {name}: an embedded image that is not base64 PNG or JPEG is not read"));
            }
        } else {
            let stripped = strip_file_prefix(&path);
            let file = decoded_path(&stripped);
            image = (self.pictures)(&file)?;
            let ext = file.rsplit('.').next().unwrap_or("").to_lowercase();
            mime = mime_of_ext(&ext);
            // a TGA is decoded to a PNG
            let mut unreadable = false;
            if ext == "tga" {
                if let Some(bytes) = image.take() {
                    let pic = picture_of(&bytes, &file);
                    mime = pic.as_ref().map(|p| p.1);
                    image = pic.map(|p| p.0);
                    if image.is_none() {
                        unreadable = true;
                        self.skipped.note("unreadable TGA picture", 1.0);
                        self.warnings.push(format!("texture {name}: image {file} is a TGA that could not be read"));
                    }
                }
            }
            if unreadable {
                // counted above
            } else if image.is_none() {
                self.skipped.note("texture image not saved in the file", 1.0);
                let shown = if file.is_empty() { "(none)".to_string() } else { file.clone() };
                self.warnings.push(format!("texture {name}: image {shown} is not in the file"));
            } else if mime.is_none() {
                self.skipped.note("texture image not in PNG or JPEG", 1.0);
                self.warnings.push(format!("texture {name}: image {file} is not PNG, JPEG, GIF, BMP, WebP or TGA"));
            }
        }
        let mut index: i64 = -1;
        if let (Some(image), Some(mime)) = (image, mime) {
            // a Collada image has no size in the model, so it is taken as one metre across
            self.textures.push(Texture { name, image, mime, size: 1000.0 / self.mm });
            index = self.textures.len() as i64 - 1;
        }
        self.image_cache.insert(init.to_string(), index);
        Ok(index)
    }

    /// A material's diffuse texture: its index and the channel it uses, when it has one.
    fn texture_of(&mut self, id: &'a str) -> Result<Option<(usize, String)>, String> {
        if let Some(t) = self.textures_of.get(id) {
            return Ok(t.clone());
        }
        let material = self.materials.get(id).copied();
        let effect = self.effects.get(ref_of(at_attr(ch(material, "instance_effect"), "url")).unwrap_or("")).copied();
        let profile = ch(effect, "profile_COMMON");
        let tex = ch(ch(self.shading_of(material), "diffuse"), "texture");
        let mut found: Option<(usize, String)> = None;
        if let (Some(tex), Some(profile)) = (tex, profile) {
            let params: Vec<&'a XmlNode> = children_named(profile, "newparam");
            let param = |sid: Option<&str>| -> Option<&'a XmlNode> { params.iter().copied().find(|p| attr(p, "sid") == sid) };
            let sampler = ch(param(attr(tex, "texture")), "sampler2D");
            let source_text: Option<String> = ch(sampler, "source").map(|s| js::trim(&s.text).to_string());
            let surface = ch(param(source_text.as_deref()), "surface");
            let init = js::trim(text_of(ch(surface, "init_from"))).to_string();
            let index = self.image_index(&init)?;
            if index >= 0 {
                found = Some((index as usize, attr(tex, "texcoord").unwrap_or("").to_string()));
            }
        }
        self.textures_of.insert(id, found.clone());
        Ok(found)
    }

    /// A camera as a view: its node's transform, looking down its own -z with +y up, in millimetres and z up.
    fn view_of(&self, cam: &XmlNode, name: String, world: &M16) -> Option<View> {
        let to_z = self.to_z;
        let tc = ch(ch(Some(cam), "optics"), "technique_common");
        let persp = ch(tc, "perspective");
        let ortho = ch(tc, "orthographic");
        let el = persp.or(ortho)?;
        let num = |tag: &str| -> Option<f64> {
            // read.ts: child(el, tag)?.text.trim() is undefined for a missing element, and Number(undefined) is NaN
            let c = ch(Some(el), tag)?;
            let n = js::to_number(js::trim(text_of(Some(c))));
            if n.is_finite() {
                Some(n)
            } else {
                None
            }
        };
        let aspect_raw = num("aspect_ratio");
        let aspect = match aspect_raw {
            Some(a) if a > 0.0 => a,
            _ => 1.0,
        };
        let near = num("znear").unwrap_or(0.1) * self.mm;
        let m = mul(&to_z, world);
        let dir_of = |x: f64, y: f64, z: f64| -> [f64; 3] {
            let v = [m[0] * x + m[1] * y + m[2] * z, m[4] * x + m[5] * y + m[6] * z, m[8] * x + m[9] * y + m[10] * z];
            let len = js::hypot3(v[0], v[1], v[2]);
            if len > 0.0 {
                [v[0] / len, v[1] / len, v[2] / len]
            } else {
                [0.0, 0.0, 0.0]
            }
        };
        let direction = dir_of(0.0, 0.0, -1.0);
        let up = dir_of(0.0, 1.0, 0.0);
        let right = [direction[1] * up[2] - direction[2] * up[1], direction[2] * up[0] - direction[0] * up[2], direction[0] * up[1] - direction[1] * up[0]];
        if !direction.iter().any(|c| *c != 0.0) || !up.iter().any(|c| *c != 0.0) {
            return None;
        }
        let frustum: [f64; 5];
        if persp.is_some() {
            let xf = num("xfov");
            let yf = num("yfov");
            let tx: f64;
            let ty: f64;
            if let (Some(xf), Some(yf)) = (xf, yf) {
                tx = js::tan((xf * std::f64::consts::PI) / 360.0);
                ty = js::tan((yf * std::f64::consts::PI) / 360.0);
            } else if let Some(yf) = yf {
                ty = js::tan((yf * std::f64::consts::PI) / 360.0);
                tx = ty * aspect;
            } else if let Some(xf) = xf {
                tx = js::tan((xf * std::f64::consts::PI) / 360.0);
                ty = tx / aspect;
            } else {
                // no field of view given: 40 degrees up, the aspect across
                ty = js::tan((20.0 * std::f64::consts::PI) / 180.0);
                tx = ty * aspect;
            }
            frustum = [-near * tx, near * tx, -near * ty, near * ty, near];
        } else {
            let xm = num("xmag");
            let ym = num("ymag");
            let half_x = match xm {
                Some(x) => x,
                None => ym.unwrap_or(1.0) * aspect,
            };
            let half_y = match ym {
                Some(y) => y,
                None => half_x / aspect,
            };
            frustum = [-half_x * self.mm, half_x * self.mm, -half_y * self.mm, half_y * self.mm, near];
        }
        Some(View {
            name,
            perspective: persp.is_some(),
            location: [m[3] * self.mm, m[7] * self.mm, m[11] * self.mm],
            direction,
            up,
            right,
            frustum,
        })
    }

    fn locals_of(&mut self, geom: &'a XmlNode) -> Option<Rc<Vec<Local>>> {
        let key = ptr(geom);
        if !self.locals.contains_key(&key) {
            let read = read_geometry(geom, &mut self.skipped).map(Rc::new);
            if read.is_none() {
                self.skipped.note("curve or surface", 1.0);
            }
            self.locals.insert(key, read);
        }
        self.locals.get(&key).cloned().flatten()
    }

    /// One node instance's geometry placed by its transform: a part per material and texture it uses.
    fn place(&mut self, geom: &'a XmlNode, inst: &'a XmlNode, world: M16, name: String, group: Option<String>) -> Result<(), String> {
        let Some(mine) = self.locals_of(geom) else {
            return Ok(());
        };
        let bound = bindings_of(inst);
        let sets = channel_sets_of(inst);
        let m = mul(&self.turn, &world);
        let flip = det3(&m) < 0.0;
        let mut by_key: HashMap<(usize, i64, i64), usize> = HashMap::new();
        // a primitive with no material names none: an instance that binds one material gives it that one
        let only: Option<&'a str> = if bound.len() == 1 { bound.values().next().copied() } else { None };
        for (li, local) in mine.iter().enumerate() {
            let target: Option<&'a str> = match bound.get(&local.symbol) {
                Some(&t) => Some(t),
                None if local.symbol.is_empty() => only,
                None => None,
            };
            let (material, color, opacity, tex) = match target {
                Some(t) => {
                    let mat = self.materials.get(t).and_then(|m| attr(m, "name")).map(String::from);
                    let color = self.colour_of(t);
                    let opacity = self.opacity_of_material(t);
                    let tex = self.texture_of(t)?;
                    (mat, color, opacity, tex)
                }
                None => (None, None, None, None),
            };
            let set = match &tex {
                Some((_, channel)) => sets.get(channel.as_str()).copied().unwrap_or(0.0),
                None => -1.0,
            };
            for face in &local.faces {
                let uv: Option<&Vec<f64>> = if tex.is_some() { face.uv.iter().find(|(k, _)| *k == set).map(|(_, v)| v) } else { None };
                let tex_index: i64 = match (&tex, uv) {
                    (Some((idx, _)), Some(_)) => *idx as i64,
                    _ => -1,
                };
                // an untextured face with vertex colours takes its colour group's, times the material's diffuse
                let g: i64 = match (tex_index < 0, face.group, &local.colours) {
                    (true, Some(gr), Some(_)) => gr as i64,
                    _ => -1,
                };
                let key = (li, tex_index, g);
                let idx = match by_key.get(&key) {
                    Some(&i) => i,
                    None => {
                        let vc: Option<[f64; 4]> = if g >= 0 { local.colours.as_ref().and_then(|c| c.get(g as usize).copied()) } else { None };
                        let tint: Option<Rgb> = match vc {
                            Some(vc) => Some(Rgb {
                                r: vc[0] * color.map_or(1.0, |c| c.r),
                                g: vc[1] * color.map_or(1.0, |c| c.g),
                                b: vc[2] * color.map_or(1.0, |c| c.b),
                            }),
                            None => color,
                        };
                        let see: Option<f64> = match vc {
                            Some(vc) => Some(opacity.unwrap_or(1.0) * vc[3]),
                            None => opacity,
                        };
                        let part = Part {
                            name: name.clone(),
                            xyz: Vec::new(),
                            starts: Vec::new(),
                            group: group.clone(),
                            texture: if tex_index >= 0 { Some(tex_index as usize) } else { None },
                            uvs: Vec::new(),
                            uv_starts: Vec::new(),
                            color: if tex_index >= 0 { None } else { tint },
                            opacity: match see {
                                Some(s) if s < 1.0 => Some(s),
                                _ => None,
                            },
                            material: material.clone(),
                        };
                        self.parts.push(part);
                        let i = self.parts.len() - 1;
                        by_key.insert(key, i);
                        i
                    }
                };
                let placed = place_face(&face.pos, &m, flip);
                let part = &mut self.parts[idx];
                part.push_face(&placed);
                if tex_index >= 0 {
                    if let Some(uv) = uv {
                        part.push_uv(&uv_of(uv, flip));
                    }
                }
            }
            for l in &local.lines {
                self.lines.push(MLine { points: place_face(l, &m, flip) });
            }
        }
        Ok(())
    }

    fn instanced(&mut self, geom: Option<&'a XmlNode>, inst: &'a XmlNode, world: M16, label: Option<String>, group: Option<String>) -> Result<(), String> {
        match geom {
            Some(g) => {
                let name = label.or_else(|| name_of(g)).unwrap_or_default();
                self.place(g, inst, world, name, group)
            }
            None => {
                self.skipped.note("missing geometry", 1.0);
                Ok(())
            }
        }
    }

    /// A node's instances and children (visit in read.ts).
    fn visit(&mut self, node: &'a XmlNode, parent: M16, depth: usize, group: Option<String>, label: Option<String>) -> Result<(), String> {
        if depth > MAX_DEPTH {
            return Ok(());
        }
        let m = mul(&parent, &transform_of(node, &mut self.skipped));
        let own: Option<String> = label.clone().or_else(|| name_of(node));
        for c in &node.children {
            let url = ref_of(attr(c, "url")).unwrap_or("");
            match c.name.as_str() {
                "instance_geometry" => {
                    let geom = self.geometries.get(url).copied();
                    self.instanced(geom, c, m, own.clone(), group.clone())?;
                }
                "instance_controller" => {
                    let controller = self.controllers.get(url).copied();
                    let skin = ch(controller, "skin");
                    match (controller, skin) {
                        (None, _) => self.skipped.note("missing controller", 1.0),
                        (Some(ctrl), None) => {
                            // a morph is drawn as its blended base mesh, placed like a skinned one
                            let morph = child(ctrl, "morph");
                            let blended = match morph {
                                Some(mo) => blended_morph(mo, &self.geometries, &mut self.skipped),
                                None => None,
                            };
                            match (morph, blended) {
                                (None, _) => self.skipped.note("controller with no geometry", 1.0),
                                (Some(_), None) => self.skipped.note("morph controller", 1.0),
                                (Some(mo), Some(blended)) => {
                                    self.locals.insert(ptr(ctrl), Some(Rc::new(blended)));
                                    let base_name = self.geometries.get(ref_of(attr(mo, "source")).unwrap_or("")).and_then(|g| name_of(g));
                                    let label = own.clone().or(base_name);
                                    self.instanced(Some(ctrl), c, m, label, group.clone())?;
                                }
                            }
                        }
                        (Some(_), Some(sk)) => {
                            let src = ref_of(attr(sk, "source")).unwrap_or("");
                            let bind = matrix_of(child(sk, "bind_shape_matrix"));
                            let geom = self.geometries.get(src).copied();
                            self.instanced(geom, c, mul(&m, &bind), own.clone(), group.clone())?;
                        }
                    }
                }
                "instance_light" => {
                    let def = self.light_defs.get(url).copied();
                    if self.building > 0 {
                        self.skipped.note("light in a component", 1.0);
                    } else {
                        match def {
                            None => self.skipped.note("missing light", 1.0),
                            Some(d) => {
                                let name = name_of(node).or_else(|| name_of(d));
                                match light_of(d, &mul(&self.turn, &m), name) {
                                    Ok(l) => self.lights.push(l),
                                    Err(kind) => self.skipped.note(kind, 1.0),
                                }
                            }
                        }
                    }
                }
                "instance_camera" => {
                    let cam = self.cameras.get(url).copied();
                    if let (Some(cam), 0) = (cam, self.building) {
                        let name = own.clone().or_else(|| attr(cam, "name").map(String::from)).unwrap_or_else(|| "Camera".to_string());
                        if let Some(v) = self.view_of(cam, name, &m) {
                            self.views.push(v);
                        }
                    }
                }
                "instance_node" => {
                    let Some(target) = self.nodes.get(url).copied() else {
                        self.skipped.note("missing node", 1.0);
                        continue;
                    };
                    if !self.tree {
                        self.visit(target, m, depth + 1, group.clone(), own.clone())?;
                        continue;
                    }
                    let k = self.symbol_of(target, depth + 1)?;
                    if k < 0 {
                        continue;
                    }
                    // the node's frame as the tree has it, from the target's parent frame turned to z up
                    let name = name_of(node);
                    let sym_name = self.symbols[k as usize].name.clone();
                    let named = match name {
                        Some(n) if n != sym_name => Some(n),
                        _ => None,
                    };
                    let placed = tree_placement(&mul(&mul(&self.turn, &m), &transposed(&self.turn)));
                    self.instances.push(Inst { symbol: k as usize, matrix: placed, name: named, group: group.clone() });
                }
                _ => {}
            }
        }
        for c in &node.children {
            if c.name == "node" {
                let next_group = if depth == 0 && self.sole_top && !(self.tree && places_one(c)) { name_of(c) } else { group.clone() };
                self.visit(c, m, depth + 1, next_group, None)?;
            }
        }
        Ok(())
    }

    /// A node that an instance_node names, as a symbol of what it holds (read once); -1 when it holds nothing or itself.
    fn symbol_of(&mut self, node: &'a XmlNode, depth: usize) -> Result<i64, String> {
        let key = ptr(node);
        if let Some(&known) = self.made.get(&key) {
            return Ok(known);
        }
        self.made.insert(key, -1);
        let outer_parts = std::mem::take(&mut self.parts);
        let outer_instances = std::mem::take(&mut self.instances);
        let outer_lines = std::mem::take(&mut self.lines);
        self.building += 1;
        let result = self.visit(node, IDENTITY, depth, None, None);
        let inner_parts: Vec<Part> = std::mem::take(&mut self.parts).into_iter().filter(|p| !p.starts.is_empty()).collect();
        let inner_instances = std::mem::take(&mut self.instances);
        let inner_lines = std::mem::take(&mut self.lines);
        self.parts = outer_parts;
        self.instances = outer_instances;
        self.lines = outer_lines;
        self.building -= 1;
        result?;
        if inner_parts.is_empty() && inner_instances.is_empty() && inner_lines.is_empty() {
            return Ok(-1);
        }
        self.symbols.push(Sym { name: name_of(node).unwrap_or_else(|| "Component".to_string()), parts: inner_parts, instances: inner_instances, lines: inner_lines });
        let idx = self.symbols.len() as i64 - 1;
        self.made.insert(key, idx);
        Ok(idx)
    }
}

/// placementOf for a tree instance: the images of x, y and z, then where the origin goes.
fn tree_placement(m: &M16) -> [f64; 12] {
    tree::placement_of(m)
}

/// A node that holds no nodes and places one thing is that thing, not a group of it.
fn places_one(node: &XmlNode) -> bool {
    !node.children.iter().any(|c| c.name == "node") && node.children.iter().filter(|c| c.name.starts_with("instance_")).count() == 1
}

/// `url.replace(/^file:(\/\/)?/i, "")`.
fn strip_file_prefix(path: &str) -> String {
    let lower = path.get(..5).map(|p| p.eq_ignore_ascii_case("file:")).unwrap_or(false);
    if !lower {
        return path.to_string();
    }
    let rest = &path[5..];
    rest.strip_prefix("//").unwrap_or(rest).to_string()
}

/// The image with the first element's `init_from` etc.: the first `visual_scene` with an id (what `[...scenes.values()][0]` gives).
fn first_with_id<'a>(list: &[&'a XmlNode]) -> Option<&'a XmlNode> {
    list.iter().copied().find(|n| nonempty(attr(n, "id")).is_some())
}

/// parseCollada: the Collada text's model, its pictures from `pictures` (the bytes of an image a texture names, by the
/// path relative to the file). The visual scene the file names (else its first) is read; see read.ts.
pub fn parse_collada(text: &str, pictures: Picture<'_>) -> Result<Value, String> {
    let root = parse_xml(text)?;
    if root.name != "COLLADA" {
        return Err("it isn't a Collada file".to_string());
    }
    let asset = child(&root, "asset");
    let meter = number_of(at_attr(ch(asset, "unit"), "meter").unwrap_or(""));
    let mm = (if meter > 0.0 && meter.is_finite() { meter } else { 1.0 }) * 1000.0;
    let up_text = ch(asset, "up_axis").map_or("Y_UP", |e| e.text.as_str());
    let up = js::trim(up_text).to_uppercase();
    let yup = up != "Z_UP";
    let axis = if up == "X_UP" { X_UP_TO_Y_UP } else { IDENTITY };
    // the file's frame turned to z up, for what is placed in millimetres (views, and a tree's parts)
    let to_z = if up == "Z_UP" { IDENTITY } else { mul(&Y_UP_TO_Z_UP, &axis) };

    let geometries = by_id(find_all(&root, "geometry"));
    let controllers = by_id(find_all(&root, "controller"));
    let nodes = by_id(find_all(&root, "node"));
    let materials = by_id(find_all(&root, "material"));
    let effects = by_id(find_all(&root, "effect"));
    let images = by_id(find_all(&root, "image"));
    let cameras = by_id(find_all(&root, "camera"));
    let visual_scenes = find_all(&root, "visual_scene");
    let scenes = by_id(visual_scenes.clone());
    let scene_ref = ref_of(at_attr(ch(child(&root, "scene"), "instance_visual_scene"), "url")).unwrap_or("");
    let scene: &XmlNode = match scenes.get(scene_ref).copied().or_else(|| first_with_id(&visual_scenes)) {
        Some(s) => s,
        None => return Err("it has no visual scene".to_string()),
    };
    let light_defs = by_id(find_all(&root, "light"));
    // lines make the file a tree, as SketchUp's are
    let has_lines = find_all(&root, "lines").len() + find_all(&root, "linestrips").len() > 0;
    let tree_mode = !find_all(scene, "instance_node").is_empty() || has_lines;
    let turn = if tree_mode { to_z } else { axis };
    let top_nodes = children_named(scene, "node");
    let sole_top = top_nodes.len() == 1;

    let mut rd = Rd {
        geometries: geometries.clone(),
        controllers,
        nodes,
        materials,
        effects,
        images,
        cameras,
        light_defs,
        pictures,
        mm,
        to_z,
        turn,
        tree: tree_mode,
        sole_top,
        skipped: Skipped::default(),
        warnings: Vec::new(),
        textures: Vec::new(),
        views: Vec::new(),
        lights: Vec::new(),
        locals: HashMap::new(),
        colours: HashMap::new(),
        opacities: HashMap::new(),
        textures_of: HashMap::new(),
        image_cache: HashMap::new(),
        parts: Vec::new(),
        instances: Vec::new(),
        lines: Vec::new(),
        symbols: Vec::new(),
        made: HashMap::new(),
        building: 0,
    };
    for t in top_nodes {
        let label = if sole_top { None } else { name_of(t) };
        rd.visit(t, IDENTITY, 0, label, None)?;
    }

    let kept: Vec<Part> = std::mem::take(&mut rd.parts).into_iter().filter(|p| !p.starts.is_empty()).collect();
    let mut extra = Obj::new();
    if !rd.textures.is_empty() {
        let v: Vec<Value> = rd
            .textures
            .iter()
            .map(|t| Obj::new().set("name", t.name.as_str()).set("image", t.image.clone()).set("mime", t.mime).set("size", t.size).into())
            .collect();
        extra = extra.set("textures", Value::Arr(v));
    }
    if !rd.warnings.is_empty() {
        extra = extra.set("warnings", Value::Arr(rd.warnings.iter().map(|w| Value::Str(w.clone())).collect()));
    }
    if !rd.views.is_empty() {
        let named: Vec<Value> = rd.views.iter().map(|v| v.to_value()).collect();
        extra = extra.set("views", Obj::new().set("named", Value::Arr(named)).set("model", Value::Arr(Vec::new())));
    }
    if !rd.lights.is_empty() {
        extra = extra.set("lights", Value::Arr(rd.lights.iter().map(|l| l.to_value()).collect()));
    }
    let frame = |mm: f64, yup: bool| Obj::new().set("mm", mm).set("yUp", yup);
    if !tree_mode {
        let mut o = Obj::new()
            .set("parts", Value::Arr(kept.iter().map(|p| p.to_value()).collect()))
            .set("skipped", rd.skipped.to_value())
            .set("frame", frame(mm, yup));
        o.0.extend(extra.0);
        return Ok(o.into());
    }
    let kept_values: Vec<Value> = kept.iter().map(|p| p.to_value()).collect();
    let instance_values: Vec<Value> = rd.instances.iter().map(|i| i.to_value()).collect();
    let mut top = match tree::tree_top(kept_values, instance_values, Vec::new()) {
        Value::Obj(kv) => kv,
        other => vec![("value".into(), other)],
    };
    if !rd.lines.is_empty() {
        top.push(("lines".into(), Value::Arr(rd.lines.iter().map(|l| l.to_value()).collect())));
    }
    let symbols: Vec<Value> = rd
        .symbols
        .iter()
        .map(|s| {
            let mut content = Obj::new()
                .set("parts", Value::Arr(s.parts.iter().map(|p| p.to_value()).collect()))
                .set("groups", Value::Arr(Vec::new()))
                .set("instances", Value::Arr(s.instances.iter().map(|i| i.to_value()).collect()));
            if !s.lines.is_empty() {
                content = content.set("lines", Value::Arr(s.lines.iter().map(|l| l.to_value()).collect()));
            }
            Obj::new().set("name", s.name.as_str()).set("content", content).into()
        })
        .collect();
    let tree_value = Obj::new().set("symbols", Value::Arr(symbols)).set("top", Value::Obj(top));
    let mut o = Obj::new()
        .set("parts", Value::Arr(Vec::new()))
        .set("skipped", rd.skipped.to_value())
        .set("frame", frame(mm, false))
        .set("tree", tree_value);
    o.0.extend(extra.0);
    Ok(o.into())
}

/// A package (a KMZ or a ZAE): the Collada model it names, read with its own pictures.
fn read_package(bytes: &[u8]) -> Result<Value, String> {
    let files = unzip(bytes)?;
    let names: Vec<String> = files.names().iter().map(|s| s.to_string()).collect();
    let find = |wanted: Option<&str>| -> Option<String> {
        let w = wanted?;
        names.iter().find(|n| n.as_str() == w).or_else(|| names.iter().find(|n| n.to_lowercase() == w.to_lowercase())).cloned()
    };
    let read_text = |name: &str| -> Result<String, String> { files.read(name).map(|b| js::decode_utf8(&b)) };
    let mut wanted: Option<String> = None;
    let kml = names.iter().find(|n| n.eq_ignore_ascii_case("doc.kml")).or_else(|| names.iter().find(|n| ends_with_ci(n, ".kml"))).cloned();
    if let Some(kml) = kml {
        // a KML that does not read leaves the model to the manifest or the first .dae
        let parsed = read_text(&kml).and_then(|t| parse_xml(&t));
        if let Ok(root) = parsed {
            let model = find_all(&root, "Model").into_iter().next();
            let href = js::trim(text_of(ch(ch(model, "Link"), "href")));
            let href = href.strip_prefix("./").or_else(|| href.strip_prefix('/')).unwrap_or(href);
            let href = href.to_string();
            wanted = if href.is_empty() { None } else { Some(href) };
        }
    }
    if wanted.is_none() {
        if let Some(manifest) = find(Some("META-INF/manifest.xml")) {
            if let Ok(root) = read_text(&manifest).and_then(|t| parse_xml(&t)) {
                let root_text = ch(Some(&root), "dae_root").map(|e| js::trim(&e.text).to_string());
                wanted = match root_text {
                    Some(r) if !r.is_empty() => {
                        let stripped = r.strip_prefix("./").or_else(|| r.strip_prefix('/')).unwrap_or(&r).to_string();
                        Some(decoded_path(&stripped))
                    }
                    _ => None,
                };
            }
        }
    }
    let dae = find(wanted.as_deref()).or_else(|| names.iter().find(|n| ends_with_ci(n, ".dae")).cloned());
    let Some(dae) = dae else {
        return Err("it has no Collada model".to_string());
    };
    let dir: String = match dae.rfind('/') {
        Some(p) => dae[..=p].to_string(),
        None => String::new(),
    };
    // a picture path is relative to the model's folder in the package
    let picture_in = |path: &str| -> Result<Option<Vec<u8>>, String> {
        let joined = match path.strip_prefix('/') {
            Some(rest) => rest.to_string(),
            None => format!("{dir}{path}"),
        };
        let mut parts: Vec<&str> = Vec::new();
        for seg in joined.split('/') {
            if seg.is_empty() || seg == "." {
                continue;
            }
            if seg == ".." {
                parts.pop();
            } else {
                parts.push(seg);
            }
        }
        match find(Some(&parts.join("/"))) {
            Some(f) => files.read(&f).map(Some),
            None => Ok(None),
        }
    };
    let model_bytes = files.read(&dae)?;
    parse_collada(&decode_collada(&model_bytes), &picture_in)
}

fn ends_with_ci(name: &str, suffix: &str) -> bool {
    name.len() >= suffix.len() && name.is_char_boundary(name.len() - suffix.len()) && name[name.len() - suffix.len()..].eq_ignore_ascii_case(suffix)
}

/// parseKmz: the Collada model a KMZ's doc.kml names (else the first .dae), with its pictures from the archive.
pub fn parse_kmz(bytes: &[u8]) -> Result<Value, String> {
    read_package(bytes)
}

/// parseZae: the Collada model a ZAE's manifest names as dae_root (else the first .dae), with its pictures from the archive.
pub fn parse_zae(bytes: &[u8]) -> Result<Value, String> {
    read_package(bytes)
}

