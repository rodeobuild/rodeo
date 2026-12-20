//! A cheap hasher for the maps the held export builds per call (keys are record indexes, names and guids). std's default
//! SipHash costs more than the lookups it guards on a small drawing; the iteration order of a std map is random per process
//! already, so no output depends on the hasher. Multiplicative (FxHash-style) over 8-byte words.

use std::collections::{HashMap, HashSet};
use std::hash::{BuildHasherDefault, Hasher};

#[derive(Default, Clone, Copy)]
pub struct Fx(u64);

const SEED: u64 = 0x51_7c_c1_b7_27_22_0a_95;

impl Fx {
    #[inline]
    fn add(&mut self, v: u64) {
        self.0 = (self.0.rotate_left(5) ^ v).wrapping_mul(SEED);
    }
}

impl Hasher for Fx {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        let mut chunks = bytes.chunks_exact(8);
        for c in &mut chunks {
            self.add(u64::from_le_bytes([c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]]));
        }
        let rest = chunks.remainder();
        if !rest.is_empty() {
            let mut v = 0u64;
            for (i, &b) in rest.iter().enumerate() {
                v |= (b as u64) << (8 * i);
            }
            self.add(v);
        }
    }
    #[inline]
    fn write_u8(&mut self, i: u8) {
        self.add(i as u64);
    }
    #[inline]
    fn write_u32(&mut self, i: u32) {
        self.add(i as u64);
    }
    #[inline]
    fn write_u64(&mut self, i: u64) {
        self.add(i);
    }
    #[inline]
    fn write_usize(&mut self, i: usize) {
        self.add(i as u64);
    }
    #[inline]
    fn finish(&self) -> u64 {
        // the product's entropy is in its high bits; hashbrown picks buckets from the low ones
        self.0.rotate_left(26)
    }
}

pub type FxHashMap<K, V> = HashMap<K, V, BuildHasherDefault<Fx>>;

/// Fx with a full finish (murmur3's fmix64): for keys that are a float's bits, whose low bits are zero on round numbers,
/// so the product's low bits are zero too and Fx's rotated finish leaves hashbrown's tag bits (the top seven) alike.
#[derive(Default, Clone, Copy)]
pub struct Fm(Fx);

impl Hasher for Fm {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        self.0.write(bytes);
    }
    #[inline]
    fn write_u64(&mut self, i: u64) {
        self.0.add(i);
    }
    #[inline]
    fn finish(&self) -> u64 {
        let mut h = (self.0).0;
        h ^= h >> 33;
        h = h.wrapping_mul(0xff51_afd7_ed55_8ccd);
        h ^= h >> 33;
        h = h.wrapping_mul(0xc4ce_b9fe_1a85_ec53);
        h ^ (h >> 33)
    }
}

pub type FmHashMap<K, V> = HashMap<K, V, BuildHasherDefault<Fm>>;
pub type FxHashSet<K> = HashSet<K, BuildHasherDefault<Fx>>;
