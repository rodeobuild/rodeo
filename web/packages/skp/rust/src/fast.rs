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
