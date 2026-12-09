//! read.ts's acisOfSection, acisOfPrototype and blobOf: the ACIS data of each solid, region and body in an R2013 file's
//! AcDsPrototype_1b section, by handle (DwgPrototype1bReader in ACadSharp), step for step. Reads past the section give 0 as
//! the TypeScript's `b[p]` does. A count whose records cannot fit in the section throws (the TypeScript does the same).
//! Positions are f64, as the TypeScript's numbers are; a segment index past the list throws, which leaves the whole
//! section's data out, as acisOfSection does.

use std::collections::HashMap;

const SEGMENT_HEADER: f64 = 48.0;
/// The DataSize that marks a record kept in blob pages.
const BLOB_SIZE: f64 = 0xbb10_6bb1u32 as f64;
/// The size in bytes of a property value by its type number; 0 for the types with no fixed size.
const TYPE_SIZES: [f64; 16] = [0.0, 0.0, 2.0, 1.0, 2.0, 4.0, 8.0, 1.0, 2.0, 4.0, 8.0, 4.0, 8.0, 0.0, 0.0, 0.0];
/// The schema property flag that says a property has no type.
const NO_TYPE: u64 = 2;

type R<T> = Result<T, ()>;

/// b[p] for a position: 0 past the end or off a whole number (the TypeScript's undefined reads as 0 in these ORs).
fn at(b: &[u8], p: f64) -> f64 {
    if p >= 0.0 && p.fract() == 0.0 && p < b.len() as f64 {
        b[p as usize] as f64
    } else {
        0.0
    }
}

fn u16_at(b: &[u8], p: f64) -> f64 {
    at(b, p) + at(b, p + 1.0) * 256.0
}

fn u32_at(b: &[u8], p: f64) -> f64 {
    at(b, p) + at(b, p + 1.0) * 256.0 + at(b, p + 2.0) * 65_536.0 + at(b, p + 3.0) * 16_777_216.0
}

/// u64(b, p) = u32(b, p) + u32(b, p + 4) * 2 ** 32.
fn u64_at(b: &[u8], p: f64) -> f64 {
    u32_at(b, p) + u32_at(b, p + 4.0) * 4_294_967_296.0
}

/// The bytes from `from` to `to`, as a JavaScript slice gives them (clamped to the section).
fn slice(b: &[u8], from: f64, to: f64) -> Vec<u8> {
    let len = b.len() as f64;
    let s = from.clamp(0.0, len) as usize;
    let e = to.clamp(0.0, len).max(s as f64) as usize;
    b[s..e].to_vec()
}

/// read.ts's acisOfSection: the ACIS data of the section, by handle; empty when there is no section or it does not read.
pub fn acis_of_section(b: Option<&[u8]>) -> Vec<(f64, Vec<u8>)> {
    match b {
        None => Vec::new(),
        Some(b) => acis_of_prototype(b).unwrap_or_default(),
    }
}

/// segment(i): the segment's start, or a throw (`!(i < segments.length)`).
fn segment(segments: &[f64], i: f64) -> R<f64> {
    if i < segments.len() as f64 {
        Ok(segments[i as usize])
    } else {
        Err(())
    }
}

/// acisOfPrototype, with the records that hold ASM_Data, each by its handle. A later record with the same handle replaces
/// the earlier one's data (a Map), so the last one wins.
fn acis_of_prototype(b: &[u8]) -> R<Vec<(f64, Vec<u8>)>> {
    let len = b.len() as f64;
    let mut out: HashMap<u64, (f64, Vec<u8>)> = HashMap::new();
    let segments_at = u32_at(b, 24.0);
    let segment_count = u32_at(b, 32.0);
    if segment_count * 12.0 > len {
        return Err(());
    }
    let mut segments: Vec<f64> = Vec::new();
    for i in 0..segment_count as u64 {
        segments.push(u64_at(b, segments_at + SEGMENT_HEADER + 12.0 * i as f64));
    }
    // the schema index: the schemas by their segment, and the property entries by theirs
    let mut p = segment(&segments, u32_at(b, 36.0))? + SEGMENT_HEADER;
    let schema_count = u32_at(b, p);
    p += 8.0;
    if schema_count * 12.0 > len {
        return Err(());
    }
    let mut schema_pointers: Vec<(f64, f64)> = Vec::new();
    for _ in 0..schema_count as u64 {
        schema_pointers.push((u32_at(b, p), u32_at(b, p + 4.0)));
        p += 12.0;
    }
    p += 8.0;
    let property_count = u32_at(b, p);
    p += 8.0;
    if property_count * 12.0 > len {
        return Err(());
    }
    let mut property_segments: Vec<f64> = Vec::new();
    for _ in 0..property_count as u64 {
        property_segments.push(u32_at(b, p));
        p += 12.0;
    }
    // the schemas of each segment, and the names of the properties they have, by schema index
    let mut properties: HashMap<u64, Vec<Vec<u8>>> = HashMap::new();
    let mut seen: Vec<f64> = Vec::new();
    for (_, seg) in &schema_pointers {
        if !seen.contains(seg) {
            seen.push(*seg);
        }
    }
    for seg in seen {
        let start = segment(&segments, seg)?;
        let own = u32_at(b, start + 8.0);
        p = start + SEGMENT_HEADER;
        p += 8.0 * property_segments.iter().filter(|s| **s == own).count() as f64;
        let mut found: Vec<(f64, Vec<f64>)> = Vec::new();
        for (index, sseg) in &schema_pointers {
            if *sseg != own {
                continue;
            }
            p += 2.0 + 8.0 * u16_at(b, p); // the schema's index entries
            let prop_count = u16_at(b, p);
            p += 2.0;
            let mut names: Vec<f64> = Vec::new();
            for _ in 0..prop_count as u64 {
                let flags = u32_at(b, p) as u64;
                names.push(u32_at(b, p + 4.0));
                p += 8.0;
                let mut type_size = 0.0;
                if flags & NO_TYPE == 0 {
                    let ty = u32_at(b, p);
                    p += 4.0;
                    if ty == 14.0 {
                        type_size = u32_at(b, p);
                        p += 4.0;
                    } else {
                        type_size = if ty < 16.0 { TYPE_SIZES[ty as usize] } else { 0.0 };
                    }
                }
                if flags == 1 || flags == 8 {
                    p += 4.0; // an unknown field
                }
                p += 2.0 + u16_at(b, p) * type_size; // the property's values
            }
            found.push((*index, names));
        }
        // the property names follow, at the next 16-byte boundary
        p += (16.0 - p % 16.0) % 16.0;
        let name_count = u32_at(b, p);
        p += 4.0;
        let mut table: Vec<Vec<u8>> = Vec::new();
        for _ in 0..name_count as u64 {
            let start = p.max(0.0) as usize;
            let Some(rel) = b.get(start..).and_then(|s| s.iter().position(|&c| c == 0)) else {
                return Err(()); // a property name is not ended
            };
            let end = start + rel;
            table.push(b[start..end].to_vec());
            p = end as f64 + 1.0;
        }
        for (schema, names) in found {
            let list: Vec<Vec<u8>> = names.iter().map(|n| table.get(*n as usize).cloned().unwrap_or_default()).collect();
            properties.insert(schema as u64, list);
        }
    }
    // the data index: each record's segment, its offset within that segment's data, and its schema
    let data_start = segment(&segments, u32_at(b, 40.0))?;
    p = data_start + SEGMENT_HEADER + 8.0;
    let entry_count = u32_at(b, data_start + SEGMENT_HEADER);
    if entry_count * 12.0 > len {
        return Err(());
    }
    let mut by_segment: Vec<(f64, Vec<(f64, f64)>)> = Vec::new();
    for _ in 0..entry_count as u64 {
        let seg = u32_at(b, p);
        if seg != 0.0 {
            let entry = (u32_at(b, p + 4.0), u32_at(b, p + 8.0));
            match by_segment.iter_mut().find(|(s, _)| *s == seg) {
                Some((_, list)) => list.push(entry),
                None => by_segment.push((seg, vec![entry])),
            }
        }
        p += 12.0;
    }
    for (seg, entries) in by_segment {
        let start = segment(&segments, seg)?;
        // `u32 << 4` is a 32-bit shift in the TypeScript
        let shifted = ((u32_at(b, start + 36.0) as u32) as i32).wrapping_shl(4) as f64;
        let data_ref = start + shifted;
        for (offset, schema) in entries {
            let names = properties.get(&(schema as u64));
            let has_asm = names.is_some_and(|l| l.iter().any(|n| n.as_slice() == b"ASM_Data"));
            if !has_asm {
                continue;
            }
            // the record's header: its size, an unknown field, its handle and its offset from dataRef
            let h = start + SEGMENT_HEADER + offset;
            let handle = u64_at(b, h + 8.0);
            let at_ = data_ref + u32_at(b, h + 16.0);
            let size = u32_at(b, at_);
            let data = if size == BLOB_SIZE { blob_of(b, at_ + 4.0, &segments)? } else { slice(b, at_ + 4.0, at_ + 4.0 + size) };
            out.insert(handle.to_bits(), (handle, data));
        }
    }
    Ok(out.into_values().collect())
}

/// blobOf: a record kept in blob pages, its pages' data joined.
fn blob_of(b: &[u8], at_: f64, segments: &[f64]) -> R<Vec<u8>> {
    let pages = u32_at(b, at_ + 8.0);
    if pages * 8.0 > b.len() as f64 {
        return Err(());
    }
    let mut out: Vec<u8> = Vec::new();
    for k in 0..pages as u64 {
        let start = segment(segments, u32_at(b, at_ + 32.0 + 8.0 * k as f64))?;
        // a blob segment: its header, then the total size, the page's start and index and count, and its data
        let size = u64_at(b, start + SEGMENT_HEADER + 24.0);
        let from = start + SEGMENT_HEADER + 32.0;
        out.extend(slice(b, from, from + size));
    }
    Ok(out)
}
