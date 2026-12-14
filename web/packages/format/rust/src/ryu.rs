//! The shortest digits of a double, Ryu's d2s (Ulf Adams, 2018): the digits that read back as the double and are the fewest,
//! the nearest of those where there are several, which is what JavaScript's Number::toString picks. Used by js.rs's
//! push_num in place of core's {:e} and the decimal-grid attempt, with the same digits (checked against them on tens of
//! millions of values: ryu.check in the scratch bench, and push_num against String(n) in node).
//!
//! The 128-bit powers of five are in ryu_table.rs (generated, not by hand).

use crate::ryu_table::{POW5_INV_SPLIT, POW5_SPLIT};

const MANTISSA_BITS: i32 = 52;
const BIAS: i32 = 1023;
const POW5_BITCOUNT: i32 = 125;
const POW5_INV_BITCOUNT: i32 = 125;

#[inline]
fn pow5bits(e: i32) -> i32 {
    ((e as u32).wrapping_mul(1217359) >> 19) as i32 + 1
}

#[inline]
fn log10_pow2(e: i32) -> i32 {
    (e as u32).wrapping_mul(78913) as i32 >> 18
}

#[inline]
fn log10_pow5(e: i32) -> i32 {
    (e as u32).wrapping_mul(732923) as i32 >> 20
}

#[inline]
fn pow5_factor(mut v: u64) -> u32 {
    let mut count = 0;
    loop {
        let q = v / 5;
        if v - 5 * q != 0 {
            return count;
        }
        v = q;
        count += 1;
    }
}

#[inline]
fn multiple_of_power_of_5(v: u64, p: i32) -> bool {
    pow5_factor(v) >= p as u32
}

#[inline]
fn multiple_of_power_of_2(v: u64, p: i32) -> bool {
    v & ((1u64 << p) - 1) == 0
}

/// a × b as (low, high) 64-bit halves, from four 32-bit products: WebAssembly has no 64 × 64 → 128 multiply, and Rust's
/// u128 one is a call to a 128 × 128 multiply (compiler-builtins' __multi3) through memory.
#[inline(always)]
fn umul128(a: u64, b: u64) -> (u64, u64) {
    let (a0, a1) = (a & 0xffff_ffff, a >> 32);
    let (b0, b1) = (b & 0xffff_ffff, b >> 32);
    let p00 = a0 * b0;
    let p01 = a0 * b1;
    let p10 = a1 * b0;
    let p11 = a1 * b1;
    let mid = (p00 >> 32) + (p01 & 0xffff_ffff) + (p10 & 0xffff_ffff);
    ((p00 & 0xffff_ffff) | (mid << 32), p11 + (p01 >> 32) + (p10 >> 32) + (mid >> 32))
}

/// (hi:lo) >> dist, 0 < dist < 64
#[inline(always)]
fn shift_right_128(lo: u64, hi: u64, dist: u32) -> u64 {
    (hi << (64 - dist)) | (lo >> dist)
}

/// (4m × mul) >> j, ((4m + 2) × mul) >> j and ((4m − 1 − mm_shift) × mul) >> j, with mul the 125-bit value as [low,
/// high] halves: Ryu's mulShiftAll64 for 64-bit machines without a 128-bit type, from the two products of 2m alone
/// (the others differ from it by mul, added or taken off across the 192 bits). (vr, vp, vm)
#[inline(always)]
fn mul_shift_all(m: u64, mul: [u64; 2], j: i32, mm_shift: u64) -> (u64, u64, u64) {
    let m = m << 1; // at most 55 bits
    let (lo, tmp) = umul128(m, mul[0]);
    let (low1, mut hi) = umul128(m, mul[1]);
    let mid = tmp.wrapping_add(low1);
    hi += (mid < tmp) as u64;

    let lo2 = lo.wrapping_add(mul[0]);
    let mid2 = mid.wrapping_add(mul[1]).wrapping_add((lo2 < lo) as u64);
    let hi2 = hi.wrapping_add((mid2 < mid) as u64);
    let vp = shift_right_128(mid2, hi2, (j - 64 - 1) as u32);

    let vm = if mm_shift == 1 {
        let lo3 = lo.wrapping_sub(mul[0]);
        let mid3 = mid.wrapping_sub(mul[1]).wrapping_sub((lo3 > lo) as u64);
        let hi3 = hi.wrapping_sub((mid3 > mid) as u64);
        shift_right_128(mid3, hi3, (j - 64 - 1) as u32)
    } else {
        let lo3 = lo.wrapping_add(lo);
        let mid3 = mid.wrapping_add(mid).wrapping_add((lo3 < lo) as u64);
        let hi3 = hi.wrapping_add(hi).wrapping_add((mid3 < mid) as u64);
        let lo4 = lo3.wrapping_sub(mul[0]);
        let mid4 = mid3.wrapping_sub(mul[1]).wrapping_sub((lo4 > lo3) as u64);
        let hi4 = hi3.wrapping_sub((mid4 > mid3) as u64);
        shift_right_128(mid4, hi4, (j - 64) as u32)
    };
    (shift_right_128(mid, hi, (j - 64 - 1) as u32), vp, vm)
}

/// The shortest decimal that reads back as `a` (finite, above 0): output × 10^exp, with output's trailing zeros taken out.
pub fn shortest(a: f64) -> (u64, i32) {
    let bits = a.to_bits();
    let ieee_mantissa = bits & ((1u64 << MANTISSA_BITS) - 1);
    let ieee_exponent = ((bits >> MANTISSA_BITS) & 0x7ff) as i32;
    let (e2, m2) = if ieee_exponent == 0 {
        (1 - BIAS - MANTISSA_BITS - 2, ieee_mantissa)
    } else {
        (ieee_exponent - BIAS - MANTISSA_BITS - 2, (1u64 << MANTISSA_BITS) | ieee_mantissa)
    };
    let accept_bounds = m2 & 1 == 0;
    let mv = 4 * m2;
    let mm_shift: u64 = (ieee_mantissa != 0 || ieee_exponent <= 1) as u64;

    let mut vm_is_trailing_zeros = false;
    let mut vr_is_trailing_zeros = false;
    let (mut vr, mut vp, mut vm, e10);
    if e2 >= 0 {
        let q = log10_pow2(e2) - (e2 > 3) as i32;
        e10 = q;
        let k = POW5_INV_BITCOUNT + pow5bits(q) - 1;
        let i = -e2 + q + k;
        let mul = POW5_INV_SPLIT[q as usize];
        (vr, vp, vm) = mul_shift_all(m2, mul, i, mm_shift);
        if q <= 21 {
            let mv_mod5 = mv % 5;
            if mv_mod5 == 0 {
                vr_is_trailing_zeros = multiple_of_power_of_5(mv, q);
            } else if accept_bounds {
                vm_is_trailing_zeros = multiple_of_power_of_5(mv - 1 - mm_shift, q);
            } else {
                vp -= multiple_of_power_of_5(mv + 2, q) as u64;
            }
        }
    } else {
        let q = log10_pow5(-e2) - (-e2 > 1) as i32;
        e10 = q + e2;
        let i = -e2 - q;
        let k = pow5bits(i) - POW5_BITCOUNT;
        let j = q - k;
        let mul = POW5_SPLIT[i as usize];
        (vr, vp, vm) = mul_shift_all(m2, mul, j, mm_shift);
        if q <= 1 {
            vr_is_trailing_zeros = true;
            if accept_bounds {
                vm_is_trailing_zeros = mm_shift == 1;
            } else {
                vp -= 1;
            }
        } else if q < 63 {
            vr_is_trailing_zeros = multiple_of_power_of_2(mv, q);
        }
    }

    let mut removed: i32 = 0;
    let mut last_removed: u64 = 0;
    let output;
    if vm_is_trailing_zeros || vr_is_trailing_zeros {
        while vp / 10 > vm / 10 {
            vm_is_trailing_zeros &= vm % 10 == 0;
            vr_is_trailing_zeros &= last_removed == 0;
            last_removed = vr % 10;
            vr /= 10;
            vp /= 10;
            vm /= 10;
            removed += 1;
        }
        if vm_is_trailing_zeros {
            while vm % 10 == 0 {
                vr_is_trailing_zeros &= last_removed == 0;
                last_removed = vr % 10;
                vr /= 10;
                vp /= 10;
                vm /= 10;
                removed += 1;
            }
        }
        if vr_is_trailing_zeros && last_removed == 5 && vr % 2 == 0 {
            last_removed = 4;
        }
        output = vr + ((vr == vm && (!accept_bounds || !vm_is_trailing_zeros)) || last_removed >= 5) as u64;
    } else {
        let mut round_up = false;
        if vp / 100 > vm / 100 {
            round_up = vr % 100 >= 50;
            vr /= 100;
            vp /= 100;
            vm /= 100;
            removed += 2;
        }
        while vp / 10 > vm / 10 {
            round_up = vr % 10 >= 5;
            vr /= 10;
            vp /= 10;
            vm /= 10;
            removed += 1;
        }
        output = vr + (vr == vm || round_up) as u64;
    }
    let mut out = output;
    let mut exp = e10 + removed;
    while out % 10 == 0 && out != 0 {
        out /= 10;
        exp += 1;
    }
    (out, exp)
}
