//! hashWords (../src/hash.ts, operation 16; the plug-in host's mesh digest in src/features/plugins/meshes.ts): two 32-bit
//! hashes of a list of 32-bit words, a multiply-and-xor pass each, from a seed. The words cross as their bytes, little
//! endian (the layout of a Uint32Array on every platform the editor runs on). Each hash comes back as its unsigned value.
//! It sits in psd because psd has no dependents, so a change here rebuilds no other module.

/// The two hashes of `bytes` read as little-endian 32-bit words, seeded by `seed` (0 or 1 in the editor).
pub fn hash_words(bytes: &[u8], seed: i32) -> (u32, u32) {
    let n = bytes.len() / 4;
    // the same operations as the TypeScript, on 32-bit integers: a ^ w and Math.imul wrap, >>> 13 is unsigned
    let mut a: i32 = (0x811c_9dc5_u32 as i32) ^ seed;
    let mut b: i32 = (((0x9747_b28c_u32 as i32) ^ (n as i32)).wrapping_mul(0x5bd1_e995_u32 as i32)) ^ seed;
    for c in bytes.chunks_exact(4) {
        let w = u32::from_le_bytes([c[0], c[1], c[2], c[3]]) as i32;
        a = (a ^ w).wrapping_mul(0x0100_0193);
        b = (b ^ w).wrapping_mul(0x5bd1_e995_u32 as i32);
        b ^= ((b as u32) >> 13) as i32;
    }
    (a as u32, b as u32)
}
