//! Archicad's placed pictures (pictures.ts, the reader): the placed record (class db598755…) and the picture's data record
//! (class 057dc524…) that holds its bytes. The placed record's element data starts at D (frame_of), its header is the drawn
//! elements' (order u8 at D, layer i32 at D+3, story i16 at D+7, sequence u32 at D+0x1b in the 25 chain and D+0x11 in the 27),
//! and its box is four f64 (x0, y0, x1, y1 in the owner's metres) at D+39 (25) or D+29 (27). Its owner is the link of kind
//! K_OWNER_GUID. The image is a PNG (to its IEND chunk) or a JPEG (to its last FF D9) in the data record.
//! The result: `{ placed: [...], problems: n }`, each placed picture as the TypeScript's PlacedPicture (its image as
//! `{ mime, bytes, width, height }`, or null).

use crate::drafting::{frame_of, links_of, DATABASE_CLASSES};
use crate::objects::{self, byte, f64 as read_f64, hex_of, i32, u16, u32, Guid, Objects};
use rodeo_format::{Obj, Value};

pub const PICTURE_CLASS: &str = "db598755ea6a804bb47ffcd070b825cd";
pub const PICTURE_DATA_CLASS: &str = "057dc524136d20458ffae7542785ab12";

/// drafting.ts's DRAFTING_LINKS.owner: the link kind a placed picture uses for its owner database.
const K_OWNER_GUID: Guid = objects::g("0b279bbd4703cf4d92cfd2d872117ba1");

/// The header's offset from D, and the box's and the sequence's from the header, by the chain's generation; others are not placed.
fn placed_at(gen: u32) -> Option<(i64, i64, i64)> {
    match gen {
        25 => Some((0, 39, 0x1b)),
        27 => Some((0, 29, 0x11)),
        29 => Some((24, 29, 0x11)),
        _ => None,
    }
}

/// The furthest a box's corner stands from the origin, m.
const FURTHEST: f64 = 100_000.0;

/// A picture's image: its MIME type, its bytes' range in the data record and its pixel size.
struct Image {
    mime: &'static str,
    start: usize,
    end: usize,
    width: f64,
    height: f64,
}

/// pngImage: from the signature (within the first 200 bytes) to the end of the IEND chunk; the size from IHDR.
fn png_image(d: &[u8]) -> Option<Image> {
    let last = d.len().saturating_sub(24).min(200);
    for p in 0..last {
        if d[p..p + 4] == [0x89, 0x50, 0x4e, 0x47] {
            if u32(d, p as i64 + 12) != 0x5244_4849 {
                return None;
            }
            // IHDR's width and height are big-endian
            let be = |o: i64| -> f64 { ((byte(d, o) << 24) | (byte(d, o + 1) << 16) | (byte(d, o + 2) << 8) | byte(d, o + 3)) as f64 };
            let width = be(p as i64 + 16);
            let height = be(p as i64 + 20);
            let mut q = d.len() as i64 - 8;
            while q > p as i64 {
                if byte(d, q) == 0x49 && byte(d, q + 1) == 0x45 && byte(d, q + 2) == 0x4e && byte(d, q + 3) == 0x44 {
                    return Some(Image { mime: "image/png", start: p, end: q as usize + 8, width, height });
                }
                q -= 1;
            }
            return None;
        }
    }
    None
}

/// jpegImage: from the SOI marker (FF D8 FF, within the first 200 bytes) to the last EOI (FF D9); the size from the SOF marker.
fn jpeg_image(d: &[u8]) -> Option<Image> {
    let last = d.len().saturating_sub(3).min(200);
    for p in 0..last {
        if d[p] == 0xff && d[p + 1] == 0xd8 && d[p + 2] == 0xff {
            let mut end: Option<usize> = None;
            let mut q = d.len() - 2;
            while q > p {
                if d[q] == 0xff && d[q + 1] == 0xd9 {
                    end = Some(q + 2);
                    break;
                }
                q -= 1;
            }
            let end = end?;
            let mut s = p + 2;
            while s + 9 < end {
                let m = d[s + 1];
                if d[s] == 0xff && (0xc0..=0xcf).contains(&m) && m != 0xc4 && m != 0xc8 && m != 0xcc {
                    let height = (((d[s + 5] as u32) << 8) | d[s + 6] as u32) as f64;
                    let width = (((d[s + 7] as u32) << 8) | d[s + 8] as u32) as f64;
                    return Some(Image { mime: "image/jpeg", start: p, end, width, height });
                }
                s += 1;
            }
            return None;
        }
    }
    None
}

/// pictureImageOf: a PNG or a JPEG by its magic bytes, else null.
fn picture_image_of(d: &[u8]) -> Option<Image> {
    png_image(d).or_else(|| jpeg_image(d))
}

/// readPictures: every placed picture of the file (see the module's comment).
pub fn read_pictures(objects: &Objects) -> Value {
    let placed_list = objects.get(PICTURE_CLASS);
    let mut placed: Vec<Value> = Vec::new();
    let mut problems = 0u32;
    let data_list = objects.get(PICTURE_DATA_CLASS);
    let mut owner_kind: Vec<(Guid, &str)> = Vec::new();
    for (cls, kind) in DATABASE_CLASSES {
        for o in objects.get(cls) {
            owner_kind.push((o.guid, kind));
        }
    }
    for o in placed_list {
        let d = o.data;
        let Some(frame) = frame_of(d) else {
            problems += 1;
            continue;
        };
        let Some((head, at, sequence_at)) = placed_at(frame.gen) else {
            problems += 1;
            continue;
        };
        let base = frame.d + head;
        if base + at + 32 > d.len() as i64 {
            problems += 1;
            continue;
        }
        let coords: Result<Vec<f64>, String> = (0..4).map(|i| read_f64(d, base + at + 8 * i)).collect();
        let Ok(c) = coords else {
            problems += 1;
            continue;
        };
        let (x0, y0, x1, y1) = (c[0], c[1], c[2], c[3]);
        let sane = c.iter().all(|n| n.is_finite() && n.abs() < FURTHEST);
        if !sane || !(x1 > x0) || !(y1 > y0) {
            problems += 1;
            continue;
        }
        let (_, links) = links_of(d);
        let owner: Option<Guid> = links.iter().find(|l| l.kind == K_OWNER_GUID && l.tag != 0x01 && l.tag != 0x02).map(|l| l.target);
        let data: Option<Guid> = links.iter().map(|l| l.target).find(|t| data_list.iter().any(|x| x.guid == *t));
        let image = data.and_then(|dg| {
            let dd = data_list.iter().find(|x| x.guid == dg)?.data;
            picture_image_of(dd).map(|im| (im, dd))
        });
        let kind: Option<&str> = owner.and_then(|ow| owner_kind.iter().find(|(g, _)| *g == ow).map(|(_, k)| *k));
        let sequence = u32(d, base + sequence_at);
        let story = if owner.is_none() || kind == Some("floorPlan") { Value::Num((u16(d, base + 7) as u16 as i16) as f64) } else { Value::Null };
        let image_value = match image {
            Some((im, dd)) => Value::Obj(
                Obj::new()
                    .set("mime", im.mime)
                    .set("bytes", Value::Bytes(dd[im.start..im.end].to_vec()))
                    .set("width", im.width)
                    .set("height", im.height)
                    .0,
            ),
            None => Value::Null,
        };
        placed.push(Value::Obj(
            Obj::new()
                .set("guid", hex_of(&o.guid))
                .set("owner", owner.map(|g| Value::Str(hex_of(&g))).unwrap_or(Value::Null))
                .set("ownerKind", kind.map(|k| Value::Str(k.to_string())).unwrap_or(Value::Null))
                .set("order", byte(d, base) as f64)
                .set("layer", i32(d, base + 3) as f64)
                .set("story", story)
                .set("sequence", sequence as f64)
                .set("floor", Value::Null)
                .set("group", Value::Null)
                .set("x0", x0)
                .set("y0", y0)
                .set("x1", x1)
                .set("y1", y1)
                .set("data", data.map(|g| Value::Str(hex_of(&g))).unwrap_or(Value::Null))
                .set("image", image_value)
                .0,
        ));
    }
    Value::Obj(Obj::new().set("placed", Value::Arr(placed)).set("problems", problems as f64).0)
}
