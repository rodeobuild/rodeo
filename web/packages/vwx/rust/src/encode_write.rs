//! encode.ts's writeGeometry and encodeImage, step for step: a new shape (a NewShape) re-encoded into a copy of a record of
//! the matching type. The NewShape is read from its TypeScript value (`NewShape::from_value`), with the fields the
//! TypeScript reads; a number list crosses packed, so the lists are read with `.nums()`.

use crate::dview::{self, u16 as ru16, u32 as ru32};
use crate::encode::{check_pts, clean, f, sf, write_bbox, write_pt, LIGHT, LOCUS_LENGTH, R};
use crate::encode_text::{encode_text, read_text, write_text_frame};
use crate::geometry::{circumradius, cubic_controls, light_aim, read_text_frame, LIGHT_AT, LIGHT_END, LIGHT_KIND, LIGHT_KINDS, LIGHT_ON};
use crate::text_lines::TextFrame;
use crate::types::{field, num, truthy, BBox, Pt};
use crate::jsx;
use rodeo_format::js;
use rodeo_format::Value;

/// encode.ts's IMAGE_DATA: where a picture's stream starts after the image description.
pub const IMAGE_DATA: usize = 0x190;
const IMAGE_DEPTH: usize = 0x18c;
const IMAGE_CLUT: usize = 0x18e;

/// A new shape (encode.ts's NewShape); a field the TypeScript leaves out is None.
#[derive(Clone, Debug)]
pub enum NewShape {
    Line { a: Pt, b: Pt },
    Rect { x0: f64, y0: f64, x1: f64, y1: f64, round: Option<(f64, f64)> },
    Polygon { points: Vec<Pt>, closed: bool },
    Polyline { points: Vec<Pt>, closed: bool, smooth: bool, vertices: Vec<Option<String>>, radii: Vec<f64>, hidden: Vec<f64> },
    Arc { center: Pt, radius: f64, radius_y: Option<f64>, start_angle: f64, sweep_angle: f64 },
    Text { at: Pt, text: Vec<u16>, height: f64, h_align: Option<f64>, v_align: Option<f64>, angle: Option<f64> },
    Locus { at: Pt },
    Light { at: Pt, z: f64, light: String, direction: Option<Vec<f64>> },
    Image { x0: f64, y0: f64, x1: f64, y1: f64, bytes: Vec<u8>, png: bool, width: f64, height: f64 },
}

fn read_pts(v: &Value) -> Vec<Pt> {
    crate::types::items(v).iter().map(Pt::from_value).collect()
}

fn str_of(v: &Value) -> Option<String> {
    match v {
        Value::Str(s) => Some(s.clone()),
        _ => None,
    }
}

impl NewShape {
    /// A NewShape from its TypeScript object (`kind` picks the variant).
    pub fn from_value(v: &Value) -> R<NewShape> {
        let kind = str_of(field(v, "kind")).ok_or("a shape without a kind")?;
        let n = |key: &str| num(field(v, key));
        let pt = |key: &str| Pt::from_value(field(v, key));
        Ok(match kind.as_str() {
            "line" => NewShape::Line { a: pt("a"), b: pt("b") },
            "rect" | "roundrect" => NewShape::Rect {
                x0: n("x0"),
                y0: n("y0"),
                x1: n("x1"),
                y1: n("y1"),
                round: if kind == "roundrect" { Some((n("rx"), n("ry"))) } else { None },
            },
            "polygon" => NewShape::Polygon { points: read_pts(field(v, "points")), closed: truthy(field(v, "closed")) },
            "polyline" => {
                let vertices = match field(v, "vertices") {
                    Value::Arr(a) => a.iter().map(str_of).collect(),
                    _ => Vec::new(),
                };
                let hidden = opt_nums(field(v, "hidden")).unwrap_or_default();
                NewShape::Polyline {
                    points: read_pts(field(v, "points")),
                    closed: truthy(field(v, "closed")),
                    smooth: truthy(field(v, "smooth")),
                    vertices,
                    radii: opt_nums(field(v, "radii")).unwrap_or_default(),
                    hidden,
                }
            }
            "arc" => NewShape::Arc {
                center: pt("center"),
                radius: n("radius"),
                radius_y: match field(v, "radiusY") {
                    Value::Undefined => None,
                    r => Some(num(r)),
                },
                start_angle: n("startAngle"),
                sweep_angle: n("sweepAngle"),
            },
            "text" => NewShape::Text {
                at: pt("at"),
                text: utf16_of(field(v, "text")),
                height: n("height"),
                h_align: opt_num_of(field(v, "hAlign")),
                v_align: opt_num_of(field(v, "vAlign")),
                angle: opt_num_of(field(v, "angle")),
            },
            "locus" => NewShape::Locus { at: pt("at") },
            "light" => NewShape::Light {
                at: pt("at"),
                z: n("z"),
                light: str_of(field(v, "light")).unwrap_or_default(),
                direction: opt_nums(field(v, "direction")),
            },
            "image" => NewShape::Image {
                x0: n("x0"),
                y0: n("y0"),
                x1: n("x1"),
                y1: n("y1"),
                bytes: field(v, "bytes").as_bytes().map(|b| b.to_vec()).ok_or("the picture's bytes")?,
                png: str_of(field(v, "mime")).as_deref() == Some("image/png"),
                width: n("width"),
                height: n("height"),
            },
            other => return Err(format!("no shape kind {other}")),
        })
    }
}

fn opt_num_of(v: &Value) -> Option<f64> {
    match v {
        Value::Undefined | Value::Null => None,
        v => Some(num(v)),
    }
}

/// VERTEX_CODE[kind] as the polyline word's kind byte: an unknown kind reads undefined, which shifts to 0.
fn vertex_code_of(kind: &str) -> u32 {
    match kind {
        "corner" => 0,
        "bezier" => 1,
        "cubic" => 2,
        "arc" => 3,
        "through" => 4,
        _ => 0,
    }
}

/// writeGeometry: re-encodes `s` into a copy of `d` (a record of the matching type).
pub fn write_geometry(d: &[u8], s: &NewShape) -> R<Vec<u8>> {
    match s {
        NewShape::Locus { at } => {
            check_pts(&[*at], 1)?;
            if d.len() < LOCUS_LENGTH {
                return Err("not a locus record".into());
            }
            let mut out = d.to_vec();
            write_pt(&mut out, 0x68, *at)?;
            Ok(out)
        }
        NewShape::Light { at, z, light, direction } => {
            check_pts(&[*at], 1)?;
            if d.len() < LIGHT_END {
                return Err("not a light record".into());
            }
            let kind = match LIGHT_KINDS.iter().position(|k| *k == light.as_str()) {
                Some(k) => k,
                None => return Err(format!("no light kind {light}")),
            };
            let aim = direction.clone().unwrap_or_else(|| vec![0.0, 0.0, -1.0]);
            let length = js::hypot(&aim);
            if !z.is_finite() || !aim.iter().all(|v| v.is_finite()) || !(length > 0.0) {
                return Err("a light's height and direction are finite numbers".into());
            }
            let mut out = d.to_vec();
            // the copied light's plan box goes with it, as a move takes it
            let dx = at.x - f(&out, LIGHT_AT)?;
            let dy = at.y - f(&out, LIGHT_AT + 8)?;
            crate::encode::translate_record(&mut out, LIGHT, dx, dy)?;
            sf(&mut out, LIGHT_AT + 16, *z)?;
            out[LIGHT_ON] = 1;
            dview::set_u16(&mut out, LIGHT_KIND, kind as u16)?;
            for (i, v) in aim.iter().enumerate() {
                let off = light_aim(&out)? + 8 * i;
                sf(&mut out, off, v / length)?;
            }
            Ok(out)
        }
        NewShape::Line { a, b } => {
            check_pts(&[*a, *b], 2)?;
            let mut out = d.to_vec();
            write_pt(&mut out, 0x68, *a)?;
            write_pt(&mut out, 0x78, *b)?;
            Ok(out)
        }
        NewShape::Rect { x0, y0, x1, y1, round } => {
            let b = BBox {
                x0: jsx::min(*x0, *x1),
                y0: jsx::min(*y0, *y1),
                x1: jsx::max(*x0, *x1),
                y1: jsx::max(*y0, *y1),
            };
            check_pts(&[Pt { x: b.x0, y: b.y0 }, Pt { x: b.x1, y: b.y1 }], 2)?;
            let mut out = d.to_vec();
            write_bbox(&mut out, b, 0x68)?;
            dview::set_u32(&mut out, 0x88, 0)?;
            write_pt(&mut out, 0x8c, Pt { x: b.x0, y: b.y0 })?;
            sf(&mut out, 0x9c, 0.0)?; // rotation vector (sin, cos)
            sf(&mut out, 0xa4, 1.0)?;
            sf(&mut out, 0xac, b.x1 - b.x0)?;
            sf(&mut out, 0xb4, b.y1 - b.y0)?;
            if let Some((rx, ry)) = round {
                if out.len() < 0xcc {
                    return Err("not a rounded rectangle record".into());
                }
                // corner diameters, y then x, no larger than the sides
                sf(&mut out, 0xbc, jsx::min(2.0 * ry.abs(), b.y1 - b.y0))?;
                sf(&mut out, 0xc4, jsx::min(2.0 * rx.abs(), b.x1 - b.x0))?;
            }
            Ok(out)
        }
        NewShape::Polygon { points, closed } => write_polyline(d, points, *closed, false, false, &[], &[], &[]),
        NewShape::Polyline { points, closed, smooth, vertices, radii, hidden } => {
            write_polyline(d, points, *closed, true, *smooth, vertices, radii, hidden)
        }
        NewShape::Arc { center, radius, radius_y, start_angle, sweep_angle } => {
            let rx = radius.abs();
            let ry = match radius_y {
                None => rx,
                Some(r) => r.abs(),
            };
            if !(rx > 0.0) || !(ry > 0.0) || !rx.is_finite() || !ry.is_finite() {
                return Err("radius must be positive".into());
            }
            check_pts(&[*center], 1)?;
            let mut out = d.to_vec();
            let c = *center;
            // the bbox is the whole ellipse's, so its half-sizes are the radii; QuickDraw angles are relative to that box
            // (45° points at its corner), which is the parametric angle
            let at = |deg: f64| Pt {
                x: c.x + rx * js::cos((deg * std::f64::consts::PI) / 180.0),
                y: c.y + ry * js::sin((deg * std::f64::consts::PI) / 180.0),
            };
            let sweep = jsx::max(-360.0, jsx::min(360.0, *sweep_angle));
            write_bbox(&mut out, BBox { x0: c.x - rx, y0: c.y - ry, x1: c.x + rx, y1: c.y + ry }, 0x68)?;
            write_pt(&mut out, 0x90, at(*start_angle))?;
            write_pt(&mut out, 0xa0, at(start_angle + sweep))?;
            write_pt(&mut out, 0xb0, c)?;
            sf(&mut out, 0xc0, 90.0 - start_angle)?;
            sf(&mut out, 0xc8, -sweep)?;
            Ok(out)
        }
        NewShape::Text { at, text, height, h_align, v_align, angle } => {
            let mut out = encode_text(d, text, Some(*at), Some(*height))?;
            if h_align.is_none() && v_align.is_none() && angle.is_none() {
                return Ok(out);
            }
            let text_now = read_text(&out)?;
            let fr = read_text_frame(&out, &text_now)?;
            let h = h_align.unwrap_or(fr.h_align);
            let v = v_align.unwrap_or(fr.v_align);
            if ![1.0, 2.0, 3.0].contains(&h) || ![1.0, 2.0, 3.0, 4.0, 5.0].contains(&v) {
                return Err("unknown text alignment".into());
            }
            if let Some(a) = angle {
                if !a.is_finite() {
                    return Err("angle must be a number".into());
                }
            }
            let rad = (angle.unwrap_or(0.0) * std::f64::consts::PI) / 180.0;
            let u = match angle {
                None => fr.u,
                Some(_) => Pt { x: clean(js::cos(rad)), y: clean(js::sin(rad)) },
            };
            write_text_frame(&mut out, &TextFrame { h_align: h, v_align: v, u, ..fr })?;
            Ok(out)
        }
        NewShape::Image { x0, y0, x1, y1, bytes, png, width, height } => encode_image(d, *x0, *y0, *x1, *y1, bytes, *png, *width, *height),
    }
}

/// The polyline and polygon writers (encode.ts's "polygon" and "polyline" cases). A polygon has no vertex words.
#[allow(clippy::too_many_arguments)]
fn write_polyline(
    d: &[u8],
    points: &[Pt],
    closed: bool,
    poly: bool,
    smooth: bool,
    vertices: &[Option<String>],
    radii: &[f64],
    hidden: &[f64],
) -> R<Vec<u8>> {
    check_pts(points, 2)?;
    let stride: usize = if poly { 36 } else { 16 };
    let n = points.len();
    let mut out = vec![0u8; 0x90 + stride * n];
    // out.set(d.subarray(0, 0x90)): a record shorter than the header copies what it has
    let head = d.len().min(0x90);
    out[..head].copy_from_slice(&d[..head]);
    let len = out.len() as u64;
    dview::set_u64(&mut out, 0, len)?;
    out[0x8d] = if closed { 1 } else { 0 };
    dview::set_u16(&mut out, 0x8e, n as u16)?;
    // corner vertex word: the template's first vertex word with the kind byte cleared and the edge to the next vertex
    // shown (0x80, which Vectorworks clears on hidden edges)
    let base: i32 = if poly && ru16(d, 0x8e)? > 0 { (ru32(d, 0x90 + 16)? as i32) & !0xff00i32 } else { 0 };
    let word: u32 = (base | 0x80) as u32;
    // a smooth polyline's inner vertices are bezier control points (kind 1); otherwise each takes its own kind, and an
    // open polyline's ends stay corners
    let inner = |i: usize| closed || (i > 0 && i < n - 1);
    let kind = |i: usize| -> String {
        if !poly || !inner(i) {
            "corner".to_string()
        } else if smooth {
            "bezier".to_string()
        } else {
            vertices.get(i).cloned().flatten().unwrap_or_else(|| "corner".to_string())
        }
    };
    let kinds: Vec<String> = (0..n).map(kind).collect();
    // cubic vertices keep the control point they draw from, worked out as Vectorworks does
    let controls: Vec<Option<Pt>> = if poly && kinds.iter().any(|k| k == "cubic") {
        let kind_values: Vec<Value> = kinds.iter().map(|k| Value::Str(k.clone())).collect();
        cubic_controls(points, &kind_values, closed)
    } else {
        Vec::new()
    };
    for (i, p) in points.iter().enumerate() {
        let off = 0x90 + stride * i;
        write_pt(&mut out, off, *p)?;
        if !poly {
            continue;
        }
        let k = kinds[i].as_str();
        let is_hidden = hidden.iter().any(|h| *h == i as f64);
        // a side drawn from the last vertex would close it (records_guid.rs polyline_closed)
        let drawn = !is_hidden && (closed || i + 1 < n);
        let w = if drawn { word } else { word & !0x80 };
        dview::set_u32(&mut out, off + 16, w | (vertex_code_of(k) << 8))?;
        if let Some(Some(c)) = controls.get(i) {
            write_pt(&mut out, off + 20, *c)?;
        }
        // a through vertex caches the radius of its arc (+20); an arc vertex's 0 is as large as fits
        if k == "through" {
            let r = circumradius(points[(i + n - 1) % n], *p, points[(i + 1) % n]);
            sf(&mut out, off + 20, r)?;
        } else if k == "arc" && radii.get(i).copied().unwrap_or(0.0) > 0.0 {
            sf(&mut out, off + 20, radii.get(i).copied().unwrap_or(0.0))?;
        }
    }
    let bounds = crate::encode::bbox_of(points);
    write_bbox(&mut out, bounds, 0x68)?;
    Ok(out)
}

/// encodeImage: an image record (type 14) holding a picture: its bounds, its top-left corner, its size in world units and
/// its pixel size, then a QuickTime image description and the PNG or JPEG stream, padded to an even length.
#[allow(clippy::too_many_arguments)]
fn encode_image(d: &[u8], x0: f64, y0: f64, x1: f64, y1: f64, bytes: &[u8], png: bool, width: f64, height: f64) -> R<Vec<u8>> {
    let b = BBox { x0: jsx::min(x0, x1), y0: jsx::min(y0, y1), x1: jsx::max(x0, x1), y1: jsx::max(y0, y1) };
    check_pts(&[Pt { x: b.x0, y: b.y0 }, Pt { x: b.x1, y: b.y1 }], 2)?;
    if d.len() < IMAGE_DATA {
        return Err("not an image record".into());
    }
    let w = jsx::max(1.0, js::round(width));
    let h = jsx::max(1.0, js::round(height));
    let mut out = vec![0u8; IMAGE_DATA + bytes.len() + (bytes.len() & 1)];
    out[..IMAGE_DATA].copy_from_slice(&d[..IMAGE_DATA]);
    out[IMAGE_DATA..IMAGE_DATA + bytes.len()].copy_from_slice(bytes);
    write_bbox(&mut out, b, 0x68)?;
    sf(&mut out, 0xd4, b.x0)?;
    sf(&mut out, 0xdc, b.y1)?;
    sf(&mut out, 0xec, b.x1 - b.x0)?;
    sf(&mut out, 0xf4, b.y1 - b.y0)?;
    dview::set_u32(&mut out, 0x128, js::to_uint32(w))?;
    dview::set_u32(&mut out, 0x12c, js::to_uint32(h))?;
    dview::set_u32(&mut out, 0x13a, 0x56)?;
    // the codec's four-character code, stored back to front: "jpeg", "png "
    let code: [u8; 4] = if png { [0x20, 0x67, 0x6e, 0x70] } else { [0x67, 0x65, 0x70, 0x6a] };
    out[0x13e..0x142].copy_from_slice(&code);
    dview::set_u16(&mut out, 0x15a, to_u16(jsx::min(w, 65535.0)))?;
    dview::set_u16(&mut out, 0x15c, to_u16(jsx::min(h, 65535.0)))?;
    dview::set_u32(&mut out, 0x166, bytes.len() as u32)?;
    if ru16(d, IMAGE_CLUT)? != 0xffff {
        dview::set_u16(&mut out, IMAGE_DEPTH, 32)?;
        dview::set_u16(&mut out, IMAGE_CLUT, 0xffff)?;
    }
    let name: &[u8] = if png { b"PNG" } else { b"Photo - JPEG" };
    out[0x16c..0x18c].fill(0);
    out[0x16c] = name.len() as u8;
    out[0x16d..0x16d + name.len()].copy_from_slice(name);
    Ok(out)
}

/// ToUint16 of a number.
fn to_u16(v: f64) -> u16 {
    js::to_uint32(v) as u16
}

/// An optional number list: a packed number[] or a typed array (`.nums()`); undefined and null are None.
fn opt_nums(v: &Value) -> Option<Vec<f64>> {
    match v {
        Value::Undefined | Value::Null => None,
        v => v.nums(),
    }
}

/// A string's UTF-16 units: a JavaScript string as it crosses, or the UTF-16LE bytes a probe sends for one that holds an
/// unpaired surrogate.
fn utf16_of(v: &Value) -> Vec<u16> {
    match v {
        Value::Str(s) => s.encode_utf16().collect(),
        Value::Str16(u) => u.clone(),
        other => other.as_bytes().unwrap_or(&[]).chunks(2).map(|c| u16::from_le_bytes([c[0], *c.get(1).unwrap_or(&0)])).collect(),
    }
}
