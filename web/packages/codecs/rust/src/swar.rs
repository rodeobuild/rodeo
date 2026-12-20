//! Byte scans eight bytes at a time (SWAR: SIMD within a register, no unsafe, no SIMD instructions). WebAssembly without
//! the simd128 feature scans byte by byte, so these walk the text in u64 words: a word that holds a byte is found with
//! the zero-byte test ((x ^ splat) - 0x01..) & !(x ^ splat) & 0x80.., and a word without it is counted in a few
//! shifts. The results are the same as the byte loops they replace.

const LO: u64 = 0x0101_0101_0101_0101;
const HI: u64 = 0x8080_8080_8080_8080;

#[inline]
fn word(b: &[u8], i: usize) -> u64 {
    u64::from_le_bytes(b[i..i + 8].try_into().unwrap())
}

/// Whether some byte of `x` is `c`. The zero-byte test is exact for "some byte is zero" (a byte above a zero can be
/// flagged falsely, but never a word without one).
#[inline]
fn has_byte(x: u64, c: u8) -> bool {
    let v = x ^ (LO * c as u64);
    (v.wrapping_sub(LO) & !v & HI) != 0
}

/// The index of the first `c` at or after `from`.
pub fn find_byte(b: &[u8], from: usize, c: u8) -> Option<usize> {
    let n = b.len();
    let mut i = from;
    while i + 8 <= n && !has_byte(word(b, i), c) {
        i += 8;
    }
    (i..n).find(|&k| b[k] == c)
}

/// The UTF-16 units of the 8 bytes of `x`: every byte that is not a UTF-8 continuation (10xxxxxx) is one unit, and a
/// 4-byte lead (11110xxx, at or above 0xF0) is two.
#[inline]
fn units_of(x: u64) -> usize {
    let cont = (x & !(x << 1) & HI).count_ones() as usize;
    let lead4 = (x & (x << 1) & (x << 2) & (x << 3) & HI).count_ones() as usize;
    (8 - cont) + lead4
}

/// The UTF-16 length of the UTF-8 bytes `b` (each well-formed character counted as JavaScript counts it).
pub fn utf16_count(b: &[u8]) -> usize {
    let n = b.len();
    let mut i = 0;
    let mut units = 0usize;
    while i + 8 <= n {
        units += units_of(word(b, i));
        i += 8;
    }
    for &c in &b[i..] {
        units += if c & 0xC0 == 0x80 {
            0
        } else if c >= 0xF0 {
            2
        } else {
            1
        };
    }
    units
}

/// Scans from `from` to the next `<` (or the end). Returns that position, whether an `&` came before it, and the
/// UTF-16 units of the bytes from `from` up to it. One walk over the text: the three answers come from the same words.
pub fn scan_text(b: &[u8], from: usize) -> (usize, bool, usize) {
    let n = b.len();
    let mut i = from;
    let mut amp = false;
    let mut units = 0usize;
    while i + 8 <= n {
        let x = word(b, i);
        if has_byte(x, b'<') {
            break;
        }
        amp |= has_byte(x, b'&');
        units += units_of(x);
        i += 8;
    }
    while i < n {
        let c = b[i];
        if c == b'<' {
            return (i, amp, units);
        }
        if c == b'&' {
            amp = true;
        }
        units += if c & 0xC0 == 0x80 {
            0
        } else if c >= 0xF0 {
            2
        } else {
            1
        };
        i += 1;
    }
    (n, amp, units)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agrees_with_byte_loops() {
        let s = "ab<c&é😀x<\u{1F600}&<".as_bytes();
        for from in 0..s.len() {
            let want = (from..s.len()).find(|&k| s[k] == b'<');
            assert_eq!(find_byte(s, from, b'<'), want);
            let (lt, amp, units) = scan_text(s, from);
            let end = want.unwrap_or(s.len());
            assert_eq!(lt, end);
            assert_eq!(amp, s[from..end].contains(&b'&'));
            assert_eq!(units, std::str::from_utf8(&s[from..end]).unwrap().encode_utf16().count());
        }
    }
}
