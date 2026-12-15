//! meshPlanLines (src/meshPlanLines.ts) on flat input, op 1118: [d, corners, ks, place | null, crease].
//!
//! `d` is the mesh record; `corners` holds each kept face's corners as stored (u32, one more than the vertex index) one face after another, `ks` each face's corner count (the caller keeps only the faces that have 3 or more corners fitting their record). `place` is the placement's twelve numbers (null: the points as stored), and `crease` the cosine below which two faces' normals make a sharp fold. The answer is
//! the mesh's plan lines (four numbers a line: rims, sharp folds, and the edges where it turns away), or null when it
//! has no readable points, as meshPlanLines gives. One call for a whole mesh: no object for a corner, a side or a face.
//!
//! The same numbers in the same order as the TypeScript: a point at one rounded place is the first vertex met there,
//! a face's normal is Newell's on those points, and the sides are kept in the order first met, each with its first two
//! faces' normals and its count. Points are placed as the TypeScript's `at` places them (x*m0 + y*m3 + z*m6 + m9 …).

use rodeo_format::js;
use rodeo_format::Value;

const NONE: u32 = u32::MAX;

/// A vertex's placed point, as meshPlanLines' `at` gives it: the stored point, or the point times the placement.
#[inline]
fn vertex_at(d: &[u8], i: usize, place: Option<&[f64; 12]>) -> [f64; 3] {
    let o = 0xd4 + 28 * i;
    let f = |at: usize| f64::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3], d[at + 4], d[at + 5], d[at + 6], d[at + 7]]);
    let (x, y, z) = (f(o), f(o + 8), f(o + 16));
    match place {
        None => [x, y, z],
        Some(m) => [x * m[0] + y * m[3] + z * m[6] + m[9], x * m[1] + y * m[4] + z * m[7] + m[10], x * m[2] + y * m[5] + z * m[8] + m[11]],
    }
}

/// A coordinate of a place's key: Math.round(x * 1000) with -0 as 0 and every NaN alike (the TypeScript's text key).
#[inline]
fn place_coord(x: f64) -> f64 {
    // js::round, without its branch (half the coordinates would mispredict it): the same value for every x
    let v = x * 1000.0;
    let c = v.ceil();
    let r = c - f64::from(u8::from(c - 0.5 > v));
    if r.is_nan() {
        f64::NAN
    } else {
        r + 0.0
    }
}

/// Two keys' coordinates are the same text: equal, or both NaN.
#[inline]
fn same(a: f64, b: f64) -> bool {
    a == b || (a.is_nan() && b.is_nan())
}

#[inline]
fn bits(x: f64) -> u64 {
    if x.is_nan() {
        0x7ff8_0000_0000_0000
    } else {
        x.to_bits()
    }
}

#[inline]
fn place_hash(k: &[f64; 3]) -> usize {
    let mut h = bits(k[0]).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    h = (h ^ bits(k[1])).wrapping_mul(0xC2B2_AE3D_27D4_EB4F);
    h = (h ^ bits(k[2])).wrapping_mul(0x1656_67B1_9E37_79F9);
    (h ^ (h >> 31)) as usize
}

#[inline]
fn side_hash(lo: u32, hi: u32) -> usize {
    let h = (lo.wrapping_mul(0x9E37_79B9) ^ hi).wrapping_mul(0x85EB_CA77);
    (h ^ (h >> 15)) as usize
}

/// The TypeScript's unit normal, exactly: each component over Math.hypot of the three (over 1 when that is 0 or NaN).
fn exact_unit(r: [f64; 3]) -> [f64; 3] {
    let h = js::hypot3(r[0], r[1], r[2]);
    let size = if h == 0.0 || h.is_nan() { 1.0 } else { h };
    [r[0] / size, r[1] / size, r[2] / size]
}

/// A raw normal whose comparisons below are exact: each component is 0 or from 1e-60 to 1e60 in size, so its squares and
/// products neither overflow nor underflow (NaN and infinities fail this too).
#[inline]
fn clean(r: &[f64; 3]) -> bool {
    r.iter().all(|&c| c == 0.0 || (c.abs() >= 1e-60 && c.abs() <= 1e60))
}

/// Whether a side shared by two faces is smooth, so it draws no line: its two unit normals are not a sharp fold
/// (|a . b| is not below the crease) and both point up the same way (a.z * b.z > 0). The TypeScript decides this on the
/// unit normals. Here |a . b| < crease is |r1 . r2| < crease * |r1| * |r2| (both sides squared, no square root or
/// division): decided when the two sides differ by more than 1e-10 (the rounding of either way is near 1e-15), and the
/// exact unit normals decide the rest (a rare case: Math.hypot is only called then). The z signs are exact.
fn smooth_pair(r1: [f64; 3], r2: [f64; 3], crease: f64) -> bool {
    if crease > 0.0 && clean(&r1) && clean(&r2) {
        let n1 = r1[0] * r1[0] + r1[1] * r1[1] + r1[2] * r1[2];
        let n2 = r2[0] * r2[0] + r2[1] * r2[1] + r2[2] * r2[2];
        let dot = r1[0] * r2[0] + r1[1] * r2[1] + r1[2] * r2[2];
        let l = dot * dot;
        let rr = crease * crease * n1 * n2;
        if rr > 0.0 && rr.is_finite() {
            if l < rr * (1.0 - 1e-10) {
                return false;
            }
            if l > rr * (1.0 + 1e-10) {
                return (r1[2] > 0.0 && r2[2] > 0.0) || (r1[2] < 0.0 && r2[2] < 0.0);
            }
        }
    }
    let a = exact_unit(r1);
    let b = exact_unit(r2);
    let sharp = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]).abs() < crease;
    !sharp && a[2] * b[2] > 0.0
}

/// The plan lines of one mesh (see the module's comment). `corners` holds each face's corners as stored (u32, one less
/// than the vertex's index) one face after another, `ks` each face's corner count (the caller keeps the faces that
/// have 3 or more corners that fit their record, so a count below 3 is skipped here as the TypeScript skips it).
pub fn mesh_plan_lines(d: &[u8], corners_in: &[u32], ks: &[u32], place: Option<&[f64; 12]>, crease: f64) -> Option<Vec<f64>> {
    if d.len() < 0xd4 {
        return None;
    }
    let n = u32::from_le_bytes([d[0xd0], d[0xd1], d[0xd2], d[0xd3]]) as usize;
    if !(n > 0 && n <= (d.len() - 0xd4) / 28) {
        return None;
    }
    // every vertex placed once, as the TypeScript's `at` gives it (its place's text, the sides' ends and the normals read these)
    let pts: Vec<[f64; 3]> = (0..n).map(|i| vertex_at(d, i, place)).collect();
    // places: the first vertex met at each rounded place; merged[i] is the first vertex at i's place
    let mut place_cap = 16usize;
    while place_cap < 2 * n.min(1 << 22) {
        place_cap *= 2;
    }
    let mut place_table: Vec<u32> = vec![0; place_cap];
    let mut place_keys: Vec<[f64; 3]> = Vec::new();
    let mut place_firsts: Vec<u32> = Vec::new();
    let mut merged: Vec<u32> = vec![NONE; n];
    // sides, in the order first met: (p, q) as the first face gave them, the normals of the first two faces, and the
    // count of faces that have the side
    let mut side_cap = 16usize;
    while side_cap < 4 * ks.len().min(1 << 21) {
        side_cap *= 2;
    }
    // the table's keys (lo << 32 | hi, never 0) and each side's index in `sides`
    let mut side_keys: Vec<u64> = vec![0; side_cap];
    let mut side_val: Vec<u32> = vec![0; side_cap];
    let mut sides: Vec<(u32, u32)> = Vec::new();
    let mut side_normals: Vec<([f64; 3], [f64; 3])> = Vec::new();
    let mut side_count: Vec<u32> = Vec::new();
    let mut corners: Vec<u32> = Vec::new();
    let mut at = 0usize;
    for &k in ks {
        let k = k as usize;
        if k < 3 {
            continue;
        }
        let cs = corners_in.get(at..at + k)?;
        at += k;
        if cs.iter().any(|&c| c as i64 - 1 < 0 || c as i64 - 1 >= n as i64) {
            continue;
        }
        corners.clear();
        for &c in cs {
            let v = (c - 1) as usize;
            let known = merged[v];
            let first = if known != NONE {
                known
            } else {
                let q = pts[v];
                let key = [place_coord(q[0]), place_coord(q[1]), place_coord(q[2])];
                let mask = place_table.len() - 1;
                let mut s = place_hash(&key) & mask;
                loop {
                    let e = place_table[s];
                    if e == 0 {
                        let id = place_firsts.len();
                        place_firsts.push(v as u32);
                        place_keys.push(key);
                        place_table[s] = id as u32 + 1;
                        if 2 * (id + 1) > mask {
                            let bigger_len = place_table.len() * 2;
                            let bm = bigger_len - 1;
                            let mut bigger: Vec<u32> = vec![0; bigger_len];
                            for (u, kk) in place_keys.iter().enumerate() {
                                let mut t = place_hash(kk) & bm;
                                while bigger[t] != 0 {
                                    t = (t + 1) & bm;
                                }
                                bigger[t] = u as u32 + 1;
                            }
                            place_table = bigger;
                        }
                        merged[v] = v as u32;
                        break v as u32;
                    }
                    let kk = place_keys[e as usize - 1];
                    if same(kk[0], key[0]) && same(kk[1], key[1]) && same(kk[2], key[2]) {
                        let f = place_firsts[e as usize - 1];
                        merged[v] = f;
                        break f;
                    }
                    s = (s + 1) & mask;
                }
            };
            corners.push(first);
        }
        // its normal, by Newell's method
        let (mut nx, mut ny, mut nz) = (0.0f64, 0.0f64, 0.0f64);
        for j in 0..k {
            let a = pts[corners[j] as usize];
            let b = pts[corners[if j + 1 == k { 0 } else { j + 1 }] as usize];
            nx += (a[1] - b[1]) * (a[2] + b[2]);
            ny += (a[2] - b[2]) * (a[0] + b[0]);
            nz += (a[0] - b[0]) * (a[1] + b[1]);
        }
        // the face's raw normal: only a side's first two faces keep it, and a unit normal is made where a side needs it
        let normal = [nx, ny, nz];
        for j in 0..k {
            let (p, q) = (corners[j], corners[if j + 1 == k { 0 } else { j + 1 }]);
            if p == q {
                continue;
            }
            let (lo, hi) = if p < q { (p, q) } else { (q, p) };
            let key = ((lo as u64) << 32) | hi as u64;
            let mask = side_keys.len() - 1;
            let mut s = side_hash(lo, hi) & mask;
            loop {
                let kk = side_keys[s];
                if kk == key {
                    let t = side_val[s] as usize;
                    if side_count[t] == 1 {
                        side_normals[t].1 = normal;
                    }
                    side_count[t] += 1;
                    break;
                }
                if kk == 0 {
                    let t = sides.len();
                    sides.push((p, q));
                    side_normals.push((normal, [0.0; 3]));
                    side_count.push(1);
                    side_keys[s] = key;
                    side_val[s] = t as u32;
                    if 2 * (t + 1) > mask {
                        let bigger_len = side_keys.len() * 2;
                        let bm = bigger_len - 1;
                        let mut keys: Vec<u64> = vec![0; bigger_len];
                        let mut vals: Vec<u32> = vec![0; bigger_len];
                        for (u, &(sp, sq)) in sides.iter().enumerate() {
                            let (a, b) = if sp < sq { (sp, sq) } else { (sq, sp) };
                            let mut w = side_hash(a, b) & bm;
                            while keys[w] != 0 {
                                w = (w + 1) & bm;
                            }
                            keys[w] = ((a as u64) << 32) | b as u64;
                            vals[w] = u as u32;
                        }
                        side_keys = keys;
                        side_val = vals;
                    }
                    break;
                }
                s = (s + 1) & mask;
            }
        }
    }
    let mut ends: Vec<f64> = Vec::with_capacity(4 * sides.len());
    for (t, &(p, q)) in sides.iter().enumerate() {
        if side_count[t] == 2 {
            let (a, b) = side_normals[t];
            if smooth_pair(a, b, crease) {
                continue;
            }
        }
        let from = pts[p as usize];
        let to = pts[q as usize];
        ends.extend_from_slice(&[from[0], from[1], to[0], to[1]]);
    }
    Some(ends)
}

/// Op 1118's input: [d, corners, ks, place | null, crease] (see the module's comment).
pub fn call(input: &Value) -> Result<Value, String> {
    let d = input.at(0).as_bytes().ok_or_else(|| "a mesh record that is not bytes".to_string())?;
    let corners: &[u32] = match input.at(1) {
        Value::U32s(v) => v,
        _ => return Err("corners that are not a Uint32Array".to_string()),
    };
    let ks: &[u32] = match input.at(2) {
        Value::U32s(v) => v,
        _ => return Err("corner counts that are not a Uint32Array".to_string()),
    };
    let place = match input.at(3) {
        Value::Undefined | Value::Null => None,
        p => {
            let nums = p.nums().ok_or_else(|| "a placement that is not numbers".to_string())?;
            let arr: [f64; 12] = nums.as_slice().try_into().map_err(|_| "a placement that is not twelve numbers".to_string())?;
            Some(arr)
        }
    };
    let crease = match input.at(4) {
        Value::Num(c) => *c,
        _ => f64::NAN,
    };
    Ok(match mesh_plan_lines(d, corners, ks, place.as_ref(), crease) {
        Some(lines) => Value::F64s(lines),
        None => Value::Null,
    })
}
