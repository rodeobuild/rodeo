//! meshPick.ts in Rust (geom module 40, ops 4001 to 4003): the 3D view's picking loops. 4001 gathers the selection's
//! picked faces and edge segments (gatherSelectionTs), 4002 writes an object's triangles in the world
//! (objectCornersTs), and 4003 finds the first triangle whose world corners match a pick (cornersMatchTs). Each op runs
//! the TypeScript's arithmetic in the same order (THREE's Vector3.applyMatrix4 for the corners), so its values are the
//! same to the bit. A list that is not the shape the TypeScript sends goes back to the TypeScript (to_typescript).
//!
//! Held groups (ops 4004 to 4010): a face or edge group's runs and positions are kept in the module between calls under
//! a key the TypeScript hands out per group (one per merged geometry). hold (4004) keeps them, drop (4005) lets them go,
//! and gatherHeld (4006), objectCornersHeld (4007) and cornersMatchHeld (4008) answer from the kept copies, taking the
//! keys, the pick (or the object and corners) and, for 4008, each set's world matrix as the call gives it (never kept).
//! setMatrices (4009) keeps a set's world matrix under its key, so objectCornersHeld (4007) takes only the keys and the
//! object: the TypeScript sends a matrix again only when it changed. setsWithObject (4010) lists the kept sets that hold an
//! object, so the TypeScript compares and sends matrices for those only. holdStart (4011) and holdPart (4012) keep a big group
//! sent in pieces: the room a call reserves for its input is four times the input, so one message of a 36 MB group left
//! about 220 MB of module memory, and the pieces leave the group's own bytes and a piece's. A key the module does not hold (or a set with no
//! matrix kept) answers the number -1, and the TypeScript holds again and asks once more. Each held group counts once as
//! held (rodeo_held), like the bounds layers.

use std::cell::RefCell;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

use rodeo_format::wasm::{hold, release, to_typescript};
use rodeo_format::Value;

/// A hasher for the kept groups' keys: the keys are whole numbers the TypeScript counts up from 1, so one multiply
/// spreads them (SipHash over 1,000 keys was most of a by-key call's time).
#[derive(Default)]
struct KeyHasher(u64);

impl Hasher for KeyHasher {
    fn finish(&self) -> u64 {
        self.0
    }

    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0.rotate_left(5) ^ b as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
        }
    }

    fn write_u64(&mut self, n: u64) {
        self.0 = (self.0 ^ n).wrapping_mul(0x9e37_79b9_7f4a_7c15);
    }
}

/// The kept groups, by key.
type KeyMap<V> = HashMap<u64, V, BuildHasherDefault<KeyHasher>>;

type Res<T> = Result<T, String>;

/// Faces are 9 numbers a triangle, edge segments 6 a segment.
const FACE_WIDTH: usize = 9;
const EDGE_WIDTH: usize = 6;

/// A list of typed arrays of one kind (an empty list crosses as an array or as numbers).
fn i32_lists<'a>(v: &'a Value, what: &str) -> Res<Vec<&'a [i32]>> {
    match v {
        Value::Arr(items) => items
            .iter()
            .map(|x| match x {
                Value::I32s(a) => Ok(a.as_slice()),
                _ => Err(to_typescript(what)),
            })
            .collect(),
        Value::Nums(n) if n.is_empty() => Ok(Vec::new()),
        _ => Err(to_typescript(what)),
    }
}

fn f32_lists<'a>(v: &'a Value, what: &str) -> Res<Vec<&'a [f32]>> {
    match v {
        Value::Arr(items) => items
            .iter()
            .map(|x| match x {
                Value::F32s(a) => Ok(a.as_slice()),
                _ => Err(to_typescript(what)),
            })
            .collect(),
        Value::Nums(n) if n.is_empty() => Ok(Vec::new()),
        _ => Err(to_typescript(what)),
    }
}

/// Matrices: a list of 16-number Float64Arrays (THREE's Matrix4.elements).
fn matrix_lists<'a>(v: &'a Value, what: &str) -> Res<Vec<&'a [f64]>> {
    match v {
        Value::Arr(items) => items
            .iter()
            .map(|x| match x {
                Value::F64s(a) if a.len() == 16 => Ok(a.as_slice()),
                _ => Err(to_typescript(what)),
            })
            .collect(),
        Value::Nums(n) if n.is_empty() => Ok(Vec::new()),
        _ => Err(to_typescript(what)),
    }
}

fn bytes_of<'a>(v: &'a Value, what: &str) -> Res<&'a [u8]> {
    v.as_bytes().ok_or_else(|| to_typescript(what))
}

fn num_of(v: &Value, what: &str) -> Res<f64> {
    v.as_f64().ok_or_else(|| to_typescript(what))
}

/// The pick state: per object visible (1) and chosen (1), per top-level part chosen (1).
struct Pick<'a> {
    visible: &'a [u8],
    chosen: &'a [u8],
    parts: &'a [u8],
}

/// A byte at an index the way a Uint8Array reads one: past its end (or negative) it is undefined, never 1.
fn at8(v: &[u8], i: i32) -> u8 {
    if i < 0 {
        0
    } else {
        v.get(i as usize).copied().unwrap_or(0)
    }
}

/// Whether a run ([object, part, start, end]) is picked: its object visible, and the object chosen or its part chosen.
fn picked(p: &Pick, run: &[i32]) -> bool {
    let obj = run[0];
    if at8(p.visible, obj) != 1 {
        return false;
    }
    at8(p.chosen, obj) == 1 || (run[1] >= 0 && at8(p.parts, run[1]) == 1)
}

/// The picked items of one kind, in set and run order; none when there are none or past the cap.
fn gather(runs: &[&[i32]], xyz: &[&[f32]], width: usize, p: &Pick, cap: f64) -> Vec<f32> {
    let mut count: i64 = 0;
    for set in runs {
        for run in set.chunks_exact(4) {
            if picked(p, run) {
                count += (run[3] - run[2]) as i64;
            }
        }
    }
    if count == 0 || count as f64 > cap {
        return Vec::new();
    }
    let mut out = vec![0f32; count as usize * width];
    let mut at = 0usize;
    for (set, data) in runs.iter().zip(xyz) {
        for run in set.chunks_exact(4) {
            if !picked(p, run) {
                continue;
            }
            // subarray clamps its ends to the array: copy what is there, and leave the rest zero as the TypeScript does
            let len = data.len() as i64;
            let a = (run[2] as i64 * width as i64).clamp(0, len);
            let b = (run[3] as i64 * width as i64).clamp(0, len);
            if b > a {
                out[at..at + (b - a) as usize].copy_from_slice(&data[a as usize..b as usize]);
            }
            at += ((run[3] - run[2]) as usize) * width;
        }
    }
    out
}

/// Triangle t's three world corners (9 numbers, rounded to Float32 as the TypeScript stores them). With no matrix the
/// components are the positions as they are; with one, THREE's applyMatrix4: one divisor, then the rows over the original
/// components.
fn corners(xyz: &[f32], matrix: Option<&[f64]>, t: usize) -> [f32; 9] {
    // a position past the array's end is undefined in the TypeScript, which makes NaN: read it as NaN, not a panic
    let at = |i: usize| xyz.get(i).map_or(f64::NAN, |&v| v as f64);
    let mut out = [0f32; 9];
    for k in 0..3 {
        let i = 3 * (3 * t + k);
        let (x, y, z) = (at(i), at(i + 1), at(i + 2));
        let (rx, ry, rz) = match matrix {
            None => (x, y, z),
            Some(e) => {
                let w = 1.0 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
                (
                    (e[0] * x + e[4] * y + e[8] * z + e[12]) * w,
                    (e[1] * x + e[5] * y + e[9] * z + e[13]) * w,
                    (e[2] * x + e[6] * y + e[10] * z + e[14]) * w,
                )
            }
        };
        out[3 * k] = rx as f32;
        out[3 * k + 1] = ry as f32;
        out[3 * k + 2] = rz as f32;
    }
    out
}

/// The sets of a world op: runs, positions, matrices, and whether each matrix is the identity.
struct World<'a> {
    runs: Vec<&'a [i32]>,
    xyz: Vec<&'a [f32]>,
    mats: Vec<&'a [f64]>,
    identity: &'a [u8],
}

impl<'a> World<'a> {
    fn read(input: &'a Value) -> Res<World<'a>> {
        let runs = i32_lists(input.at(0), "the runs are a list of Int32Arrays")?;
        let xyz = f32_lists(input.at(1), "the positions are a list of Float32Arrays")?;
        let mats = matrix_lists(input.at(2), "the matrices are a list of 16 numbers")?;
        let identity = bytes_of(input.at(3), "the identity flags are bytes")?;
        if runs.len() != xyz.len() || runs.len() != mats.len() || runs.len() != identity.len() {
            return Err(to_typescript("the sets do not line up"));
        }
        Ok(World { runs, xyz, mats, identity })
    }

    fn matrix(&self, k: usize) -> Option<&'a [f64]> {
        if self.identity[k] == 1 {
            None
        } else {
            Some(self.mats[k])
        }
    }
}

/// Every triangle of object obj's runs, as world corners, in set and run order (4002).
fn object_corners(w: &World, obj: i32) -> Vec<f32> {
    let mut count: i64 = 0;
    for set in &w.runs {
        for run in set.chunks_exact(4) {
            if run[0] == obj {
                count += (run[3] - run[2]) as i64;
            }
        }
    }
    let mut out = vec![0f32; count as usize * 9];
    let mut at = 0usize;
    for (k, set) in w.runs.iter().enumerate() {
        for run in set.chunks_exact(4) {
            if run[0] != obj {
                continue;
            }
            for t in (run[2] as usize)..(run[3] as usize) {
                out[at..at + 9].copy_from_slice(&corners(w.xyz[k], w.matrix(k), t));
                at += 9;
            }
        }
    }
    out
}

/// The first triangle of object obj whose world corners are within 1e-3 of c (9 numbers; NaN never matches), in set
/// and run order, as (set, triangle, corners); none when no triangle matches (4003).
fn first_match(w: &World, obj: i32, c: &[f64]) -> Option<(usize, usize, [f32; 9])> {
    for (k, set) in w.runs.iter().enumerate() {
        for run in set.chunks_exact(4) {
            if run[0] != obj {
                continue;
            }
            for t in (run[2] as usize)..(run[3] as usize) {
                let world = corners(w.xyz[k], w.matrix(k), t);
                let mut same = true;
                for i in 0..9 {
                    if !same {
                        break;
                    }
                    same = ((world[i] as f64) - c[i]).abs() <= 1e-3;
                }
                if same {
                    return Some((k, t, world));
                }
            }
        }
    }
    None
}

/// A group kept between calls: its runs (4 numbers a run), its positions, and its world matrix once setMatrices (4009)
/// has kept one (identity 1 when that matrix is the identity). A hold replaces the group, so its matrix goes with it.
struct Held {
    runs: Vec<i32>,
    xyz: Vec<f32>,
    mat: Option<[f64; 16]>,
    identity: u8,
}

/// The kept sets under keys with their kept matrices, as a world op takes them (runs, positions, matrices, identity
/// flags); None when one of them is not kept or has no matrix kept yet.
type KeptWorld<'a> = (Vec<&'a [i32]>, Vec<&'a [f32]>, Vec<&'a [f64]>, Vec<u8>);

fn held_matrices<'a>(map: &'a KeyMap<Held>, keys: &[u64]) -> Option<KeptWorld<'a>> {
    let mut out: KeptWorld<'a> = (Vec::with_capacity(keys.len()), Vec::with_capacity(keys.len()), Vec::with_capacity(keys.len()), Vec::with_capacity(keys.len()));
    for k in keys {
        let s: &'a Held = map.get(k)?;
        out.0.push(s.runs.as_slice());
        out.1.push(s.xyz.as_slice());
        out.2.push(s.mat.as_ref()?.as_slice());
        out.3.push(s.identity);
    }
    Some(out)
}

thread_local! {
    static HELD_SETS: RefCell<KeyMap<Held>> = RefCell::new(KeyMap::default());
}

/// A key: a whole number the TypeScript handed out.
fn key_of(v: &Value) -> Res<u64> {
    match v {
        Value::Num(n) if *n >= 0.0 && n.fract() == 0.0 && *n < 9.0e15 => Ok(*n as u64),
        _ => Err(to_typescript("the key is a whole number")),
    }
}

/// A list of keys: a Float64Array of whole numbers (or an empty plain list).
fn keys_of(v: &Value) -> Res<Vec<u64>> {
    let nums: &[f64] = match v {
        Value::F64s(a) => a.as_slice(),
        Value::Nums(n) if n.is_empty() => &[],
        _ => return Err(to_typescript("the keys are a list of numbers")),
    };
    nums.iter().map(|&n| key_of(&Value::Num(n))).collect()
}

/// The kept groups under keys, in key order; None when one of them is not kept.
fn held_sets<'a>(map: &'a KeyMap<Held>, keys: &[u64]) -> Option<Vec<&'a Held>> {
    keys.iter().map(|k| map.get(k)).collect()
}

/// The kept world sets for a world op by key: the sets under keys, the flat matrices (16 numbers a set) and the identity
/// flags the call gives. None when one key is not kept; an error when the lists do not line up.
fn held_world<'a>(map: &'a KeyMap<Held>, keys: &[u64], mats: &'a Value, identity: &'a Value) -> Res<Option<World<'a>>> {
    let sets = match held_sets(map, keys) {
        Some(s) => s,
        None => return Ok(None),
    };
    let flat: &[f64] = match mats {
        Value::F64s(a) => a.as_slice(),
        Value::Nums(n) if n.is_empty() => &[],
        _ => return Err(to_typescript("the matrices are a Float64Array")),
    };
    if flat.len() != 16 * keys.len() {
        return Err(to_typescript("the matrices are 16 numbers a set"));
    }
    let ident = bytes_of(identity, "the identity flags are bytes")?;
    if ident.len() != keys.len() {
        return Err(to_typescript("the sets do not line up"));
    }
    Ok(Some(World {
        runs: sets.iter().map(|s| s.runs.as_slice()).collect(),
        xyz: sets.iter().map(|s| s.xyz.as_slice()).collect(),
        mats: flat.chunks_exact(16).collect(),
        identity: ident,
    }))
}

/// hold (4004): input [key, runs, positions]. Keeps the group under key, replacing one kept under it. Answer 1.
fn hold_set(input: &Value) -> Res<Value> {
    let key = key_of(input.at(0))?;
    let runs = match input.at(1) {
        Value::I32s(a) => a.clone(),
        Value::Nums(n) if n.is_empty() => Vec::new(),
        _ => return Err(to_typescript("the runs are an Int32Array")),
    };
    let xyz = match input.at(2) {
        Value::F32s(a) => a.clone(),
        Value::Nums(n) if n.is_empty() => Vec::new(),
        _ => return Err(to_typescript("the positions are a Float32Array")),
    };
    keep(key, Held { runs, xyz, mat: None, identity: 0 });
    Ok(Value::Num(1.0))
}

/// Keeps a group under key in place of one kept under it (counted once as held, like the bounds layers).
fn keep(key: u64, held: Held) {
    let fresh = HELD_SETS.with(|h| h.borrow_mut().insert(key, held).is_none());
    if fresh {
        hold(1);
    }
}

/// A big group being sent in pieces (holdStart, holdPart): its arrays, filled to their full lengths (runs_n, xyz_n) and
/// only then kept. A message holds its whole input and the room a call reserves for it (4 times the input, see
/// rodeo_format's call), so a 36 MB group sent at once left about 110 MB of module memory; in pieces it takes the
/// group's own bytes and one piece's.
struct Pending {
    held: Held,
    runs_n: usize,
    xyz_n: usize,
}

thread_local! {
    static PENDING_SETS: RefCell<KeyMap<Pending>> = RefCell::new(KeyMap::default());
}

/// holdStart (4011): input [key, runs count, positions count]. Starts a group under key, sized once, not kept until its
/// pieces are all in (holdPart). Answer 1.
fn hold_start(input: &Value) -> Res<Value> {
    let key = key_of(input.at(0))?;
    let runs_n = num_of(input.at(1), "the run count is a number")? as usize;
    let xyz_n = num_of(input.at(2), "the position count is a number")? as usize;
    let pending = Pending {
        held: Held { runs: Vec::with_capacity(runs_n), xyz: Vec::with_capacity(xyz_n), mat: None, identity: 0 },
        runs_n,
        xyz_n,
    };
    PENDING_SETS.with(|p| p.borrow_mut().insert(key, pending));
    Ok(Value::Num(1.0))
}

/// holdPart (4012): input [key, 0 for runs or 1 for positions, the piece]. Appends the piece to the group being started
/// under key, and keeps the group once both lists are full. Answer 1; the number -1 when no group is being started there.
fn hold_part(input: &Value) -> Res<Value> {
    let key = key_of(input.at(0))?;
    let which = num_of(input.at(1), "the list is 0 or 1")?;
    let done = PENDING_SETS.with(|p| -> Res<Option<Held>> {
        let mut map = p.borrow_mut();
        let pending = match map.get_mut(&key) {
            Some(x) => x,
            None => return Ok(None),
        };
        if which == 0.0 {
            match input.at(2) {
                Value::I32s(a) => pending.held.runs.extend_from_slice(a),
                _ => return Err(to_typescript("the run piece is an Int32Array")),
            }
        } else {
            match input.at(2) {
                Value::F32s(a) => pending.held.xyz.extend_from_slice(a),
                _ => return Err(to_typescript("the position piece is a Float32Array")),
            }
        }
        if pending.held.runs.len() >= pending.runs_n && pending.held.xyz.len() >= pending.xyz_n {
            let finished = map.remove(&key).map(|x| x.held);
            return Ok(finished);
        }
        Ok(None)
    })?;
    match done {
        Some(held) => keep(key, held),
        None if PENDING_SETS.with(|p| p.borrow().contains_key(&key)) => {}
        None => return Ok(Value::Num(-1.0)),
    }
    Ok(Value::Num(1.0))
}

/// drop (4005): input [key]. Lets the group under key go (nothing when it is not kept), and one being started there.
/// Answer 1 when it was kept, else 0.
fn drop_set(input: &Value) -> Res<Value> {
    let key = key_of(input.at(0))?;
    PENDING_SETS.with(|p| p.borrow_mut().remove(&key));
    let gone = HELD_SETS.with(|h| h.borrow_mut().remove(&key).is_some());
    if gone {
        release(1);
    }
    Ok(Value::Num(if gone { 1.0 } else { 0.0 }))
}

/// gatherSelection by key (4006): input [face keys, edge keys, visible, chosen, parts, cap]. The same answer as 4001
/// over the kept runs and positions; the number -1 when a key is not kept.
fn gather_held(input: &Value) -> Res<Value> {
    let face_keys = keys_of(input.at(0))?;
    let edge_keys = keys_of(input.at(1))?;
    let pick = Pick {
        visible: bytes_of(input.at(2), "the visible flags are bytes")?,
        chosen: bytes_of(input.at(3), "the chosen flags are bytes")?,
        parts: bytes_of(input.at(4), "the part flags are bytes")?,
    };
    let cap = num_of(input.at(5), "the cap is a number")?;
    HELD_SETS.with(|h| -> Res<Value> {
        let map = h.borrow();
        let (faces, edges) = match (held_sets(&map, &face_keys), held_sets(&map, &edge_keys)) {
            (Some(f), Some(e)) => (f, e),
            _ => return Ok(Value::Num(-1.0)),
        };
        let face_runs: Vec<&[i32]> = faces.iter().map(|s| s.runs.as_slice()).collect();
        let face_xyz: Vec<&[f32]> = faces.iter().map(|s| s.xyz.as_slice()).collect();
        let edge_runs: Vec<&[i32]> = edges.iter().map(|s| s.runs.as_slice()).collect();
        let edge_xyz: Vec<&[f32]> = edges.iter().map(|s| s.xyz.as_slice()).collect();
        Ok(Value::Arr(vec![
            Value::F32s(gather(&face_runs, &face_xyz, FACE_WIDTH, &pick, cap)),
            Value::F32s(gather(&edge_runs, &edge_xyz, EDGE_WIDTH, &pick, cap)),
        ]))
    })
}

/// objectCorners by key (4007): input [keys, obj]. As 4002 over the kept sets, with the matrices kept by setMatrices
/// (4009); -1 when a key is not kept or has no matrix kept.
fn object_corners_held(input: &Value) -> Res<Value> {
    let keys = keys_of(input.at(0))?;
    let obj = num_of(input.at(1), "the object is a number")? as i32;
    HELD_SETS.with(|h| -> Res<Value> {
        let map = h.borrow();
        match held_matrices(&map, &keys) {
            None => Ok(Value::Num(-1.0)),
            Some((runs, xyz, mats, identity)) => {
                let w = World { runs, xyz, mats, identity: &identity };
                Ok(Value::F32s(object_corners(&w, obj)))
            }
        }
    })
}

/// setsWithObject (4010): input [keys, obj]. The positions, in key order, of the kept sets that hold a run of obj, so the
/// TypeScript sends only those sets' keys and matrices to objectCornersHeld; -1 when a key is not kept.
fn sets_with_object(input: &Value) -> Res<Value> {
    let keys = keys_of(input.at(0))?;
    let obj = num_of(input.at(1), "the object is a number")? as i32;
    HELD_SETS.with(|h| -> Res<Value> {
        let map = h.borrow();
        match held_sets(&map, &keys) {
            None => Ok(Value::Num(-1.0)),
            Some(sets) => Ok(Value::Nums(
                sets.iter()
                    .enumerate()
                    .filter(|(_, s)| s.runs.chunks_exact(4).any(|r| r[0] == obj))
                    .map(|(i, _)| i as f64)
                    .collect(),
            )),
        }
    })
}

/// setMatrices (4009): input [keys, matrices (16 numbers a key), identity flags]. Keeps each set's world matrix under its
/// key, for objectCornersHeld (4007). Answer 1; -1 (nothing kept) when a key is not kept.
fn set_matrices(input: &Value) -> Res<Value> {
    let keys = keys_of(input.at(0))?;
    let flat: &[f64] = match input.at(1) {
        Value::F64s(a) => a.as_slice(),
        Value::Nums(n) if n.is_empty() => &[],
        _ => return Err(to_typescript("the matrices are a Float64Array")),
    };
    if flat.len() != 16 * keys.len() {
        return Err(to_typescript("the matrices are 16 numbers a set"));
    }
    let ident = bytes_of(input.at(2), "the identity flags are bytes")?;
    if ident.len() != keys.len() {
        return Err(to_typescript("the sets do not line up"));
    }
    HELD_SETS.with(|h| -> Res<Value> {
        let mut map = h.borrow_mut();
        if keys.iter().any(|k| !map.contains_key(k)) {
            return Ok(Value::Num(-1.0));
        }
        for (i, k) in keys.iter().enumerate() {
            if let Some(s) = map.get_mut(k) {
                let mut m = [0f64; 16];
                m.copy_from_slice(&flat[16 * i..16 * i + 16]);
                s.mat = Some(m);
                s.identity = ident[i];
            }
        }
        Ok(Value::Num(1.0))
    })
}

/// cornersMatch by key (4008): input [keys, matrices, identity, obj, corners]. As 4003 over the kept sets; -1 when a key
/// is not kept.
fn corners_match_held(input: &Value) -> Res<Value> {
    let keys = keys_of(input.at(0))?;
    let obj = num_of(input.at(3), "the object is a number")? as i32;
    let c = match input.at(4) {
        Value::F64s(c) if c.len() == 9 => c.as_slice(),
        _ => return Err(to_typescript("the corners are 9 numbers")),
    };
    HELD_SETS.with(|h| -> Res<Value> {
        let map = h.borrow();
        match held_world(&map, &keys, input.at(1), input.at(2))? {
            None => Ok(Value::Num(-1.0)),
            Some(w) => Ok(Value::Nums(match first_match(&w, obj, c) {
                None => Vec::new(),
                Some((k, t, world)) => {
                    let mut out = vec![k as f64, t as f64];
                    out.extend(world.iter().map(|&v| v as f64));
                    out
                }
            })),
        }
    })
}

pub fn call(own: u32, input: Value) -> Res<Value> {
    match own {
        1 => {
            // 4001 gatherSelection(face runs, face positions, edge runs, edge positions, visible, chosen, parts, cap):
            // [faces, edges], the picked triangles (9 numbers) and edge segments (6) of the selection
            let face_runs = i32_lists(input.at(0), "the face runs are a list of Int32Arrays")?;
            let face_xyz = f32_lists(input.at(1), "the face positions are a list of Float32Arrays")?;
            let edge_runs = i32_lists(input.at(2), "the edge runs are a list of Int32Arrays")?;
            let edge_xyz = f32_lists(input.at(3), "the edge positions are a list of Float32Arrays")?;
            if face_runs.len() != face_xyz.len() || edge_runs.len() != edge_xyz.len() {
                return Err(to_typescript("the sets do not line up"));
            }
            let pick = Pick {
                visible: bytes_of(input.at(4), "the visible flags are bytes")?,
                chosen: bytes_of(input.at(5), "the chosen flags are bytes")?,
                parts: bytes_of(input.at(6), "the part flags are bytes")?,
            };
            let cap = num_of(input.at(7), "the cap is a number")?;
            Ok(Value::Arr(vec![
                Value::F32s(gather(&face_runs, &face_xyz, FACE_WIDTH, &pick, cap)),
                Value::F32s(gather(&edge_runs, &edge_xyz, EDGE_WIDTH, &pick, cap)),
            ]))
        }
        2 => {
            // 4002 objectCorners(runs, positions, matrices, identity, obj): the object's triangles in the world (9 a triangle)
            let w = World::read(&input)?;
            let obj = num_of(input.at(4), "the object is a number")? as i32;
            Ok(Value::F32s(object_corners(&w, obj)))
        }
        3 => {
            // 4003 cornersMatch(runs, positions, matrices, identity, obj, corners): [set, triangle, the 9 world corners],
            // or nothing when no triangle matches
            let w = World::read(&input)?;
            let obj = num_of(input.at(4), "the object is a number")? as i32;
            let c = match input.at(5) {
                Value::F64s(c) if c.len() == 9 => c.as_slice(),
                _ => return Err(to_typescript("the corners are 9 numbers")),
            };
            Ok(Value::Nums(match first_match(&w, obj, c) {
                None => Vec::new(),
                Some((k, t, world)) => {
                    let mut out = vec![k as f64, t as f64];
                    out.extend(world.iter().map(|&v| v as f64));
                    out
                }
            }))
        }
        4 => hold_set(&input),
        5 => drop_set(&input),
        6 => gather_held(&input),
        7 => object_corners_held(&input),
        8 => corners_match_held(&input),
        9 => set_matrices(&input),
        10 => sets_with_object(&input),
        11 => hold_start(&input),
        12 => hold_part(&input),
        13..=15 => crate::view_index::call(own, input),
        _ => Err(format!("no operation {own} in module 40")),
    }
}
