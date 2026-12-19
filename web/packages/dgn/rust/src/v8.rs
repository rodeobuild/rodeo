//! The V8 reader's own decoders, step for step: dgnV8Header.ts (the revision and its zlib head), dgnV8Mesh.ts (the mesh
//! records and their faces) and dgnV8Sheet.ts (the sheet headers of the model storages). Inflating is rodeo_codecs' flate
//! (the same rules as codecs' TypeScript inflate: trailing bytes ignored, no adler check); the compound file is rodeo_codecs'
//! cfb.

use rodeo_codecs::cfb::read_compound_file;
use rodeo_codecs::flate::inflate;
use rodeo_format::wasm::{encoded, le_bytes};
use rodeo_format::{text, Obj, Value};

/// Where the zlib stream starts in the Dgn~H stream.
const ZLIB_AT: usize = 20;
/// Where the revision sits in the inflated stream, and how long the inflated stream must be to hold it.
const REVISION_AT: usize = 280;
const MIN_INFLATED: usize = REVISION_AT + 4;

/// The sheet's plot-area and scale candidates (dgnV8Sheet.ts), and how close a double must be to match one.
const PLOT_AREA: [f64; 2] = [1374.99725, 874.99825];
const SCALE: f64 = 1000.0 / 48.0;
const TOLERANCE: f64 = 0.001;

fn u32_at(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn f64_at(b: &[u8], at: usize) -> f64 {
    let mut a = [0u8; 8];
    a.copy_from_slice(&b[at..at + 8]);
    f64::from_le_bytes(a)
}

/// revisionOfInflated: the u32 at byte 280, or None when the stream is too short to hold one.
pub fn revision_of_inflated(b: &[u8]) -> Option<u32> {
    if b.len() < MIN_INFLATED {
        return None;
    }
    Some(u32_at(b, REVISION_AT))
}

/// readDgnV8Revision's body: the revision of a file's Dgn~H stream, None where it states none (no stream, a damaged one
/// or one too short to hold it). Never fails.
pub fn read_dgn_v8_revision(bytes: &[u8]) -> Result<Option<u32>, String> {
    let Ok(streams) = read_compound_file(bytes) else { return Ok(None) };
    let Some(i) = (0..streams.len()).find(|&i| streams.name(i) == "Dgn~H") else { return Ok(None) };
    let Ok(dgn_h) = streams.read_at(i) else { return Ok(None) };
    if dgn_h.len() <= ZLIB_AT || dgn_h[ZLIB_AT] != 0x78 {
        return Ok(None);
    }
    match inflate(&dgn_h[ZLIB_AT..]) {
        Ok(inflated) => Ok(revision_of_inflated(&inflated)),
        Err(_) => Ok(None),
    }
}

/// inflateZlibHead: exactly the first `want` bytes of the inflated zlib data. The inflate's error when the data is damaged,
/// and the TypeScript's message when it ends before `want` bytes.
pub fn inflate_zlib_head(zlib: &[u8], want: usize) -> Result<Vec<u8>, String> {
    let out = inflate(zlib)?;
    if out.len() < want {
        return Err("the zlib data ends before the revision".into());
    }
    Ok(out[..want].to_vec())
}

/// meshStyleOf: the u32 at byte 108, or None when the record is shorter than 112 bytes.
pub fn mesh_style_of(b: &[u8]) -> Option<u32> {
    if b.len() < 112 {
        return None;
    }
    Some(u32_at(b, 108))
}

/// matrixTagOf: the u32 at byte 116, or None when the record is shorter than 120 bytes.
pub fn matrix_tag_of(b: &[u8]) -> Option<u32> {
    if b.len() < 120 {
        return None;
    }
    Some(u32_at(b, 116))
}

/// valuesOf: a matrix data element's values (its type 103 doubles or 102 integers), or None when its size does not match
/// its count. Integers are read as i32, as the TypeScript's getInt32 reads them.
pub fn values_of(type_code: f64, b: &[u8]) -> Option<Vec<f64>> {
    let width = if type_code == 103.0 { 8 } else { 4 };
    if b.len() < 124 {
        return None;
    }
    let size = b.len() - 124;
    let count = u32_at(b, 104) as usize;
    if size % width != 0 || size / width != count {
        return None;
    }
    Some(
        (0..count)
            .map(|i| {
                if width == 8 {
                    f64_at(b, 120 + i * 8)
                } else {
                    let at = 120 + i * 4;
                    i32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) as f64
                }
            })
            .collect(),
    )
}

/// The item of a JavaScript array at index `i`: NaN (undefined, once divided) where the index is not one it holds.
fn at(list: &[f64], i: f64) -> f64 {
    if i >= 0.0 && i.fract() == 0.0 && (i as usize) < list.len() {
        list[i as usize]
    } else {
        f64::NAN
    }
}

/// Closes the face being read: a run of three or more vertices that names none missing is a face, its corner count and its
/// corners' x, y, z (in master units) appended; any other run is counted in `bad`.
fn close_run(run: &mut Vec<f64>, broken: &mut bool, coords: &[f64], uor_per_master: f64, corners: &mut Vec<u32>, xyz: &mut Vec<f64>, bad: &mut usize) {
    if run.is_empty() && !*broken {
        return;
    }
    if run.len() >= 3 && !*broken {
        corners.push(run.len() as u32);
        for &v in run.iter() {
            let base = (v - 1.0) * 3.0;
            xyz.push(at(coords, base) / uor_per_master);
            xyz.push(at(coords, base + 1.0) / uor_per_master);
            xyz.push(at(coords, base + 2.0) / uor_per_master);
        }
    } else {
        *bad += 1;
    }
    run.clear();
    *broken = false;
}

/// The faces of a face loop list over vertex coordinates, flat: each face's corner count and its corners' x, y, z in master
/// units, face after face. Returns how many faces were left out.
pub fn faces_flat(loops: &[f64], coords: &[f64], uor_per_master: f64, corners: &mut Vec<u32>, xyz: &mut Vec<f64>) -> usize {
    let vertices = coords.len() as f64 / 3.0;
    let mut bad = 0usize;
    let mut run: Vec<f64> = Vec::new();
    let mut broken = false;
    for &raw in loops {
        if raw == 0.0 {
            close_run(&mut run, &mut broken, coords, uor_per_master, corners, xyz, &mut bad);
            continue;
        }
        let v = raw.abs();
        if v > vertices {
            broken = true;
        }
        run.push(v);
    }
    // a face not ended by its 0 at the list's end is still read as a face
    close_run(&mut run, &mut broken, coords, uor_per_master, corners, xyz, &mut bad);
    bad
}

/// facesOf: the faces of a face loop list over vertex coordinates (x, y, z in UORs), each a flat x, y, z list in master
/// units. A face naming a vertex the list does not hold, or of fewer than three corners, is counted in `bad`.
pub fn faces_of(loops: &[f64], coords: &[f64], uor_per_master: f64) -> (Vec<Vec<f64>>, usize) {
    let mut corners = Vec::new();
    let mut xyz = Vec::new();
    let bad = faces_flat(loops, coords, uor_per_master, &mut corners, &mut xyz);
    let mut faces = Vec::with_capacity(corners.len());
    let mut start = 0usize;
    for &c in &corners {
        let n = 3 * c as usize;
        faces.push(xyz[start..start + n].to_vec());
        start += n;
    }
    (faces, bad)
}

/// One matrix data element as readV8MeshSurfaces sees it: its tag from its matrix header, its type and its bytes.
pub struct MatrixList<'a> {
    pub tag: Option<f64>,
    pub ty: f64,
    pub bytes: &'a [u8],
}

/// One mesh: its style from its mesh header (None when it had none) and its lists in file order.
pub struct Mesh<'a> {
    pub style: Option<f64>,
    pub lists: Vec<MatrixList<'a>>,
}

/// readV8MeshSurfaces, flat: each surface's mesh index and face count, each face's corner count, every corner's x, y, z in
/// master units, and how many were left out.
#[derive(Default)]
pub struct SurfacesFlat {
    pub mesh: Vec<u32>,
    pub faces: Vec<u32>,
    pub corners: Vec<u32>,
    pub xyz: Vec<f64>,
    pub skipped: usize,
}

/// readV8MeshSurfaces (dgnV8Mesh.ts): the surfaces of the meshes, in master units (`uor_per_master` UORs to one). A mesh of
/// indexed face loops gives one surface from its vertex coordinates (tag 2) and its face loops (tag 1). A mesh of another
/// style, one missing either list, or one whose list sizes don't match their counts, is counted as skipped.
pub fn read_v8_mesh_flat(meshes: &[Mesh], uor_per_master: f64) -> SurfacesFlat {
    let mut out = SurfacesFlat::default();
    if !(uor_per_master > 0.0) || !uor_per_master.is_finite() {
        out.skipped = meshes.len();
        return out;
    }
    for (index, mesh) in meshes.iter().enumerate() {
        let vertex_list = mesh.lists.iter().find(|l| l.tag == Some(2.0) && l.ty == 103.0);
        let loop_list = mesh.lists.iter().find(|l| l.tag == Some(1.0) && l.ty == 102.0);
        let coords = vertex_list.and_then(|l| values_of(l.ty, l.bytes));
        let loops = loop_list.and_then(|l| values_of(l.ty, l.bytes));
        let (Some(coords), Some(loops)) = (coords, loops) else {
            out.skipped += 1;
            continue;
        };
        if mesh.style != Some(1.0) || coords.len() % 3 != 0 || !coords.iter().all(|v| v.is_finite()) {
            out.skipped += 1;
            continue;
        }
        let before = out.corners.len();
        out.skipped += faces_flat(&loops, &coords, uor_per_master, &mut out.corners, &mut out.xyz);
        let n = out.corners.len() - before;
        if n > 0 {
            out.mesh.push(index as u32);
            out.faces.push(n as u32);
        }
    }
    out
}

fn put_u32s(out: &mut Vec<u8>, xs: &[u32]) {
    out.push(13);
    out.extend_from_slice(&(xs.len() as u32).to_le_bytes());
    match le_bytes(xs) {
        Some(b) => out.extend_from_slice(b),
        None => xs.iter().for_each(|x| out.extend_from_slice(&x.to_le_bytes())),
    }
}

fn put_f64s(out: &mut Vec<u8>, xs: &[f64]) {
    out.push(11);
    out.extend_from_slice(&(xs.len() as u32).to_le_bytes());
    match le_bytes(xs) {
        Some(b) => out.extend_from_slice(b),
        None => xs.iter().for_each(|x| out.extend_from_slice(&x.to_le_bytes())),
    }
}

/// The surfaces as value.rs writes them, flat: an array of five, [mesh indexes, faces per surface, corners per face, every
/// corner's x, y, z, skipped]. The TypeScript (dgnV8Mesh.ts, v8MeshReadOf) rebuilds the surfaces from these.
fn flat_answer(f: &SurfacesFlat) -> Vec<u8> {
    let size = 5 + (5 + 4 * f.mesh.len()) + (5 + 4 * f.faces.len()) + (5 + 4 * f.corners.len()) + (5 + 8 * f.xyz.len()) + 5;
    let mut out: Vec<u8> = Vec::with_capacity(size);
    out.push(6);
    out.extend_from_slice(&5u32.to_le_bytes());
    put_u32s(&mut out, &f.mesh);
    put_u32s(&mut out, &f.faces);
    put_u32s(&mut out, &f.corners);
    put_f64s(&mut out, &f.xyz);
    if f.skipped <= i32::MAX as usize {
        out.push(17);
        out.extend_from_slice(&(f.skipped as i32).to_le_bytes());
    } else {
        out.push(4);
        out.extend_from_slice(&(f.skipped as f64).to_le_bytes());
    }
    out
}

/// One sheet header (dgnV8Sheet.ts's SheetHeader): the storage, the inflated length, the paper name and the candidate
/// doubles, each as (offset, value).
pub struct SheetHeader {
    pub storage: String,
    pub length: usize,
    pub paper: Option<String>,
    pub plot_area: Vec<(f64, f64)>,
    pub scale: Vec<(f64, f64)>,
}

/// The end of a PAPER match (`(?:ANSI|ARCH|ISO) [A-Z0-9]+ \([^)\x00-\x1f]{1,40}\)`) that starts at `i`, if there is one.
/// Matched byte by byte: windows-1252 and Latin-1 both keep every byte from 0x20 up as a character the class admits.
fn paper_at(b: &[u8], i: usize) -> Option<usize> {
    let rest = &b[i..];
    let alt = if rest.starts_with(b"ANSI") || rest.starts_with(b"ARCH") {
        4
    } else if rest.starts_with(b"ISO") {
        3
    } else {
        return None;
    };
    let mut j = i + alt;
    if b.get(j) != Some(&b' ') {
        return None;
    }
    j += 1;
    let start = j;
    while j < b.len() && (b[j].is_ascii_uppercase() || b[j].is_ascii_digit()) {
        j += 1;
    }
    if j == start || b.get(j) != Some(&b' ') || b.get(j + 1) != Some(&b'(') {
        return None;
    }
    j += 2;
    let content = j;
    while j < b.len() && b[j] != b')' && b[j] >= 0x20 {
        j += 1;
    }
    let len = j - content;
    if !(1..=40).contains(&len) || b.get(j) != Some(&b')') {
        return None;
    }
    Some(j + 1)
}

/// The paper name of an inflated header: the first match of PAPER, read as windows-1252 (decodeLatin1).
fn paper_of(b: &[u8]) -> Option<String> {
    (0..b.len()).find_map(|i| paper_at(b, i).map(|end| text::decode_latin1(&b[i..end])))
}

/// headerOf: the fields of one inflated header.
pub fn header_of(storage: &str, inflated: &[u8]) -> SheetHeader {
    let mut plot_area = Vec::new();
    let mut scale = Vec::new();
    let mut off = 0usize;
    while off + 8 <= inflated.len() {
        let v = f64_at(inflated, off);
        if v.is_finite() {
            if (v - PLOT_AREA[0]).abs() < TOLERANCE || (v - PLOT_AREA[1]).abs() < TOLERANCE {
                plot_area.push((off as f64, v));
            } else if (v - SCALE).abs() < TOLERANCE {
                scale.push((off as f64, v));
            }
        }
        off += 8;
    }
    SheetHeader { storage: storage.to_string(), length: inflated.len(), paper: paper_of(inflated), plot_area, scale }
}

/// The storage of a model header's path, `Dgn-Md/#NNNNNN/Dgn~Mh` (the regex `^Dgn-Md\/(#\d+)\/Dgn~Mh$`).
fn model_storage(name: &str) -> Option<String> {
    let digits = name.strip_prefix("Dgn-Md/#")?.strip_suffix("/Dgn~Mh")?;
    if !digits.is_empty() && digits.bytes().all(|c| c.is_ascii_digit()) {
        Some(format!("#{digits}"))
    } else {
        None
    }
}

/// sheetHeadersOf: one header per model storage with a Dgn~Mh stream, sorted by storage. A header that will not read or
/// inflate gives a length of zero and no fields. Err when the file is not a compound file (its message).
pub fn sheet_headers_of(bytes: &[u8]) -> Result<Vec<SheetHeader>, String> {
    let streams = read_compound_file(bytes)?;
    let mut out = Vec::new();
    for i in 0..streams.len() {
        let Some(storage) = model_storage(&streams.name(i)) else { continue };
        let inflated = streams.read_at(i).ok().and_then(|zlib| inflate(&zlib).ok());
        match inflated {
            Some(inflated) => out.push(header_of(&storage, &inflated)),
            None => out.push(SheetHeader { storage, length: 0, paper: None, plot_area: Vec::new(), scale: Vec::new() }),
        }
    }
    out.sort_by(|a, b| a.storage.as_bytes().cmp(b.storage.as_bytes()));
    Ok(out)
}

// ---- the operations (dgn.wasm, through lib.rs) ----------------------------------------------------------------------

fn pairs_value(pairs: &[(f64, f64)]) -> Value {
    Value::Arr(pairs.iter().map(|&(offset, value)| Value::from(Obj::new().set("offset", offset).set("value", value))).collect())
}

fn header_value(h: &SheetHeader) -> Value {
    Value::from(
        Obj::new()
            .set("storage", h.storage.as_str())
            .set("length", h.length as f64)
            .set("paper", match &h.paper {
                Some(p) => Value::Str(p.clone()),
                None => Value::Null,
            })
            .set("plotArea", pairs_value(&h.plot_area))
            .set("scale", pairs_value(&h.scale)),
    )
}

fn opt_num(v: Option<u32>) -> Value {
    match v {
        Some(n) => Value::Num(n as f64),
        None => Value::Null,
    }
}

/// The meshes an operation is given: each { style, lists: [{ tag, type, bytes }] }, in an array.
fn matrix_lists_of(lists: &Value) -> Vec<MatrixList<'_>> {
    lists
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|l| MatrixList { tag: l.get("tag").as_f64(), ty: l.get("type").as_f64().unwrap_or(f64::NAN), bytes: l.get("bytes").as_bytes().unwrap_or(&[]) })
        .collect()
}

fn meshes_of(meshes: &Value) -> Vec<Mesh<'_>> {
    meshes
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|m| Mesh { style: m.get("style").as_f64(), lists: matrix_lists_of(m.get("lists")) })
        .collect()
}

/// The operations of this module: 40 readDgnV8Revision, 41 readV8MeshSurfaces, 42 sheetHeadersOf, 43 inflateZlibHead,
/// 44 revisionOfInflated, 55 meshStyleOf, 56 matrixTagOf, 57 valuesOf, 58 facesOf, 59 headerOf. Each has its own function,
/// so a first call compiles only the operation it runs (the module compiles a function whole on its first call).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        40 => revision_op(input),
        41 => surfaces_op(input),
        42 => sheet_headers_op(input),
        43 => inflate_op(input),
        44 => revision_of_inflated_op(input),
        55 => mesh_style_op(input),
        56 => matrix_tag_op(input),
        57 => values_op(input),
        58 => faces_op(input),
        59 => header_op(input),
        _ => Err(format!("no operation {op}")),
    }
}

#[inline(never)]
fn revision_op(input: Value) -> Result<Value, String> {
    Ok(opt_num(read_dgn_v8_revision(input.as_bytes().unwrap_or(&[]))?))
}

#[inline(never)]
fn surfaces_op(input: Value) -> Result<Value, String> {
    let upm = input.at(1).as_f64().unwrap_or(f64::NAN);
    let meshes = meshes_of(input.at(0));
    Ok(encoded(flat_answer(&read_v8_mesh_flat(&meshes, upm))))
}

#[inline(never)]
fn sheet_headers_op(input: Value) -> Result<Value, String> {
    Ok(Value::Arr(sheet_headers_of(input.as_bytes().unwrap_or(&[]))?.iter().map(header_value).collect()))
}

#[inline(never)]
fn inflate_op(input: Value) -> Result<Value, String> {
    let zlib = input.at(0).as_bytes().unwrap_or(&[]);
    let want = input.at(1).as_f64().unwrap_or(0.0) as usize;
    Ok(Value::Bytes(inflate_zlib_head(zlib, want)?))
}

#[inline(never)]
fn revision_of_inflated_op(input: Value) -> Result<Value, String> {
    Ok(opt_num(revision_of_inflated(input.as_bytes().unwrap_or(&[]))))
}

#[inline(never)]
fn mesh_style_op(input: Value) -> Result<Value, String> {
    Ok(opt_num(mesh_style_of(input.as_bytes().unwrap_or(&[]))))
}

#[inline(never)]
fn matrix_tag_op(input: Value) -> Result<Value, String> {
    Ok(opt_num(matrix_tag_of(input.as_bytes().unwrap_or(&[]))))
}

#[inline(never)]
fn values_op(input: Value) -> Result<Value, String> {
    let list = input.get("bytes").as_bytes().unwrap_or(&[]);
    let ty = input.get("type").as_f64().unwrap_or(f64::NAN);
    Ok(match values_of(ty, list) {
        Some(v) => Value::Nums(v),
        None => Value::Null,
    })
}

#[inline(never)]
fn faces_op(input: Value) -> Result<Value, String> {
    let loops = input.get("loops").nums().unwrap_or_default();
    let coords = input.get("coords").nums().unwrap_or_default();
    let upm = input.get("uorPerMaster").as_f64().unwrap_or(f64::NAN);
    let (faces, bad) = faces_of(&loops, &coords, upm);
    Ok(Value::from(Obj::new().set("faces", Value::Arr(faces.into_iter().map(Value::Nums).collect())).set("bad", bad as f64)))
}

#[inline(never)]
fn header_op(input: Value) -> Result<Value, String> {
    let storage = input.at(0).as_str().unwrap_or("");
    Ok(header_value(&header_of(storage, input.at(1).as_bytes().unwrap_or(&[]))))
}
