//! rvtRecordGrids.ts in Rust: inflatePartition and findGridLines, step for step.

use crate::bytes::{byte_at, f64le, u32le};
use crate::ids::Ids;
use rodeo_codecs::flate;
use rodeo_format::{js, Obj, Value};
use std::collections::{HashMap, HashSet};

const NAME_SEARCH: i64 = 400;
const FRAME_MIN: i64 = -100;
const FRAME_MAX: i64 = 1000;
const COPY_MIN_SHIFT: i64 = 150;
const COPY_MAX_SHIFT: i64 = 160;
const MAX_NAME_CHARACTERS: i64 = 3;
const MAX_FEET: f64 = 1_000_000.0;

/// How far from a census id a name may sit, and the frame's range after the name (GridSearch).
#[derive(Clone, Copy)]
pub struct Search {
    pub name: i64,
    pub frame_min: i64,
    pub frame_max: i64,
}

pub const DEFAULT_SEARCH: Search = Search { name: NAME_SEARCH, frame_min: FRAME_MIN, frame_max: FRAME_MAX };

pub struct GridLine {
    pub id: u32,
    pub name: String,
    pub offset: usize,
    pub start: [f64; 2],
    pub end: [f64; 2],
    pub z_feet: [f64; 2],
    pub direction: [f64; 2],
}

impl GridLine {
    pub fn to_value(&self) -> Value {
        Obj::new()
            .set("id", self.id)
            .set("name", self.name.as_str())
            .set("offset", self.offset)
            .set("start", Value::Nums(self.start.to_vec()))
            .set("end", Value::Nums(self.end.to_vec()))
            .set("z_feet", Value::Nums(self.z_feet.to_vec()))
            .set("direction", Value::Nums(self.direction.to_vec()))
            .into()
    }
}

pub struct Inflated {
    pub bytes: Vec<u8>,
    pub members: usize,
    pub failed: usize,
}

/// The bytes the given slice holds in [start, end), as JavaScript's subarray (clamped, empty when start is past end).
fn sub(b: &[u8], start: usize, end: usize) -> &[u8] {
    js::subarray(b, start as f64, end as f64)
}

/// `stream.indexOf(0, from)`: the first zero at or after `from`, or None.
fn index_of_zero(b: &[u8], from: usize) -> Option<usize> {
    if from >= b.len() {
        return None;
    }
    b[from..].iter().position(|&x| x == 0).map(|i| i + from)
}

/// The inflated members of a Partitions stream (rvtRecordGrids.ts's inflatePartition). A member whose optional header
/// fields have no terminating zero is counted as failed (the TypeScript read from the start of the stream there).
pub fn inflate_partition(stream: &[u8]) -> Inflated {
    let n = stream.len();
    let mut starts: Vec<usize> = Vec::new();
    for i in 0..n.saturating_sub(2) {
        if stream[i] == 0x1f && stream[i + 1] == 0x8b && stream[i + 2] == 0x08 {
            starts.push(i);
        }
    }
    // the members' bodies laid end to end as they inflate (one buffer, not a list of pieces to copy again)
    let mut bytes: Vec<u8> = Vec::new();
    let mut window: Vec<u8> = Vec::new();
    let mut failed = 0usize;
    for (k, &s) in starts.iter().enumerate() {
        let end = if k + 1 < starts.len() { starts[k + 1] } else { n };
        let flags = byte_at(stream, (s + 3) as i64).unwrap_or(0);
        let mut p = s + 10;
        let at = |i: usize| byte_at(stream, i as i64).unwrap_or(0) as usize;
        if flags & 4 != 0 {
            p += 2 + (at(p) | (at(p + 1) << 8));
        }
        let mut lost = false;
        if flags & 8 != 0 {
            match index_of_zero(stream, p) {
                Some(z) => p = z + 1,
                None => lost = true,
            }
        }
        if flags & 16 != 0 {
            match index_of_zero(stream, p) {
                Some(z) => p = z + 1,
                None => lost = true,
            }
        }
        if lost {
            failed += 1;
            continue;
        }
        if flags & 2 != 0 {
            p += 2;
        }
        match flate::inflate_raw(sub(stream, p, end), &window) {
            Ok(body) => {
                // the window is the last 32 KiB of the output so far, the previous window and this body
                let total = window.len() + body.len();
                let keep = total.saturating_sub(32768);
                let mut next = Vec::with_capacity(total - keep);
                if keep < window.len() {
                    next.extend_from_slice(&window[keep..]);
                    next.extend_from_slice(&body);
                } else {
                    next.extend_from_slice(&body[keep - window.len()..]);
                }
                window = next;
                bytes.extend_from_slice(&body);
            }
            Err(_) => failed += 1,
        }
    }
    Inflated { bytes, members: starts.len(), failed }
}

/// The grid lines of a Revit file's Partitions streams, in the partitions' order (gridsOfFile in rvtRecordGrids.ts):
/// each partition is read from the compound file, inflated and searched here, so no inflated bytes leave the module.
/// `failed` is the members that did not inflate, summed over the partitions. Err when the file is not a compound
/// file or a stream's chain is damaged.
pub struct FileGrids {
    pub lines: Vec<GridLine>,
    pub failed: usize,
}

pub fn grid_lines_of_file(file: &[u8], ids: &Ids, search: Search) -> Result<FileGrids, String> {
    let compound = rodeo_codecs::cfb::read_compound_file(file)?;
    let mut lines = Vec::new();
    let mut failed = 0usize;
    for i in 0..compound.len() {
        if !compound.name(i).starts_with("Partitions/") {
            continue;
        }
        let stream = compound.read_at(i)?;
        let inflated = inflate_partition(&stream);
        failed += inflated.failed;
        drop(stream);
        lines.extend(find_grid_lines(&inflated.bytes, ids, search));
    }
    Ok(FileGrids { lines, failed })
}

/// Every place each id sits in `hay` as a little-endian u32, ascending (placesOf in rvtRecordGrids.ts).
pub fn places_of(hay: &[u8], ids: &Ids) -> HashMap<u32, Vec<usize>> {
    let mut places: HashMap<u32, Vec<usize>> = HashMap::new();
    if hay.len() < 4 || ids.list.is_empty() {
        return places;
    }
    // a position is looked up only when the two low bytes of an id are there (a 16-bit filter: with a byte filter a third of
    // all positions reached the hash lookup)
    let mut low = vec![false; 65_536];
    for &id in &ids.list {
        low[(id & 0xffff) as usize] = true;
    }
    let last = hay.len() - 4;
    for i in 0..=last {
        if !low[hay[i] as usize | (hay[i + 1] as usize) << 8] {
            continue;
        }
        let v = u32le(hay, i as i64);
        if !ids.set.contains(&v) {
            continue;
        }
        places.entry(v).or_default().push(i);
    }
    places
}

/// Whether the frame at `at` is a vertical datum: X a unit horizontal vector, Y = (0, 0, 1).
fn frame_at(dv: &[u8], at: i64) -> bool {
    if at < 0 || at + 48 > dv.len() as i64 {
        return false;
    }
    // the same test in bytes first, which fails most positions without a read of the doubles: y2 is 1 (its top byte, at
    // + 47, is 0x3F), and the X axis has a horizontal length of 1, so one of its two components is at least 0.707 (its top
    // byte, at + 7 or at + 15, is 0x3F or more, sign aside). Each is a necessary condition, so the answer is the same.
    if dv[(at + 47) as usize] != 0x3f || !((dv[(at + 7) as usize] & 0x7f) >= 0x3f || (dv[(at + 15) as usize] & 0x7f) >= 0x3f) {
        return false;
    }
    let x0 = f64le(dv, at);
    let x1 = f64le(dv, at + 8);
    let x2 = f64le(dv, at + 16);
    let y0 = f64le(dv, at + 24);
    let y1 = f64le(dv, at + 32);
    let y2 = f64le(dv, at + 40);
    let len_x = js::hypot3(x0, x1, x2);
    (len_x - 1.0).abs() < 1e-9 && x2.abs() < 1e-9 && y0.abs() < 1e-9 && y1.abs() < 1e-9 && (y2 - 1.0).abs() < 1e-9
}

/// Whether the block's four values (57 bytes before the frame's X axis) come again 150 to 160 bytes on.
/// A block that starts before the bytes (a frame under 57 bytes in) is no copy: the TypeScript's DataView threw there.
fn copy_agrees(dv: &[u8], frame: i64) -> bool {
    let block = frame - 57;
    if block < 0 {
        return false;
    }
    for shift in COPY_MIN_SHIFT..=COPY_MAX_SHIFT {
        let copy = block + shift;
        if copy < 0 || copy + 32 > dv.len() as i64 {
            continue;
        }
        if (0..4).all(|i| f64le(dv, copy + 8 * i) == f64le(dv, block + 8 * i)) {
            return true;
        }
    }
    false
}

/// The name at `p` (its first character), or None when the bytes there are not a short ASCII name.
fn name_at(dv: &[u8], p: i64) -> Option<String> {
    if p < 4 || p + 2 > dv.len() as i64 {
        return None;
    }
    // the count is 1 to 3: its first byte says so when the three above it are zero (the count is one u32 little-endian)
    let k = (p - 4) as usize;
    if dv[k + 1] | dv[k + 2] | dv[k + 3] != 0 || !(1..=3).contains(&dv[k]) {
        return None;
    }
    let count = u32le(dv, p - 4) as i64;
    if count < 1 || count > MAX_NAME_CHARACTERS || p + 2 * count > dv.len() as i64 {
        return None;
    }
    let mut name = String::new();
    for i in 0..count {
        let unit = crate::bytes::u16le(dv, p + 2 * i);
        if !(0x21..=0x7e).contains(&unit) {
            return None;
        }
        name.push(unit as u8 as char);
    }
    Some(name)
}

/// The grid read from the frame at `frame` (readFrame in rvtRecordGrids.ts), or None when its doubles aren't finite and small.
fn read_frame(dv: &[u8], id: u32, p: usize, name: &str, frame: i64) -> Option<GridLine> {
    let u0 = f64le(dv, frame - 57);
    let v0 = f64le(dv, frame - 49);
    let u1 = f64le(dv, frame - 41);
    let v1 = f64le(dv, frame - 33);
    let ox = f64le(dv, frame - 24);
    let oy = f64le(dv, frame - 16);
    let oz = f64le(dv, frame - 8);
    let xs = [f64le(dv, frame), f64le(dv, frame + 8)];
    let values = [u0, v0, u1, v1, ox, oy, oz];
    if !values.iter().all(|v| v.is_finite() && v.abs() < MAX_FEET) {
        return None;
    }
    Some(GridLine {
        id,
        name: name.to_string(),
        offset: p,
        start: [ox + u0 * xs[0], oy + u0 * xs[1]],
        end: [ox + u1 * xs[0], oy + u1 * xs[1]],
        z_feet: [oz + v0, oz + v1],
        direction: [xs[0], xs[1]],
    })
}

struct Candidate {
    id: u32,
    delta: i64,
    p: i64,
    name: String,
    frame: i64,
}

/// The nearest frame after the name at `p` whose copy agrees, else the nearest before it; None when neither has one.
fn nearest_frame(dv: &[u8], p: i64, search: Search) -> Option<i64> {
    for f in 0..=search.frame_max {
        if frame_at(dv, p + f) && copy_agrees(dv, p + f) {
            return Some(p + f);
        }
    }
    for f in 1..=-search.frame_min {
        if frame_at(dv, p - f) && copy_agrees(dv, p - f) {
            return Some(p - f);
        }
    }
    None
}

/// Every grid in `part` whose ElementId is one of `ids` (findGridLines in rvtRecordGrids.ts), sorted by id, then offset.
pub fn find_grid_lines(part: &[u8], ids: &Ids, search: Search) -> Vec<GridLine> {
    let places = places_of(part, ids);
    let mut candidates: Vec<Candidate> = Vec::new();
    for &id in &ids.list {
        let Some(at_list) = places.get(&id) else { continue };
        for &at in at_list {
            for d in -search.name..=search.name {
                let p = at as i64 + d;
                let Some(name) = name_at(part, p) else { continue };
                if let Some(frame) = nearest_frame(part, p, search) {
                    candidates.push(Candidate { id, delta: d, p, name, frame });
                }
            }
        }
    }
    // the deltas, most distinct grids first, then the nearer to the id; a delta is used when it gives the most grids,
    // or three or more besides
    let mut by_delta: Vec<(i64, Vec<u32>)> = Vec::new();
    for c in &candidates {
        let pos = match by_delta.iter().position(|(d, _)| *d == c.delta) {
            Some(i) => i,
            None => {
                by_delta.push((c.delta, Vec::new()));
                by_delta.len() - 1
            }
        };
        if !by_delta[pos].1.contains(&c.id) {
            by_delta[pos].1.push(c.id);
        }
    }
    by_delta.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then((a.0.abs()).cmp(&b.0.abs())));
    let mut used: HashSet<i64> = HashSet::new();
    let mut found: HashMap<u32, GridLine> = HashMap::new();
    for (delta, set) in &by_delta {
        if !used.is_empty() && set.len() < 3 {
            break;
        }
        for c in &candidates {
            if c.delta != *delta || found.contains_key(&c.id) || used.contains(&c.p) {
                continue;
            }
            let Some(grid) = read_frame(part, c.id, c.p as usize, &c.name, c.frame) else { continue };
            found.insert(c.id, grid);
            used.insert(c.p);
        }
    }
    let mut out: Vec<GridLine> = found.into_values().collect();
    out.sort_by(|a, b| a.id.cmp(&b.id).then(a.offset.cmp(&b.offset)));
    out
}
