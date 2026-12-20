//! ../src/maxControllers.ts in Rust: a node's placement from its transform controllers at time 0, step for step (the
//! matrices are row-major with column vectors; quaternions are (w, x, y, z)). Math's sin, cos and hypot go through
//! rodeo_format's js module, so the engine's own values are used in WebAssembly.

use rodeo_format::js;

use crate::chunks::{first_chunk, f32_le, i32_le, key_of, u32_le, Chunk};
use crate::read::{positional_refs, Scene, Tally};

pub type Mat = [f64; 16];
pub type Quat = [f64; 4];

const FLOAT32_EPS: f64 = 1.1920929e-7;
const MAX_DEPTH: usize = 32;

pub const PRS_CONTROL: u64 = 0x2005;
pub const POSITION_XYZ: u64 = 0xffee238a118f7e02;
pub const SCALE_XYZ: u64 = 0xfeee238b118f7c01;
pub const ROTATION_WIRE: u64 = 0x3a90416731381913;
pub const FLOAT_WIRE: u64 = 0x71f11549498702e7;
pub const BEZIER_FLOAT: u64 = 0x2007;
pub const LINEAR_FLOAT: u64 = 0x2001;
pub const BEZIER_POSITION: u64 = 0x2008;
pub const TCB_POSITION: u64 = 0x442312;
pub const EULER_XYZ: u64 = 0x2012;
pub const TCB_ROTATION: u64 = 0x442313;
pub const BEZIER_SCALE: u64 = 0x2010;
pub const TCB_ZOOM: u64 = 0x442315;
pub const POSITION_LIST: u64 = 0x4b4b1002;
pub const ROTATION_LIST: u64 = 0x4b4b1003;
pub const SCALE_LIST: u64 = 0x4b4b1004;
const EULER_ORDER_CHUNK: u16 = 0x1003;
const EULER_ORDERS: [&str; 9] = ["XYZ", "XZY", "YZX", "YXZ", "ZXY", "ZYX", "XYX", "YZY", "ZXZ"];

/// A keyed controller's table entry: (chunk type, record size in bytes, components).
type KeyTable = [(u16, usize, usize)];
const POSITION_KEYS: [(u16, usize, usize); 4] = [(0x2513, 20, 3), (0x2521, 64, 3), (0x2524, 56, 3), (0x2526, 80, 3)];
const ROTATION_KEYS: [(u16, usize, usize); 2] = [(0x2514, 24, 4), (0x2522, 92, 4)];
const SCALE_KEYS: [(u16, usize, usize); 4] = [(0x2515, 36, 7), (0x2523, 112, 7), (0x2519, 92, 7), (0x2528, 148, 7)];
const FLOAT_KEYS: [(u16, usize, usize); 2] = [(0x2525, 28, 1), (0x2516, 20, 1)];

// --- matrices and quaternions ----------------------------------------------------------------------------------------

pub fn identity_mat() -> Mat {
    [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0]
}

/// a * b, the sum for each cell taken from 0 in order of k (the TypeScript's `o[..] += a * b`).
pub fn mul(a: &Mat, b: &Mat) -> Mat {
    let mut o = [0.0f64; 16];
    for r in 0..4 {
        for c in 0..4 {
            let mut s = 0.0f64;
            for k in 0..4 {
                s += a[r * 4 + k] * b[k * 4 + c];
            }
            o[r * 4 + c] = s;
        }
    }
    o
}

fn transpose(a: &Mat) -> Mat {
    let mut o = [0.0f64; 16];
    for r in 0..4 {
        for c in 0..4 {
            o[r * 4 + c] = a[c * 4 + r];
        }
    }
    o
}

pub fn translation(t: [f64; 3]) -> Mat {
    let mut m = identity_mat();
    m[3] = t[0];
    m[7] = t[1];
    m[11] = t[2];
    m
}

/// Rotation matrix of a unit quaternion (w, x, y, z), column vectors (Blender's Quaternion.to_matrix).
pub fn quat_to_mat(q: Quat) -> Mat {
    let [w, x, y, z] = q;
    [
        1.0 - 2.0 * (y * y + z * z),
        2.0 * (x * y - z * w),
        2.0 * (x * z + y * w),
        0.0,
        2.0 * (x * y + z * w),
        1.0 - 2.0 * (x * x + z * z),
        2.0 * (y * z - x * w),
        0.0,
        2.0 * (x * z - y * w),
        2.0 * (y * z + x * w),
        1.0 - 2.0 * (x * x + y * y),
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
    ]
}

/// The Hamilton product a * b, as Blender's quaternion `@`.
pub fn mul_quat(a: Quat, b: Quat) -> Quat {
    let [a0, a1, a2, a3] = a;
    let [b0, b1, b2, b3] = b;
    [
        a0 * b0 - a1 * b1 - a2 * b2 - a3 * b3,
        a0 * b1 + a1 * b0 + a2 * b3 - a3 * b2,
        a0 * b2 - a1 * b3 + a2 * b0 + a3 * b1,
        a0 * b3 + a1 * b2 - a2 * b1 + a3 * b0,
    ]
}

fn norm_quat(q: Quat) -> Quat {
    let n = js::hypot(&q);
    if n == 0.0 {
        [1.0, 0.0, 0.0, 0.0]
    } else {
        [q[0] / n, q[1] / n, q[2] / n, q[3] / n]
    }
}

/// BlenderMax's max_quaternion: stored (x, y, z, w), negated on x, y, z, normalised; identity when (almost) empty.
pub fn max_quat(v: &[f64]) -> Quat {
    let q: Quat = [v[3], -v[0], -v[1], -v[2]];
    let s = q.iter().fold(0.0, |s, c| s + c * c);
    if s <= FLOAT32_EPS {
        return [1.0, 0.0, 0.0, 0.0];
    }
    norm_quat(q)
}

/// Blender's Quaternion(axis, angle): a right-handed rotation about the normalised axis.
fn axis_angle_quat(axis: [f64; 3], angle: f64) -> Quat {
    let n = js::hypot3(axis[0], axis[1], axis[2]);
    let s = js::sin(angle / 2.0) / n;
    [js::cos(angle / 2.0), axis[0] * s, axis[1] * s, axis[2] * s]
}

/// BlenderMax's euler_quaternion: angles in radians, each new rotation on the left of the ones before.
pub fn euler_quat(angles: [f64; 3], order: usize) -> Quat {
    let axes = EULER_ORDERS[order].as_bytes();
    let mut q: Quat = [1.0, 0.0, 0.0, 0.0];
    for i in 0..3 {
        let a = axes[i];
        let axis = [
            if a == b'X' { 1.0 } else { 0.0 },
            if a == b'Y' { 1.0 } else { 0.0 },
            if a == b'Z' { 1.0 } else { 0.0 },
        ];
        q = mul_quat(axis_angle_quat(axis, angles[i]), q);
    }
    q
}

/// BlenderMax's max_scale_matrix: the scale values (x, y, z), then optionally an axis quaternion (x, y, z, w): Aᵀ S A.
pub fn scale_mat(values: &[f64]) -> Mat {
    if values.len() < 3 {
        return identity_mat();
    }
    let s: Mat = [
        values[0], 0.0, 0.0, 0.0, 0.0, values[1], 0.0, 0.0, 0.0, 0.0, values[2], 0.0, 0.0, 0.0, 0.0, 1.0,
    ];
    if values.len() < 7 {
        return s;
    }
    let axis: Quat = [values[6], values[3], values[4], values[5]];
    if axis.iter().fold(0.0, |t, c| t + c * c) <= FLOAT32_EPS {
        return s;
    }
    let a = quat_to_mat(norm_quat(axis));
    mul(&mul(&transpose(&a), &s), &a)
}

/// floatsOf: `count` float32s at `at` of a payload, or None when the payload is too short.
fn floats_of(data: &[u8], count: usize, at: usize) -> Option<Vec<f64>> {
    if data.len() < at + count * 4 {
        return None;
    }
    Some((0..count).map(|i| f32_le(data, at + i * 4) as f64).collect())
}

/// firstKey: the value of the key with the earliest time, in the first of the table's chunks the controller has.
fn first_key(c: &Chunk, table: &KeyTable) -> Result<Option<Vec<f64>>, String> {
    for &(kind, size, n) in table {
        let k = match first_chunk(&c.children, kind) {
            None => continue,
            Some(k) => k,
        };
        if k.data.is_empty() {
            return Ok(None);
        }
        if k.data.len() % size != 0 {
            return Err(format!("keys 0x{kind:x} have {} bytes, not a multiple of {size}", k.data.len()));
        }
        let mut best = 0usize;
        let mut best_time = f64::INFINITY;
        let mut r = 0usize;
        while r * size < k.data.len() {
            let t = i32_le(k.data, r * size) as f64;
            if t < best_time {
                best_time = t;
                best = r;
            }
            r += 1;
        }
        return Ok(floats_of(k.data, n, best * size + 8));
    }
    Ok(None)
}

/// A float controller's static value: 0x2501 under 0x7127, or 0x2501 directly.
fn static_float(c: &Chunk) -> Option<f64> {
    let direct = match first_chunk(&c.children, 0x2501) {
        Some(d) => Some(d),
        None => match first_chunk(&c.children, 0x7127) {
            Some(w) => first_chunk(&w.children, 0x2501),
            None => None,
        },
    }?;
    if direct.data.len() < 4 {
        return None;
    }
    floats_of(direct.data, 1, 0).map(|v| v[0])
}

/// The controllers of a scene at time 0: the reader's own tally of what it could not evaluate, and the keyed count.
pub struct Reader<'a> {
    pub scene: Scene<'a>,
    pub unevaluated: Tally,
    pub keyed: u64,
}

impl<'a> Reader<'a> {
    pub fn new(scene: Scene<'a>) -> Reader<'a> {
        Reader { scene, unevaluated: Tally::default(), keyed: 0 }
    }

    fn chunk(&self, index: i64) -> Option<&'a Chunk<'a>> {
        if index >= 0 {
            self.scene.kid(index)
        } else {
            None
        }
    }

    fn class_id(&self, index: i64) -> Option<u64> {
        self.scene.class_id(index)
    }

    /// note(index): the class of an object this reader does not evaluate, counted by its name.
    fn note(&mut self, index: i64) -> Result<(), String> {
        let key = key_of(&self.scene.class_name(index))?;
        self.unevaluated.bump(key, 1);
        Ok(())
    }

    fn keyed_value(&mut self, c: &Chunk, table: &KeyTable) -> Result<Option<Vec<f64>>, String> {
        let v = first_key(c, table)?;
        if v.is_some() {
            self.keyed += 1;
        }
        Ok(v)
    }

    /// A float controller's value at time 0; `def` when there is none (BlenderMax's default for a missing component).
    fn float_at(&mut self, index: i64, def: f64, depth: usize) -> Result<f64, String> {
        if depth > MAX_DEPTH {
            return Ok(def);
        }
        let mut cur = index;
        let mut c = self.chunk(cur);
        let mut guid = c.and_then(|_| self.class_id(cur));
        let mut d = 0;
        while guid == Some(FLOAT_WIRE) && d < MAX_DEPTH {
            let cc = match c {
                Some(x) => x,
                None => break,
            };
            let refs = positional_refs(cc);
            if refs.is_empty() {
                return Ok(def);
            }
            cur = refs[0];
            c = self.chunk(cur);
            guid = c.and_then(|_| self.class_id(cur));
            d += 1;
        }
        let c = match c {
            Some(x) => x,
            None => return Ok(def),
        };
        if guid != Some(BEZIER_FLOAT) && guid != Some(LINEAR_FLOAT) {
            self.note(cur)?;
        }
        if let Some(key) = self.keyed_value(c, &FLOAT_KEYS)? {
            return Ok(key[0]);
        }
        Ok(static_float(c).unwrap_or(def))
    }

    /// A position controller at time 0 (x, y, z); zero when it is not one this reader evaluates.
    fn position_at(&mut self, index: i64, depth: usize) -> Result<[f64; 3], String> {
        let zero = [0.0f64; 3];
        let c = match self.chunk(index) {
            Some(c) if depth <= MAX_DEPTH => c,
            _ => return Ok(zero),
        };
        let guid = self.class_id(index);
        if guid == Some(POSITION_XYZ) {
            let refs = positional_refs(c);
            let mut out = [0.0f64; 3];
            for (k, o) in out.iter_mut().enumerate() {
                *o = self.float_at(refs.get(k).copied().unwrap_or(-1), 0.0, depth + 1)?;
            }
            return Ok(out);
        }
        if guid == Some(BEZIER_POSITION) || guid == Some(TCB_POSITION) {
            if let Some(key) = self.keyed_value(c, &POSITION_KEYS)? {
                return Ok([key[0], key[1], key[2]]);
            }
            if let Some(s) = first_chunk(&c.children, 0x2503) {
                if let Some(v) = floats_of(s.data, 3, 0) {
                    return Ok([v[0], v[1], v[2]]);
                }
            }
            self.note(index)?;
            return Ok(zero);
        }
        if guid == Some(POSITION_LIST) {
            let refs = positional_refs(c);
            return if refs.len() >= 3 { self.position_at(refs[0], depth + 1) } else { Ok(zero) };
        }
        self.note(index)?;
        Ok(zero)
    }

    /// A rotation controller at time 0, as a quaternion (w, x, y, z).
    fn rotation_at(&mut self, index: i64, depth: usize) -> Result<Quat, String> {
        let identity: Quat = [1.0, 0.0, 0.0, 0.0];
        let c = match self.chunk(index) {
            Some(c) if depth <= MAX_DEPTH => c,
            _ => return Ok(identity),
        };
        let guid = self.class_id(index);
        if guid == Some(EULER_XYZ) {
            let refs = positional_refs(c);
            let mut angles = [0.0f64; 3];
            for (k, a) in angles.iter_mut().enumerate() {
                *a = self.float_at(refs.get(k).copied().unwrap_or(-1), 0.0, 0)?;
            }
            let order = first_chunk(&c.children, EULER_ORDER_CHUNK);
            let o: i64 = match order {
                Some(ord) if ord.data.len() >= 4 => i32_le(ord.data, 0) as i64,
                _ => 0,
            };
            if o < 0 || o >= EULER_ORDERS.len() as i64 {
                self.unevaluated.bump(format!("Euler order {o} (read as XYZ)"), 1);
            }
            let order_ix = if o >= 0 && o < EULER_ORDERS.len() as i64 { o as usize } else { 0 };
            return Ok(euler_quat(angles, order_ix));
        }
        if guid == Some(TCB_ROTATION) {
            if let Some(key) = self.keyed_value(c, &ROTATION_KEYS)? {
                return Ok(max_quat(&key));
            }
            if let Some(s) = first_chunk(&c.children, 0x2504) {
                if let Some(v) = floats_of(s.data, 4, 0) {
                    return Ok(max_quat(&v));
                }
            }
            self.note(index)?;
            return Ok(identity);
        }
        if guid == Some(ROTATION_WIRE) {
            let refs = positional_refs(c);
            return if refs.is_empty() { Ok(identity) } else { self.rotation_at(refs[0], depth + 1) };
        }
        if guid == Some(ROTATION_LIST) {
            let refs = positional_refs(c);
            return if refs.len() > 3 { self.rotation_at(refs[0], depth + 1) } else { Ok(identity) };
        }
        self.note(index)?;
        Ok(identity)
    }

    /// A scale controller at time 0, as a scale matrix (BlenderMax's get_scale_matrix).
    fn scale_at(&mut self, index: i64, depth: usize) -> Result<Mat, String> {
        let c = match self.chunk(index) {
            Some(c) if depth <= MAX_DEPTH => c,
            _ => return Ok(identity_mat()),
        };
        let guid = self.class_id(index);
        if guid == Some(SCALE_XYZ) {
            let refs = positional_refs(c);
            let mut vals = [0.0f64; 3];
            for (k, v) in vals.iter_mut().enumerate() {
                *v = self.float_at(refs.get(k).copied().unwrap_or(-1), 1.0, 0)?;
            }
            return Ok(scale_mat(&vals));
        }
        if guid == Some(BEZIER_SCALE) || guid == Some(TCB_ZOOM) {
            if let Some(key) = self.keyed_value(c, &SCALE_KEYS)? {
                return Ok(scale_mat(&key));
            }
            let s = first_chunk(&c.children, 0x2505).or_else(|| first_chunk(&c.children, 0x2501));
            if let Some(s) = s {
                let vals = floats_of(s.data, s.data.len() / 4, 0).unwrap_or_default();
                return Ok(scale_mat(&vals));
            }
            self.note(index)?;
            return Ok(identity_mat());
        }
        if guid == Some(SCALE_LIST) {
            let refs = positional_refs(c);
            return if refs.is_empty() { Ok(identity_mat()) } else { self.scale_at(refs[0], depth + 1) };
        }
        self.note(index)?;
        Ok(identity_mat())
    }

    /// A node's placement: its key-0 controller (a Position/Rotation/Scale) at time 0, parent not included.
    pub fn controller_matrix(&mut self, index: Option<i64>) -> Result<Mat, String> {
        let index = match index {
            None => return Ok(identity_mat()),
            Some(i) => i,
        };
        let c = match self.chunk(index) {
            None => return Ok(identity_mat()),
            Some(c) => c,
        };
        if self.class_id(index) != Some(PRS_CONTROL) {
            self.note(index)?;
            return Ok(identity_mat());
        }
        let refs = positional_refs(c);
        let at = |k: usize| refs.get(k).copied().unwrap_or(-1);
        let t = self.position_at(at(0), 0)?;
        let r = self.rotation_at(at(1), 0)?;
        let s = self.scale_at(at(2), 0)?;
        Ok(mul(&mul(&translation(t), &quat_to_mat(r)), &s))
    }
}

/// A node's object offset (pivot): 0x096A translation, 0x096B quaternion, 0x096C scale; BlenderMax's object_offset.
pub fn object_offset(node: &Chunk) -> Mat {
    let t = first_chunk(&node.children, 0x096a).and_then(|c| floats_of(c.data, 3, 0));
    let q = first_chunk(&node.children, 0x096b).and_then(|c| floats_of(c.data, 4, 0));
    let s = first_chunk(&node.children, 0x096c);
    let tt = t.unwrap_or_else(|| vec![0.0, 0.0, 0.0]);
    let qq = q.unwrap_or_else(|| vec![0.0, 0.0, 0.0, 1.0]);
    let ss = s.and_then(|c| floats_of(c.data, (c.data.len() / 4).min(7), 0));
    let scale = scale_mat(&ss.unwrap_or_else(|| vec![1.0, 1.0, 1.0]));
    let tm = translation([tt[0], tt[1], tt[2]]);
    mul(&mul(&tm, &quat_to_mat(max_quat(&qq))), &scale)
}

/// The 0x2035 reference of a node, key 0 (the transform controller) when present.
pub fn key_zero_ref(node: &Chunk) -> Option<i64> {
    let r = first_chunk(&node.children, 0x2035)?;
    let mut at = 4;
    while at + 8 <= r.data.len() {
        if u32_le(r.data, at) == 0 {
            return Some(u32_le(r.data, at + 4) as i64);
        }
        at += 8;
    }
    None
}
