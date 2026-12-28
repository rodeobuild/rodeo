//! read.ts's faces, meshes, hatches, tolerances, multilines, underlays, section objects, pictures (WIPEOUT, IMAGE), lights,
//! helices and modeler geometry (REGION, 3DSOLID, BODY and the surfaces), with their ACIS data. Step for step with the
//! TypeScript (faceEntity, meshEntity, hatchEntity, toleranceEntity, mlineEntity, underlayEntity, underlayDefOf,
//! sectionObjectEntity, pictureOf, lightEntity, helixEntity, modelerEntity, acisData, skipWireframe).

use rodeo_dxf::read::PairValue;
use std::f64::consts::PI;

use rodeo_format::js;

use crate::bits::Bits;
use crate::bytes::R;
use crate::entities::{at, at3, extrusion, num, spline_entity, Body};
use crate::objects::{hex_upper, text, Ctx};
use crate::records::Pair;
use crate::tables::cmc_color;

const DEG: f64 = PI / 180.0;

fn pair(code: f64, value: String) -> Pair {
    Pair { code, value: PairValue::Text(rodeo_dxf::read::Text::from(value)) }
}

fn body(typ: &str, pairs: Vec<Pair>) -> Body {
    Body { typ: typ.to_string(), pairs, r#ref: None, data: None, style: None }
}

/// Throws unless `n` more bits are left, for a count that is not negative (a signed count is checked only when it counts).
fn room_for(m: &Bits, n: f64, bits: f64) -> R<()> {
    if n > 0.0 {
        m.room(bits)
    } else {
        Ok(())
    }
}

/// A 3D point stored as changes to a default point, one coordinate at a time (Bits.dd), x, y, z in order.
fn dd3(m: &mut Bits, def: [f64; 3]) -> [f64; 3] {
    let x = m.dd(def[0]);
    let y = m.dd(def[1]);
    let z = m.dd(def[2]);
    [x, y, z]
}

/// A 3DFACE: its four corners in world coordinates (a triangle's fourth is its third) and its invisible
/// edges (70). From R2000 the first corner is raw and each later one is a change to the one before.
pub fn face_entity(c: &mut Ctx) -> R<Body> {
    let v = c.m.v;
    let (corners, flags): ([[f64; 3]; 4], f64) = if v >= 1015 {
        let no_flags = c.m.bit() == 1;
        let z_is_zero = c.m.bit() == 1;
        let x = c.m.rd();
        let y = c.m.rd();
        let z = if z_is_zero { 0.0 } else { c.m.rd() };
        let first = [x, y, z];
        let second = dd3(&mut c.m, first);
        let third = dd3(&mut c.m, second);
        let fourth = dd3(&mut c.m, third);
        let flags = if !no_flags { c.m.bs() } else { 0.0 };
        ([first, second, third, fourth], flags)
    } else {
        let a = c.m.bd3();
        let b = c.m.bd3();
        let d = c.m.bd3();
        let e = c.m.bd3();
        let flags = c.m.bs();
        ([[a.x, a.y, a.z], [b.x, b.y, b.z], [d.x, d.y, d.z], [e.x, e.y, e.z]], flags)
    };
    let mut pairs = Vec::new();
    for (i, p) in corners.iter().enumerate() {
        pairs.extend(at3(10.0 + i as f64, *p));
    }
    pairs.push(num(70.0, flags));
    Ok(body("3DFACE", pairs))
}

/// A MESH (AcDbSubDMesh), as a DXF one: its vertices (92, and 10 to 30) and its face list (93 items: each
/// face's corner count, then its corners' indices from 0).
pub fn mesh_entity(c: &mut Ctx) -> R<Body> {
    let m = &mut c.m;
    m.bs(); // version
    m.bit(); // blend crease
    let level = m.bl();
    let count = m.bl();
    m.room(count * 6.0)?;
    let mut verts = Vec::new();
    let mut k = 0.0;
    while k < count {
        verts.push(m.bd3());
        k += 1.0;
    }
    let size = m.bl();
    m.room(size * 2.0)?;
    let mut items: Vec<f64> = Vec::new();
    let mut used = 0.0;
    while used < size {
        let corners = m.bl();
        if corners < 0.0 || used + corners + 1.0 > size {
            return Err("a MESH face runs past its face list".to_string());
        }
        items.push(corners);
        let mut j = 0.0;
        while j < corners {
            items.push(m.bl());
            j += 1.0;
        }
        used += corners + 1.0;
    }
    let mut pairs = vec![num(92.0, count)];
    for p in &verts {
        pairs.extend(at3(10.0, [p.x, p.y, p.z]));
    }
    pairs.push(num(93.0, size));
    for v in items {
        pairs.push(num(90.0, v));
    }
    if level > 0.0 {
        pairs.push(num(91.0, level));
        // the edges and their creases; none of them when they run past the data (read.ts's meshCreases)
        let edges = m.bl();
        if m.room(edges * 4.0).is_ok() {
            let mut ends = Vec::new();
            let mut k = 0.0;
            while k < 2.0 * edges {
                ends.push(m.bl());
                k += 1.0;
            }
            let creases = m.bl();
            if m.room(creases * 2.0).is_ok() {
                pairs.push(num(94.0, edges));
                pairs.extend(ends.into_iter().map(|v| num(90.0, v)));
                pairs.push(num(95.0, creases));
                for _ in 0..creases as usize {
                    pairs.push(num(140.0, m.bd()));
                }
            }
        }
    }
    Ok(body("MESH", pairs))
}

/// A HATCH: from R2004 its gradient (on, angle in radians, shift, one colour and tint, each colour's
/// place with its 421 true colour or 63 index, and the name, as DXF's 450 to 470), then its elevation, extrusion,
/// pattern name, solid fill flag, loops and pattern lines, as the groups a DXF HATCH has them in (angles in degrees).
pub fn hatch_entity(c: &mut Ctx) -> R<Body> {
    let v = c.m.v;
    let mut pairs: Vec<Pair> = Vec::new();
    let mut gradient: Vec<Pair> = Vec::new();
    if v >= 1018 {
        let on = c.m.bl() != 0.0;
        let reserved = c.m.bl();
        let angle = c.m.bd();
        let shift = c.m.bd();
        let single = c.m.bl();
        let tint = c.m.bd();
        let colours = c.m.bl();
        c.m.room(colours)?;
        let mut blocks: Vec<Pair> = Vec::new();
        let mut k = 0.0;
        while k < colours {
            blocks.push(num(463.0, c.m.bd()));
            let col = cmc_color(c)?;
            match col.rgb {
                Some(rgb) => blocks.push(num(421.0, rgb)),
                None => blocks.push(num(63.0, col.index)),
            }
            k += 1.0;
        }
        let name = text(c)?;
        if on {
            gradient.push(num(450.0, 1.0));
            gradient.push(num(451.0, reserved));
            gradient.push(num(460.0, angle));
            gradient.push(num(461.0, shift));
            gradient.push(num(452.0, single));
            gradient.push(num(462.0, tint));
            gradient.push(num(453.0, colours));
            gradient.extend(blocks);
            gradient.push(pair(470.0, name));
        }
    }
    let z = c.m.bd();
    let n = c.m.bd3();
    pairs.push(num(10.0, 0.0));
    pairs.push(num(20.0, 0.0));
    pairs.push(num(30.0, z));
    pairs.extend(extrusion([n.x, n.y, n.z]));
    let pattern = text(c)?;
    pairs.push(pair(2.0, pattern));
    let solid = c.m.bit() as f64;
    pairs.push(num(70.0, solid));
    let t71 = c.m.bit() as f64;
    pairs.push(num(71.0, t71));
    pairs.extend(gradient);
    let loops = c.m.bl();
    c.m.room(loops)?;
    pairs.push(num(91.0, loops));
    let mut derived = false;
    let mut k = 0.0;
    while k < loops {
        let flags = c.m.bl();
        if (js::to_int32(flags) & 4) != 0 {
            derived = true;
        }
        pairs.push(num(92.0, flags));
        if (js::to_int32(flags) & 2) == 0 {
            let edges = c.m.bl();
            c.m.room(edges)?;
            pairs.push(num(93.0, edges));
            let mut j = 0.0;
            while j < edges {
                let kind = c.m.byte() as f64;
                pairs.push(num(72.0, kind));
                if kind == 1.0 {
                    let a = c.m.rd2();
                    pairs.extend(at(10.0, a));
                    let b = c.m.rd2();
                    pairs.extend(at(11.0, b));
                } else if kind == 2.0 {
                    let a = c.m.rd2();
                    pairs.extend(at(10.0, a));
                    let r = c.m.bd();
                    pairs.push(num(40.0, r));
                    let s = c.m.bd() / DEG;
                    pairs.push(num(50.0, s));
                    let e = c.m.bd() / DEG;
                    pairs.push(num(51.0, e));
                    let ccw = c.m.bit() as f64;
                    pairs.push(num(73.0, ccw));
                } else if kind == 3.0 {
                    let a = c.m.rd2();
                    pairs.extend(at(10.0, a));
                    let b = c.m.rd2();
                    pairs.extend(at(11.0, b));
                    let r = c.m.bd();
                    pairs.push(num(40.0, r));
                    let s = c.m.bd() / DEG;
                    pairs.push(num(50.0, s));
                    let e = c.m.bd() / DEG;
                    pairs.push(num(51.0, e));
                    let ccw = c.m.bit() as f64;
                    pairs.push(num(73.0, ccw));
                } else if kind == 4.0 {
                    let degree = c.m.bl();
                    let rational = c.m.bit() as f64;
                    let periodic = c.m.bit() as f64;
                    let knots = c.m.bl();
                    let ctrl = c.m.bl();
                    c.m.room(knots + ctrl)?;
                    pairs.push(num(94.0, degree));
                    pairs.push(num(73.0, rational));
                    pairs.push(num(74.0, periodic));
                    pairs.push(num(95.0, knots));
                    pairs.push(num(96.0, ctrl));
                    let mut q = 0.0;
                    while q < knots {
                        let kv = c.m.bd();
                        pairs.push(num(40.0, kv));
                        q += 1.0;
                    }
                    let mut q = 0.0;
                    while q < ctrl {
                        let p = c.m.rd2();
                        pairs.extend(at(10.0, p));
                        if rational == 1.0 {
                            let w = c.m.bd();
                            pairs.push(num(42.0, w));
                        }
                        q += 1.0;
                    }
                    if v >= 1024 {
                        let fit = c.m.bl();
                        c.m.room(fit)?;
                        if fit > 0.0 {
                            pairs.push(num(97.0, fit));
                            let mut q = 0.0;
                            while q < fit {
                                let p = c.m.rd2();
                                pairs.extend(at(11.0, p));
                                q += 1.0;
                            }
                            let p = c.m.rd2();
                            pairs.extend(at(12.0, p));
                            let p = c.m.rd2();
                            pairs.extend(at(13.0, p));
                        }
                    }
                } else {
                    return Err(format!("a hatch edge of unknown type {}", js::num_to_string(kind)));
                }
                j += 1.0;
            }
        } else {
            let bulged = c.m.bit() as f64;
            let closed = c.m.bit() as f64;
            let count = c.m.bl();
            c.m.room(count)?;
            pairs.push(num(72.0, bulged));
            pairs.push(num(73.0, closed));
            pairs.push(num(93.0, count));
            let mut j = 0.0;
            while j < count {
                let p = c.m.rd2();
                pairs.extend(at(10.0, p));
                if bulged == 1.0 {
                    let b = c.m.bd();
                    pairs.push(num(42.0, b));
                }
                j += 1.0;
            }
        }
        // the objects the loop was made from, whose handles are in the handle stream
        c.m.bl();
        pairs.push(num(97.0, 0.0));
        k += 1.0;
    }
    let s75 = c.m.bs();
    pairs.push(num(75.0, s75));
    let s76 = c.m.bs();
    pairs.push(num(76.0, s76));
    if solid == 0.0 {
        let a = c.m.bd() / DEG;
        pairs.push(num(52.0, a));
        let b = c.m.bd();
        pairs.push(num(41.0, b));
        let f = c.m.bit() as f64;
        pairs.push(num(77.0, f));
        let lines = c.m.bs();
        c.m.room(lines)?;
        pairs.push(num(78.0, lines));
        let mut k = 0.0;
        while k < lines {
            let a = c.m.bd() / DEG;
            pairs.push(num(53.0, a));
            for code in [43.0, 44.0, 45.0, 46.0] {
                let x = c.m.bd();
                pairs.push(num(code, x));
            }
            let dashes = c.m.bs();
            c.m.room(dashes)?;
            pairs.push(num(79.0, dashes));
            let mut j = 0.0;
            while j < dashes {
                let d = c.m.bd();
                pairs.push(num(49.0, d));
                j += 1.0;
            }
            k += 1.0;
        }
    }
    if derived {
        c.m.bd(); // pixel size
    }
    Ok(body("HATCH", pairs))
}

/// TOLERANCE (a feature control frame): before R2004 a short the file does not use, then the height and
/// the dimension gap (both skipped, the box is drawn from the text). Then its insertion point, the x
/// direction of its text, its normal, the text itself, and the dimension style handle.
pub fn tolerance_entity(c: &mut Ctx) -> R<Body> {
    if c.m.v <= 1014 {
        c.m.bs();
        c.m.bd(); // height
        c.m.bd(); // dimension gap
    }
    let ins = c.m.bd3();
    let dir = c.m.bd3();
    let n = c.m.bd3();
    let value = text(c)?;
    c.h.handle(c.handle)?; // dimension style
    let mut pairs = at(10.0, (ins.x, ins.y));
    pairs.extend(at(11.0, (dir.x, dir.y)));
    pairs.push(pair(1.0, value));
    pairs.extend(extrusion([n.x, n.y, n.z]));
    Ok(body("TOLERANCE", pairs))
}

/// MLINE: its scale and justification, base point and extrusion, flags (closed is bit 2) and how many
/// lines its style has. Then each vertex: its position, the direction of its segment, its miter direction,
/// and for each style line its segment parameters and its area fill parameters. Then the style handle.
pub fn mline_entity(c: &mut Ctx) -> R<Body> {
    let scale = c.m.bd();
    let justification = c.m.byte() as f64;
    let base = c.m.bd3();
    let n = c.m.bd3();
    let flags = c.m.bs();
    let lines = c.m.byte() as f64;
    let count = c.m.bs();
    let mut pairs = vec![num(40.0, scale), num(70.0, justification)];
    pairs.extend(at(10.0, (base.x, base.y)));
    pairs.push(num(71.0, flags));
    pairs.push(num(73.0, lines));
    pairs.push(num(72.0, count));
    pairs.extend(extrusion([n.x, n.y, n.z]));
    // each vertex is at least 18 bits, each segment or fill count at least 2, so a damaged count stops where the data does
    room_for(&c.m, count, count * 18.0)?;
    let mut k = 0.0;
    while k < count {
        let p = c.m.bd3();
        let dir = c.m.bd3();
        let miter = c.m.bd3();
        pairs.extend(at(11.0, (p.x, p.y)));
        pairs.extend(at(12.0, (dir.x, dir.y)));
        pairs.extend(at(13.0, (miter.x, miter.y)));
        let mut j = 0.0;
        while j < lines {
            let segs = c.m.bs();
            pairs.push(num(74.0, segs));
            room_for(&c.m, segs, segs * 2.0)?;
            let mut s = 0.0;
            while s < segs {
                let d = c.m.bd();
                pairs.push(num(41.0, d));
                s += 1.0;
            }
            let fills = c.m.bs();
            pairs.push(num(75.0, fills));
            room_for(&c.m, fills, fills * 2.0)?;
            let mut f = 0.0;
            while f < fills {
                c.m.bd();
                f += 1.0;
            }
            j += 1.0;
        }
        k += 1.0;
    }
    let style = c.h.handle(c.handle)?; // the MLINESTYLE, kept as 340 for mlineStyleEntry
    pairs.push(pair(340.0, hex_upper(style)));
    Ok(body("MLINE", pairs))
}

/// An underlay (PDFUNDERLAY, DWFUNDERLAY or DGNUNDERLAY), read in the order LibreDWG's dwg2.spec and ACadSharp give
/// (from R2010): normal, insertion point, rotation (radians in the DWG, degrees in DXF 50), scales, flags, contrast,
/// fade and its clip boundary. The definition's handle (DXF 340) is the first handle after the entity's own.
pub fn underlay_entity(c: &mut Ctx, typ: &str) -> R<Body> {
    let normal = c.m.bd3();
    let at0 = c.m.bd3();
    let angle = c.m.bd();
    let scale = c.m.bd3();
    let flags = c.m.byte() as f64;
    let contrast = c.m.byte() as f64;
    let fade = c.m.byte() as f64;
    let count = c.m.bl();
    c.m.room(count * 16.0)?;
    let mut clip: Vec<(f64, f64)> = Vec::new();
    let mut k = 0.0;
    while k < count {
        clip.push(c.m.rd2());
        k += 1.0;
    }
    let def = c.h.handle(c.handle)?;
    let mut pairs = Vec::new();
    pairs.extend(at3(210.0, [normal.x, normal.y, normal.z]));
    pairs.extend(at3(10.0, [at0.x, at0.y, at0.z]));
    pairs.push(num(50.0, angle / DEG));
    pairs.push(num(41.0, scale.x));
    pairs.push(num(42.0, scale.y));
    pairs.push(num(43.0, scale.z));
    pairs.push(num(280.0, flags));
    pairs.push(num(281.0, contrast));
    pairs.push(num(282.0, fade));
    for p in &clip {
        pairs.extend(at(11.0, *p));
    }
    pairs.push(pair(340.0, hex_upper(def)));
    Ok(body(typ, pairs))
}

/// A PDFDEFINITION, DWFDEFINITION or DGNDEFINITION: the file it names (TV, 1) and its page, sheet or model name (TV, 2),
/// each trimmed.
pub fn underlay_def_of(c: &mut Ctx) -> R<(String, String)> {
    let file = js::trim(&text(c)?).to_string();
    let page = js::trim(&text(c)?).to_string();
    Ok((file, page))
}

/// A SECTIONOBJECT (a live section, a class entity from AutoCAD 2018).
pub fn section_object_entity(c: &mut Ctx) -> R<Body> {
    let state = c.m.bs();
    let flags = c.m.bl();
    let name = text(c)?;
    let direction = c.m.bd3();
    let top = c.m.bd();
    let bottom = c.m.bd();
    let transparency = c.m.bl();
    let colour = cmc_color(c)?;
    // each vertex is at least six bits (three BD flags), so a damaged count is caught before the loop
    let count = c.m.bl();
    c.m.room(count * 6.0)?;
    let mut boundary = Vec::new();
    let mut k = 0.0;
    while k < count {
        boundary.push(c.m.bd3());
        k += 1.0;
    }
    let back = c.m.bl();
    c.m.room(back * 6.0)?;
    let mut back_line = Vec::new();
    let mut k = 0.0;
    while k < back {
        back_line.push(c.m.bd3());
        k += 1.0;
    }
    let settings = c.h.handle(c.handle)?;
    let mut pairs = vec![num(90.0, state), num(91.0, flags), pair(1.0, name)];
    pairs.extend(at3(10.0, [direction.x, direction.y, direction.z]));
    pairs.push(num(40.0, top));
    pairs.push(num(41.0, bottom));
    pairs.push(num(70.0, transparency));
    match colour.rgb {
        Some(rgb) => pairs.push(num(420.0, rgb)),
        None => pairs.push(num(62.0, colour.index)),
    }
    pairs.push(num(92.0, boundary.len() as f64));
    for p in &boundary {
        pairs.extend(at3(11.0, [p.x, p.y, p.z]));
    }
    pairs.push(num(93.0, back_line.len() as f64));
    for p in &back_line {
        pairs.extend(at3(12.0, [p.x, p.y, p.z]));
    }
    pairs.push(pair(360.0, hex_upper(settings)));
    Ok(body("SECTIONOBJECT", pairs))
}

/// The frame of a picture (a WIPEOUT, or an IMAGE before its handles).
pub fn picture_of(c: &mut Ctx, typ: &str) -> R<Body> {
    let version = c.m.bl();
    let at0 = c.m.bd3();
    let u = c.m.bd3();
    let v = c.m.bd3();
    let size = c.m.rd2();
    let flags = c.m.bs();
    let clipping = c.m.bit() as f64;
    let brightness = c.m.byte() as f64;
    let contrast = c.m.byte() as f64;
    let fade = c.m.byte() as f64;
    let clip_mode = if c.m.v >= 1024 { c.m.bit() as f64 } else { 0.0 };
    let boundary = c.m.bs();
    let count = c.m.bl();
    c.m.room(count * 128.0)?;
    let mut pairs = vec![num(90.0, version)];
    pairs.extend(at3(10.0, [at0.x, at0.y, at0.z]));
    pairs.extend(at3(11.0, [u.x, u.y, u.z]));
    pairs.extend(at3(12.0, [v.x, v.y, v.z]));
    pairs.extend(at(13.0, size));
    pairs.push(num(70.0, flags));
    pairs.push(num(280.0, clipping));
    pairs.push(num(281.0, brightness));
    pairs.push(num(282.0, contrast));
    pairs.push(num(283.0, fade));
    pairs.push(num(290.0, clip_mode));
    pairs.push(num(71.0, boundary));
    pairs.push(num(91.0, count));
    let mut k = 0.0;
    while k < count {
        let p = c.m.rd2();
        pairs.extend(at(14.0, p));
        k += 1.0;
    }
    Ok(body(typ, pairs))
}

/// An IMAGE, a class of its own (from R2010): its picture's frame, then the handles of its IMAGEDEF and its reactor.
pub fn image_entity(c: &mut Ctx) -> R<Body> {
    let mut b = picture_of(c, "IMAGE")?;
    let def = c.h.handle(c.handle)?;
    c.h.handle(c.handle)?; // the IMAGEDEF_REACTOR
    b.pairs.push(pair(340.0, hex_upper(def)));
    Ok(b)
}

/// A LIGHT, a class of its own (from R2007): its class version, name, type, status, colour, plot glyph, intensity,
/// position and target.
pub fn light_entity(c: &mut Ctx) -> R<Body> {
    c.m.bl(); // class version
    let name = text(c)?;
    let typ = c.m.bs();
    let on = c.m.bit() as f64;
    let colour = cmc_color(c)?;
    c.m.bit(); // plot glyph
    let intensity = c.m.bd();
    let at_p = c.m.bd3();
    let target = c.m.bd3();
    let mut pairs = vec![pair(1.0, name), num(70.0, typ), num(290.0, on)];
    match colour.rgb {
        Some(rgb) => pairs.push(num(421.0, rgb)),
        None => pairs.push(num(63.0, colour.index)),
    }
    pairs.push(num(40.0, intensity));
    pairs.extend(at3(10.0, [at_p.x, at_p.y, at_p.z]));
    pairs.extend(at3(11.0, [target.x, target.y, target.z]));
    Ok(body("LIGHT", pairs))
}

/// A HELIX, a class of its own (from R2007): its spline (read with the heights of its control points), then its own fields.
pub fn helix_entity(c: &mut Ctx) -> R<Body> {
    let spline = spline_entity(c, true)?;
    let major = c.m.bl();
    let minor = c.m.bl();
    let base = c.m.bd3();
    let start = c.m.bd3();
    let axis = c.m.bd3();
    let radius = c.m.bd();
    let turns = c.m.bd();
    let turn_height = c.m.bd();
    let handed = c.m.bit() as f64;
    let constrain = c.m.byte() as f64;
    let mut pairs = spline.pairs;
    pairs.push(pair(100.0, "AcDbHelix".to_string()));
    pairs.push(num(90.0, major));
    pairs.push(num(91.0, minor));
    pairs.extend(at3(10.0, [base.x, base.y, base.z]));
    pairs.extend(at3(11.0, [start.x, start.y, start.z]));
    pairs.extend(at3(12.0, [axis.x, axis.y, axis.z]));
    pairs.push(num(40.0, radius));
    pairs.push(num(41.0, turns));
    pairs.push(num(42.0, turn_height));
    pairs.push(num(290.0, handed));
    pairs.push(num(280.0, constrain));
    Ok(body("HELIX", pairs))
}

/// A modeler entity (REGION, 3DSOLID, BODY, and a surface class): its ACIS data, when it holds it. From R2027 the
/// entity holds none here.
pub fn modeler_entity(c: &mut Ctx, name: &str) -> R<Body> {
    if c.m.v >= 1027 {
        return Ok(body(name, Vec::new()));
    }
    if c.m.bit() == 0 {
        let data = acis_data(c)?;
        return Ok(Body { typ: name.to_string(), pairs: Vec::new(), r#ref: None, data, style: None });
    }
    if c.m.bit() == 1 {
        skip_wireframe(&mut c.m)?;
        if c.m.bit() == 0 {
            let data = acis_data(c)?;
            return Ok(Body { typ: name.to_string(), pairs: Vec::new(), r#ref: None, data, style: None });
        }
    }
    Ok(body(name, Vec::new()))
}

/// The ACIS data after its unknown bit and version: version 1 is blocks of ciphered SAT text, each a byte count and its
/// bytes, up to a count of 0; version 2 is the object's data from there on, SAT or SAB text, cut after its end marker.
fn acis_data(c: &mut Ctx) -> R<Option<Vec<u8>>> {
    c.m.bit();
    let version = c.m.bs();
    if version == 1.0 {
        let mut parts: Vec<Vec<u8>> = Vec::new();
        let mut size = c.m.bl();
        while size > 0.0 {
            c.m.room(size * 8.0)?;
            let n = size as usize;
            let mut block = Vec::with_capacity(n);
            for _ in 0..n {
                block.push(unswap(c.m.byte()) as u8);
            }
            parts.push(block);
            size = c.m.bl();
        }
        if parts.is_empty() {
            return Ok(None);
        }
        return Ok(Some(lf_ends(&parts.concat())));
    }
    if version == 2.0 {
        // the data stream ends where the handles begin, so the rest of it is the ACIS data up to its marker
        let n = ((c.end - c.m.pos as f64) / 8.0).floor().max(0.0) as usize;
        let mut raw = Vec::with_capacity(n);
        for _ in 0..n {
            raw.push(c.m.byte() as u8);
        }
        return Ok(Some(lf_ends(trim_at_acis_end(&raw))));
    }
    Ok(None)
}

/// SAT text as DXF gives it: its lines joined with LF and no line end after the last one. SAB is returned as it is.
fn lf_ends(b: &[u8]) -> Vec<u8> {
    if is_sab(b) {
        return b.to_vec();
    }
    let mut end = b.len();
    while end > 0 && b[end - 1] == 0x0a {
        end -= 1;
    }
    let mut out = Vec::with_capacity(end);
    for i in 0..end {
        if b[i] != 0x0d || b.get(i + 1) != Some(&0x0a) {
            out.push(b[i]);
        }
    }
    out
}

/// Skips the wireframe data of a modeler geometry: a point, the isolines and the silhouettes, with their wires.
fn skip_wireframe(m: &mut Bits) -> R<()> {
    if m.bit() == 1 {
        m.bd3();
    }
    m.bl(); // the number of isolines
    if m.bit() == 1 {
        let n = m.bl();
        skip_wires(m, n)?;
    }
    let silhouettes = m.bl();
    m.room(silhouettes)?;
    let mut k = 0.0;
    while k < silhouettes {
        m.bll(); // viewport id
        m.bd3(); // target
        m.bd3(); // direction from the target
        m.bd3(); // up direction
        m.bit(); // perspective
        if m.bit() == 1 {
            let n = m.bl();
            skip_wires(m, n)?;
        }
        k += 1.0;
    }
    Ok(())
}

/// Skips `count` wires: a type, selection marker, colour and ACIS index, their points and an optional transform.
fn skip_wires(m: &mut Bits, count: f64) -> R<()> {
    m.room(count)?;
    let mut k = 0.0;
    while k < count {
        m.byte(); // type
        m.bl(); // selection marker
        m.bs(); // colour
        m.bl(); // ACIS index
        let points = m.bl();
        m.room(points)?;
        let mut j = 0.0;
        while j < points {
            m.bd3();
            j += 1.0;
        }
        if m.bit() == 1 {
            // three axes and a translation, a scale, then whether it rotates, reflects and shears
            for _ in 0..4 {
                m.bd3();
            }
            m.bd();
            m.bit();
            m.bit();
            m.bit();
        }
        k += 1.0;
    }
    Ok(())
}

/// The ACIS data's end markers (AcisTextCodec in ACadSharp), SAT and SAB spellings.
const ACIS_END: [&[u8]; 4] = [
    b"End-of-ACIS-data",
    b"End-of-ASM-data",
    b"\x0e\x03End\x0e\x02of\x0e\x04ACIS\x0d\x04data",
    b"\x0e\x03End\x0e\x02of\x0e\x03ASM\x0d\x04data",
];

/// The bytes up to and including the first end marker of the kinds above, in that order; all of them when there is none.
fn trim_at_acis_end(b: &[u8]) -> &[u8] {
    for marker in ACIS_END {
        if let Some(at) = index_of_bytes(b, marker) {
            return &b[..at + marker.len()];
        }
    }
    b
}

/// Where `needle` first occurs in `b`, or None.
fn index_of_bytes(b: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.len() > b.len() {
        return None;
    }
    (0..=b.len() - needle.len()).find(|&i| &b[i..i + needle.len()] == needle)
}

/// SAT text's character swap, which is its own inverse.
fn unswap(c: u32) -> u32 {
    if c > 0x20 && c < 0x9f {
        0x9f - c
    } else {
        c
    }
}

/// Whether the bytes are a SAB file (ACIS's or ASM's magic).
fn is_sab(b: &[u8]) -> bool {
    b.starts_with(b"ACIS BinaryFile") || b.starts_with(b"ASM BinaryFile")
}
