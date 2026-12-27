//! The maps the SketchUp writers key by corners and edges. Their keys come from one drawing and nothing reads a map's order,
//! so a multiply and a rotate a word does, where std's hasher costs more than the maps' own work.

use rodeo_format::Value;
use std::collections::{HashMap, HashSet};
use std::hash::{BuildHasherDefault, Hasher};

#[derive(Default)]
pub struct Fx(u64);

impl Fx {
    fn add(&mut self, w: u64) {
        self.0 = (self.0.rotate_left(5) ^ w).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
}

impl Hasher for Fx {
    fn finish(&self) -> u64 {
        let x = self.0;
        (x ^ (x >> 29)).wrapping_mul(0xbf58_476d_1ce4_e5b9) ^ (x >> 31)
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.add(b as u64);
        }
    }
    fn write_u32(&mut self, w: u32) {
        self.add(w as u64);
    }
    fn write_u64(&mut self, w: u64) {
        self.add(w);
    }
    fn write_i64(&mut self, w: i64) {
        self.add(w as u64);
    }
    fn write_usize(&mut self, w: usize) {
        self.add(w as u64);
    }
}

pub type FxMap<K, V> = HashMap<K, V, BuildHasherDefault<Fx>>;
pub type FxSet<K> = HashSet<K, BuildHasherDefault<Fx>>;

/// The numbers at `key` of an object, taken out of it when they are a plain list or a Float64Array
pub fn take_nums(input: &mut Value, key: &str) -> Option<Vec<f64>> {
    if let Value::Obj(kv) = input {
        if let Some((_, v)) = kv.iter_mut().find(|(k, _)| k.as_str() == key) {
            if matches!(v, Value::Nums(_) | Value::F64s(_)) {
                return match v.take() {
                    Value::Nums(n) | Value::F64s(n) => Some(n),
                    _ => None,
                };
            }
        }
    }
    input.get(key).nums()
}

/// The little-endian doubles at `key` of an object, taken out of it: the bytes a call's message gives over (a Uint8Array of
/// the stream), or a plain list or Float64Array (converted), so a stream is copied at most once into the module
pub fn take_stream(input: &mut Value, key: &str) -> Option<Vec<u8>> {
    if let Value::Obj(kv) = input {
        if let Some((_, v)) = kv.iter_mut().find(|(k, _)| k.as_str() == key) {
            if matches!(v, Value::Bytes(_)) {
                return match v.take() {
                    Value::Bytes(b) => Some(b),
                    _ => None,
                };
            }
        }
    }
    take_nums(input, key).map(|n| n.iter().flat_map(|x| x.to_le_bytes()).collect())
}

/// The doubles at `key` of an object, taken out of it: a byte view's bytes (little-endian doubles, as the TypeScript sends a
/// typed array of them) converted once, or a plain list or Float64Array as it is; empty where there is none
pub fn take_f64s(input: &mut Value, key: &str) -> Vec<f64> {
    match take_stream(input, key) {
        Some(bytes) => bytes.chunks_exact(8).map(|c| f64::from_le_bytes([c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]])).collect(),
        None => Vec::new(),
    }
}

/// A list of doubles taken out of an object, read where it lies: a byte view's bytes (little-endian doubles, as the
/// TypeScript sends a typed array of them), or a plain list, so a node's arrays are held once and not converted
pub enum Vals {
    Bytes(Vec<u8>),
    Plain(Vec<f64>),
}

impl Vals {
    pub fn len(&self) -> usize {
        match self {
            Vals::Bytes(b) => b.len() / 8,
            Vals::Plain(v) => v.len(),
        }
    }

    #[inline]
    pub fn at(&self, i: usize) -> f64 {
        match self {
            Vals::Bytes(b) => {
                let o = i * 8;
                f64::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3], b[o + 4], b[o + 5], b[o + 6], b[o + 7]])
            }
            Vals::Plain(v) => v[i],
        }
    }
}

/// The doubles at `key` of an object, taken out of it as they are (see Vals); empty where there is none
pub fn take_vals(input: &mut Value, key: &str) -> Vals {
    if let Value::Obj(kv) = input {
        if let Some((_, v)) = kv.iter_mut().find(|(k, _)| k.as_str() == key) {
            if matches!(v, Value::Bytes(_)) {
                return match v.take() {
                    Value::Bytes(b) => Vals::Bytes(b),
                    _ => Vals::Plain(Vec::new()),
                };
            }
        }
    }
    Vals::Plain(take_nums(input, key).unwrap_or_default())
}

/// A stream of little-endian doubles in parts: every part but the last is `part_bytes` long, so an element is found by
/// its place. The recorder hands its stream over as a list of byte views, one a part, so nothing is grown or copied on
/// the JavaScript side; a single byte view is one part.
pub struct Parts {
    parts: Vec<Vec<u8>>,
    part_bytes: usize,
    total: usize,
    /// the parts before this one have been given back (`read_to`)
    from: usize,
}

impl Parts {
    pub fn new(parts: Vec<Vec<u8>>) -> Parts {
        let part_bytes = if parts.len() > 1 { parts[0].len().max(8) } else { usize::MAX };
        let total = parts.iter().map(|p| p.len()).sum::<usize>() / 8;
        Parts { parts, part_bytes, total, from: 0 }
    }

    pub fn empty() -> Parts {
        Parts::new(Vec::new())
    }

    /// how many doubles there are (those given back too)
    pub fn doubles(&self) -> usize {
        self.total
    }

    /// Gives back the parts that end at or before element `i`, for a reader that never goes back past it
    pub fn read_to(&mut self, i: usize) {
        let part = (i * 8 / self.part_bytes).min(self.parts.len());
        while self.from < part {
            self.parts[self.from] = Vec::new();
            self.from += 1;
        }
    }

    /// the double at element `i`, if there is one
    pub fn at(&self, i: usize) -> Option<f64> {
        let at = i.checked_mul(8)?;
        let part = self.parts.get(at / self.part_bytes)?;
        let off = at % self.part_bytes;
        let bytes: [u8; 8] = part.get(off..off + 8)?.try_into().ok()?;
        Some(f64::from_le_bytes(bytes))
    }
}

/// The stream at `key` of an object, taken out of it in parts: a list of byte views (one part each), a single byte view,
/// or a plain list or Float64Array (converted, one part); None where there is none
pub fn take_parts(input: &mut Value, key: &str) -> Option<Parts> {
    if let Value::Obj(kv) = input {
        if let Some((_, v)) = kv.iter_mut().find(|(k, _)| k.as_str() == key) {
            match v {
                Value::Bytes(_) => {
                    if let Value::Bytes(b) = v.take() {
                        return Some(Parts::new(vec![b]));
                    }
                }
                Value::Arr(_) => {
                    if let Value::Arr(items) = v.take() {
                        let parts = items
                            .into_iter()
                            .filter_map(|x| match x {
                                Value::Bytes(b) => Some(b),
                                _ => None,
                            })
                            .collect();
                        return Some(Parts::new(parts));
                    }
                }
                _ => {}
            }
        }
    }
    take_stream(input, key).map(|b| Parts::new(vec![b]))
}
