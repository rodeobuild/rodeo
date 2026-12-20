//! A fast hasher (FxHash's step, as step's fx.rs has it) for the writer's maps. Their keys are ids, texts and the model's
//! own numbers, and no output depends on a map's order (each keeps its insertion order beside it where the order matters),
//! so SipHash's resistance to chosen keys buys nothing here: on a drawing of 3,170 objects it was a twentieth of op 100.

use std::hash::{BuildHasherDefault, Hasher};

#[derive(Default, Clone, Copy)]
pub struct Fx(u64);

impl Fx {
    #[inline]
    fn add(&mut self, w: u64) {
        self.0 = (self.0.rotate_left(5) ^ w).wrapping_mul(0x517c_c1b7_2722_0a95);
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
            let mut b = [0u8; 8];
            b[..rest.len()].copy_from_slice(rest);
            self.add(u64::from_le_bytes(b) ^ ((rest.len() as u64) << 59));
        }
    }
    #[inline]
    fn write_u8(&mut self, i: u8) {
        self.add(i as u64);
    }
    #[inline]
    fn write_u16(&mut self, i: u16) {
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
        // the well-mixed high bits turned down to where hashbrown takes a bucket from (the low bits: Fx's last
        // multiply leaves them depending on few input bits, so a set of ids clumped and every probe compared keys;
        // rustc-hash 2 finishes the same way)
        self.0.rotate_left(26)
    }
}

/// std's HashMap with the Fx hasher (made with `default()`, not `new()`).
pub type HashMap<K, V> = std::collections::HashMap<K, V, BuildHasherDefault<Fx>>;
/// std's HashSet with the Fx hasher.
pub type HashSet<K> = std::collections::HashSet<K, BuildHasherDefault<Fx>>;
