//! @rodeo.build/3dtiles's reader (../src/read.ts) step for step: a tileset.json (or a tile, or a zip of a tileset's folder)
//! into a MeshFile Value, the same to the bit. Tiles' glTF content is read by rodeo-gltf; the tileset's tree, transforms,
//! feature tables and placements are here. Hand-overs (`hand`) are the TypeScript's own errors and the values the module
//! cannot give exactly: `call` gives them to the TypeScript, which then reads the file.

use crate::geo::*;
use crate::jsx::*;
use rodeo_codecs::unzip::unzip;
use rodeo_format::json::{self, J};
use rodeo_format::{js, tree, Obj, Value};
use rodeo_gltf::jsx::{decode_uri_component, to_value};
use rodeo_gltf::read::{files_of, parse_gltf_flat};
use std::collections::HashSet;

/// The files picked with a tileset: each path (UTF-16) with its bytes, as the reader's `files` Map has them.
pub type Files<'a> = Option<&'a [(Vec<u16>, &'a [u8])]>;

/// instances per i3dm read; the rest are counted as skipped (each copies the model's parts)
const INSTANCE_CAP: f64 = 2000.0;
/// deepest tileset nesting or composite nesting read
const MAX_DEPTH: usize = 32;
/// above this many metres from the origin a tile's numbers are taken as earth-centred (ECEF)
const ECEF_MIN: f64 = 1e6;
/// how deep JSON and composite nesting is followed before the TypeScript (whose stack is deeper) reads the file
const NEST_LIMIT: usize = 1500;

/// A point of a tree's top level: its place in the piece's frame, and its tag when it has one.
#[derive(Clone)]
pub struct Point {
    pub at: [f64; 3],
    pub tag: Option<Value>,
}

/// A piece of the model: its parts (shared by each instance of a model), its points, and its matrix into the tileset's frame.
struct Piece {
    parts: std::rc::Rc<Vec<Value>>,
    points: Vec<Point>,
    /// a pnts tile's points (x, y, z each, its RTC_CENTER added) and their colours, when it has them
    cloud: Option<(Vec<f64>, Option<Vec<u8>>)>,
    m: Mat,
}

struct Ctx<'a> {
    files: Files<'a>,
    pieces: Vec<Piece>,
    textures: Vec<Value>,
    /// what was left out, by kind, in the order each kind first came
    skipped: Vec<(String, f64)>,
    warnings: Vec<Vec<u16>>,
    /// the points are earth-centred: the model is moved to a local east-north-up frame at `refp`
    geo: bool,
    refp: Option<[f64; 3]>,
    /// the tileset says its glTF is z-up (asset.gltfUpAxis "Z"), so glTF content is not turned
    up_z: bool,
    depth: usize,
    /// the nested tilesets being walked, by their key in `files`: one found again inside itself is not walked again
    walking: Vec<&'a [u16]>,
}

impl<'a> Ctx<'a> {
    fn new(files: Files<'a>) -> Ctx<'a> {
        Ctx { files, pieces: Vec::new(), textures: Vec::new(), skipped: Vec::new(), warnings: Vec::new(), geo: false, refp: None, up_z: false, depth: 0, walking: Vec::new() }
    }
}

fn skip(ctx: &mut Ctx, kind: &str, n: f64) {
    match ctx.skipped.iter_mut().find(|(k, _)| k == kind) {
        Some(slot) => slot.1 += n,
        None => ctx.skipped.push((kind.to_string(), n)),
    }
}

fn warn(ctx: &mut Ctx, msg: Vec<u16>) {
    ctx.warnings.push(msg);
}

/// A number as JavaScript prints it in a message.
fn num(n: f64) -> Vec<u16> {
    u(&js::num_to_string(n))
}

/// The count a file gives (`Number(x ?? 0)`), as the reader uses it: a whole number, no less than zero (a fraction or a
/// negative count pushes undefined past the data, so it is cut to what the file can hold; NaN is no instance).
fn count_of(x: f64) -> f64 {
    if x.is_nan() || x < 0.0 {
        0.0
    } else {
        x.floor()
    }
}

// ---- files and paths ----

fn dir_of(path: &[u16]) -> Vec<u16> {
    match path.iter().rposition(|&c| c == b'/' as u16) {
        Some(i) => path[..i].to_vec(),
        None => Vec::new(),
    }
}

/// `s.split(sep)` on units, the empty pieces included.
fn split(s: &[u16], sep: u16) -> Vec<&[u16]> {
    s.split(|&c| c == sep).collect()
}

/// A path relative to a directory, with . and .. resolved; a URI's query or fragment is dropped.
fn join_path(dir: &[u16], uri: &[u16]) -> Vec<u16> {
    let cut = uri.iter().position(|&c| c == b'?' as u16 || c == b'#' as u16).unwrap_or(uri.len());
    let clean: Vec<u16> = uri[..cut].iter().map(|&c| if c == b'\\' as u16 { b'/' as u16 } else { c }).collect();
    let slash = b'/' as u16;
    let mut parts: Vec<&[u16]> = Vec::new();
    if !(clean.first() == Some(&slash) || dir.is_empty()) {
        parts.extend(split(dir, slash));
    }
    parts.extend(split(&clean, slash));
    let mut out: Vec<&[u16]> = Vec::new();
    for p in parts {
        if p.is_empty() || p == [b'.' as u16] {
            continue;
        }
        if p == [b'.' as u16, b'.' as u16] {
            out.pop();
        } else {
            out.push(p);
        }
    }
    let mut joined = Vec::new();
    for (i, p) in out.iter().enumerate() {
        if i > 0 {
            joined.push(slash);
        }
        joined.extend_from_slice(p);
    }
    joined
}

/// A file by its path within the tileset, or by its name among the files given beside it (as glTF's external files are).
fn lookup<'a>(files: Files<'a>, path: &[u16]) -> Option<&'a [u8]> {
    lookup_key(files, path).map(|(_, b)| b)
}

/// The key in `files` a path finds (the path as written, lower-cased, or its file name) and its bytes.
fn lookup_key<'a>(files: Files<'a>, path: &[u16]) -> Option<(&'a [u16], &'a [u8])> {
    let files = files?;
    let decoded = decode_uri_component(path).unwrap_or_else(|| path.to_vec());
    let base = lower(split(&decoded, b'/' as u16).last().copied().unwrap_or(decoded.as_slice()));
    let find = |k: &[u16]| files.iter().find(|(name, _)| name.as_slice() == k).map(|(name, b)| (name.as_slice(), *b));
    find(&decoded).or_else(|| find(&lower(&decoded))).or_else(|| find(&base))
}

// ---- reading helpers ----

/// The tile's magic: its first four bytes, or none when it is shorter.
fn magic(bytes: &[u8]) -> &[u8] {
    if bytes.len() >= 4 {
        &bytes[..4]
    } else {
        &[]
    }
}

fn u32_at(b: &[u8], at: usize) -> f64 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) as f64
}

/// the `count` uint32 fields after a tile's 4-byte magic (version, byteLength, the section lengths)
fn header_of(bytes: &[u8], count: usize) -> R<Vec<f64>> {
    if bytes.len() < 4 + 4 * count {
        return Err(u("the tile is shorter than its header"));
    }
    Ok((0..count).map(|i| u32_at(bytes, 4 + 4 * i)).collect())
}

/// jsonOf: the bytes as JSON (empty is {}; NULs at the end and the spaces around the text are dropped).
fn json_of(bytes: &[u8]) -> R<J> {
    if bytes.is_empty() {
        return Ok(J::Obj(Vec::new()));
    }
    let text = js::decode_utf8(bytes);
    let t = js::trim(text.trim_end_matches('\0'));
    let t = if t.is_empty() { "{}" } else { t };
    let units: Vec<u16> = t.encode_utf16().collect();
    json::parse(&units).ok_or_else(|| hand("a JSON syntax error"))
}

/// The glTF's JSON chunk, to see which extensions it uses (a byte search: the names are ASCII, which decoding keeps).
fn glb_uses_extension(glb: &[u8], ext: &str) -> bool {
    if glb.len() < 20 || u32_at(glb, 0) != 0x46546c67 as f64 {
        return false;
    }
    let n = u32_at(glb, 12);
    let text = js::subarray(glb, 20.0, 20.0 + n);
    text.windows(ext.len()).any(|w| w == ext.as_bytes())
}

/// Column `name` of a feature table's binary section: `comps` values of `ty` per item, from the byte offset the table's
/// JSON gives it, or None when the table does not hold it.
#[derive(Clone, Copy)]
enum Ty {
    F32,
    U16,
    U8,
}

fn column(ft: &J, name: &str, dv: &[u8], n: f64, ty: Ty, comps: f64) -> R<Option<Vec<f64>>> {
    let spec = match get(ft, name)? {
        Some(s @ (J::Obj(_) | J::Arr(_))) => s,
        _ => return Ok(None),
    };
    let size = match ty {
        Ty::F32 => 4.0,
        Ty::U16 => 2.0,
        Ty::U8 => 1.0,
    };
    let base = number_or_zero(get(spec, "byteOffset")?);
    let total = n * comps * size;
    if !(base >= 0.0) || base + total > dv.len() as f64 {
        return Err(u(&format!("{name} runs past the feature table")));
    }
    let count = (n * comps) as usize;
    let mut out = vec![0.0f64; count];
    for (i, slot) in out.iter_mut().enumerate() {
        let at = (base + i as f64 * size).floor() as usize;
        *slot = match ty {
            Ty::F32 => f32::from_le_bytes([dv[at], dv[at + 1], dv[at + 2], dv[at + 3]]) as f64,
            Ty::U16 => u16::from_le_bytes([dv[at], dv[at + 1]]) as f64,
            Ty::U8 => dv[at] as f64,
        };
    }
    Ok(Some(out))
}

// ---- the glTF's tree, as a Value ----

/// A Value's numbers (a plain number[], or an array of numbers); a missing item is NaN, as JavaScript reads it.
fn nums_of(v: &Value) -> Vec<f64> {
    match v {
        Value::Nums(n) => n.clone(),
        Value::Arr(items) => items.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect(),
        _ => Vec::new(),
    }
}

fn at_or_nan(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

fn put(kv: &mut Vec<(rodeo_format::Key, Value)>, key: &'static str, val: Value) {
    match kv.iter_mut().find(|(k, _)| k.as_str() == key) {
        Some(slot) => slot.1 = val,
        None => kv.push((rodeo_format::Key::Static(key), val)),
    }
}

/// A Value object's key, Undefined when there is none.
fn field<'v>(v: &'v Value, key: &str) -> &'v Value {
    v.get(key)
}

/// A part's faces held flat, as the glTF reader answers them: its corners' numbers (xyz) and where each face starts in
/// them (starts, one more at the end). A part without them has no faces.
fn flat_of(v: &Value) -> (&[f64], &[u32]) {
    static NO_STARTS: [u32; 1] = [0];
    let xyz: &[f64] = match field(v, "xyz") {
        Value::F64s(x) => x,
        _ => &[],
    };
    let starts: &[u32] = match field(v, "starts") {
        Value::U32s(s) => s,
        _ => &NO_STARTS,
    };
    (xyz, starts)
}

/// A face's corners placed by a 12-number placement, in reverse order when `flip` (format's placeCorners), appended to
/// `out`: the same numbers as the face's, each placed; a length that is not whole corners leaves NaN for the rest.
fn place_into(out: &mut Vec<f64>, f: &[f64], m: &[f64; 12], flip: bool) {
    let n = f.len() / 3;
    let at = out.len();
    out.resize(at + f.len(), f64::NAN);
    for i in 0..n {
        let j = 3 * if flip { n - 1 - i } else { i };
        let (x, y, z) = (f[j], f[j + 1], f[j + 2]);
        out[at + 3 * i] = x * m[0] + y * m[3] + z * m[6] + m[9];
        out[at + 3 * i + 1] = x * m[1] + y * m[4] + z * m[7] + m[10];
        out[at + 3 * i + 2] = x * m[2] + y * m[5] + z * m[8] + m[11];
    }
}

/// a after b, both placements of 12 numbers (format's compose).
fn compose(a: &[f64; 12], b: &[f64; 12]) -> [f64; 12] {
    let mut m = [0.0f64; 12];
    for r in 0..4 {
        let (x, y, z) = (b[3 * r], b[3 * r + 1], b[3 * r + 2]);
        for k in 0..3 {
            m[3 * r + k] = x * a[k] + y * a[3 + k] + z * a[6 + k] + if r == 3 { a[9 + k] } else { 0.0 };
        }
    }
    m
}

fn twelve(v: &Value) -> [f64; 12] {
    let n = nums_of(v);
    let mut out = [f64::NAN; 12];
    for (i, slot) in out.iter_mut().enumerate() {
        *slot = at_or_nan(&n, i);
    }
    out
}

/// unfoldTree (format's): a tree's parts, each placed through the instances holding it (its corners in reverse where a
/// placement mirrors), grouped by the top-level group holding it.
fn unfold(tree_v: &Value) -> Vec<Value> {
    let symbols: &[Value] = match field(tree_v, "symbols") {
        Value::Arr(s) => s,
        _ => &[],
    };
    let mut out = Vec::new();
    walk(field(tree_v, "top"), None, None, 0, symbols, &mut out);
    out
}

fn walk(node: &Value, m: Option<[f64; 12]>, group: Option<Value>, depth: usize, symbols: &[Value], out: &mut Vec<Value>) {
    let flip = m.map_or(false, |m| tree::det3(&m) < 0.0);
    if let Value::Arr(parts) = field(node, "parts") {
        for p in parts {
            let (xyz, starts) = flat_of(p);
            let placed: Vec<f64> = match &m {
                Some(m) => {
                    let mut out = Vec::with_capacity(xyz.len());
                    for w in starts.windows(2) {
                        place_into(&mut out, &xyz[w[0] as usize..w[1] as usize], m, flip);
                    }
                    out
                }
                None => xyz.to_vec(),
            };
            let mut part = p.clone();
            if let Value::Obj(kv) = &mut part {
                put(kv, "xyz", Value::F64s(placed));
                put(kv, "starts", Value::U32s(starts.to_vec()));
                if let Some(g) = &group {
                    put(kv, "group", g.clone());
                }
            }
            out.push(part);
        }
    }
    if let Value::Arr(groups) = field(node, "groups") {
        for g in groups {
            let name = match &group {
                Some(gr) => Some(gr.clone()),
                None => match field(g, "name") {
                    Value::Undefined => None,
                    n => Some(n.clone()),
                },
            };
            walk(g, m, name, depth, symbols, out);
        }
    }
    if let Value::Arr(instances) = field(node, "instances") {
        for i in instances {
            let idx = js::index_of(field(i, "symbol").as_f64().unwrap_or(f64::NAN), symbols.len());
            let Some(idx) = idx else { continue };
            if depth >= symbols.len() {
                continue;
            }
            let mi = twelve(field(i, "matrix"));
            let next = match &m {
                Some(m) => compose(m, &mi),
                None => mi,
            };
            walk(field(&symbols[idx], "content"), Some(next), group.clone(), depth + 1, symbols, out);
        }
    }
}

/// A parsed glTF's piece: its parts (textures offset by `off`), and the points of its tree's top.
fn add_gltf<'a>(gltf: &Value, m: Mat, ctx: &mut Ctx<'a>) {
    if let Value::Obj(kv) = gltf {
        if let Some((_, Value::Obj(sk))) = kv.iter().find(|(k, _)| k == "skipped") {
            for (k, v) in sk {
                skip(ctx, k, v.as_f64().unwrap_or(f64::NAN));
            }
        }
    }
    if let Value::Arr(ws) = field(gltf, "warnings") {
        for w in ws {
            if let Some(units) = units_of_value(w) {
                warn(ctx, units);
            }
        }
    }
    let off = ctx.textures.len() as f64;
    if let Value::Arr(ts) = field(gltf, "textures") {
        ctx.textures.extend(ts.iter().cloned());
    }
    let tex = |p: &Value| texture_offset(p, off);
    let tree_v = field(gltf, "tree");
    if !tree_v.is_undefined() {
        let parts: Vec<Value> = unfold(tree_v).iter().map(tex).collect();
        let top = field(tree_v, "top");
        let points: Vec<Point> = match field(top, "points") {
            Value::Arr(qs) => qs.iter().map(point_of).collect(),
            _ => Vec::new(),
        };
        if let Value::Arr(lines) = field(top, "lines") {
            if !lines.is_empty() {
                skip(ctx, "line", lines.len() as f64);
            }
        }
        ctx.pieces.push(Piece { parts: std::rc::Rc::new(parts), points, cloud: None, m });
        // a glTF's point clouds (3D Tiles 1.1 point tiles) join the pnts tiles' cloud
        if let Value::Arr(cs) = field(top, "clouds") {
            for c in cs {
                let xyz = match field(c, "xyz") {
                    Value::F64s(v) | Value::Nums(v) => v.clone(),
                    _ => Vec::new(),
                };
                let rgb = match field(c, "rgb") {
                    Value::Bytes(b) => Some(b.clone()),
                    _ => None,
                };
                ctx.pieces.push(Piece { parts: std::rc::Rc::new(Vec::new()), points: Vec::new(), cloud: Some((xyz, rgb)), m });
            }
        }
        return;
    }
    let parts: Vec<Value> = match field(gltf, "parts") {
        Value::Arr(ps) => ps.iter().map(tex).collect(),
        _ => Vec::new(),
    };
    ctx.pieces.push(Piece { parts: std::rc::Rc::new(parts), points: Vec::new(), cloud: None, m });
}

/// A tree point (`{ at, tag }`) as a Point: its position and its tag when it has one.
fn point_of(q: &Value) -> Point {
    let at = nums_of(field(q, "at"));
    let tag = match field(q, "tag") {
        Value::Undefined => None,
        t => Some(t.clone()),
    };
    Point { at: [at_or_nan(&at, 0), at_or_nan(&at, 1), at_or_nan(&at, 2)], tag }
}

/// `p.texture === undefined ? p : {...p, texture: p.texture + off}`.
fn texture_offset(p: &Value, off: f64) -> Value {
    match field(p, "texture") {
        Value::Undefined => p.clone(),
        Value::Num(t) => {
            let mut q = p.clone();
            if let Value::Obj(kv) = &mut q {
                put(kv, "texture", Value::Num(t + off));
            }
            q
        }
        _ => p.clone(),
    }
}

/// The turn a glTF's parts need before the tileset's matrix: y-up to z-up, unless the tileset says z-up or the model is a
/// z-up tree.
fn turn_of(gltf: &Value, ctx: &Ctx) -> Mat {
    if !field(gltf, "tree").is_undefined() || ctx.up_z {
        I4
    } else {
        Y_TO_Z
    }
}

/// The parsed glTF of bytes (no files beside it), as the Value.
fn gltf_of(bytes: &[u8]) -> R<Value> {
    parse_gltf_flat(bytes, None, false).map_err(|e| u(&e))
}

// ---- contents ----

fn read_b3dm<'a>(bytes: &'a [u8], path: &[u16], m: &Mat, ctx: &mut Ctx<'a>) -> R<()> {
    if bytes.len() < 28 {
        return Err(cat(&[path, &u(" is shorter than a b3dm header")]));
    }
    let h = header_of(bytes, 6)?;
    let (version, byte_length, fj, fbn, bj, bb) = (h[0], h[1], h[2], h[3], h[4], h[5]);
    if version != 1.0 {
        warn(ctx, cat(&[path, &u(": b3dm version "), &num(version), &u(" read as version 1")]));
    }
    let ft_start = 28.0;
    let glb_start = ft_start + fj + fbn + bj + bb;
    let len = bytes.len() as f64;
    if glb_start > len {
        return Err(cat(&[path, &u(": the b3dm's sections run past its end")]));
    }
    let ft = json_of(js::subarray(bytes, ft_start, ft_start + fj))?;
    let rtc = vec3(get(&ft, "RTC_CENTER")?).unwrap_or([0.0, 0.0, 0.0]);
    let end = if byte_length != 0.0 { byte_length.min(len) } else { len };
    let glb = js::subarray(bytes, glb_start, end.min(len));
    if magic(glb) != b"glTF" {
        return Err(cat(&[path, &u(": the b3dm holds no binary glTF")]));
    }
    if glb_uses_extension(glb, "KHR_draco_mesh_compression") {
        warn(ctx, cat(&[path, &u(": Draco-compressed glTF is not decoded")]));
    }
    let gltf = gltf_of(glb)?;
    let t = translation(rtc[0], rtc[1], rtc[2]);
    let model = mul(m, &mul(&t, &turn_of(&gltf, ctx)));
    add_gltf(&gltf, model, ctx);
    Ok(())
}

fn read_i3dm<'a>(bytes: &'a [u8], path: &[u16], m: &Mat, ctx: &mut Ctx<'a>) -> R<()> {
    if bytes.len() < 32 {
        return Err(cat(&[path, &u(" is shorter than an i3dm header")]));
    }
    let h = header_of(bytes, 7)?;
    let (version, byte_length, fj, fbn, bj, bb, format) = (h[0], h[1], h[2], h[3], h[4], h[5], h[6]);
    if version != 1.0 {
        warn(ctx, cat(&[path, &u(": i3dm version "), &num(version), &u(" read as version 1")]));
    }
    let ft_start = 32.0;
    let ft_bin = ft_start + fj;
    let body_start = ft_bin + fbn + bj + bb;
    let len = bytes.len() as f64;
    if body_start > len {
        return Err(cat(&[path, &u(": the i3dm's sections run past its end")]));
    }
    let ft = json_of(js::subarray(bytes, ft_start, ft_bin))?;
    let n = count_of(number_or_zero(get(&ft, "INSTANCES_LENGTH")?));
    let dv = js::subarray(bytes, ft_bin, ft_bin + fbn);
    let rtc = vec3(get(&ft, "RTC_CENTER")?).unwrap_or([0.0, 0.0, 0.0]);
    let enu = matches!(get(&ft, "EAST_NORTH_UP")?, Some(J::Bool(true)));

    // the model: a glTF in the body (format 1), or a URI to one (format 0), looked up among the files given
    let end = if byte_length != 0.0 { byte_length.min(len) } else { len };
    let body = js::subarray(bytes, body_start, end.min(len));
    let gltf = if format == 1.0 {
        if glb_uses_extension(body, "KHR_draco_mesh_compression") {
            warn(ctx, cat(&[path, &u(": Draco-compressed glTF is not decoded")]));
        }
        gltf_of(body)?
    } else {
        let text = js::decode_utf8(body);
        let uri: Vec<u16> = js::trim(text.trim_end_matches('\0')).encode_utf16().collect();
        let joined = join_path(&dir_of(path), &uri);
        match lookup(ctx.files, &joined) {
            None => {
                skip(ctx, "tile", 1.0);
                warn(ctx, cat(&[path, &u(": its model "), &uri, &u(" is not among the files")]));
                return Ok(());
            }
            Some(found) => parse_gltf_flat(found, ctx.files, false).map_err(|e| u(&e))?,
        }
    };

    // where each instance is: POSITION (float32), else POSITION_QUANTIZED within the quantized volume
    let pos = column(&ft, "POSITION", dv, n, Ty::F32, 3.0)?;
    let q = column(&ft, "POSITION_QUANTIZED", dv, n, Ty::U16, 3.0)?;
    let q_off = vec3(get(&ft, "QUANTIZED_VOLUME_OFFSET")?);
    let q_scale = vec3(get(&ft, "QUANTIZED_VOLUME_SCALE")?);
    let up = column(&ft, "NORMAL_UP", dv, n, Ty::F32, 3.0)?;
    let right = column(&ft, "NORMAL_RIGHT", dv, n, Ty::F32, 3.0)?;
    let up_oct = column(&ft, "NORMAL_UP_OCT32P", dv, n, Ty::U16, 2.0)?;
    let right_oct = column(&ft, "NORMAL_RIGHT_OCT32P", dv, n, Ty::U16, 2.0)?;
    let scale = column(&ft, "SCALE", dv, n, Ty::F32, 1.0)?;
    let scale_nu = column(&ft, "SCALE_NON_UNIFORM", dv, n, Ty::F32, 3.0)?;
    let quantized = match (&q, &q_off, &q_scale) {
        (Some(_), Some(_), Some(_)) => true,
        _ => false,
    };
    if pos.is_none() && !quantized {
        skip(ctx, "instance", n);
        warn(ctx, cat(&[path, &u(": no POSITION or POSITION_QUANTIZED, so no instance is placed")]));
        return Ok(());
    }
    let count = n.min(INSTANCE_CAP);
    if count < n {
        skip(ctx, "instance", n - count);
        warn(ctx, cat(&[path, &u(": kept the first "), &num(count), &u(" of "), &num(n), &u(" instances")]));
    }
    let off = ctx.textures.len() as f64;
    if let Value::Arr(ts) = field(&gltf, "textures") {
        ctx.textures.extend(ts.iter().cloned());
    }
    if let Value::Obj(kv) = field(&gltf, "skipped") {
        for (k, v) in kv {
            skip(ctx, k, v.as_f64().unwrap_or(f64::NAN) * count);
        }
    }
    // the model's parts once; each instance copies them under its own matrix
    let tex = |p: &Value| texture_offset(p, off);
    let (parts, z_up_model) = if !field(&gltf, "tree").is_undefined() {
        (unfold(field(&gltf, "tree")).iter().map(tex).collect::<Vec<Value>>(), true)
    } else {
        (
            match field(&gltf, "parts") {
                Value::Arr(ps) => ps.iter().map(tex).collect(),
                _ => Vec::new(),
            },
            false,
        )
    };
    let parts = std::rc::Rc::new(parts);

    for i in 0..count as usize {
        let p = match (&pos, &q, &q_off, &q_scale) {
            (Some(pos), _, _, _) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]],
            (None, Some(q), Some(qo), Some(qs)) => {
                [(q[i * 3] / 65535.0) * qs[0] + qo[0], (q[i * 3 + 1] / 65535.0) * qs[1] + qo[1], (q[i * 3 + 2] / 65535.0) * qs[2] + qo[2]]
            }
            _ => unreachable_quantized(),
        };
        let t = [p[0] + rtc[0], p[1] + rtc[1], p[2] + rtc[2]];
        let s = match &scale {
            Some(sc) => sc[i],
            None => 1.0,
        };
        let sn = match &scale_nu {
            Some(v) => [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]],
            None => [1.0, 1.0, 1.0],
        };
        let sm: Mat = [s * sn[0], 0.0, 0.0, 0.0, 0.0, s * sn[1], 0.0, 0.0, 0.0, 0.0, s * sn[2], 0.0, 0.0, 0.0, 0.0, 1.0];

        let mut uv: Option<([f64; 3], [f64; 3])> = None;
        if let (Some(up), Some(right)) = (&up, &right) {
            uv = Some(([up[i * 3], up[i * 3 + 1], up[i * 3 + 2]], [right[i * 3], right[i * 3 + 1], right[i * 3 + 2]]));
        } else if let (Some(uo), Some(ro)) = (&up_oct, &right_oct) {
            uv = Some((oct_decode(uo[i * 2], uo[i * 2 + 1]), oct_decode(ro[i * 2], ro[i * 2 + 1])));
        }
        let instance: Mat = if let Some((u_v, r_v)) = uv {
            let ux = unit(u_v);
            let rx = unit(r_v);
            let inner = mul(&translation(t[0], t[1], t[2]), &mul(&columns(rx, ux, cross(rx, ux)), &sm));
            mul(m, &inner)
        } else if enu && ctx.geo {
            // the instance's place in the tileset frame, its east-north-up frame there, and the scale
            let world = apply_point(m, t[0], t[1], t[2]);
            mul(&translation(world[0], world[1], world[2]), &mul(&enu_basis(world), &sm))
        } else {
            // no orientation: the model's y is up (the glTF turn), or it is already z-up when it has lines or points
            let turn = if z_up_model || ctx.up_z { I4 } else { Y_TO_Z };
            mul(m, &mul(&translation(t[0], t[1], t[2]), &mul(&turn, &sm)))
        };
        ctx.pieces.push(Piece { parts: parts.clone(), points: Vec::new(), cloud: None, m: instance });
    }
    Ok(())
}

/// The quantized arms of an instance's position, reached only when the quantized volume is all there.
fn unreachable_quantized() -> [f64; 3] {
    [f64::NAN, f64::NAN, f64::NAN]
}

/// byteOf: a colour channel's value as a byte, rounded and held to 0..255 (NaN is 0, as a Uint8Array stores it).
fn byte_of(x: f64) -> u8 {
    let c = js::min(255.0, js::max(0.0, js::round(x)));
    if c.is_nan() {
        0
    } else {
        c as u8
    }
}

/// colourOf: a pnts tile's point colours, as the spec ranks them: RGBA (its alpha left out), RGB, RGB565 (5, 6 and 5
/// bits), or the one CONSTANT_RGBA for every point; None when the table has none of them.
fn colour_of(ft: &J, dv: &[u8], n: f64) -> R<Option<Vec<u8>>> {
    let rgba = column(ft, "RGBA", dv, n, Ty::U8, 4.0)?;
    let rgb = if rgba.is_some() { None } else { column(ft, "RGB", dv, n, Ty::U8, 3.0)? };
    let rgb565 = if rgba.is_some() || rgb.is_some() { None } else { column(ft, "RGB565", dv, n, Ty::U16, 1.0)? };
    let constant = vec3(get(ft, "CONSTANT_RGBA")?);
    if rgba.is_none() && rgb.is_none() && rgb565.is_none() && constant.is_none() {
        return Ok(None);
    }
    let cnt = n as usize;
    let mut out = vec![0u8; cnt * 3];
    for i in 0..cnt {
        for k in 0..3 {
            let v = if let Some(a) = &rgba {
                a[i * 4 + k]
            } else if let Some(a) = &rgb {
                a[i * 3 + k]
            } else if let Some(a) = &rgb565 {
                let x = a[i];
                match k {
                    0 => ((x / 2048.0).floor() % 32.0) * (255.0 / 31.0),
                    1 => ((x / 32.0).floor() % 64.0) * (255.0 / 63.0),
                    _ => (x % 32.0) * (255.0 / 31.0),
                }
            } else {
                constant.map_or(f64::NAN, |c| c[k])
            };
            out[i * 3 + k] = byte_of(v);
        }
    }
    Ok(Some(out))
}

fn read_pnts<'a>(bytes: &'a [u8], path: &[u16], m: &Mat, ctx: &mut Ctx<'a>) -> R<()> {
    if bytes.len() < 28 {
        return Err(cat(&[path, &u(" is shorter than a pnts header")]));
    }
    let h = header_of(bytes, 6)?;
    let (version, byte_length, fj, fbn) = (h[0], h[1], h[2], h[3]);
    if version != 1.0 {
        warn(ctx, cat(&[path, &u(": pnts version "), &num(version), &u(" read as version 1")]));
    }
    let ft_start = 28.0;
    let ft_bin = ft_start + fj;
    if ft_bin + fbn > bytes.len() as f64 {
        return Err(cat(&[path, &u(": the pnts's feature table runs past its end")]));
    }
    let ft = json_of(js::subarray(bytes, ft_start, ft_bin))?;
    let n = count_of(number_or_zero(get(&ft, "POINTS_LENGTH")?));
    let dv = js::subarray(bytes, ft_bin, ft_bin + fbn);
    let rtc = vec3(get(&ft, "RTC_CENTER")?).unwrap_or([0.0, 0.0, 0.0]);
    let pos = column(&ft, "POSITION", dv, n, Ty::F32, 3.0)?;
    let q = column(&ft, "POSITION_QUANTIZED", dv, n, Ty::U16, 3.0)?;
    let q_off = vec3(get(&ft, "QUANTIZED_VOLUME_OFFSET")?);
    let q_scale = vec3(get(&ft, "QUANTIZED_VOLUME_SCALE")?);
    let quantized = matches!((&q, &q_off, &q_scale), (Some(_), Some(_), Some(_)));
    if pos.is_none() && !quantized {
        skip(ctx, "point", n);
        warn(ctx, cat(&[path, &u(": no POSITION or POSITION_QUANTIZED, so no points")]));
        return Ok(());
    }
    let cnt = n as usize;
    let mut xyz = vec![0.0f64; cnt * 3];
    for i in 0..cnt {
        for k in 0..3 {
            let v = match (&pos, &q, &q_off, &q_scale) {
                (Some(pos), _, _, _) => pos[i * 3 + k],
                (None, Some(q), Some(qo), Some(qs)) => (q[i * 3 + k] / 65535.0) * qs[k] + qo[k],
                _ => f64::NAN,
            };
            xyz[i * 3 + k] = rtc[k] + v;
        }
    }
    let rgb = colour_of(&ft, dv, n)?;
    ctx.pieces.push(Piece { parts: std::rc::Rc::new(Vec::new()), points: Vec::new(), cloud: Some((xyz, rgb)), m: *m });
    if version != 1.0 || byte_length == 0.0 {
        warn(ctx, cat(&[path, &u(": pnts version "), &num(version), &u(" read as version 1")]));
    }
    Ok(())
}

fn read_cmpt<'a>(bytes: &'a [u8], path: &[u16], m: &Mat, ctx: &mut Ctx<'a>) -> R<()> {
    if bytes.len() < 16 {
        return Err(cat(&[path, &u(" is shorter than a cmpt header")]));
    }
    let tiles = u32_at(bytes, 12);
    let len = bytes.len() as f64;
    let mut at = 16.0f64;
    let mut i = 0.0f64;
    while i < tiles && at + 12.0 <= len {
        let ilen = u32_at(bytes, at as usize + 8);
        if ilen < 12.0 || at + ilen > len {
            warn(ctx, cat(&[path, &u(": inner tile "), &num(i), &u(" runs past the composite")]));
            skip(ctx, "tile", 1.0);
            break;
        }
        let inner = js::subarray(bytes, at, at + ilen);
        let name = cat(&[path, &u("#"), &num(i)]);
        read_content(inner, &name, m, ctx)?;
        // each inner tile starts on an 8-byte boundary (its padding is after its byteLength)
        at += (ilen / 8.0).ceil() * 8.0;
        i += 1.0;
    }
    Ok(())
}

/// One tile's content by its magic: b3dm, i3dm, pnts, cmpt, or a binary glTF (1.1 glb content).
fn read_content<'a>(bytes: &'a [u8], path: &[u16], m: &Mat, ctx: &mut Ctx<'a>) -> R<()> {
    if ctx.depth > MAX_DEPTH {
        skip(ctx, "tile", 1.0);
        warn(ctx, cat(&[path, &u(": nested too deep")]));
        return Ok(());
    }
    ctx.depth += 1;
    let r = match magic(bytes) {
        b"b3dm" => read_b3dm(bytes, path, m, ctx),
        b"i3dm" => read_i3dm(bytes, path, m, ctx),
        b"pnts" => read_pnts(bytes, path, m, ctx),
        b"cmpt" => read_cmpt(bytes, path, m, ctx),
        b"glTF" => gltf_of(bytes).map(|gltf| {
            let t = mul(m, &turn_of(&gltf, ctx));
            add_gltf(&gltf, t, ctx);
        }),
        _ => Err(cat(&[path, &u(" is not a 3D Tiles tile")])),
    };
    ctx.depth -= 1;
    r
}

// ---- the tileset tree ----

struct Leaf {
    path: Vec<u16>,
    m: Mat,
}

/// The URIs a tile's content names (`contents`, or `content`), each as the `uri` or the `url` it gives.
fn content_uris(tile: &J) -> R<Vec<Vec<u16>>> {
    let one = |c: Option<&J>| -> R<Vec<Vec<u16>>> {
        let Some(c @ J::Obj(_)) = c else { return Ok(Vec::new()) };
        let uri = get(c, "uri")?;
        let picked = match uri {
            None | Some(J::Null) => get(c, "url")?,
            other => other,
        };
        Ok(match picked {
            Some(J::Str(s)) => vec![s.clone()],
            _ => Vec::new(),
        })
    };
    if let Some(items) = arr_of(get(tile, "contents")?) {
        let mut out = Vec::new();
        for it in items {
            out.extend(one(Some(it))?);
        }
        return Ok(out);
    }
    one(get(tile, "content")?)
}

/// The content leaves under a tile, each with its matrix into the tileset frame. Under REPLACE a tile's content gives way
/// to its children's, so the finest level is read; under ADD every level is kept (the tile's own content too).
fn leaves_of<'a>(tile: &J, parent_m: &Mat, parent_add: bool, dir: &[u16], ctx: &mut Ctx<'a>, out: &mut Vec<Leaf>, nest: usize) -> R<()> {
    if ctx.depth > MAX_DEPTH {
        skip(ctx, "tile", 1.0);
        warn(ctx, u("a tileset nests too deep"));
        return Ok(());
    }
    if nest > NEST_LIMIT {
        return Err(hand("a tileset nests too deep for the stack"));
    }
    let own_m = match get(tile, "transform")? {
        Some(J::Arr(t)) if t.len() == 16 => {
            let mut a = [0.0f64; 16];
            for (slot, x) in a.iter_mut().zip(t.iter()) {
                *slot = number_of(x);
            }
            a
        }
        _ => I4,
    };
    let m = mul(parent_m, &own_m);
    let add = match get(tile, "refine")? {
        Some(J::Str(s)) => upper_is_add(s),
        _ => parent_add,
    };
    if truthy(get(tile, "implicitTiling")?) {
        skip(ctx, "implicit tile", 1.0);
        warn(ctx, u("implicit tiling (3DTILES_implicit_tiling) is not walked"));
    }
    let mut own: Vec<Leaf> = Vec::new();
    for uri in content_uris(tile)? {
        let path = join_path(dir, &uri);
        if lower(&path).ends_with(&u(".json")) {
            let Some((key, sub)) = lookup_key(ctx.files, &path) else {
                skip(ctx, "tile", 1.0);
                warn(ctx, cat(&[&path, &u(" is not among the files")]));
                continue;
            };
            // a tileset found again inside itself (by its path, or by its name standing in for a missing one) is walked
            // once: walking it again would repeat it to the depth limit, many times over with more than one such content
            if ctx.walking.contains(&key) {
                skip(ctx, "tile", 1.0);
                warn(ctx, cat(&[&path, &u(" is a tileset within itself")]));
                continue;
            }
            ctx.walking.push(key);
            ctx.depth += 1;
            let r = sub_tileset(sub, &m, add, &path, ctx, &mut own, nest);
            ctx.depth -= 1;
            ctx.walking.pop();
            r?;
        } else {
            own.push(Leaf { path, m });
        }
    }
    let children: Vec<&J> = match arr_of(get(tile, "children")?) {
        Some(cs) => cs.iter().collect(),
        None => Vec::new(),
    };
    if children.is_empty() {
        out.extend(own);
        return Ok(());
    }
    let mut kids: Vec<Leaf> = Vec::new();
    for c in children {
        leaves_of(c, &m, add, dir, ctx, &mut kids, nest + 1)?;
    }
    if add {
        out.extend(own);
        out.extend(kids);
    } else if !kids.is_empty() {
        out.extend(kids);
    } else {
        out.extend(own);
    }
    Ok(())
}

/// A nested tileset (a content that is another tileset.json): its root's leaves, walked from its own folder.
fn sub_tileset<'a>(sub: &[u8], m: &Mat, add: bool, path: &[u16], ctx: &mut Ctx<'a>, own: &mut Vec<Leaf>, nest: usize) -> R<()> {
    let j = json_of(sub)?;
    let root = get(&j, "root")?;
    if truthy(root) {
        if let Some(root) = root {
            leaves_of(root, m, add, &dir_of(path), ctx, own, nest + 1)?;
        }
    }
    Ok(())
}

/// The tileset's frame: whether it is earth-centred, and the point the model is moved to the origin at.
fn frame_of(root: &J, root_m: &Mat) -> R<(bool, Option<[f64; 3]>)> {
    let empty = J::Obj(Vec::new());
    let bv = match get(root, "boundingVolume")? {
        None | Some(J::Null) => &empty,
        Some(v) => v,
    };
    if let Some(r) = arr_of(get(bv, "region")?) {
        if r.len() >= 6 {
            let r: Vec<f64> = r.iter().take(6).map(number_of).collect();
            let lon = (r[0] + r[2]) / 2.0;
            let lat = (r[1] + r[3]) / 2.0;
            let h = (r[4] + r[5]) / 2.0;
            return Ok((true, Some(ecef_of(lon, lat, h))));
        }
    }
    let mut c: Option<[f64; 3]> = None;
    if let Some(b) = arr_of(get(bv, "box")?) {
        if b.len() >= 3 {
            c = Some([number_of(&b[0]), number_of(&b[1]), number_of(&b[2])]);
        }
    }
    if let Some(s) = arr_of(get(bv, "sphere")?) {
        if s.len() >= 3 {
            c = Some([number_of(&s[0]), number_of(&s[1]), number_of(&s[2])]);
        }
    }
    let at = match c {
        Some(c) => apply_point(root_m, c[0], c[1], c[2]),
        None => apply_point(root_m, 0.0, 0.0, 0.0),
    };
    if magnitude(at) > ECEF_MIN {
        Ok((true, Some(at)))
    } else {
        Ok((false, None))
    }
}

// ---- finishing ----

/// The tree's parts and points, placed, and the MeshFile's value.
fn finish(ctx: &mut Ctx, name: &[u16]) -> R<Value> {
    if ctx.pieces.is_empty() && ctx.skipped.is_empty() {
        return Err(cat(&[name, &u(": no tile content was found")]));
    }
    let mut l: Option<Mat> = None;
    if ctx.geo {
        let mut refp = ctx.refp;
        if refp.is_none() {
            // no bounding volume to centre on: the middle of the content's box
            let (mut x0, mut y0, mut z0) = (f64::INFINITY, f64::INFINITY, f64::INFINITY);
            let (mut x1, mut y1, mut z1) = (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
            for p in &ctx.pieces {
                for part in p.parts.iter() {
                    let (xyz, starts) = flat_of(part);
                    for wd in starts.windows(2) {
                        let f = &xyz[wd[0] as usize..wd[1] as usize];
                        let mut i = 0;
                        while i + 2 < f.len() {
                            let w = apply_point(&p.m, f[i], f[i + 1], f[i + 2]);
                            x0 = js::min(x0, w[0]);
                            y0 = js::min(y0, w[1]);
                            z0 = js::min(z0, w[2]);
                            x1 = js::max(x1, w[0]);
                            y1 = js::max(y1, w[1]);
                            z1 = js::max(z1, w[2]);
                            i += 3;
                        }
                    }
                }
            }
            if x0.is_finite() {
                refp = Some([(x0 + x1) / 2.0, (y0 + y1) / 2.0, (z0 + z1) / 2.0]);
            }
        }
        if let Some(r) = refp {
            l = Some(enu_matrix(r));
        }
    }
    let mut parts: Vec<Value> = Vec::new();
    let mut points: Vec<Value> = Vec::new();
    // the pnts tiles' points come in as one cloud, placed, coloured where tiles have colours (white where one has none),
    // every n-th point past the point-cloud object's limit
    let mut total = 0.0f64;
    let mut coloured = false;
    for p in &ctx.pieces {
        if let Some((xyz, rgb)) = &p.cloud {
            total += (xyz.len() / 3) as f64;
            if rgb.is_some() {
                coloured = true;
            }
        }
    }
    let stride = cloud_stride(total, CLOUD_POINTS_MAX);
    if stride > 1.0 {
        let w = u(&format!("kept 1 in {} of the {} points", js::num_to_string(stride), grouped(&js::num_to_string(total))));
        warn(ctx, w);
    }
    let kept = (total / stride).ceil() as usize;
    let mut cloud_xyz: Vec<f64> = Vec::with_capacity(kept * 3);
    let mut cloud_rgb: Option<Vec<u8>> = if coloured { Some(Vec::with_capacity(kept * 3)) } else { None };
    let mut seen = 0.0f64;
    for p in &ctx.pieces {
        let mm = match &l {
            Some(l) => mul(l, &p.m),
            None => p.m,
        };
        if let Some((xyz, rgb)) = &p.cloud {
            let mut i = 0;
            while i + 2 < xyz.len() {
                if seen % stride == 0.0 {
                    let w = apply_point(&mm, xyz[i], xyz[i + 1], xyz[i + 2]);
                    cloud_xyz.extend_from_slice(&w[..3]);
                    if let Some(out) = cloud_rgb.as_mut() {
                        match rgb {
                            Some(c) => out.extend_from_slice(&c[i..i + 3]),
                            None => out.extend_from_slice(&[255, 255, 255]),
                        }
                    }
                }
                seen += 1.0;
                i += 3;
            }
        }
        for part in p.parts.iter() {
            let (xyz, starts) = flat_of(part);
            let mut placed: Vec<f64> = Vec::with_capacity(xyz.len());
            for wd in starts.windows(2) {
                xform_into(&mut placed, &xyz[wd[0] as usize..wd[1] as usize], &mm);
            }
            let mut q = part.clone();
            if let Value::Obj(kv) = &mut q {
                put(kv, "xyz", Value::F64s(placed));
                put(kv, "starts", Value::U32s(starts.to_vec()));
            }
            parts.push(q);
        }
        for q in &p.points {
            let at = apply_point(&mm, q.at[0], q.at[1], q.at[2]);
            let mut o = Obj::new().set("at", Value::Nums(at.to_vec()));
            if let Some(t) = &q.tag {
                o = o.set("tag", t.clone());
            }
            points.push(o.into());
        }
    }
    let has_cloud = total > 0.0;
    if parts.is_empty() && points.is_empty() && !has_cloud {
        let kinds: Vec<String> = ctx.skipped.iter().map(|(k, v)| format!("{} {}", js::num_to_string(*v), k)).collect();
        return Err(cat(&[name, &u(&format!(": no tile could be read ({})", kinds.join(", ")))]));
    }
    if ctx.geo {
        warn(ctx, u("tiles are earth-centred: moved to a local east-north-up frame at their centre"));
    }
    let mut skipped = Obj::new();
    for (k, v) in &ctx.skipped {
        skipped = skipped.set(k, *v);
    }
    let mut common = Obj::new().set("skipped", skipped).set("frame", Obj::new().set("mm", 1000.0).set("yUp", false));
    if !ctx.textures.is_empty() {
        common = common.set("textures", Value::Arr(ctx.textures.clone()));
    }
    if !ctx.warnings.is_empty() {
        let mut seen: HashSet<&Vec<u16>> = HashSet::new();
        let unique: Vec<Value> = ctx.warnings.iter().filter(|w| seen.insert(*w)).map(|w| to_value(w)).collect();
        common = common.set("warnings", Value::Arr(unique));
    }
    if !points.is_empty() || has_cloud {
        let mut top = Obj::new().set("parts", Value::Arr(parts)).set("groups", Value::Arr(Vec::new())).set("instances", Value::Arr(Vec::new()));
        if !points.is_empty() {
            top.put("points", Value::Arr(points));
        }
        if has_cloud {
            let mut c = Obj::new().set("xyz", Value::F64s(cloud_xyz));
            if let Some(v) = cloud_rgb {
                c.put("rgb", Value::Bytes(v));
            }
            top.put("clouds", Value::Arr(vec![c.set("tag", "Points").set("name", "Points").into()]));
        }
        let tree_v = Obj::new().set("symbols", Value::Arr(Vec::new())).set("top", top);
        return Ok(common.set("parts", Value::Arr(Vec::new())).set("tree", tree_v).into());
    }
    Ok(common.set("parts", Value::Arr(parts)).into())
}

/// `xformFlat`: a face's corners through a placement (x, y, z triples), appended to `out`; a length that is not whole
/// corners leaves NaN for the rest, as xformFlat does.
fn xform_into(out: &mut Vec<f64>, f: &[f64], m: &Mat) {
    let at = out.len();
    out.resize(at + f.len(), f64::NAN);
    let mut i = 0;
    while i + 2 < f.len() {
        let w = apply_point(m, f[i], f[i + 1], f[i + 2]);
        out[at + i] = w[0];
        out[at + i + 1] = w[1];
        out[at + i + 2] = w[2];
        i += 3;
    }
}

/// rtcOf: a lone tile's RTC_CENTER, read from its feature table without decoding the content.
fn rtc_of(bytes: &[u8], nest: usize) -> R<Option<[f64; 3]>> {
    if nest > NEST_LIMIT {
        return Err(hand("a composite nests too deep for the stack"));
    }
    let mg = magic(bytes);
    if mg == b"cmpt" {
        if bytes.len() < 20 {
            return Ok(None);
        }
        // the TypeScript's DataView reads at 24 here, which is past the end of a composite under 28 bytes: it throws
        if bytes.len() < 28 {
            return Err(hand("Offset is outside the bounds of the DataView"));
        }
        let len = u32_at(bytes, 16 + 8) as f64;
        return if len >= 12.0 && 16.0 + len <= bytes.len() as f64 {
            rtc_of(js::subarray(bytes, 16.0, 16.0 + len), nest + 1)
        } else {
            Ok(None)
        };
    }
    let header = if mg == b"i3dm" {
        32
    } else if mg == b"b3dm" || mg == b"pnts" {
        28
    } else {
        0
    };
    if header == 0 || bytes.len() < header {
        return Ok(None);
    }
    let fj = u32_at(bytes, 12) as f64;
    let ft = json_of(js::subarray(bytes, header as f64, header as f64 + fj))?;
    Ok(vec3(get(&ft, "RTC_CENTER")?))
}

/// A 3D Tiles file as a MeshFile: a tileset.json (its tiles read and walked), or one tile (.b3dm, .i3dm, .pnts, .cmpt) or
/// a binary glTF. `files` are the other files picked with it, the tileset's tiles among them, found by their path in the
/// tileset (or by their name). Earth-centred tiles come in at their centre, z up, in metres.
pub fn read_tiles3d_units<'a>(bytes: &'a [u8], name: &[u16], files: Files<'a>) -> R<Value> {
    let mut ctx = Ctx::new(files);
    let mg = magic(bytes);
    let known: [&[u8]; 5] = [b"b3dm", b"i3dm", b"pnts", b"cmpt", b"glTF"];
    if known.contains(&mg) {
        if let Some(rtc) = rtc_of(bytes, 0)? {
            if magnitude(rtc) > ECEF_MIN {
                ctx.geo = true;
                ctx.refp = Some(rtc);
            }
        }
        read_content(bytes, name, &I4, &mut ctx)?;
        return finish(&mut ctx, name);
    }
    let head = &bytes[..bytes.len().min(4096)];
    let text = js::decode_utf8(head);
    if !js::trim_start(&text).starts_with('{') {
        return Err(cat(&[name, &u(" is not a 3D Tiles tileset or tile")]));
    }
    let json_v = json_of(bytes)?;
    let asset_v = match get(&json_v, "asset")? {
        None | Some(J::Null) => J::Obj(Vec::new()),
        Some(a) => a.clone(),
    };
    if let Some(v) = str_of(get(&asset_v, "version")?) {
        let ok = v.len() >= 3 && v[0] == b'1' as u16 && v[1] == b'.' as u16 && (v[2] == b'0' as u16 || v[2] == b'1' as u16);
        if !ok {
            warn(&mut ctx, cat(&[&u("tileset version "), v, &u(" read as 1.0 or 1.1")]));
        }
    }
    ctx.up_z = matches!(str_of(get(&asset_v, "gltfUpAxis")?), Some(s) if is(s, "Z"));
    let root = match get(&json_v, "root")? {
        Some(r) if truthy(Some(r)) => r,
        _ => return Err(cat(&[name, &u(" has no root tile")])),
    };
    let root_m = match get(root, "transform")? {
        Some(J::Arr(t)) if t.len() == 16 => {
            let mut a = [0.0f64; 16];
            for (slot, x) in a.iter_mut().zip(t.iter()) {
                *slot = number_of(x);
            }
            a
        }
        _ => I4,
    };
    let frame = frame_of(root, &root_m)?;
    ctx.geo = frame.0;
    ctx.refp = frame.1;
    let mut leaves: Vec<Leaf> = Vec::new();
    leaves_of(root, &I4, false, &dir_of(name), &mut ctx, &mut leaves, 0)?;
    for leaf in &leaves {
        let Some(tile_bytes) = lookup(files, &leaf.path) else {
            skip(&mut ctx, "tile", 1.0);
            warn(&mut ctx, cat(&[&leaf.path, &u(" is not among the files")]));
            continue;
        };
        if let Err(e) = read_content(tile_bytes, &leaf.path, &leaf.m, &mut ctx) {
            if is_hand(&e) {
                return Err(e);
            }
            skip(&mut ctx, "tile", 1.0);
            warn(&mut ctx, cat(&[&leaf.path, &u(": "), &e]));
        }
    }
    finish(&mut ctx, name)
}

/// A zipped tileset folder: its tileset.json (the one nearest the top) read with every other entry as its files, by
/// their paths from the tileset's folder, so tiles of the same name in different folders are told apart.
pub fn read_tiles3d_zip_units(bytes: &[u8], name: &[u16]) -> R<Value> {
    let zip = unzip(bytes).map_err(|e| u(&e))?;
    let names: Vec<String> = zip.names().iter().map(|s| s.to_string()).collect();
    let is_tileset = |p: &str| {
        let lower = p.to_ascii_lowercase();
        lower == "tileset.json" || lower.ends_with("/tileset.json")
    };
    let mut tilesets: Vec<usize> = (0..names.len()).filter(|&i| is_tileset(&names[i])).collect();
    tilesets.sort_by_key(|&i| names[i].matches('/').count());
    let Some(&top) = tilesets.first() else {
        return Err(cat(&[name, &u(" has no tileset.json in it")]));
    };
    let top_name = &names[top];
    let dir = &top_name[..top_name.len() - "tileset.json".len()];
    // the Map of the folder's files, by their paths from the tileset's folder; a repeated key keeps its place, not its first value
    let mut keys: Vec<Vec<u16>> = Vec::new();
    let mut datas: Vec<Vec<u8>> = Vec::new();
    let mut index: std::collections::HashMap<Vec<u16>, usize> = std::collections::HashMap::new();
    for (i, path) in names.iter().enumerate() {
        if path.ends_with('/') {
            continue;
        }
        let key: Vec<u16> = u(if path.starts_with(dir) { &path[dir.len()..] } else { path });
        let data = zip.read_at(i).map_err(|e| u(&e))?;
        match index.get(&key) {
            Some(&k) => datas[k] = data,
            None => {
                index.insert(key.clone(), keys.len());
                keys.push(key);
                datas.push(data);
            }
        }
    }
    let top_bytes = zip.read_at(top).map_err(|e| u(&e))?;
    let files: Vec<(Vec<u16>, &[u8])> = keys.into_iter().zip(datas.iter().map(|d| d.as_slice())).collect();
    read_tiles3d_units(&top_bytes, name, Some(files.as_slice()))
}

/// read.ts's readTiles3d, for Rust programs: the MeshFile Value of a 3D Tiles file (`files`: the others picked with it).
pub fn read_tiles3d(bytes: &[u8], name: &str, files: Option<&[(Vec<u16>, &[u8])]>) -> Result<Value, String> {
    read_tiles3d_units(bytes, &u(name), files).map_err(|e| message_of(&e))
}

/// read.ts's readTiles3dZip, for Rust programs.
pub fn read_tiles3d_zip(bytes: &[u8], name: &str) -> Result<Value, String> {
    read_tiles3d_zip_units(bytes, &u(name)).map_err(|e| message_of(&e))
}

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 readTiles3d([bytes, name, files]), 1 readTiles3dZip([bytes, name]).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    let name = units_of_value(input.at(1)).unwrap_or_default();
    let result = match op {
        0 => {
            let files = files_of(input.at(2));
            read_tiles3d_units(bytes, &name, files.as_deref())
        }
        1 => read_tiles3d_zip_units(bytes, &name),
        _ => return Err(format!("no operation {op}")),
    };
    result.map_err(|e| message_of(&e))
}

/// `n.toLocaleString("en")` for a whole number's text: its digits in threes.
fn grouped(digits: &str) -> String {
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// mesh.ts's CLOUD_POINTS_MAX: the most points a reader brings in from one file's clouds; past it, 1 in n. Each reader of
/// clouds holds its own copy (not rodeo-format), so a change to it rebuilds only their modules.
const CLOUD_POINTS_MAX: f64 = 40_000_000.0;

/// mesh.ts's cloudStride: the 1-in-n stride that keeps at most `max` of `n` points (1 when they all fit).
fn cloud_stride(n: f64, max: f64) -> f64 {
    rodeo_format::js::max(1.0, (n / max).ceil())
}
