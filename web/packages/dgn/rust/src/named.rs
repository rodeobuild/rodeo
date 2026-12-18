//! The named views and the reference file attachments of dgnViews.ts (namedViewsOf and attachmentsOf), step for step.
//! Both read the element list the caller gives (the walk of views.rs's scan, sent flat from the TypeScript), so a list
//! that is not the file's own is read as given, as the TypeScript reads it.

use crate::tcb::ViewFrame;
use crate::views::{byte, u16, vax32, vax_double, Element};
use rodeo_format::{Obj, Value};

/// The first 56 bytes of a named view's element are its header (dgnViews.ts NAMED_VIEW_MIN_BYTES).
const NAMED_VIEW_MIN_BYTES: usize = 174;
/// The attachment's fixed part, from byte 36 of the element (dgnViews.ts ATTACHMENT_FIXED_BYTES).
const ATTACHMENT_FIXED_BYTES: usize = 458;
/// The clip rectangle MicroStation writes for an unclipped attachment (dgnViews.ts FULL_RANGE).
const FULL_RANGE: i32 = 2147483647;

/// The element list as the TypeScript sends it: six numbers an element (at, end, type, level, complex, deleted).
pub fn elements_of(flat: &[f64]) -> Vec<Element> {
    flat.chunks_exact(6)
        .map(|c| Element {
            at: c[0] as usize,
            end: c[1] as usize,
            ty: c[2] as u32,
            level: c[3] as u32,
            complex: c[4] != 0.0,
            deleted: c[5] != 0.0,
        })
        .collect()
}

/// Latin-1 characters from a byte run, cut at the first NUL (dgnViews.ts latin1).
fn latin1(b: &[u8], o: usize, n: usize) -> String {
    let mut s = String::new();
    for i in 0..n {
        if o + i >= b.len() {
            break;
        }
        let c = b[o + i];
        if c == 0 {
            break;
        }
        s.push(c as char);
    }
    s
}

fn le32(b: &[u8], o: usize) -> i32 {
    crate::views::le32(b, o)
}

fn pt3(v: [f64; 3]) -> Value {
    Value::Nums(v.to_vec())
}

/// namedViewsOf: the named views in file order, and how many elements are too short to hold one. `frame` is the
/// drawing's frame as tcb.rs's ViewFrame.
pub fn named_views_of(b: &[u8], elements: &[Element], frame: &ViewFrame) -> (Vec<Value>, u32) {
    let mut views: Vec<Value> = Vec::new();
    let mut damaged = 0u32;
    let per = frame.uor_per_master;
    let two_d = frame.dimension == 2;
    for el in elements {
        if el.ty != 5 || el.level != 3 || el.deleted {
            continue;
        }
        if el.end - el.at < NAMED_VIEW_MIN_BYTES {
            damaged += 1;
            continue;
        }
        let o = el.at + 56;
        let flags = u16(b, o);
        let level_words: [u32; 4] = [0, 1, 2, 3].map(|i| u16(b, o + 2 + 2 * i));
        let mut levels: Vec<f64> = Vec::new();
        for n in 0..63u32 {
            if (level_words[(n >> 4) as usize] >> (n & 15)) & 1 != 0 {
                levels.push((n + 1) as f64);
            }
        }
        let le = |q: usize| le32(b, q);
        let raw: [i32; 3] = [0, 1, 2].map(|i| le(o + 10 + 4 * i));
        let extent: [u32; 3] = [0, 1, 2].map(|i| le(o + 22 + 4 * i) as u32);
        let stored: [f64; 9] = core::array::from_fn(|i| vax_double(b, o + 34 + 8 * i));
        let origin: [f64; 3] = if two_d {
            [raw[0] as f64 / per - frame.origin[0], raw[1] as f64 / per - frame.origin[1], 0.0]
        } else {
            [
                raw[0] as f64 / per - frame.origin[0],
                raw[1] as f64 / per - frame.origin[1],
                raw[2] as f64 / per - frame.origin[2],
            ]
        };
        let delta: [f64; 3] = if two_d {
            [extent[0] as f64 / per, extent[1] as f64 / per, 0.0]
        } else {
            [extent[0] as f64 / per, extent[1] as f64 / per, extent[2] as f64 / per]
        };
        let matrix: Vec<f64> = if two_d {
            vec![stored[0], stored[1], 0.0, stored[2], stored[3], 0.0, 0.0, 0.0, 1.0]
        } else {
            stored.to_vec()
        };
        let index = views.len() as f64;
        views.push(Value::from(
            Obj::new()
                .set("index", index)
                .set("flags", flags as f64)
                .set("on", (flags & 0x80) != 0)
                .set("levelWords", Value::Nums(level_words.iter().map(|&w| w as f64).collect()))
                .set("levels", Value::Nums(levels))
                .set("origin", pt3(origin))
                .set("delta", pt3(delta))
                .set("matrix", Value::Nums(matrix))
                .set("conversion", vax_double(b, o + 106))
                .set("activeZ", (vax32(b, o + 114) as u32) as f64),
        ));
    }
    (views, damaged)
}

/// attachmentsOf: every reference file attachment in element order, and how many are too short to read. A deleted
/// element is left out; an attachment is a type 5 element on level 9 or a type 66 element on level 5.
pub fn attachments_of(b: &[u8], elements: &[Element]) -> (Vec<Value>, u32) {
    let mut attachments: Vec<Value> = Vec::new();
    let mut damaged = 0u32;
    for el in elements {
        if el.deleted {
            continue;
        }
        let element_type: u32 = if el.ty == 5 && el.level == 9 {
            5
        } else if el.ty == 66 && el.level == 5 {
            66
        } else {
            continue;
        };
        let o = el.at + 36;
        if el.end < o + ATTACHMENT_FIXED_BYTES {
            damaged += 1;
            continue;
        }
        let file_chars = (u16(b, o)).min(65) as usize;
        let file = latin1(b, o + 2, file_chars);
        let number = byte(b, o + 67) as f64;
        let logical_chars = (u16(b, o + 256)).min(22) as usize;
        let desc_chars = (u16(b, o + 280)).min(42) as usize;
        let z_delta = vax32(b, o + 452);
        let two_d = z_delta == FULL_RANGE;
        let stored: Vec<f64> = (0..9).map(|i| vax_double(b, o + 164 + 8 * i)).collect();
        let matrix: Vec<f64> = if two_d {
            vec![stored[0], stored[1], 0.0, stored[2], stored[3], 0.0, 0.0, 0.0, 1.0]
        } else {
            stored.clone()
        };
        // the clip polygon: a count at 456 and its points (two VAX integers each) from 458, as far as the element runs
        let room = (el.end - (o + ATTACHMENT_FIXED_BYTES)) / 8;
        let clip_count = (u16(b, o + 456) as usize).min(room);
        let mut clip: Vec<(i32, i32)> = Vec::with_capacity(clip_count);
        for i in 0..clip_count {
            clip.push((vax32(b, o + 458 + 8 * i), vax32(b, o + 458 + 8 * i + 4)));
        }
        let file_display_options = u16(b, o + 70);
        let clip_value = Value::Arr(clip.iter().map(|&(x, y)| Value::Nums(vec![x as f64, y as f64])).collect());
        // dgnViews.ts isFullRangeClip: an empty clip, or every point at the full range on both axes
        let clipped = !(clip.is_empty() || clip.iter().all(|&(x, y)| (x as i64).abs() == FULL_RANGE as i64 && (y as i64).abs() == FULL_RANGE as i64));
        let ref_origin: Vec<f64> = (0..3).map(|i| vax32(b, o + 152 + 4 * i) as f64).collect();
        let master_origin: Vec<f64> = (0..3).map(|i| vax32(b, o + 244 + 4 * i) as f64).collect();
        let display_words: Vec<f64> = (0..8).map(|g| u16(b, o + 72 + 2 * g) as f64).collect();
        let level_groups: Vec<Value> = (0..8)
            .map(|g| Value::Nums((0..4).map(|i| u16(b, o + 88 + 8 * g + 2 * i) as f64).collect()))
            .collect();
        attachments.push(Value::from(
            Obj::new()
                .set("file", file)
                .set("logicalName", latin1(b, o + 258, logical_chars))
                .set("description", latin1(b, o + 282, desc_chars))
                .set("number", number)
                .set("elementType", element_type as f64)
                .set("conversion", vax_double(b, o + 236))
                .set("refOrigin", Value::Nums(ref_origin))
                .set("masterOrigin", Value::Nums(master_origin))
                .set("matrix", Value::Nums(matrix))
                .set("twoD", two_d)
                .set("clip", clip_value)
                .set("clipped", clipped)
                .set("fileBuilderOptions", u16(b, o + 68) as f64)
                .set("fileDisplayOptions", file_display_options as f64)
                .set("displayed", (file_display_options & 0x2) != 0)
                .set("displayWords", Value::Nums(display_words))
                .set("levelGroups", Value::Arr(level_groups))
                .set("levelSymbologyMask", u16(b, o + 324) as f64),
        ));
    }
    (attachments, damaged)
}
