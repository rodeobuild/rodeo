//! @rodeo.build/shapefile's writer in Rust (../src/write.ts): shapefileSet's .shp, .shx and .cpg and dbfTable's .dbf, step
//! for step, so the bytes are the TypeScript's to the bit. The TypeScript gathers what the engine does not have: the
//! column names as Unicode NFKD gives them, the clock's year, month and day for the .dbf's header, and the features flat
//! (flatPlan: a structure of counts and the vertices as arrays of numbers, a height flag for each vertex). Where the TypeScript would throw (a ring
//! with no points, a point feature whose points are missing), the module hands the set to the TypeScript, which throws.
//!
//! Operations: 5 shapefileSet({kind, structure, xy, z, zk, columns, rows, ymd}) → {shp, shx, dbf, cpg}; 6 dbfTable({columns, rows,
//! ymd}) → bytes. A column is {name (NFKD), kind}; a row's cells are numbers, text, booleans or null.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Key, Value};
use std::collections::HashSet;

type R<T> = Result<T, String>;

/// NoData for the M values a Z type carries (below -10^38, as the format says).
const NO_M: f64 = -1e39;

#[derive(Clone, Copy)]
struct Pt {
    x: f64,
    y: f64,
    z: Option<f64>,
}

/// A feature as the TypeScript's ShapeGeometry gives it, or null.
enum Feature {
    Point(Vec<Pt>),
    Line(Vec<Vec<Pt>>),
    Polygon(Vec<(Vec<Pt>, Vec<Vec<Pt>>)>),
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Text,
    Number,
    Integer,
    Boolean,
}

struct Column {
    name: String,
    kind: Kind,
}

/// A cell: a number, text, a boolean, or nothing (null or undefined).
#[derive(Clone)]
enum Cell {
    Nothing,
    Num(f64),
    Text(String),
    Bool(bool),
}

/// A list of values: an array, or an empty plain number[] (which crosses packed, as Nums, with nothing in it).
fn list(v: &Value) -> Option<&[Value]> {
    match v {
        Value::Arr(a) => Some(a),
        Value::Nums(n) if n.is_empty() => Some(&[]),
        _ => None,
    }
}

/// The set's vertices as the TypeScript flattens them (flatPlan in write.ts): x and y interleaved, the heights, and a
/// flag for each vertex that has one. They are taken in the order the structure's codes read them.
struct Verts<'a> {
    xy: &'a [f64],
    z: &'a [f64],
    zk: &'a [u8],
    at: usize,
}

impl Verts<'_> {
    fn take(&mut self, k: usize) -> R<Vec<Pt>> {
        let end = self.at.checked_add(k).filter(|&e| e <= self.zk.len()).ok_or_else(|| to_typescript("the vertices run out"))?;
        let mut out = Vec::new();
        for i in self.at..end {
            let z = if self.zk[i] != 0 { Some(self.z[i]) } else { None };
            out.push(Pt { x: self.xy[2 * i], y: self.xy[2 * i + 1], z });
        }
        self.at = end;
        Ok(out)
    }
}

/// The next count of the structure.
fn count(structure: &[f64], s: &mut usize) -> R<usize> {
    let v = *structure.get(*s).ok_or_else(|| to_typescript("the structure runs out"))?;
    *s += 1;
    Ok(v as usize)
}

/// The features of a set: per feature a code (0 null, 1 points then their count, 2 lines then their part count and each
/// part's length, 3 polygons then their count and, for each, its outer ring's length, its hole count and each hole's
/// length), with the vertices in order from `verts`. Each vertex is a Pt; a feature is built from them, nothing per vertex
/// crosses.
fn flat_features(structure: &[f64], xy: &[f64], z: &[f64], zk: &[u8]) -> R<Vec<Option<Feature>>> {
    if xy.len() != 2 * zk.len() || z.len() != zk.len() {
        return Err(to_typescript("the vertices do not match"));
    }
    let mut verts = Verts { xy, z, zk, at: 0 };
    let mut s = 0usize;
    let mut out = Vec::new();
    while s < structure.len() {
        let feature = match count(structure, &mut s)? {
            0 => None,
            1 => {
                let n = count(structure, &mut s)?;
                Some(Feature::Point(verts.take(n)?))
            }
            2 => {
                let parts = count(structure, &mut s)?;
                let mut lens = Vec::new();
                for _ in 0..parts {
                    lens.push(count(structure, &mut s)?);
                }
                let mut lines = Vec::new();
                for k in lens {
                    lines.push(verts.take(k)?);
                }
                Some(Feature::Line(lines))
            }
            3 => {
                let polys = count(structure, &mut s)?;
                let mut shapes = Vec::new();
                for _ in 0..polys {
                    let outer = count(structure, &mut s)?;
                    let holes = count(structure, &mut s)?;
                    let mut lens = Vec::new();
                    for _ in 0..holes {
                        lens.push(count(structure, &mut s)?);
                    }
                    let o = verts.take(outer)?;
                    let mut hs = Vec::new();
                    for k in lens {
                        hs.push(verts.take(k)?);
                    }
                    shapes.push((o, hs));
                }
                Some(Feature::Polygon(shapes))
            }
            _ => return Err(to_typescript("a feature kind the module does not carry")),
        };
        out.push(feature);
    }
    Ok(out)
}

fn kind_of(v: &Value) -> R<Kind> {
    match v.as_str() {
        Some("text") => Ok(Kind::Text),
        Some("number") => Ok(Kind::Number),
        Some("integer") => Ok(Kind::Integer),
        Some("boolean") => Ok(Kind::Boolean),
        _ => Err(to_typescript("a column kind the module does not carry")),
    }
}

fn columns(v: &Value) -> R<Vec<Column>> {
    list(v)
        .ok_or_else(|| to_typescript("columns"))?
        .iter()
        .map(|c| Ok(Column { name: c.get("name").as_str().ok_or_else(|| to_typescript("a column name"))?.to_string(), kind: kind_of(c.get("kind"))? }))
        .collect()
}

fn cell(v: &Value) -> R<Cell> {
    Ok(match v {
        Value::Null | Value::Undefined => Cell::Nothing,
        Value::Num(n) => Cell::Num(*n),
        Value::Str(s) => Cell::Text(s.clone()),
        Value::Bool(b) => Cell::Bool(*b),
        _ => return Err(to_typescript("a cell the module does not carry")),
    })
}

/// The rows: each a list of cells, an all-number row crossing packed (Nums).
fn rows(v: &Value) -> R<Vec<Vec<Cell>>> {
    list(v)
        .ok_or_else(|| to_typescript("rows"))?
        .iter()
        .map(|r| match r {
            Value::Nums(n) => Ok(n.iter().map(|&x| Cell::Num(x)).collect()),
            _ => list(r).ok_or_else(|| to_typescript("a row"))?.iter().map(cell).collect(),
        })
        .collect()
}

/// The rows of operation 5, flat (write.ts's flatRows): per cell a kind (0 nothing, 1 number, 2 false, 3 true, 4 text), the
/// number of a number cell, and a text cell's UTF-8 bytes (taken in cell order from `text`, `textLen` of them each).
/// Nothing per cell crosses as a value: the rows are typed arrays, read here without a walk through a Value tree.
fn flat_rows(input: &Value, cols: usize) -> R<Vec<Vec<Cell>>> {
    let n = input.get("n").as_f64().ok_or_else(|| to_typescript("the row count"))? as usize;
    let kinds = input.get("cells").as_bytes().ok_or_else(|| to_typescript("the cell kinds"))?;
    let nums = match input.get("nums") {
        Value::F64s(v) => v,
        _ => return Err(to_typescript("the cell numbers")),
    };
    let lens = match input.get("textLen") {
        Value::F64s(v) => v,
        _ => return Err(to_typescript("the text lengths")),
    };
    let text = input.get("text").as_bytes().ok_or_else(|| to_typescript("the texts"))?;
    let total = n.checked_mul(cols).ok_or_else(|| to_typescript("the cells"))?;
    if kinds.len() != total || nums.len() != total || lens.len() != total {
        return Err(to_typescript("the cells do not match the rows"));
    }
    let mut out = Vec::with_capacity(n);
    let mut at = 0usize;
    for r in 0..n {
        let mut row = Vec::with_capacity(cols);
        for c in 0..cols {
            let k = r * cols + c;
            row.push(match kinds[k] {
                0 => Cell::Nothing,
                1 => Cell::Num(nums[k]),
                2 => Cell::Bool(false),
                3 => Cell::Bool(true),
                4 => {
                    let len = lens[k] as usize;
                    let bytes = text.get(at..at + len).ok_or_else(|| to_typescript("the texts run out"))?;
                    at += len;
                    Cell::Text(std::str::from_utf8(bytes).map_err(|_| to_typescript("a text that is not UTF-8"))?.to_string())
                }
                _ => return Err(to_typescript("a cell kind the module does not carry")),
            });
        }
        out.push(row);
    }
    Ok(out)
}

/// Number(x) as JavaScript reads a cell.
fn number_of(c: &Cell) -> f64 {
    match c {
        Cell::Nothing => f64::NAN,
        Cell::Num(n) => *n,
        Cell::Text(s) => js::to_number(s),
        Cell::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
    }
}

/// String(x) as JavaScript writes a cell.
fn string_of(c: &Cell) -> String {
    match c {
        Cell::Nothing => "undefined".into(),
        Cell::Num(n) => js::num_to_string(*n),
        Cell::Text(s) => s.clone(),
        Cell::Bool(b) => if *b { "true" } else { "false" }.into(),
    }
}

/// Whether a cell is truthy in JavaScript.
fn truthy(c: &Cell) -> bool {
    match c {
        Cell::Nothing => false,
        Cell::Num(n) => *n != 0.0 && !n.is_nan(),
        Cell::Text(s) => !s.is_empty(),
        Cell::Bool(b) => *b,
    }
}

/// Twice the ring's signed area, positive anticlockwise (`area2` in write.ts).
fn area2(ring: &[Pt]) -> f64 {
    let n = ring.len();
    let mut a = 0.0;
    for i in 0..n {
        let j = (i + n - 1) % n;
        a += (ring[j].x - ring[i].x) * (ring[j].y + ring[i].y);
    }
    a
}

/// The ring closed, running clockwise (an outline) or anticlockwise (a hole). A ring with no points is a TypeError in
/// the TypeScript, which the module hands back (`ringOf`).
fn ring_of(points: &[Pt], clockwise: bool) -> R<Vec<Pt>> {
    let mut r: Vec<Pt> = if (area2(points) < 0.0) == clockwise { points.to_vec() } else { points.iter().rev().copied().collect() };
    let (a, b) = match (r.first(), r.last()) {
        (Some(a), Some(b)) => (*a, *b),
        _ => return Err(to_typescript("a ring with no points")),
    };
    if a.x != b.x || a.y != b.y {
        r.push(a);
    }
    Ok(r)
}

/// A feature's parts as the file stores them: its points, or its rings and lines (`partsOf`).
fn parts_of(f: &Feature) -> R<Vec<Vec<Pt>>> {
    match f {
        Feature::Point(p) => Ok(vec![p.clone()]),
        Feature::Line(parts) => Ok(parts.clone()),
        Feature::Polygon(polys) => {
            let mut out = Vec::new();
            for (outer, holes) in polys {
                out.push(ring_of(outer, true)?);
                for h in holes {
                    out.push(ring_of(h, false)?);
                }
            }
            Ok(out)
        }
    }
}

/// The DBF field names: letters, digits and _, at most 10, unique (`dbfNames` in write.ts, with the names NFKD-normalized).
fn dbf_names(names: &[String]) -> Vec<String> {
    let mut taken: HashSet<String> = HashSet::new();
    names
        .iter()
        .map(|n| {
            // a character outside \w is one "_" for each UTF-16 unit it has, as the TypeScript's replace makes it
            let mut replaced = String::new();
            for c in n.chars() {
                if c.is_ascii_alphanumeric() || c == '_' {
                    replaced.push(c);
                } else {
                    for _ in 0..c.len_utf16() {
                        replaced.push('_');
                    }
                }
            }
            let trimmed = replaced.trim_matches('_');
            let base: String = if trimmed.is_empty() { "FIELD".into() } else { trimmed.chars().take(10).collect() };
            let mut name = base.clone();
            let mut i: usize = 1;
            while taken.contains(&name.to_uppercase()) {
                let keep = (10usize).saturating_sub(i.to_string().len() + 1);
                name = format!("{}_{}", base.chars().take(keep).collect::<String>(), i);
                i += 1;
            }
            taken.insert(name.to_uppercase());
            name
        })
        .collect()
}

/// Decimals a number needs, at most 8 (`decimalsOf`).
fn decimals_of(n: f64, text: &mut String) -> usize {
    for d in 0..8 {
        text.clear();
        js::push_fixed(text, n, d as u32);
        let back = js::to_number(text);
        if (back - n).abs() <= n.abs() * 1e-12 {
            return d;
        }
    }
    8
}

/// A field's type, length and decimals in the .dbf.
struct Spec {
    ty: u8,
    length: usize,
    decimals: usize,
}

/// The .dbf of `columns` holding `rows`, in UTF-8, with the header dated `ymd` (`dbfTable` in write.ts).
/// A cell's text as JavaScript's String gives it: a text cell borrowed, the others made.
fn cell_text(c: &Cell) -> std::borrow::Cow<'_, str> {
    match c {
        Cell::Text(s) => std::borrow::Cow::Borrowed(s),
        other => std::borrow::Cow::Owned(string_of(other)),
    }
}

fn dbf_table(cols: &[Column], rows: &[Vec<Cell>], ymd: [i64; 3]) -> Vec<u8> {
    let names = dbf_names(&cols.iter().map(|c| c.name.clone()).collect::<Vec<_>>());
    // one buffer for every number's fixed-point text, reused: the table is written number by number
    let mut text = String::with_capacity(32);
    let specs: Vec<Spec> = cols
        .iter()
        .enumerate()
        .map(|(i, c)| {
            // the values present: null and undefined left out
            let values: Vec<&Cell> = rows.iter().filter_map(|r| r.get(i)).filter(|v| !matches!(v, Cell::Nothing)).collect();
            match c.kind {
                Kind::Boolean => Spec { ty: b'L', length: 1, decimals: 0 },
                Kind::Integer | Kind::Number => {
                    let nums: Vec<f64> = values.iter().map(|v| number_of(v)).filter(|n| n.is_finite()).collect();
                    let decimals = if c.kind == Kind::Integer {
                        0
                    } else {
                        nums.iter().map(|&n| decimals_of(n, &mut text)).fold(0, usize::max)
                    };
                    let mut length = 1;
                    for &n in &nums {
                        text.clear();
                        js::push_fixed(&mut text, n, decimals as u32);
                        length = length.max(text.len());
                    }
                    let length = length.min(20);
                    Spec { ty: b'N', length: length.max(decimals + 2), decimals }
                }
                Kind::Text => {
                    let length = values.iter().map(|v| cell_text(v).len()).fold(1, usize::max).min(254);
                    Spec { ty: b'C', length, decimals: 0 }
                }
            }
        })
        .collect();
    let header_size = 32 + 32 * cols.len() + 1;
    let record_size = 1 + specs.iter().map(|s| s.length).sum::<usize>();
    let mut out = vec![0u8; header_size + record_size * rows.len() + 1];
    out[0] = 0x03;
    for (i, v) in ymd.iter().enumerate() {
        out[1 + i] = v.rem_euclid(256) as u8;
    }
    out[4..8].copy_from_slice(&(rows.len() as u32).to_le_bytes());
    out[8..10].copy_from_slice(&(header_size as u16).to_le_bytes());
    out[10..12].copy_from_slice(&(record_size as u16).to_le_bytes());
    for (i, s) in specs.iter().enumerate() {
        let at = 32 + 32 * i;
        let name = names[i].as_bytes();
        out[at..at + name.len()].copy_from_slice(name);
        out[at + 11] = s.ty;
        out[at + 16] = s.length as u8;
        out[at + 17] = s.decimals as u8;
    }
    out[header_size - 1] = 0x0d;
    let nothing = Cell::Nothing;
    for (r, row) in rows.iter().enumerate() {
        let mut at = header_size + r * record_size;
        out[at] = 0x20;
        at += 1;
        for (i, s) in specs.iter().enumerate() {
            let cell_bytes = &mut out[at..at + s.length];
            cell_bytes.fill(0x20);
            let value = row.get(i).unwrap_or(&nothing);
            if !matches!(value, Cell::Nothing) {
                if s.ty == b'L' {
                    cell_bytes[0] = if truthy(value) { 0x54 } else { 0x46 };
                } else if s.ty == b'N' {
                    let n = number_of(value);
                    text.clear();
                    if n.is_finite() {
                        js::push_fixed(&mut text, n, s.decimals as u32);
                    }
                    if text.len() <= s.length {
                        let start = s.length - text.len();
                        cell_bytes[start..start + text.len()].copy_from_slice(text.as_bytes());
                    }
                } else {
                    let bytes = cell_text(value);
                    let bytes = bytes.as_bytes();
                    let mut end = bytes.len().min(s.length);
                    if bytes.len() > s.length {
                        // cut without splitting a character
                        while end > 0 && (bytes[end] & 0xc0) == 0x80 {
                            end -= 1;
                        }
                    }
                    cell_bytes[..end].copy_from_slice(&bytes[..end]);
                }
            }
            at += s.length;
        }
    }
    let last = out.len() - 1;
    out[last] = 0x1a;
    out
}

/// The bounding box of points: x0, y0, x1, y1 (`boxOf`; the empty box is infinite, as the TypeScript's is).
fn box_of(pts: &[Pt]) -> [f64; 4] {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in pts {
        x0 = js::min(x0, p.x);
        y0 = js::min(y0, p.y);
        x1 = js::max(x1, p.x);
        y1 = js::max(y1, p.y);
    }
    [x0, y0, x1, y1]
}

/// A point's height: its z when it is a finite number, else 0 (`heightOf`).
fn height_of(p: &Pt) -> f64 {
    match p.z {
        Some(z) if z.is_finite() => z,
        _ => 0.0,
    }
}

/// JavaScript's Math.min and Math.max over a list, the empty list giving Infinity and -Infinity.
fn min_of(xs: &[f64]) -> f64 {
    xs.iter().fold(f64::INFINITY, |a, &b| js::min(a, b))
}

fn max_of(xs: &[f64]) -> f64 {
    xs.iter().fold(f64::NEG_INFINITY, |a, &b| js::max(a, b))
}

/// The shape type a set is written as (`shapeType`): its Z type when a vertex has a height.
fn shape_type(kind: &str, features: &[Option<Feature>]) -> R<i32> {
    let mut z = false;
    for f in features.iter().flatten() {
        if parts_of(f)?.iter().any(|p| p.iter().any(|q| q.z.is_some())) {
            z = true;
        }
    }
    Ok(match kind {
        "line" => {
            if z {
                13
            } else {
                3
            }
        }
        "polygon" => {
            if z {
                15
            } else {
                5
            }
        }
        _ => {
            let single = features.iter().all(|f| match f {
                None => true,
                Some(Feature::Point(p)) => p.len() == 1,
                Some(_) => false,
            });
            match (single, z) {
                (true, true) => 11,
                (true, false) => 1,
                (false, true) => 18,
                (false, false) => 8,
            }
        }
    })
}

/// The .shp and .shx of the features (`shapefileSet` in write.ts), with the .dbf of their rows and the .cpg.
fn shapefile_set(kind: &str, features: &[Option<Feature>], cols: &[Column], rows_in: &[Vec<Cell>], ymd: [i64; 3]) -> R<Vec<(&'static str, Vec<u8>)>> {
    let ty = shape_type(kind, features)?;
    let z = matches!(ty, 11 | 13 | 15 | 18);
    let mut contents: Vec<Vec<u8>> = Vec::with_capacity(features.len());
    for f in features {
        let Some(f) = f else {
            contents.push(vec![0u8; 4]);
            continue;
        };
        if ty == 1 || ty == 11 {
            // a PointZ carries its Z and its M (NoData)
            let p = match f {
                Feature::Point(p) => p.first().copied(),
                _ => None,
            }
            .ok_or_else(|| to_typescript("a point feature the module does not carry"))?;
            let mut c = vec![0u8; if ty == 11 { 36 } else { 20 }];
            put_i32(&mut c, 0, ty, true);
            put_f64(&mut c, 4, p.x, true);
            put_f64(&mut c, 12, p.y, true);
            if ty == 11 {
                put_f64(&mut c, 20, height_of(&p), true);
                put_f64(&mut c, 28, NO_M, true);
            }
            contents.push(c);
            continue;
        }
        let parts: Vec<Vec<Pt>> = parts_of(f)?.into_iter().filter(|p| !p.is_empty()).collect();
        let flat: Vec<Pt> = parts.iter().flatten().copied().collect();
        let bx = box_of(&flat);
        let multipoint = ty == 8 || ty == 18;
        // a Z type's record holds Z (a range, then a value a vertex) and M (the same, all NoData) after its points
        let n = flat.len();
        let tail = if z { 2 * (16 + 8 * n) } else { 0 };
        let len = (if multipoint { 40 + n * 16 } else { 44 + parts.len() * 4 + n * 16 }) + tail;
        let mut c = vec![0u8; len];
        put_i32(&mut c, 0, ty, true);
        for (i, v) in bx.iter().enumerate() {
            put_f64(&mut c, 4 + i * 8, *v, true);
        }
        let mut at;
        if multipoint {
            put_i32(&mut c, 36, n as i32, true);
            at = 40;
        } else {
            put_i32(&mut c, 36, parts.len() as i32, true);
            put_i32(&mut c, 40, n as i32, true);
            let mut start = 0usize;
            for (i, p) in parts.iter().enumerate() {
                put_i32(&mut c, 44 + i * 4, start as i32, true);
                start += p.len();
            }
            at = 44 + parts.len() * 4;
        }
        for p in &flat {
            put_f64(&mut c, at, p.x, true);
            put_f64(&mut c, at + 8, p.y, true);
            at += 16;
        }
        if z {
            let zs: Vec<f64> = flat.iter().map(height_of).collect();
            put_f64(&mut c, at, min_of(&zs), true);
            put_f64(&mut c, at + 8, max_of(&zs), true);
            for (i, h) in zs.iter().enumerate() {
                put_f64(&mut c, at + 16 + 8 * i, *h, true);
            }
            at += 16 + 8 * n;
            put_f64(&mut c, at, NO_M, true);
            put_f64(&mut c, at + 8, NO_M, true);
            for i in 0..n {
                put_f64(&mut c, at + 16 + 8 * i, NO_M, true);
            }
        }
        contents.push(c);
    }
    // every vertex, for the box and the height range: a point's own list, not a copy of it in a parts list per feature
    let mut all: Vec<Pt> = Vec::with_capacity(features.len());
    for f in features.iter().flatten() {
        match f {
            Feature::Point(p) => all.extend_from_slice(p),
            _ => {
                for p in parts_of(f)? {
                    all.extend(p);
                }
            }
        }
    }
    let bx = if all.is_empty() { [0.0; 4] } else { box_of(&all) };
    let zs: Vec<f64> = all.iter().map(height_of).collect();
    let z_range = if all.is_empty() { [0.0, 0.0] } else { [min_of(&zs), max_of(&zs)] };
    let header = |length: usize| -> Vec<u8> {
        let mut h = vec![0u8; 100];
        put_i32(&mut h, 0, 9994, false);
        put_i32(&mut h, 24, (length / 2) as i32, false);
        put_i32(&mut h, 28, 1000, true);
        put_i32(&mut h, 32, ty, true);
        for (i, v) in bx.iter().enumerate() {
            put_f64(&mut h, 36 + i * 8, *v, true);
        }
        if z {
            // the Z range; the M range is zero, as the M values are NoData
            put_f64(&mut h, 68, z_range[0], true);
            put_f64(&mut h, 76, z_range[1], true);
        }
        h
    };
    let shp_length = 100 + contents.iter().map(|c| 8 + c.len()).sum::<usize>();
    let mut shp = vec![0u8; shp_length];
    let mut shx = vec![0u8; 100 + 8 * contents.len()];
    shp[..100].copy_from_slice(&header(shp_length));
    let shx_length = shx.len();
    shx[..100].copy_from_slice(&header(shx_length));
    let mut at = 100usize;
    for (i, c) in contents.iter().enumerate() {
        put_i32(&mut shp, at, (i + 1) as i32, false);
        put_i32(&mut shp, at + 4, (c.len() / 2) as i32, false);
        shp[at + 8..at + 8 + c.len()].copy_from_slice(c);
        put_i32(&mut shx, 100 + i * 8, (at / 2) as i32, false);
        put_i32(&mut shx, 104 + i * 8, (c.len() / 2) as i32, false);
        at += 8 + c.len();
    }
    Ok(vec![("shp", shp), ("shx", shx), ("dbf", dbf_table(cols, rows_in, ymd)), ("cpg", b"UTF-8".to_vec())])
}

fn put_i32(b: &mut [u8], at: usize, v: i32, little: bool) {
    let bytes = if little { v.to_le_bytes() } else { v.to_be_bytes() };
    b[at..at + 4].copy_from_slice(&bytes);
}

fn put_f64(b: &mut [u8], at: usize, v: f64, little: bool) {
    let bytes = if little { v.to_le_bytes() } else { v.to_be_bytes() };
    b[at..at + 8].copy_from_slice(&bytes);
}

fn ymd_of(v: &Value) -> R<[i64; 3]> {
    let nums = v.nums().ok_or_else(|| to_typescript("the clock's date"))?;
    let mut out = [0i64; 3];
    for (i, slot) in out.iter_mut().enumerate() {
        *slot = *nums.get(i).ok_or_else(|| to_typescript("the clock's date"))? as i64;
    }
    Ok(out)
}

/// shapefileSet(kind, features, columns, rows, ymd) as the module's operation 5.
pub fn set_op(input: &Value) -> R<Value> {
    let kind = input.get("kind").as_str().ok_or_else(|| to_typescript("a kind"))?;
    let structure: Vec<f64> = match input.get("structure") {
        Value::F64s(n) | Value::Nums(n) => n.clone(),
        Value::Arr(a) if a.is_empty() => Vec::new(),
        _ => return Err(to_typescript("the structure")),
    };
    let (xy, z) = match (input.get("xy"), input.get("z")) {
        (Value::F64s(xy), Value::F64s(z)) => (xy, z),
        _ => return Err(to_typescript("the vertices")),
    };
    let zk = input.get("zk").as_bytes().ok_or_else(|| to_typescript("the height flags"))?;
    let features = flat_features(&structure, xy, z, zk)?;
    let cols = columns(input.get("columns"))?;
    let rows_in = flat_rows(input, cols.len())?;
    let ymd = ymd_of(input.get("ymd"))?;
    let parts = shapefile_set(kind, &features, &cols, &rows_in, ymd)?;
    let fields: Vec<(Key, Value)> = parts
        .into_iter()
        .map(|(name, bytes)| (Key::Static(name), Value::Bytes(bytes)))
        .collect();
    Ok(Value::Obj(fields))
}

/// dbfTable(columns, rows, ymd) as the module's operation 6.
pub fn dbf_op(input: &Value) -> R<Value> {
    let cols = columns(input.get("columns"))?;
    let rows_in = rows(input.get("rows"))?;
    let ymd = ymd_of(input.get("ymd"))?;
    Ok(Value::Bytes(dbf_table(&cols, &rows_in, ymd)))
}

/// projectionFile(epsg) as operation 11: the .prj text, or null.
pub fn projection_op(input: &Value) -> R<Value> {
    let epsg = input.at(0).as_f64().ok_or_else(|| to_typescript("an EPSG code that is not a number"))?;
    Ok(match projection_file(epsg) {
        Some(text) => Value::Str(text),
        None => Value::Null,
    })
}

/// write.ts's projectionFile: WGS 84 / UTM zones (32601 to 32660 north, 32701 to 32760 south) and Pseudo-Mercator (3857),
/// each with its authority code; None for any other code.
pub fn projection_file(epsg: f64) -> Option<String> {
    let geographic = r#"GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]"#;
    let metre = r#"UNIT["metre",1,AUTHORITY["EPSG","9001"]],AXIS["Easting",EAST],AXIS["Northing",NORTH]"#;
    if epsg == 3857.0 {
        return Some(format!(
            r#"PROJCS["WGS 84 / Pseudo-Mercator",{geographic},PROJECTION["Mercator_1SP"],PARAMETER["central_meridian",0],PARAMETER["scale_factor",1],PARAMETER["false_easting",0],PARAMETER["false_northing",0],{metre},EXTENSION["PROJ4","+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs"],AUTHORITY["EPSG","3857"]]"#
        ));
    }
    let south = epsg >= 32701.0 && epsg <= 32760.0;
    if !((epsg >= 32601.0 && epsg <= 32660.0) || south) {
        return None;
    }
    let zone = if south { epsg - 32700.0 } else { epsg - 32600.0 };
    // a zone's central meridian: 6 degrees a zone, zone 1 centred on -177
    let meridian = zone * 6.0 - 183.0;
    let hemisphere = if south { "S" } else { "N" };
    let false_northing = if south { "10000000" } else { "0" };
    Some(format!(
        r#"PROJCS["WGS 84 / UTM zone {zone}{hemisphere}",{geographic},PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",{meridian}],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",{false_northing}],{metre},AUTHORITY["EPSG","{code}"]]"#,
        zone = js::num_to_string(zone),
        meridian = js::num_to_string(meridian),
        code = js::num_to_string(epsg),
    ))
}
