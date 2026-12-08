//! JavaScript's number functions as V8 and JavaScriptCore compute them, so this crate's numbers match
//! csg.ts's bit for bit. Rust's own versions differ: f64::round takes halves away from zero
//! (JavaScript takes them up), f64::hypot is libm's, and f64::min/max may give either zero.

use std::hash::{BuildHasherDefault, Hasher};

/// Math.round: the nearest whole number, halves up. As V8 and JavaScriptCore do it: up to the next
/// whole number, then back one when that is more than a half above.
#[inline]
pub fn round(x: f64) -> f64 {
    let c = x.ceil();
    if c - 0.5 <= x {
        c
    } else {
        c - 1.0
    }
}

/// Math.hypot(a, b, c): scaled by the largest and summed with Kahan's compensation, as V8's
/// MathHypot and JavaScriptCore's mathProtoFuncHypot both do it.
#[inline]
pub fn hypot3(a: f64, b: f64, c: f64) -> f64 {
    let (a, b, c) = (a.abs(), b.abs(), c.abs());
    if a == f64::INFINITY || b == f64::INFINITY || c == f64::INFINITY {
        return f64::INFINITY;
    }
    if a.is_nan() || b.is_nan() || c.is_nan() {
        return f64::NAN;
    }
    let mut max = 0.0;
    if a > max {
        max = a;
    }
    if b > max {
        max = b;
    }
    if c > max {
        max = c;
    }
    if max == 0.0 {
        return 0.0;
    }
    let mut sum = 0.0;
    let mut compensation = 0.0;
    for v in [a, b, c] {
        let n = v / max;
        let summand = n * n - compensation;
        let preliminary = sum + summand;
        compensation = (preliminary - sum) - summand;
        sum = preliminary;
    }
    sum.sqrt() * max
}

/// Math.min(a, b): NaN when either is, and -0 below 0.
#[inline]
pub fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a < b {
        a
    } else if b < a {
        b
    } else if a.is_sign_negative() || b.is_sign_negative() {
        // equal: only zeros can differ, and -0 is the smaller
        if a == 0.0 {
            -0.0
        } else {
            a
        }
    } else {
        a
    }
}

/// Math.max(a, b): NaN when either is, and 0 above -0.
#[inline]
pub fn max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a > b {
        a
    } else if b > a {
        b
    } else if a == 0.0 && (a.is_sign_positive() || b.is_sign_positive()) {
        0.0
    } else {
        a
    }
}

/// A whole number as a map key: the same key wherever csg.ts's string key (`${n}`) is the same, so
/// -0 is 0.
#[inline]
pub fn key(x: f64) -> u64 {
    if x == 0.0 {
        0
    } else if x.is_nan() {
        0x7ff8_0000_0000_0000
    } else {
        x.to_bits()
    }
}

/// Three numbers welded at `weld` as a key: csg.ts's `${Math.round(x / weld)},…`.
pub type Key3 = (u64, u64, u64);

#[inline]
pub fn weld_key(x: f64, y: f64, z: f64, weld: f64) -> Key3 {
    (key(round(x / weld)), key(round(y / weld)), key(round(z / weld)))
}

/// A quick hasher for keys of whole numbers: FxHash's mixing with murmur's finish, since the bits of
/// small whole doubles are all in their top half.
#[derive(Default, Clone, Copy)]
pub struct Mix(u64);

impl Hasher for Mix {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.write_u64(b as u64);
        }
    }
    #[inline]
    fn write_u64(&mut self, i: u64) {
        self.0 = (self.0.rotate_left(5) ^ i).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
    }
    #[inline]
    fn write_u32(&mut self, i: u32) {
        self.write_u64(i as u64);
    }
    #[inline]
    fn write_usize(&mut self, i: usize) {
        self.write_u64(i as u64);
    }
    #[inline]
    fn finish(&self) -> u64 {
        let mut h = self.0;
        h ^= h >> 33;
        h = h.wrapping_mul(0xff51_afd7_ed55_8ccd);
        h ^= h >> 33;
        h = h.wrapping_mul(0xc4ce_b9fe_1a85_ec53);
        h ^ (h >> 33)
    }
}

pub type Map<K, V> = std::collections::HashMap<K, V, BuildHasherDefault<Mix>>;
pub type Set<K> = std::collections::HashSet<K, BuildHasherDefault<Mix>>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounds_halves_up() {
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(-2.5), -2.0);
        assert_eq!(round(-0.4).to_bits(), (-0.0f64).to_bits());
        assert_eq!(round(0.49999999999999994), 0.0);
        assert_eq!(round(-1.5), -1.0);
    }

    #[test]
    fn hypot_matches_javascript() {
        // Math.hypot(1, 2, 3) and Math.hypot(3, 4, 0) in V8 and JavaScriptCore
        assert_eq!(hypot3(1.0, 2.0, 3.0), 3.7416573867739413);
        assert_eq!(hypot3(3.0, 4.0, 0.0), 5.0);
        assert_eq!(hypot3(0.0, -0.0, 0.0), 0.0);
    }

    #[test]
    fn min_max_zeros() {
        assert!(min(0.0, -0.0).is_sign_negative());
        assert!(max(-0.0, 0.0).is_sign_positive());
        assert!(max(-0.0, -0.0).is_sign_negative());
    }
}
