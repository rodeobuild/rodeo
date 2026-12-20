//! The models a home's pieces point at, as the readers give them (read.ts's yUpModel, frontOutline, modelKind and
//! imageMime, and format's unfoldTree on the reader's tree), with the parts read back out of the readers' Values.

use crate::jsx::{is_term, strip_ext_ci};
use crate::outline::Pt;
use rodeo_format::{earcut::earcut, js, polyclip, Value};

/// format's det3 on a placement's numbers (a missing one is NaN, as an undefined is in JavaScript).
fn det3(m: &[f64]) -> f64 {
    let g = |k: usize| m.get(k).copied().unwrap_or(f64::NAN);
    g(0) * (g(4) * g(8) - g(5) * g(7)) - g(1) * (g(3) * g(8) - g(5) * g(6)) + g(2) * (g(3) * g(7) - g(4) * g(6))
}

/// A colour's channels, 0..1.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rgb {
    pub r: f64,
    pub g: f64,
    pub b: f64,
}

/// A part as a reader gives it (only what read.ts reads of it).
#[derive(Clone, Debug)]
pub struct ModelPart {
    pub name: String,
    pub faces: Vec<Vec<f64>>,
    pub color: Option<Rgb>,
    pub opacity: Option<f64>,
    pub texture: Option<f64>,
    pub uvs: Option<Vec<Vec<f64>>>,
    pub material: Option<String>,
}

/// A model's file as the reader gives it: its parts, its textures (kept as the readers' Values, which the home gives as
/// they are), its tree when it has one, and its frame's yUp when the frame says so.
#[derive(Clone, Debug)]
pub struct ModelFile {
    pub parts: Vec<ModelPart>,
    pub textures: Vec<Value>,
    pub tree: Option<Value>,
    pub frame_y_up: Option<bool>,
}

/// A number array (a plain number[] or a typed array) as its numbers.
pub fn nums_of(v: &Value) -> Option<Vec<f64>> {
    match v {
        Value::Nums(n) => Some(n.clone()),
        Value::F64s(n) => Some(n.clone()),
        Value::F32s(n) => Some(n.iter().map(|&x| x as f64).collect()),
        _ => None,
    }
}

/// number[][] as its rows (a row that is not numbers is empty).
fn rows_of(v: &Value) -> Vec<Vec<f64>> {
    match v {
        Value::Arr(a) => a.iter().map(|x| nums_of(x).unwrap_or_default()).collect(),
        _ => Vec::new(),
    }
}

/// A part as the reader's Value gives it.
pub fn part_of(v: &Value) -> ModelPart {
    let color = match v.get("color") {
        Value::Obj(_) => {
            let c = v.get("color");
            Some(Rgb {
                r: c.get("r").as_f64().unwrap_or(f64::NAN),
                g: c.get("g").as_f64().unwrap_or(f64::NAN),
                b: c.get("b").as_f64().unwrap_or(f64::NAN),
            })
        }
        _ => None,
    };
    // a reader's part is flat (xyz and starts, its places flat too) or, from a reader still one array a face, faces and uvs
    let flat_faces = crate::flat::part_faces(v);
    let starts: Vec<u32> = match v.get("starts") {
        Value::U32s(s) => s.clone(),
        _ => Vec::new(),
    };
    let uvs = match v.get("uvs") {
        Value::Arr(_) => Some(rows_of(v.get("uvs"))),
        Value::F64s(_) | Value::Nums(_) if flat_faces.is_some() => crate::flat::part_uvs(v, &starts),
        _ => None,
    };
    ModelPart {
        name: v.get("name").as_str().unwrap_or("").to_string(),
        faces: flat_faces.unwrap_or_else(|| rows_of(v.get("faces"))),
        color,
        opacity: v.get("opacity").as_f64(),
        texture: v.get("texture").as_f64(),
        uvs,
        material: v.get("material").as_str().map(|s| s.to_string()),
    }
}

/// The parts of a reader's file Value (its `parts`, in order).
pub fn parts_of(file: &Value) -> Vec<ModelPart> {
    match file.get("parts") {
        Value::Arr(a) => a.iter().map(part_of).collect(),
        _ => Vec::new(),
    }
}

/// A reader's file Value as a ModelFile (a frame's yUp read as the reader gives it).
pub fn model_of(file: &Value) -> ModelFile {
    let textures = match file.get("textures") {
        Value::Arr(a) => a.clone(),
        _ => Vec::new(),
    };
    let tree = match file.get("tree") {
        Value::Undefined => None,
        t => Some(t.clone()),
    };
    ModelFile { parts: parts_of(file), textures, tree, frame_y_up: file.get("frame").get("yUp").as_bool() }
}

/// placeCorners: a face's corners through a placement (12 numbers), in reverse order when `flip`.
fn place_corners(f: &[f64], m: &[f64], flip: bool) -> Vec<f64> {
    let mg = |k: usize| m.get(k).copied().unwrap_or(f64::NAN);
    let n = f.len() / 3;
    let mut out = vec![0.0f64; f.len()];
    for i in 0..n {
        let j = 3 * (if flip { n - 1 - i } else { i });
        let (x, y, z) = (f[j], f[j + 1], f[j + 2]);
        out[3 * i] = x * mg(0) + y * mg(3) + z * mg(6) + mg(9);
        out[3 * i + 1] = x * mg(1) + y * mg(4) + z * mg(7) + mg(10);
        out[3 * i + 2] = x * mg(2) + y * mg(5) + z * mg(8) + mg(11);
    }
    out
}

/// format's compose: a after b, both placements of 12 numbers (the `+ 0` of the rows that are not the offset is kept).
fn compose(a: &[f64], b: &[f64]) -> Vec<f64> {
    let ag = |k: usize| a.get(k).copied().unwrap_or(f64::NAN);
    let bg = |k: usize| b.get(k).copied().unwrap_or(f64::NAN);
    let mut m = vec![0.0f64; 12];
    for r in 0..4 {
        let (x, y, z) = (bg(3 * r), bg(3 * r + 1), bg(3 * r + 2));
        for k in 0..3 {
            let off = if r == 3 { ag(9 + k) } else { 0.0 };
            m[3 * r + k] = x * ag(k) + y * ag(3 + k) + z * ag(6 + k) + off;
        }
    }
    m
}

/// format's unfoldTree: every part of a tree, its instances placed through their symbols, in the tree's own order
/// (a node's parts, then its groups, then its instances), as the parts a reader would give.
pub fn unfold_tree(tree: &Value) -> Vec<ModelPart> {
    let symbols: Vec<Value> = match tree.get("symbols") {
        Value::Arr(a) => a.clone(),
        _ => Vec::new(),
    };
    let mut out: Vec<ModelPart> = Vec::new();
    walk(tree.get("top"), None, 0, &symbols, &mut out);
    out
}

fn walk(node: &Value, m: Option<Vec<f64>>, depth: usize, symbols: &[Value], out: &mut Vec<ModelPart>) {
    let flip = m.as_ref().is_some_and(|m| det3(m) < 0.0);
    if let Value::Arr(parts) = node.get("parts") {
        for p in parts {
            let mut part = part_of(p);
            if let Some(m) = &m {
                part.faces = part.faces.iter().map(|f| place_corners(f, m, flip)).collect();
            }
            out.push(part);
        }
    }
    if let Value::Arr(groups) = node.get("groups") {
        for g in groups {
            walk(g, m.clone(), depth, symbols, out);
        }
    }
    if let Value::Arr(instances) = node.get("instances") {
        for i in instances {
            let sym = i.get("symbol").as_f64().and_then(|n| js::index_of(n, symbols.len()));
            let Some(s) = sym.map(|k| &symbols[k]) else { continue };
            if depth < symbols.len() {
                let matrix = nums_of(i.get("matrix")).unwrap_or_default();
                let next = match &m {
                    Some(mm) => compose(mm, &matrix),
                    None => matrix,
                };
                walk(s.get("content"), Some(next), depth + 1, symbols, out);
            }
        }
    }
}

/// yUpModel: a file that is z up (a frame saying so, or a tree, which is z up) comes back y up, its tree unfolded and each
/// face turned by (x, y, z) to (x, z, -y); any other file is returned as it is.
pub fn y_up(file: ModelFile) -> ModelFile {
    let z = file.frame_y_up == Some(false) || file.tree.is_some();
    if !z {
        return file;
    }
    let flat = match &file.tree {
        Some(t) => unfold_tree(t),
        None => file.parts.clone(),
    };
    let turn = |f: &[f64]| -> Vec<f64> {
        let mut out = vec![0.0f64; f.len()];
        let mut i = 0;
        while i + 2 < f.len() {
            out[i] = f[i];
            out[i + 1] = f[i + 2];
            out[i + 2] = -f[i + 1];
            i += 3;
        }
        out
    };
    ModelFile {
        parts: flat
            .into_iter()
            .map(|p| ModelPart { faces: p.faces.iter().map(|f| turn(f)).collect(), ..p })
            .collect(),
        textures: file.textures,
        tree: None,
        frame_y_up: Some(true),
    }
}

/// frontOutline: the outline a door or window with no cut-out shape is cut by (see read.ts). Undefined where Sweet Home 3D
/// cuts the box.
pub fn front_outline(parts: &[ModelPart], r: &[f64]) -> Option<Vec<Vec<Pt>>> {
    const FRONT_OUTLINE_CORNERS: f64 = 1000000.0;
    let mut polys: Vec<polyclip::MultiPoly> = Vec::new();
    let mut corners = 0.0f64;
    for p in parts {
        for f in &p.faces {
            corners += f.len() as f64 / 3.0;
            if corners >= FRONT_OUTLINE_CORNERS {
                return None;
            }
            let mut flat: Vec<f64> = Vec::with_capacity(f.len() / 3 * 2);
            let mut i = 0;
            while i + 2 < f.len() {
                let (x, y, z) = (f[i], f[i + 1], f[i + 2]);
                flat.push(r[0] * x + r[1] * y + r[2] * z);
                flat.push(r[3] * x + r[4] * y + r[5] * z);
                i += 3;
            }
            let n2 = flat.len() / 2;
            let mut area2 = 0.0f64;
            for i in 0..n2 {
                let j = (i + 1) % n2;
                area2 += flat[2 * i] * flat[2 * j + 1] - flat[2 * j] * flat[2 * i + 1];
            }
            if !(area2 > 0.0) {
                continue;
            }
            let idx = earcut(&flat, &[], 2);
            let mut t = 0;
            while t + 2 < idx.len() {
                let (a, b, c) = (idx[t], idx[t + 1], idx[t + 2]);
                let (ax, ay) = (flat[2 * a], flat[2 * a + 1]);
                let (bx, by) = (flat[2 * b], flat[2 * b + 1]);
                let (cx, cy) = (flat[2 * c], flat[2 * c + 1]);
                if (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) != 0.0 {
                    polys.push(vec![vec![vec![[ax, ay], [bx, by], [cx, cy], [ax, ay]]]]);
                }
                t += 3;
            }
        }
    }
    if polys.is_empty() {
        return None;
    }
    // the union in chunks of 500, as read.ts does
    let mut united: Option<polyclip::MultiPoly> = None;
    let mut i = 0;
    while i < polys.len() {
        let end = (i + 500).min(polys.len());
        let chunk = &polys[i..end];
        let next = match &united {
            Some(u) => polyclip::union(u, chunk),
            None => polyclip::union(&chunk[0], &chunk[1..]),
        };
        match next {
            Ok(u) => united = Some(u),
            Err(_) => return None,
        }
        i = end;
    }
    let rings: Vec<polyclip::Ring> = united.unwrap_or_default().into_iter().map(|poly| poly[0].clone()).collect();
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for ring in &rings {
        for &[x, y] in ring {
            min_x = js::min(min_x, x);
            min_y = js::min(min_y, y);
            max_x = js::max(max_x, x);
            max_y = js::max(max_y, y);
        }
    }
    let w = max_x - min_x;
    let h = max_y - min_y;
    if !(w > 0.0 && h > 0.0) {
        return None;
    }
    Some(
        rings
            .iter()
            .map(|ring| {
                let k = ring.len().saturating_sub(1);
                ring[..k].iter().map(|&[x, y]| [(x - min_x) / w, 1.0 - (y - min_y) / h]).collect()
            })
            .collect(),
    )
}

/// modelKind: the reader a model entry goes to, from its first bytes (None when none reads it).
pub fn model_kind(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 6 && bytes[0] == 0x4d && bytes[1] == 0x4d {
        return Some("3ds");
    }
    if bytes.len() >= 4 && bytes[0] == 0x50 && bytes[1] == 0x4b {
        return Some("zip");
    }
    let head = js::decode_utf8(js::subarray(bytes, 0.0, bytes.len().min(4096) as f64));
    if head.contains('\u{0}') {
        return None;
    }
    if crate::jsx::has_collada_tag(&head) || (crate::jsx::starts_with_xml_decl(&head) && head.contains("COLLADA")) {
        return Some("collada");
    }
    if crate::jsx::obj_head_match(&head) {
        return Some("obj");
    }
    None
}

/// imageMime: the picture type of a home's image entry from its first bytes (None for one Rodeo does not show).
pub fn image_mime(b: &[u8]) -> Option<&'static str> {
    let g = |i: usize| b.get(i).copied();
    if g(0) == Some(0x89) && g(1) == Some(0x50) && g(2) == Some(0x4e) && g(3) == Some(0x47) {
        return Some("image/png");
    }
    if g(0) == Some(0xff) && g(1) == Some(0xd8) && g(2) == Some(0xff) {
        return Some("image/jpeg");
    }
    if g(0) == Some(0x47) && g(1) == Some(0x49) && g(2) == Some(0x46) {
        return Some("image/gif");
    }
    if g(0) == Some(0x42) && g(1) == Some(0x4d) {
        return Some("image/bmp");
    }
    if g(0) == Some(0x52) && g(1) == Some(0x49) && g(2) == Some(0x46) && g(3) == Some(0x46) && g(8) == Some(0x57) && g(9) == Some(0x45) && g(10) == Some(0x42) && g(11) == Some(0x50) {
        return Some("image/webp");
    }
    None
}

/// `path.split("/").pop()` with a trailing `.obj` taken off: an OBJ model's name, for its .mtl.
pub fn obj_name(path: &str) -> String {
    strip_ext_ci(path.rsplit('/').next().unwrap_or(""), ".obj")
}

/// The entry name a model's path gives after its `/`-separated folder parts (the `picture` lookup of read.ts).
pub fn normalise_rel(p: &str) -> String {
    let p = p.strip_prefix("./").or_else(|| p.strip_prefix('/')).unwrap_or(p);
    let mut out: Vec<&str> = Vec::new();
    for s in p.split('/') {
        if s.is_empty() || s == "." {
            continue;
        }
        if s == ".." {
            out.pop();
        } else {
            out.push(s);
        }
    }
    out.join("/")
}

/// Whether a line of text stops a `.` (JavaScript's line terminators), for the checks in read.ts.
pub fn has_term(s: &str) -> bool {
    s.chars().any(is_term)
}

/// `Math.min` over a list, as JavaScript's (NaN wins, and -0 is below 0).
pub fn min_all(xs: impl Iterator<Item = f64>) -> f64 {
    xs.fold(f64::INFINITY, js::min)
}

/// `Math.max` over a list.
pub fn max_all(xs: impl Iterator<Item = f64>) -> f64 {
    xs.fold(f64::NEG_INFINITY, js::max)
}
