//! rvtLevelFrames.ts and rvtRecordLevels.ts in Rust: a level's name and elevation from its datum frame (findLevelFrames)
//! and from its record body (layouts A, B and C), and levelsOfPartitions, step for step.

use crate::bytes::{f64le, u16le, u32le};
use crate::grids::places_of;
use crate::ids::Ids;
use rodeo_format::{js, Obj, Value};
use std::collections::{HashMap, HashSet};

// rvtLevelFrames.ts
const NAME_AFTER_ID_MIN: i64 = 20;
const NAME_AFTER_ID_MAX: i64 = 150;
const FRAME_MIN: i64 = 300;
const FRAME_MAX: i64 = 600;
const COPY_MIN_SHIFT: i64 = 150;
const COPY_MAX_SHIFT: i64 = 170;
const COPY_LATE_MIN_SHIFT: i64 = 250;
const COPY_LATE_MAX_SHIFT: i64 = 265;
const FRAME_NAME_MIN: usize = 3;
const FRAME_NAME_MAX: usize = 60;

// rvtRecordLevels.ts
const LAYOUT_B_ID: i64 = 68;
const LAYOUT_B_ELEVATION: i64 = 132;
const LAYOUT_A_ID: i64 = 152;
const LAYOUT_A_ELEVATION: i64 = 60;
const RECORD_NAME_MAX: usize = 60;
const RECORD_NAME_MIN: usize = 3;
const MAX_ELEVATION_FEET: f64 = 100_000.0;
const ID_AFTER_NAME_MIN: i64 = 150;
const ID_AFTER_NAME_MAX: i64 = 170;
const ELEVATION_BEFORE_NAME: i64 = 247;

/// One level read from its datum frame: the candidate findLevelFrames gives.
pub struct LevelFrame {
    pub id: u32,
    pub name: String,
    pub elevation_feet: f64,
    pub offset: i64,
    pub delta: i64,
    pub frame: i64,
}

/// One level read from its record body (LevelRecord); `layout` is "B", "A", "C" or "frame".
#[derive(Clone)]
pub struct LevelRecord {
    pub id: u32,
    pub name: String,
    pub elevation_feet: f64,
    pub offset: i64,
    pub layout: &'static str,
}

impl LevelRecord {
    pub fn to_value(&self) -> Value {
        Obj::new()
            .set("id", self.id)
            .set("name", self.name.as_str())
            .set("elevation_feet", self.elevation_feet)
            .set("offset", self.offset as f64)
            .set("layout", self.layout)
            .into()
    }
}

pub fn level_records_value(list: &[LevelRecord]) -> Value {
    Value::Arr(list.iter().map(|r| r.to_value()).collect())
}

pub fn level_frames_value(list: &[LevelFrame]) -> Value {
    Value::Arr(
        list.iter()
            .map(|c| {
                Obj::new()
                    .set("id", c.id)
                    .set("name", c.name.as_str())
                    .set("elevation_feet", c.elevation_feet)
                    .set("offset", c.offset as f64)
                    .set("delta", c.delta as f64)
                    .set("frame", c.frame as f64)
                    .into()
            })
            .collect(),
    )
}

// ---- rvtLevelFrames.ts --------------------------------------------------------------------------------------------

/// Whether a horizontal datum frame has its X axis at `q`: two unit vectors in plan at right angles.
fn horizontal_frame_at(dv: &[u8], q: i64) -> bool {
    if q < 24 || q + 48 > dv.len() as i64 {
        return false;
    }
    let x = [f64le(dv, q), f64le(dv, q + 8), f64le(dv, q + 16)];
    let y = [f64le(dv, q + 24), f64le(dv, q + 32), f64le(dv, q + 40)];
    if !x.iter().chain(y.iter()).all(|v| v.is_finite()) {
        return false;
    }
    (js::hypot3(x[0], x[1], x[2]) - 1.0).abs() < 1e-9
        && (js::hypot3(y[0], y[1], y[2]) - 1.0).abs() < 1e-9
        && (x[0] * y[0] + x[1] * y[1] + x[2] * y[2]).abs() < 1e-9
        && x[2].abs() < 1e-9
        && y[2].abs() < 1e-9
}

/// Whether the nine doubles from 24 bytes before the frame come again 150 to 170, or 250 to 265, bytes on.
fn frame_copy_agrees(dv: &[u8], q: i64) -> bool {
    let block = q - 24;
    for (min, max) in [(COPY_MIN_SHIFT, COPY_MAX_SHIFT), (COPY_LATE_MIN_SHIFT, COPY_LATE_MAX_SHIFT)] {
        for shift in min..=max {
            let copy = block + shift;
            if copy < 0 || copy + 72 > dv.len() as i64 {
                continue;
            }
            if (0..9).all(|i| f64le(dv, copy + 8 * i) == f64le(dv, block + 8 * i)) {
                return true;
            }
        }
    }
    false
}

/// The counted ASCII name whose first character is at `p` (3 to 60 characters, no angle brackets), or None.
fn frame_name_at(dv: &[u8], p: i64) -> Option<String> {
    if p < 4 || p + 2 > dv.len() as i64 {
        return None;
    }
    let count = u32le(dv, p - 4) as usize;
    if count < FRAME_NAME_MIN || count > FRAME_NAME_MAX || p + 2 * count as i64 > dv.len() as i64 {
        return None;
    }
    let mut name = String::new();
    for i in 0..count {
        let unit = u16le(dv, p + 2 * i as i64);
        if !(0x20..=0x7e).contains(&unit) || unit == 0x3c || unit == 0x3e {
            return None;
        }
        name.push(unit as u8 as char);
    }
    Some(name)
}

/// The level read from the name at `name_start` by its datum frame (readLevelFrame), or None.
pub fn read_level_frame(part: &[u8], name_start: i64) -> Option<(String, f64, i64)> {
    let name = frame_name_at(part, name_start)?;
    for f in FRAME_MIN..=FRAME_MAX {
        let q = name_start + f;
        if horizontal_frame_at(part, q) && frame_copy_agrees(part, q) {
            let elevation_feet = f64le(part, q - 8);
            if !elevation_feet.is_finite() || elevation_feet.abs() > MAX_ELEVATION_FEET {
                return None;
            }
            return Some((name, elevation_feet, q));
        }
    }
    None
}

/// Every level in `part` found from the census ids (findLevelFrames): the candidates, the distance most ids give, and
/// each id's first candidate at that distance, sorted by elevation, then id.
pub fn find_level_frames(part: &[u8], ids: &Ids, places: &HashMap<u32, Vec<usize>>) -> Vec<LevelFrame> {
    let mut candidates: Vec<LevelFrame> = Vec::new();
    for &id in &ids.list {
        let Some(at_list) = places.get(&id) else { continue };
        for &at in at_list {
            for delta in NAME_AFTER_ID_MIN..=NAME_AFTER_ID_MAX {
                if let Some((name, elevation_feet, frame)) = read_level_frame(part, at as i64 + delta) {
                    candidates.push(LevelFrame { id, name, elevation_feet, offset: at as i64 + delta, delta, frame });
                }
            }
        }
    }
    // the distance the most distinct ids give (ties: the nearer one)
    let mut by_delta: Vec<(i64, HashSet<u32>)> = Vec::new();
    for c in &candidates {
        match by_delta.iter_mut().find(|(d, _)| *d == c.delta) {
            Some((_, set)) => {
                set.insert(c.id);
            }
            None => by_delta.push((c.delta, HashSet::from([c.id]))),
        }
    }
    by_delta.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then(a.0.cmp(&b.0)));
    let Some(best) = by_delta.first().map(|(d, _)| *d) else { return Vec::new() };
    let mut seen: HashSet<u32> = HashSet::new();
    let mut out: Vec<LevelFrame> = Vec::new();
    for c in candidates {
        if c.delta == best && seen.insert(c.id) {
            out.push(c);
        }
    }
    out.sort_by(|a, b| a.elevation_feet.partial_cmp(&b.elevation_feet).unwrap_or(std::cmp::Ordering::Equal).then(a.id.cmp(&b.id)));
    out
}

// ---- rvtRecordLevels.ts -------------------------------------------------------------------------------------------

/// The level record whose name starts at `name_start`, or None (readLevelRecord): the name, then the id and elevation
/// in layout B, then A; the id must be one of `ids`.
pub fn read_level_record(part: &[u8], name_start: i64, ids: &Ids) -> Option<LevelRecord> {
    if name_start < 4 {
        return None;
    }
    let count = u32le(part, name_start - 4) as usize;
    if count < RECORD_NAME_MIN || count > RECORD_NAME_MAX {
        return None;
    }
    if name_start + 2 * count as i64 > part.len() as i64 {
        return None;
    }
    let mut name = String::new();
    for i in 0..count {
        let unit = u16le(part, name_start + 2 * i as i64);
        if !(0x20..=0x7e).contains(&unit) || unit == 0x3c || unit == 0x3e {
            return None;
        }
        name.push(unit as u8 as char);
    }
    for (layout, id_at, elevation_at) in [("B", LAYOUT_B_ID, LAYOUT_B_ELEVATION), ("A", LAYOUT_A_ID, LAYOUT_A_ELEVATION)] {
        if name_start + elevation_at + 8 > part.len() as i64 || name_start + id_at + 4 > part.len() as i64 {
            continue;
        }
        let id = u32le(part, name_start + id_at);
        if !ids.set.contains(&id) {
            continue;
        }
        let elevation_feet = f64le(part, name_start + elevation_at);
        if !elevation_feet.is_finite() || elevation_feet.abs() > MAX_ELEVATION_FEET {
            continue;
        }
        return Some(LevelRecord { id, name, elevation_feet, offset: name_start, layout });
    }
    None
}

/// Every level record in `part` whose id is one of `ids` (findLevelRecords), sorted by id, then offset.
pub fn find_level_records(part: &[u8], ids: &Ids, places: &HashMap<u32, Vec<usize>>) -> Vec<LevelRecord> {
    let mut found: Vec<LevelRecord> = Vec::new();
    let mut seen: HashSet<i64> = HashSet::new();
    for &id in &ids.list {
        let Some(at_list) = places.get(&id) else { continue };
        for &at in at_list {
            for (layout, id_at) in [("B", LAYOUT_B_ID), ("A", LAYOUT_A_ID)] {
                let name_start = at as i64 - id_at;
                let Some(rec) = read_level_record(part, name_start, ids) else { continue };
                if rec.id == id && rec.layout == layout && seen.insert(rec.offset) {
                    found.push(rec);
                }
            }
        }
    }
    found.sort_by(|a, b| a.id.cmp(&b.id).then(a.offset.cmp(&b.offset)));
    found
}

/// Layout C's levels in one partition (findLevelsNamedBefore): a counted name with an id 150 to 170 bytes after it,
/// and a nonzero whole-millimetre double 247 bytes before the name. Each id once, at its first place.
pub fn find_levels_named_before(part: &[u8], ids: &Ids, places: &HashMap<u32, Vec<usize>>) -> Vec<LevelRecord> {
    let mut found: HashMap<u32, LevelRecord> = HashMap::new();
    let mut sorted: Vec<u32> = ids.list.clone();
    sorted.sort();
    for &id in &sorted {
        let Some(at_list) = places.get(&id) else { continue };
        for &at in at_list {
            for after in ID_AFTER_NAME_MIN..=ID_AFTER_NAME_MAX {
                if found.contains_key(&id) {
                    break;
                }
                let name_start = at as i64 - after;
                if name_start < 4 + ELEVATION_BEFORE_NAME {
                    continue;
                }
                let count = u32le(part, name_start - 4) as usize;
                if count < RECORD_NAME_MIN || count > RECORD_NAME_MAX || name_start + 2 * count as i64 > part.len() as i64 {
                    continue;
                }
                let mut name = String::new();
                let mut ascii = true;
                for i in 0..count {
                    if !ascii {
                        break;
                    }
                    let unit = u16le(part, name_start + 2 * i as i64);
                    if !(0x20..=0x7e).contains(&unit) || unit == 0x3c || unit == 0x3e {
                        ascii = false;
                    } else {
                        name.push(unit as u8 as char);
                    }
                }
                if !ascii {
                    continue;
                }
                let elevation_feet = f64le(part, name_start - ELEVATION_BEFORE_NAME);
                if !elevation_feet.is_finite() || elevation_feet.abs() > MAX_ELEVATION_FEET {
                    continue;
                }
                // at least 1 mm, and a whole number of millimetres
                let mm = elevation_feet * 304.8;
                if mm.abs() < 1.0 || (mm - js::round(mm)).abs() > 1e-3 {
                    continue;
                }
                found.insert(id, LevelRecord { id, name, elevation_feet, offset: name_start, layout: "C" });
            }
        }
    }
    let mut out: Vec<LevelRecord> = found.into_values().collect();
    out.sort_by(|a, b| a.id.cmp(&b.id).then(a.offset.cmp(&b.offset)));
    out
}

/// The levels of a whole file from its inflated partitions (levelsOfPartitions): a datum frame first, then layout C,
/// then the records of layouts B and A, each for an id the earlier ones do not read. Sorted by elevation, then id.
pub fn levels_of_partitions(parts: &[&[u8]], level_ids: &Ids) -> Vec<LevelRecord> {
    let places: Vec<HashMap<u32, Vec<usize>>> = parts.iter().map(|p| places_of(p, level_ids)).collect();
    let mut by_id: HashMap<u32, LevelRecord> = HashMap::new();
    for (k, part) in parts.iter().enumerate() {
        for f in find_level_frames(part, level_ids, &places[k]) {
            by_id.entry(f.id).or_insert(LevelRecord { id: f.id, name: f.name, elevation_feet: f.elevation_feet, offset: f.offset, layout: "frame" });
        }
    }
    for (k, part) in parts.iter().enumerate() {
        for rec in find_levels_named_before(part, level_ids, &places[k]) {
            by_id.entry(rec.id).or_insert(rec);
        }
    }
    for (k, part) in parts.iter().enumerate() {
        for rec in find_level_records(part, level_ids, &places[k]) {
            by_id.entry(rec.id).or_insert(rec);
        }
    }
    let mut out: Vec<LevelRecord> = by_id.into_values().collect();
    out.sort_by(|a, b| a.elevation_feet.partial_cmp(&b.elevation_feet).unwrap_or(std::cmp::Ordering::Equal).then(a.id.cmp(&b.id)));
    out
}
