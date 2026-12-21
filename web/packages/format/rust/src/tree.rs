//! format/src/tree.ts in Rust: treeTop, which builds the top of a model's tree from a reader's parts, instances and
//! shapes, and placementOf and det3 for placements of 12 numbers (the images of x, y and z, then where the origin goes).

use crate::value::{Obj, Value};
use std::collections::HashMap;

/// An item's group as treeTop reads it (`x.group ?? ""`): its `group` text, or "" when it has none. Readers give a
/// string or nothing.
fn group_of(x: &Value) -> &str {
    x.get("group").as_str().unwrap_or("")
}

/// The node `{ parts, groups: [], instances, shapes? }` (with `name` first for a group), as treeTop writes it.
fn node(name: Option<&str>, parts: Vec<Value>, groups: Vec<Value>, instances: Vec<Value>, shapes: Vec<Value>) -> Value {
    let mut o = Obj::new();
    if let Some(n) = name {
        o = o.set("name", n);
    }
    o = o.set("parts", Value::Arr(parts)).set("groups", Value::Arr(groups)).set("instances", Value::Arr(instances));
    if !shapes.is_empty() {
        o = o.set("shapes", Value::Arr(shapes));
    }
    o.into()
}

/// treeTop(parts, instances, shapes): the items as they are when none names a group (or all name the same one), else
/// one group per name, in the order the names first come (parts, then instances, then shapes), with the items naming
/// none left at the top. Each list keeps its order.
pub fn tree_top(parts: Vec<Value>, instances: Vec<Value>, shapes: Vec<Value>) -> Value {
    let mut keys: Vec<String> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    for x in parts.iter().chain(instances.iter()).chain(shapes.iter()) {
        let g = group_of(x);
        if !index.contains_key(g) {
            index.insert(g.to_string(), keys.len());
            keys.push(g.to_string());
        }
    }
    if keys.len() < 2 {
        return node(None, parts, Vec::new(), instances, shapes);
    }
    let held = |list: Vec<Value>| -> Vec<Vec<Value>> {
        let mut by: Vec<Vec<Value>> = (0..keys.len()).map(|_| Vec::new()).collect();
        for x in list {
            let k = index[group_of(&x)];
            by[k].push(x);
        }
        by
    };
    let (mut p, mut i, mut s) = (held(parts), held(instances), held(shapes));
    let mut groups: Vec<Value> = Vec::new();
    let loose = index.get("").copied();
    for (k, name) in keys.iter().enumerate() {
        if Some(k) == loose {
            continue;
        }
        groups.push(node(Some(name), std::mem::take(&mut p[k]), Vec::new(), std::mem::take(&mut i[k]), std::mem::take(&mut s[k])));
    }
    match loose {
        Some(k) => node(None, std::mem::take(&mut p[k]), groups, std::mem::take(&mut i[k]), std::mem::take(&mut s[k])),
        None => node(None, Vec::new(), groups, Vec::new(), Vec::new()),
    }
}

/// The determinant of a placement's axes (12 numbers: the images of x, y and z, then the offset), in tree.ts's order.
pub fn det3(m: &[f64; 12]) -> f64 {
    m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6])
}

/// A row-major 4 × 4 (applied to column vectors, as Rhino, Collada and FBX keep them) as a tree instance's 12 numbers:
/// its columns, the images of x, y and z, then where the origin goes.
pub fn placement_of(m: &[f64; 16]) -> [f64; 12] {
    [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10], m[3], m[7], m[11]]
}

// ---- unfoldTree, treeFaces and treeLines ---------------------------------------------------------------------------

/// The numbers of a list (a number[], a typed array or an array of values), as numbers; empty for anything else.
fn list_of(v: &Value) -> Vec<f64> {
    v.nums().unwrap_or_default()
}

/// `x.length` of a list, as treeLines reads it (`n.lines?.length ?? 0`): 0 for anything that is not a list.
fn len_of(v: &Value) -> usize {
    match v {
        Value::Arr(a) => a.len(),
        Value::Nums(a) | Value::F64s(a) => a.len(),
        Value::F32s(a) => a.len(),
        Value::I32s(a) => a.len(),
        Value::U16s(a) => a.len(),
        Value::U32s(a) => a.len(),
        _ => 0,
    }
}

/// A part's face count, as faceCount reads it: its starts has one more entry than there are faces.
fn face_count_of(p: &Value) -> usize {
    len_of(p.get("starts")).saturating_sub(1)
}

/// The determinant of a placement's 12 numbers (det3 in tree.ts, the same products and sums).
fn det3_of(m: &[f64]) -> f64 {
    m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6])
}

/// a after b, both placements of 12 numbers, as tree.ts's compose: p -> a(b(p)). The `+ 0` of the rows that are not
/// the offset is kept, as JavaScript has it (it turns a -0 into +0).
fn compose12(a: &[f64], b: &[f64]) -> Vec<f64> {
    let mut m = vec![0.0; 12];
    for r in 0..4 {
        let (x, y, z) = (b[3 * r], b[3 * r + 1], b[3 * r + 2]);
        for k in 0..3 {
            m[3 * r + k] = x * a[k] + y * a[3 + k] + z * a[6 + k] + if r == 3 { a[9 + k] } else { 0.0 };
        }
    }
    m
}

/// A face's corners placed by a placement, in reverse order when `flip` (tree.ts's placeCorners).
/// As tree.ts reads it, a face whose length is not a multiple of 3 (no reader gives one): the corners run to
/// ceil(length / 3) (a corner past the end reads NaN, as undefined does), and the placed face is that many numbers long.
fn place_corners(f: &[f64], m: &[f64], flip: bool) -> Vec<f64> {
    let len = f.len();
    // the corner count and the indices are computed in floating point as JavaScript computes them: an index that is
    // not a whole number, or past the face, reads undefined, which is NaN in the arithmetic
    let n = len as f64 / 3.0;
    let at = |j: f64, k: f64| -> f64 {
        let idx = j + k;
        if idx.fract() == 0.0 && idx >= 0.0 && (idx as usize) < len {
            f[idx as usize]
        } else {
            f64::NAN
        }
    };
    let mut out: Vec<f64> = Vec::new();
    let mut i = 0usize;
    while (i as f64) < n {
        let j = if flip { 3.0 * (n - 1.0 - i as f64) } else { 3.0 * i as f64 };
        let (x, y, z) = (at(j, 0.0), at(j, 1.0), at(j, 2.0));
        if out.len() < 3 * i + 3 {
            out.resize(3 * i + 3, 0.0);
        }
        out[3 * i] = x * m[0] + y * m[3] + z * m[6] + m[9];
        out[3 * i + 1] = x * m[1] + y * m[4] + z * m[7] + m[10];
        out[3 * i + 2] = x * m[2] + y * m[5] + z * m[8] + m[11];
        i += 1;
    }
    // the array keeps the face's own length where the corners do not reach past it (JavaScript's new Array(length))
    if out.len() < len {
        out.resize(len, 0.0);
    }
    out
}

/// A placement's 12 numbers as tree.ts reads them: a missing one is NaN, as an undefined is in JavaScript's arithmetic.
fn mat12(v: &Value) -> Vec<f64> {
    let mut m = list_of(v);
    m.resize(12, f64::NAN);
    m
}

/// A part's faces, one list of numbers a face, as facesOf reads them from its xyz and starts (subarray clamps).
fn faces_of(p: &Value) -> Vec<Vec<f64>> {
    let xyz = list_of(p.get("xyz"));
    let starts: Vec<usize> = list_of(p.get("starts")).iter().map(|&s| s as usize).collect();
    let n = starts.len().saturating_sub(1);
    (0..n)
        .map(|i| {
            let s = starts[i].min(xyz.len());
            let e = starts[i + 1].min(xyz.len());
            xyz[s..e.max(s)].to_vec()
        })
        .collect()
}

/// The flat form of faces (flatFaces): their corners end to end, and where each starts, counted in numbers.
fn flat_faces(faces: &[Vec<f64>]) -> (Vec<f64>, Vec<u32>) {
    let mut xyz = Vec::new();
    let mut starts = Vec::with_capacity(faces.len() + 1);
    for f in faces {
        starts.push(xyz.len() as u32);
        xyz.extend_from_slice(f);
    }
    starts.push(xyz.len() as u32);
    (xyz, starts)
}

/// The walk of unfoldTree: each part placed through the instances holding it, its keys as the spread gives them.
fn unfold_walk(tree: &Value, node: &Value, m: Option<&[f64]>, group: Option<&str>, depth: usize, out: &mut Vec<Value>) {
    let flip = m.is_some_and(|m| det3_of(m) < 0.0);
    for p in node.get("parts").as_arr().unwrap_or(&[]) {
        let faces = faces_of(p);
        let faces: Vec<Vec<f64>> = match m {
            Some(m) => faces.iter().map(|f| place_corners(f, m, flip)).collect(),
            None => faces,
        };
        let (xyz, starts) = flat_faces(&faces);
        let mut o = match p {
            Value::Obj(kv) => Obj(kv.clone()),
            _ => Obj::new(),
        };
        o.put("xyz", Value::F64s(xyz));
        o.put("starts", Value::U32s(starts));
        if let Some(g) = group {
            o.put("group", g);
        }
        out.push(o.into());
    }
    let symbols = tree.get("symbols").as_arr().unwrap_or(&[]);
    for g in node.get("groups").as_arr().unwrap_or(&[]) {
        let name = g.get("name").as_str();
        unfold_walk(tree, g, m, group.or(name), depth, out);
    }
    for i in node.get("instances").as_arr().unwrap_or(&[]) {
        let matrix = mat12(i.get("matrix"));
        let sym = i.get("symbol").as_f64().filter(|x| x.fract() == 0.0 && *x >= 0.0).map(|x| x as usize);
        let Some(s) = sym.and_then(|k| symbols.get(k)) else {
            continue;
        };
        if depth < symbols.len() {
            let child = match m {
                Some(m) => compose12(m, &matrix),
                None => matrix,
            };
            unfold_walk(tree, s.get("content"), Some(&child), group, depth + 1, out);
        }
    }
}

/// unfoldTree(tree): the parts of a tree without its symbols, each placed through the instances holding it (its corners
/// in reverse where a placement mirrors), and grouped by the top-level group holding it (tree.ts's unfoldTree).
pub fn unfold_tree(tree: &Value) -> Value {
    let mut out = Vec::new();
    unfold_walk(tree, tree.get("top"), None, None, 0, &mut out);
    Value::Arr(out)
}

/// treeFaces(tree): how many faces a tree holds, each symbol's once.
pub fn tree_faces(tree: &Value) -> f64 {
    fn count(n: &Value) -> usize {
        let own: usize = n.get("parts").as_arr().unwrap_or(&[]).iter().map(face_count_of).sum();
        own + n.get("groups").as_arr().unwrap_or(&[]).iter().map(count).sum::<usize>()
    }
    let symbols: usize = tree.get("symbols").as_arr().unwrap_or(&[]).iter().map(|s| count(s.get("content"))).sum();
    (symbols + count(tree.get("top"))) as f64
}

/// treeLines(tree): how many lines, points and 2D objects a tree holds, each symbol's once.
pub fn tree_lines(tree: &Value) -> Value {
    fn count(n: &Value, out: &mut [usize; 3]) {
        out[0] += len_of(n.get("lines"));
        out[1] += len_of(n.get("points"));
        out[2] += len_of(n.get("shapes"));
        for g in n.get("groups").as_arr().unwrap_or(&[]) {
            count(g, out);
        }
    }
    let mut out = [0usize; 3];
    for s in tree.get("symbols").as_arr().unwrap_or(&[]) {
        count(s.get("content"), &mut out);
    }
    count(tree.get("top"), &mut out);
    Obj::new().set("lines", out[0] as f64).set("points", out[1] as f64).set("shapes", out[2] as f64).into()
}
