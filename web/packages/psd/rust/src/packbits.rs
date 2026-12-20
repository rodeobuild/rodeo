//! The PackBits encoders, as the two writers use them. Each keeps its own rule for where a literal run stops, so each
//! writer's bytes stay what they were: `pack_row` (write.ts's packRow) stops a literal before a pair of equal bytes,
//! `pack_bits` (layerWriter.ts's packBits) before a run of three.

/// write.ts's packRow: a run of 2 to 128 equal bytes is a header 257 − n and the byte; a literal is up to 128 bytes,
/// stopping before a pair of equal bytes.
pub fn pack_row(row: &[u8]) -> Vec<u8> {
    let n = row.len();
    let mut out = Vec::with_capacity(n * 2 + 2);
    let mut i = 0;
    while i < n {
        let mut run = 1;
        while i + run < n && run < 128 && row[i + run] == row[i] {
            run += 1;
        }
        if run >= 2 {
            out.push(((257 - run) & 255) as u8);
            out.push(row[i]);
            i += run;
            continue;
        }
        let mut end = i + 1;
        while end < n && end - i < 128 && !(end + 1 < n && row[end] == row[end + 1]) {
            end += 1;
        }
        out.push((end - i - 1) as u8);
        out.extend_from_slice(&row[i..end]);
        i = end;
    }
    out
}

/// layerWriter.ts's packBits: as pack_row, but a literal stops before a run of three (a run saves a byte from two).
pub fn pack_bits(src: &[u8]) -> Vec<u8> {
    let n = src.len();
    let mut out = Vec::with_capacity(n + n / 128 + 2);
    let mut i = 0;
    while i < n {
        if i + 1 < n && src[i] == src[i + 1] {
            let mut run = 2;
            while i + run < n && run < 128 && src[i + run] == src[i] {
                run += 1;
            }
            out.push((257 - run) as u8);
            out.push(src[i]);
            i += run;
            continue;
        }
        let start = i;
        i += 1;
        while i < n && i - start < 128 && !(i + 2 < n && src[i] == src[i + 1] && src[i] == src[i + 2]) {
            i += 1;
        }
        out.push((i - start - 1) as u8);
        out.extend_from_slice(&src[start..i]);
    }
    out
}
