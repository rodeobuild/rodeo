//! read.ts's entity head (every entity's common data) and the entity decoders ported so far: LINE, RAY, XLINE, TEXT, ATTRIB,
//! ATTDEF (with the embedded MTEXT of a multi-line attribute), MTEXT, INSERT, MINSERT and SHAPE, and the markers BLOCK,
//! ENDBLK and SEQEND. Any other entity type that the TypeScript's decodeEntity switch reads hands the call to the
//! TypeScript (see decode_entity). Step for step.

use rodeo_dxf::read::PairValue;
use rodeo_format::js;

use crate::bytes::R;
use crate::entities_dim::dimension_entity;
use crate::entities_geom::{face_entity, helix_entity, hatch_entity, image_entity, light_entity, mesh_entity, mline_entity, modeler_entity, picture_of, section_object_entity, tolerance_entity, underlay_entity};
use crate::entities_leader::multileader_entity;
use crate::objects::{text, Ctx, BY_LAYER, CONTINUOUS, BY_BLOCK};
use crate::records::Pair;
use crate::tables::{cmc_color, line_weight_of};

const DEG: f64 = std::f64::consts::PI / 180.0;
/// the bit of a VIEWPORT's status (90) that says it is cut to an outline of its own
const VIEWPORT_CLIPPED: i32 = 0x10000;

/// A DXF group: its code, and its value as text (`String(value)`).
pub fn pair(code: f64, value: String) -> Pair {
    Pair { code, value: PairValue::Text(rodeo_dxf::read::Text::from(value)) }
}

pub fn num(code: f64, x: f64) -> Pair {
    Pair { code, value: PairValue::Num(x) }
}

/// Group codes 10 and 20 (or code and code + 10) for a point.
pub fn at(code: f64, p: (f64, f64)) -> Vec<Pair> {
    vec![num(code, p.0), num(code + 10.0, p.1)]
}

/// Group codes 10, 20 and 30 (or code, code + 10 and code + 20) for a 3D point.
pub fn at3(code: f64, p: [f64; 3]) -> Vec<Pair> {
    vec![num(code, p[0]), num(code + 10.0, p[1]), num(code + 20.0, p[2])]
}

/// The extrusion as 210/220/230, left out when it is the usual +z.
pub fn extrusion(n: [f64; 3]) -> Vec<Pair> {
    if n[0] == 0.0 && n[1] == 0.0 && n[2] > 0.0 {
        return Vec::new();
    }
    vec![num(210.0, n[0]), num(220.0, n[1]), num(230.0, n[2])]
}

/// A thickness as group 39, none when it is 0.
fn thickness_pairs(t: f64) -> Vec<Pair> {
    if t != 0.0 {
        vec![num(39.0, t)]
    } else {
        Vec::new()
    }
}

/// The surface classes that hold ACIS data as solids do (read.ts's SURFACE_CLASSES).
const SURFACE_CLASSES: [&str; 7] = ["SURFACE", "PLANESURFACE", "EXTRUDEDSURFACE", "LOFTEDSURFACE", "REVOLVEDSURFACE", "SWEPTSURFACE", "NURBSURFACE"];

/// Whether a proxy's own graphic is drawn for an object of this class name (read.ts's proxyClassDrawn).
pub fn proxy_class_drawn(name: &str) -> bool {
    !matches!(name, "WIPEOUT" | "IMAGE" | "PDFUNDERLAY" | "DWFUNDERLAY" | "DGNUNDERLAY" | "LIGHT" | "SECTIONOBJECT")
}

/// A decoded entity: its DXF type and group codes, and the block it draws.
pub struct Body {
    pub typ: String,
    pub pairs: Vec<Pair>,
    pub r#ref: Option<f64>,
    pub data: Option<Vec<u8>>,
    pub style: Option<f64>,
}

/// The data every entity starts with (read.ts's Head).
pub struct Head {
    pub mode: f64,
    pub owner: f64,
    pub layer: f64,
    pub invisible: f64,
    pub line_type: f64,
    pub style: Vec<Pair>,
    pub xdic: f64,
    pub next: f64,
}

/// entityHead: the owner, reactors, extension dictionary, layer, colour, line type, weight and visibility.
pub fn entity_head(c: &mut Ctx, v: u32) -> R<Head> {
    let mode = c.m.bb() as f64;
    let owner = if mode == 0.0 { c.h.handle(c.handle)? } else { 0.0 };
    let reactors = c.m.bl();
    c.m.room(reactors)?;
    let mut k = 0.0;
    while k < reactors {
        c.h.handle(c.handle)?;
        k += 1.0;
    }
    let no_xdic = v >= 1018 && c.m.bit() == 1;
    let xdic = if no_xdic { 0.0 } else { c.h.handle(c.handle)? };
    if v >= 1027 {
        c.m.bit(); // binary data in the data store
    }
    let mut layer = 0.0;
    let mut line_type = BY_LAYER;
    if v <= 1014 {
        layer = c.h.handle(c.handle)?;
        if c.m.bit() == 0 {
            line_type = c.h.handle(c.handle)?; // a linetype other than by layer
        }
    }
    let mut next = 0.0;
    if v < 1018 {
        // the links to the previous and next entity, unless Nolinks says they are the handles one below and one above
        if c.m.bit() == 0 {
            c.h.handle(c.handle)?; // previous
            next = c.h.handle(c.handle)?;
        } else {
            next = c.handle + 1.0;
        }
    }
    let mut style: Vec<Pair> = Vec::new();
    if v >= 1018 {
        // the colour: an index with flags, then a true colour or a colour book entry, and a transparency
        let colour = js::to_int32(c.m.bs());
        let mut rgb: Option<f64> = None;
        let mut index = (colour & 0x1ff) as f64;
        if (colour & 0x4000) != 0 {
            // a colour book's, kept in the object the handle names: its index bits stand in for it
            if !(index >= 1.0 && index <= 255.0) {
                index = 256.0;
            }
            c.h.handle(c.handle)?;
        } else if (colour & 0x8000) != 0 {
            let value = js::to_uint32(c.m.bl());
            let kind = value >> 24;
            if kind == 0xc3 {
                index = (value & 0xff) as f64;
            } else if kind == 0xc0 {
                index = 256.0;
            } else if kind == 0xc1 {
                index = 0.0;
            } else {
                rgb = Some((value & 0xffffff) as f64);
            }
        }
        style.push(match rgb {
            Some(x) => num(420.0, x),
            None => num(62.0, index),
        });
        // the transparency, as DXF's 440 gives it
        if (colour & 0x2000) != 0 {
            let t = js::to_uint32(c.m.bl());
            style.push(num(440.0, t as f64));
        }
    } else {
        let colour = c.m.bs();
        style.push(num(62.0, colour));
    }
    let scale = c.m.bd();
    style.push(num(48.0, scale)); // linetype scale
    if v >= 1015 {
        layer = c.h.handle(c.handle)?;
        let flags = c.m.bb();
        if flags == 3 {
            line_type = c.h.handle(c.handle)?;
        } else {
            line_type = [BY_LAYER, BY_BLOCK, CONTINUOUS][flags as usize];
        }
        if v >= 1021 {
            // the material: ByLayer (0), ByBlock (1), or a MATERIAL handle (3), which the DXF gives as 347
            let material_flags = c.m.bb();
            if material_flags == 3 {
                let h = c.h.handle(c.handle)?;
                style.push(pair(347.0, crate::objects::hex_upper(h)));
            } else if material_flags == 1 {
                style.push(pair(347.0, "BYBLOCK".to_string()));
            }
            c.m.byte(); // shadows
        }
        if c.m.bb() == 3 {
            c.h.handle(c.handle)?; // plot style
        }
        if v >= 1024 {
            // full, face and edge visual styles
            for _ in 0..3 {
                if c.m.bit() == 1 {
                    c.h.handle(c.handle)?;
                }
            }
        }
    }
    let invisible = c.m.bs();
    if v >= 1015 {
        let w = line_weight_of(c.m.byte() as f64);
        style.push(num(370.0, w));
    }
    Ok(Head { mode, owner, layer, invisible, line_type, style, xdic: xdic, next })
}

/// decodeEntity: the entity-specific group codes of the entity of this type. Markers (BLOCK, ENDBLK, SEQEND) give None.
/// Types the TypeScript's switch names are decoded by their own function; any other type takes the class's decoder, or
/// no codes.
pub fn decode_entity(c: &mut Ctx, typ: f64, class_name: &str, name: &str) -> R<Option<Body>> {
    if typ.fract() == 0.0 {
        match typ as i64 {
            4..=6 => return Ok(None),
            1..=3 => return text_entity(c, typ as i64).map(Some),
            7 | 8 => return insert_entity(c, typ == 8.0).map(Some),
            19 => return line_entity(c).map(Some),
            33 => return shape_entity(c).map(Some),
            40 | 41 => return ray_entity(c, if typ == 40.0 { "RAY" } else { "XLINE" }).map(Some),
            44 => return mtext_entity(c).map(Some),
            77 => return lw_polyline(c).map(Some),
            36 => return spline_entity(c, false).map(Some),
            34 => return viewport_entity(c).map(Some),
            10..=18 | 27 | 29..=32 | 35 | 45 => return geometry_entity(c, typ as i64, name).map(Some),
            20..=26 => return dimension_entity(c, typ as i64).map(Some),
            28 => return face_entity(c).map(Some),
            37..=39 => return modeler_entity(c, name).map(Some),
            46 => return tolerance_entity(c).map(Some),
            47 => return mline_entity(c).map(Some),
            78 => return hatch_entity(c).map(Some),
            _ => {}
        }
    }
    // a type with no case: a class's own decoder, or no codes
    if class_name == "LWPOLYLINE" || class_name == "LWPLINE" {
        return lw_polyline(c).map(Some);
    }
    if class_name == "HATCH" {
        return hatch_entity(c).map(Some);
    }
    if matches!(class_name, "ARC_DIMENSION" | "LARGE_RADIAL_DIMENSION") {
        return dimension_entity(c, 0).map(Some);
    }
    if class_name == "MESH" {
        return mesh_entity(c).map(Some);
    }
    if class_name == "ACAD_TABLE" {
        // a table begins as an insert of the anonymous block that draws it
        let mut b = insert_entity(c, false)?;
        b.typ = "ACAD_TABLE".to_string();
        return Ok(Some(b));
    }
    if class_name == "MULTILEADER" {
        return multileader_entity(c).map(Some);
    }
    if class_name == "WIPEOUT" {
        return picture_of(c, "WIPEOUT").map(Some);
    }
    if class_name == "IMAGE" {
        return image_entity(c).map(Some);
    }
    if class_name == "LIGHT" {
        return light_entity(c).map(Some);
    }
    if class_name == "HELIX" {
        return helix_entity(c).map(Some);
    }
    // a surface's modeler geometry starts as a solid's does; its isolines and sweep fields come after it and are not read
    if SURFACE_CLASSES.contains(&class_name) {
        return modeler_entity(c, class_name).map(Some);
    }
    if class_name == "SECTIONOBJECT" {
        return section_object_entity(c).map(Some);
    }
    if matches!(class_name, "PDFUNDERLAY" | "DWFUNDERLAY" | "DGNUNDERLAY") {
        return underlay_entity(c, class_name).map(Some);
    }
    Ok(Some(Body { typ: if name.is_empty() { "UNKNOWN".to_string() } else { name.to_string() }, pairs: Vec::new(), r#ref: None, data: None, style: None }))
}

fn line_entity(c: &mut Ctx) -> R<Body> {
    let a;
    let b;
    if c.m.v <= 1014 {
        a = c.m.bd3();
        b = c.m.bd3();
    } else {
        // the end is stored as a change from the start; a flat line has no heights
        let flat = c.m.bit() == 1;
        let ax = c.m.rd();
        let bx = c.m.dd(ax);
        let ay = c.m.rd();
        let by = c.m.dd(ay);
        let az = if flat { 0.0 } else { c.m.rd() };
        let bz = if flat { 0.0 } else { c.m.dd(az) };
        a = crate::bits::Pt3 { x: ax, y: ay, z: az };
        b = crate::bits::Pt3 { x: bx, y: by, z: bz };
    }
    let thick = c.m.bt();
    let n = c.m.be();
    let mut pairs = at3(10.0, [a.x, a.y, a.z]);
    pairs.extend(at3(11.0, [b.x, b.y, b.z]));
    pairs.extend(thickness_pairs(thick));
    pairs.extend(extrusion([n.x, n.y, n.z]));
    Ok(Body { typ: "LINE".to_string(), pairs, r#ref: None, data: None, style: None })
}

/// RAY and XLINE: a point and a direction.
fn ray_entity(c: &mut Ctx, typ: &str) -> R<Body> {
    let start = c.m.bd3();
    let dir = c.m.bd3();
    let mut pairs = at(10.0, (start.x, start.y));
    pairs.extend(at(11.0, (dir.x, dir.y)));
    Ok(Body { typ: typ.to_string(), pairs, r#ref: None, data: None, style: None })
}

/// The embedded MTEXT of a multi-line attribute (R2018 on): its text and its MTEXT groups, read in the order of
/// AcDbMTextObjectEmbedded. The handles among them are in the handle stream and not read here.
fn embedded_mtext(c: &mut Ctx) -> R<(String, Vec<Pair>)> {
    c.m.bb(); // the entity mode
    c.m.bl(); // the reactor count
    c.m.bit(); // the extension dictionary is missing
    c.m.bit(); // the data set bit
    c.m.bs(); // the colour index
    c.m.bd(); // the line type scale
    c.m.bb(); // the line type flags
    c.m.bb(); // the material flags
    c.m.byte(); // the shadow flags
    c.m.bb(); // the plot style flags
    c.m.bit(); // the full visual style
    c.m.bit(); // the face visual style
    c.m.bit(); // the edge visual style
    c.m.bs(); // the invisibility
    c.m.byte(); // the line weight
    let ins = c.m.bd3();
    c.m.bd3(); // the extrusion
    let dir = c.m.bd3();
    let width = c.m.bd();
    let rect_height = c.m.bd();
    let height = c.m.bd();
    let attach = c.m.bs();
    let flow = c.m.bs();
    c.m.bd(); // the extents height
    c.m.bd(); // the extents width
    let value = text(c)?;
    let spacing_style = c.m.bs();
    let spacing = c.m.bd();
    c.m.bit(); // a flag not read by Rodeo
    let fill = js::to_int32(c.m.bl());
    if (fill & 17) != 0 {
        c.m.bd(); // the fill scale
        cmc_color(c)?; // the fill colour
        c.m.bl(); // the fill transparency
    }
    if c.m.bit() == 1 {
        // the annotation scale record
        c.m.bs();
        c.m.bit();
        c.m.bl();
        c.m.bd3();
        c.m.bd3();
        c.m.bd();
        c.m.bd();
        c.m.bd();
        c.m.bd();
        let column = c.m.bs();
        if column != 0.0 {
            let heights = c.m.bl();
            c.m.bd(); // the column width
            c.m.bd(); // the gutter
            let auto = c.m.bit();
            c.m.bit(); // the flow reversal
            if auto == 0 && column == 2.0 {
                if heights > 100000.0 {
                    return Err("the column heights of a multi-line attribute are past any sane count".to_string());
                }
                let mut i = 0.0;
                while i < heights {
                    c.m.bd();
                    i += 1.0;
                }
            }
        }
    }
    let size = c.m.bs(); // the annotative data bytes, not kept
    if size > 1000000.0 {
        return Err("the annotative data of a multi-line attribute is past any sane size".to_string());
    }
    let mut i = 0.0;
    while i < size {
        c.m.byte();
        i += 1.0;
    }
    let mut pairs = at3(10.0, [ins.x, ins.y, ins.z]);
    pairs.push(num(40.0, height));
    pairs.push(num(41.0, width));
    pairs.push(num(46.0, rect_height));
    pairs.push(num(71.0, attach));
    pairs.push(num(72.0, flow));
    pairs.extend(at3(11.0, [dir.x, dir.y, dir.z]));
    pairs.push(pair(1.0, value.clone()));
    pairs.push(num(73.0, spacing_style));
    pairs.push(num(44.0, spacing));
    Ok((value, pairs))
}

/// TEXT (1), ATTRIB (2) and ATTDEF (3).
fn text_entity(c: &mut Ctx, typ: i64) -> R<Body> {
    let v = c.m.v;
    // the text style's handle is the first handle a text has after its common ones
    let style = c.h.handle(c.handle)?;
    let ins: (f64, f64);
    let mut align: Option<(f64, f64)> = None;
    let n: [f64; 3];
    let mut rotation = 0.0;
    let height: f64;
    let value: String;
    let mut h_align = 0.0;
    let mut v_align = 0.0;
    if v <= 1014 {
        c.m.bd(); // elevation
        ins = c.m.rd2();
        align = Some(c.m.rd2());
        let nn = c.m.bd3();
        n = [nn.x, nn.y, nn.z];
        c.m.bd(); // thickness
        c.m.bd(); // oblique angle
        rotation = c.m.bd();
        height = c.m.bd();
        c.m.bd(); // width factor
        value = text(c)?;
        c.m.bs(); // mirroring
        h_align = c.m.bs();
        v_align = c.m.bs();
    } else {
        // a flag byte says which values are left at their defaults
        let fl = js::to_int32(c.m.byte() as f64);
        if (fl & 1) == 0 {
            c.m.rd();
        }
        ins = c.m.rd2();
        if (fl & 2) == 0 {
            let x = c.m.dd(ins.0);
            let y = c.m.dd(ins.1);
            align = Some((x, y));
        }
        let nn = c.m.be();
        n = [nn.x, nn.y, nn.z];
        c.m.bt();
        if (fl & 4) == 0 {
            c.m.rd();
        }
        if (fl & 8) == 0 {
            rotation = c.m.rd();
        }
        height = c.m.rd();
        if (fl & 0x10) == 0 {
            c.m.rd();
        }
        value = text(c)?;
        if (fl & 0x20) == 0 {
            c.m.bs();
        }
        if (fl & 0x40) == 0 {
            h_align = c.m.bs();
        }
        if (fl & 0x80) == 0 {
            v_align = c.m.bs();
        }
    }
    let mut pairs = at(10.0, ins);
    if let Some(a) = align {
        pairs.extend(at(11.0, a));
    }
    pairs.push(num(40.0, height));
    pairs.push(num(50.0, rotation / DEG));
    pairs.push(pair(1.0, value.clone()));
    pairs.push(num(72.0, h_align));
    pairs.push(num(if typ == 1 { 73.0 } else { 74.0 }, v_align));
    pairs.extend(extrusion(n));
    if typ == 1 {
        return Ok(Body { typ: "TEXT".to_string(), pairs, r#ref: None, data: None, style: Some(style) });
    }
    // after the text: a version byte (2010 on) and a multi-line flag (2018 on; 2 or 4 is an MTEXT inside)
    if v >= 1024 {
        c.m.byte(); // version
    }
    let kind = if v >= 1032 { c.m.byte() } else { 1 };
    let mut embedded: Vec<Pair> = Vec::new();
    if kind == 2 || kind == 4 {
        // a multi-line attribute: its embedded MTEXT's text is the attribute's value
        let (box_text, box_pairs) = embedded_mtext(c)?;
        if box_text != "" {
            if let Some(k) = pairs.iter().position(|q| q.code == 1.0) {
                pairs[k] = pair(1.0, box_text);
            }
        }
        embedded.push(pair(101.0, "Embedded Object".to_string()));
        embedded.extend(box_pairs);
    }
    let tag = text(c)?;
    let field_length = c.m.bs();
    let flags = c.m.byte();
    pairs.push(pair(2.0, tag));
    pairs.push(num(73.0, field_length));
    pairs.push(num(70.0, flags as f64));
    if typ == 2 {
        pairs.extend(embedded);
        return Ok(Body { typ: "ATTRIB".to_string(), pairs, r#ref: None, data: None, style: Some(style) });
    }
    // a definition's lock position flag (2007 on) and duplicate-records byte (2010 on) come before its prompt
    if v >= 1021 {
        c.m.bit(); // lock position
    }
    if v >= 1024 {
        c.m.byte(); // keep duplicate records
    }
    let prompt = text(c)?;
    pairs.push(pair(3.0, prompt));
    pairs.extend(embedded);
    Ok(Body { typ: "ATTDEF".to_string(), pairs, r#ref: None, data: None, style: Some(style) })
}

/// SHAPE (33): its insertion point, size, rotation, width factor and oblique angle.
fn shape_entity(c: &mut Ctx) -> R<Body> {
    let ins = c.m.bd3();
    let scale = c.m.bd();
    let rotation = c.m.bd();
    let width_factor = c.m.bd();
    let oblique = c.m.bd();
    let thickness = c.m.bd();
    c.m.bs(); // the style index in the STYLE table
    c.m.bd3(); // the extrusion
    c.h.handle(c.handle)?; // the style's handle
    let mut pairs = at3(10.0, [ins.x, ins.y, ins.z]);
    pairs.push(num(40.0, scale));
    pairs.push(num(50.0, rotation / DEG));
    pairs.push(num(41.0, width_factor));
    pairs.push(num(51.0, oblique / DEG));
    if thickness != 0.0 {
        pairs.push(num(39.0, thickness));
    }
    Ok(Body { typ: "SHAPE".to_string(), pairs, r#ref: None, data: None, style: None })
}

/// MTEXT: its anchor, direction, height, attachment and text.
fn mtext_entity(c: &mut Ctx) -> R<Body> {
    let ins = c.m.bd3();
    c.m.bd3(); // extrusion
    let dir = c.m.bd3();
    let width = c.m.bd(); // rectangle width, the column the text wraps at
    if c.m.v >= 1021 {
        c.m.bd(); // rectangle height
    }
    let height = c.m.bd();
    let attach = c.m.bs();
    c.m.bs(); // drawing direction
    // the extents AutoCAD drew the text in: its height (group 43) and widest line (group 42)
    let extents_height = c.m.bd();
    let extents_width = c.m.bd();
    let value = text(c)?;
    // the line spacing style and factor (groups 73 and 44) follow the text
    let spacing_style = c.m.bs();
    let spacing_factor = c.m.bd();
    let mask = if c.m.v >= 1018 { mask_pairs(c)? } else { Vec::new() };
    // its style's handle comes after the common handles, as in a TEXT
    let style = c.h.handle(c.handle)?;
    let mut pairs = at(10.0, (ins.x, ins.y));
    pairs.extend(at(11.0, (dir.x, dir.y)));
    pairs.push(num(40.0, height));
    pairs.push(num(41.0, width));
    pairs.push(num(42.0, extents_width));
    pairs.push(num(43.0, extents_height));
    pairs.push(num(44.0, spacing_factor));
    pairs.push(num(71.0, attach));
    pairs.push(num(73.0, spacing_style));
    pairs.push(pair(1.0, value));
    pairs.extend(mask);
    Ok(Body { typ: "MTEXT".to_string(), pairs, r#ref: None, data: None, style: Some(style) })
}

/// An MTEXT's background (2004 on), after a bit Rodeo doesn't use: its flags (90: 1 a colour, 2 the drawing's background,
/// 16 a frame round the text, 2018 on), then with 1 (or 16 from 2018) its size (45), colour (63 or 421) and transparency.
/// Nothing for a text without one.
fn mask_pairs(c: &mut Ctx) -> R<Vec<Pair>> {
    c.m.bit();
    let value = c.m.bl();
    let flags = js::to_int32(value);
    if flags & (if c.m.v >= 1032 { 17 } else { 1 }) == 0 {
        return Ok(if flags & 3 != 0 { vec![num(90.0, value)] } else { Vec::new() });
    }
    let size = c.m.bd();
    let colour = cmc_color(c)?;
    let colour = match colour.rgb {
        Some(rgb) => num(421.0, rgb),
        None => num(63.0, colour.index),
    };
    Ok(vec![num(90.0, value), num(45.0, size), colour])
}

/// INSERT and MINSERT: the block, where, how scaled and turned, and for MINSERT the array.
fn insert_entity(c: &mut Ctx, array: bool) -> R<Body> {
    let v = c.m.v;
    let ins = c.m.bd3();
    let mut sx = 1.0;
    let mut sy = 1.0;
    let mut sz = 1.0;
    if v <= 1014 {
        let s = c.m.bd3();
        sx = s.x;
        sy = s.y;
        sz = s.z;
    } else {
        match c.m.bb() {
            0 => {
                sx = c.m.rd();
                sy = c.m.dd(sx);
                sz = c.m.dd(sx);
            }
            1 => {
                sy = c.m.dd(1.0);
                sz = c.m.dd(1.0);
            }
            2 => {
                sx = c.m.rd();
                sy = sx;
                sz = sx;
            }
            _ => {}
        }
    }
    let rotation = c.m.bd();
    let n = c.m.bd3();
    let has_attribs = c.m.bit() == 1;
    if v >= 1018 && has_attribs {
        c.m.bl(); // owned attributes
    }
    let mut pairs = at3(10.0, [ins.x, ins.y, ins.z]);
    pairs.push(num(41.0, sx));
    pairs.push(num(42.0, sy));
    pairs.push(num(43.0, sz));
    pairs.push(num(50.0, rotation / DEG));
    pairs.extend(extrusion([n.x, n.y, n.z]));
    if array {
        let a = c.m.bs();
        pairs.push(num(70.0, a));
        let b = c.m.bs();
        pairs.push(num(71.0, b));
        let d = c.m.bd();
        pairs.push(num(44.0, d));
        let e = c.m.bd();
        pairs.push(num(45.0, e));
    }
    let r = c.h.handle(c.handle)?;
    Ok(Body { typ: "INSERT".to_string(), pairs, r#ref: Some(r), data: None, style: None })
}

/// LWPOLYLINE (77, or a class of that name): its vertices, bulges, widths and constant width (43), its thickness and
/// extrusion; each vertex after the first is a change from the one before (from R2000).
fn lw_polyline(c: &mut Ctx) -> R<Body> {
    let flags = js::to_int32(c.m.bs());
    let width = if (flags & 4) != 0 { Some(c.m.bd()) } else { None }; // constant width, kept as the pen weight
    if (flags & 8) != 0 {
        c.m.bd(); // elevation
    }
    let thick = if (flags & 2) != 0 { c.m.bd() } else { 0.0 }; // thickness, which extrudes the outline (group 39)
    let n = if (flags & 1) != 0 {
        let p = c.m.bd3();
        [p.x, p.y, p.z]
    } else {
        [0.0, 0.0, 1.0]
    };
    let count = c.m.bl();
    let bulges = if (flags & 0x10) != 0 { c.m.bl() } else { 0.0 };
    let ids = if (flags & 0x400) != 0 { c.m.bl() } else { 0.0 };
    let widths = if (flags & 0x20) != 0 { c.m.bl() } else { 0.0 };
    // each point, bulge, vertex id (BL) and width (two BDs) takes at least this many bits, so a damaged count stops where the data does
    c.m.room(count * 2.0 + bulges * 2.0 + ids * 2.0 + widths * 4.0)?;
    let mut pts: Vec<(f64, f64)> = Vec::new();
    if c.m.v <= 1014 {
        let mut k = 0.0;
        while k < count {
            pts.push(c.m.rd2());
            k += 1.0;
        }
    } else if count > 0.0 {
        // each vertex after the first is stored as a change from the one before
        let mut p = c.m.rd2();
        pts.push(p);
        let mut k = 1.0;
        while k < count {
            p = (c.m.dd(p.0), c.m.dd(p.1));
            pts.push(p);
            k += 1.0;
        }
    }
    let mut bulge: Vec<f64> = Vec::new();
    let mut k = 0.0;
    while k < bulges {
        bulge.push(c.m.bd());
        k += 1.0;
    }
    let mut k = 0.0;
    while k < ids {
        c.m.bl(); // vertex ids: not used by the drawing
        k += 1.0;
    }
    // per-vertex start and end widths, read but not drawn as a taper
    let mut taper: Vec<(f64, f64)> = Vec::new();
    let mut k = 0.0;
    while k < widths {
        let a = c.m.bd();
        let b = c.m.bd();
        taper.push((a, b));
        k += 1.0;
    }
    let mut pairs: Vec<Pair> = vec![num(70.0, if (flags & 0x200) != 0 { 1.0 } else { 0.0 })];
    if let Some(w) = width {
        pairs.push(num(43.0, w));
    }
    for (k, p) in pts.iter().enumerate() {
        pairs.extend(at(10.0, *p));
        pairs.push(num(42.0, bulge.get(k).copied().unwrap_or(0.0)));
        if let Some(t) = taper.get(k) {
            pairs.push(num(40.0, t.0));
            pairs.push(num(41.0, t.1));
        }
    }
    pairs.extend(thickness_pairs(thick));
    pairs.extend(extrusion(n));
    Ok(Body { typ: "LWPOLYLINE".to_string(), pairs, r#ref: None, data: None, style: None })
}

/// SPLINE (36): its degree, knots, control points (with weights when weighted) and fit points, and the end tangents
/// where they were set. From R2013 the flags and knot parameters say which of the two layouts follows (scenario 1 or 2).
/// splineEntity(c, heights): the heights (group 30) of the control points are kept when `heights` is set (a HELIX's).
pub fn spline_entity(c: &mut Ctx, heights: bool) -> R<Body> {
    let v = c.m.v;
    let mut scenario = c.m.bl();
    let mut closed = false;
    if v >= 1027 {
        let flags = js::to_int32(c.m.bl());
        let knot_parameters = c.m.bl();
        closed = (flags & 4) != 0;
        scenario = if knot_parameters == 15.0 || (flags & 8) == 0 { 1.0 } else { 2.0 };
    }
    let degree = c.m.bl();
    let mut rational = false;
    let mut periodic = false;
    let mut knots = 0.0;
    let mut ctrl = 0.0;
    let mut fit = 0.0;
    let mut weighted = false;
    let mut tangents: Vec<(f64, f64, f64)> = Vec::new();
    if scenario == 1.0 {
        rational = c.m.bit() == 1;
        closed = c.m.bit() == 1 || closed;
        periodic = c.m.bit() == 1;
        c.m.bd(); // knot tolerance
        c.m.bd(); // control point tolerance
        knots = c.m.bl();
        ctrl = c.m.bl();
        weighted = c.m.bit() == 1;
    } else if scenario == 2.0 {
        c.m.bd(); // fit tolerance
        let a = c.m.bd3();
        let b = c.m.bd3();
        tangents = vec![(a.x, a.y, a.z), (b.x, b.y, b.z)];
        fit = c.m.bl();
    }
    c.m.room(knots * 2.0 + ctrl * 6.0 + fit * 6.0)?;
    let flag_bits = (if closed { 1 } else { 0 }) | (if periodic { 2 } else { 0 }) | (if rational { 4 } else { 0 });
    let mut pairs: Vec<Pair> = vec![num(70.0, flag_bits as f64), num(71.0, degree)];
    let mut k = 0.0;
    while k < knots {
        let x = c.m.bd();
        pairs.push(num(40.0, x));
        k += 1.0;
    }
    let mut k = 0.0;
    while k < ctrl {
        let p = c.m.bd3();
        if heights {
            pairs.extend(at3(10.0, [p.x, p.y, p.z]));
        } else {
            pairs.extend(at(10.0, (p.x, p.y)));
        }
        if weighted {
            let w = c.m.bd();
            pairs.push(num(41.0, w));
        }
        k += 1.0;
    }
    // the end tangents, given only where they were set
    for (i, t) in tangents.iter().enumerate() {
        if t.0 != 0.0 || t.1 != 0.0 {
            pairs.extend(at(12.0 + i as f64, (t.0, t.1)));
        }
    }
    let mut k = 0.0;
    while k < fit {
        let p = c.m.bd3();
        pairs.extend(at(11.0, (p.x, p.y)));
        k += 1.0;
    }
    Ok(Body { typ: "SPLINE".to_string(), pairs, r#ref: None, data: None, style: None })
}

/// VIEWPORT (34): the view a paper-space viewport shows, with the group codes the DXF VIEWPORT gives it (its centre, size,
/// view direction and target, twist, height, lens, clips, snap angle and view centre). R13 gives only its centre and size.
/// Its frozen layers are handles in the handle stream, read after the common ones, and its clip outline after them.
fn viewport_entity(c: &mut Ctx) -> R<Body> {
    let v = c.m.v;
    let centre = c.m.bd3();
    let width = c.m.bd();
    let height = c.m.bd();
    // before AutoCAD 2000 the view is in the extended data (MVIEW), not in the record
    if v < 1015 {
        let mut pairs = at3(10.0, [centre.x, centre.y, centre.z]);
        pairs.push(num(40.0, width));
        pairs.push(num(41.0, height));
        return Ok(Body { typ: "VIEWPORT".to_string(), pairs, r#ref: None, data: None, style: None });
    }
    let target = c.m.bd3();
    let direction = c.m.bd3();
    let twist = c.m.bd();
    let view_height = c.m.bd();
    let lens = c.m.bd();
    let front = c.m.bd();
    let back = c.m.bd();
    let snap_angle = c.m.bd();
    let view_centre = c.m.rd2();
    // the snap base, snap unit and grid unit, the circle zoom, then the frozen layer count and the status
    c.m.rd2();
    c.m.rd2();
    c.m.rd2();
    c.m.bs();
    if v >= 1021 {
        c.m.bs();
    }
    let frozen_count = c.m.bl();
    let status = c.m.bl();
    crate::objects::text(c)?; // the plot style sheet
    let render = c.m.byte();
    let mut frozen: Vec<f64> = Vec::new();
    let mut k = 0.0;
    while k < frozen_count && k < 10000.0 {
        frozen.push(c.h.handle(c.handle)?);
        k += 1.0;
    }
    // the clip outline's comes after them
    let clip = if frozen_count < 10000.0 { c.h.handle(c.handle)? } else { 0.0 };
    let mut pairs: Vec<Pair> = Vec::new();
    for h in frozen {
        pairs.push(pair(331.0, crate::objects::hex_upper(h)));
    }
    pairs.extend(at3(10.0, [centre.x, centre.y, centre.z]));
    pairs.push(num(40.0, width));
    pairs.push(num(41.0, height));
    pairs.extend(at3(16.0, [direction.x, direction.y, direction.z]));
    pairs.extend(at3(17.0, [target.x, target.y, target.z]));
    pairs.push(num(51.0, twist / DEG));
    pairs.push(num(45.0, view_height));
    pairs.push(num(42.0, lens));
    pairs.push(num(43.0, front));
    pairs.push(num(44.0, back));
    pairs.push(num(50.0, snap_angle / DEG));
    pairs.extend(at(12.0, view_centre));
    pairs.push(num(90.0, status));
    pairs.push(num(281.0, render as f64));
    if js::to_int32(status) & VIEWPORT_CLIPPED != 0 && clip > 0.0 {
        pairs.push(pair(340.0, crate::objects::hex_upper(clip)));
    }
    Ok(Body { typ: "VIEWPORT".to_string(), pairs, r#ref: None, data: None, style: None })
}

/// The small geometric entities and the polylines' parts (read.ts's decodeEntity cases): VERTEX (10 to 14), POLYLINE
/// (15, 16, 29, 30), ARC (17), CIRCLE (18), POINT (27), SOLID and TRACE (31, 32), ELLIPSE (35) and LEADER (45).
fn geometry_entity(c: &mut Ctx, typ: i64, name: &str) -> R<Body> {
    let (typ_name, pairs): (String, Vec<Pair>) = match typ {
        10 => {
            // VERTEX of a 2D polyline
            let flags = c.m.byte();
            let p = c.m.bd3();
            let width = c.m.bd();
            if width >= 0.0 {
                c.m.bd();
            }
            let bulge = c.m.bd();
            let mut v = vec![num(70.0, flags as f64)];
            v.extend(at(10.0, (p.x, p.y)));
            v.push(num(42.0, bulge));
            ("VERTEX".to_string(), v)
        }
        11 => {
            // VERTEX of a 3D polyline, with its height (group 30), as a DXF one has
            let flags = c.m.byte();
            let p = c.m.bd3();
            let mut v = vec![num(70.0, flags as f64)];
            v.extend(at3(10.0, [p.x, p.y, p.z]));
            ("VERTEX".to_string(), v)
        }
        12 => {
            // a polygon mesh's vertex, which belongs to its polygon mesh (flag 64)
            let flags = c.m.byte();
            let p = c.m.bd3();
            let mut v = vec![num(70.0, (flags | 64) as f64)];
            v.extend(at3(10.0, [p.x, p.y, p.z]));
            ("VERTEX".to_string(), v)
        }
        13 => {
            // a polyface mesh's position vertex (flags 128 and 64)
            let flags = c.m.byte();
            let p = c.m.bd3();
            let mut v = vec![num(70.0, (flags | 192) as f64)];
            v.extend(at3(10.0, [p.x, p.y, p.z]));
            ("VERTEX".to_string(), v)
        }
        14 => {
            // a polyface mesh's face record: its corners' numbers among the positions (71 to 74, 0 for none)
            let a = c.m.bs();
            let b = c.m.bs();
            let cc = c.m.bs();
            let d = c.m.bs();
            let corners = [a, b, cc, d];
            let mut v = vec![num(70.0, 128.0)];
            for (k, x) in corners.iter().enumerate() {
                v.push(num(71.0 + k as f64, *x));
            }
            ("VERTEX".to_string(), v)
        }
        15 => {
            // 2D POLYLINE; its vertices follow as objects of their own
            let flags = js::to_int32(c.m.bs());
            c.m.bs(); // curve type
            c.m.bd();
            c.m.bd(); // start and end width
            c.m.bt();
            c.m.bd(); // elevation
            let n = c.m.be();
            let mut v = vec![num(70.0, (flags & !(8 | 16 | 64)) as f64)];
            v.extend(extrusion([n.x, n.y, n.z]));
            ("POLYLINE".to_string(), v)
        }
        16 => {
            // 3D POLYLINE
            c.m.byte(); // spline fitting
            let closed = c.m.byte() & 1;
            ("POLYLINE".to_string(), vec![num(70.0, (8 | closed) as f64)])
        }
        29 => {
            // a polyface mesh; its vertices and face records follow as objects of their own
            c.m.bs(); // vertex count
            c.m.bs(); // face count
            ("POLYLINE".to_string(), vec![num(70.0, 64.0)])
        }
        30 => {
            // a polygon mesh; its vertices follow as objects of their own
            let flags = js::to_int32(c.m.bs());
            let smooth = c.m.bs();
            let m_count = c.m.bs();
            let n_count = c.m.bs();
            let m_density = c.m.bs();
            let n_density = c.m.bs();
            (
                "POLYLINE".to_string(),
                vec![num(70.0, (flags | 16) as f64), num(71.0, m_count), num(72.0, n_count), num(73.0, m_density), num(74.0, n_density), num(75.0, smooth)],
            )
        }
        17 => {
            // ARC
            let center = c.m.bd3();
            let radius = c.m.bd();
            let thick = c.m.bt();
            let n = c.m.be();
            let start = c.m.bd();
            let end = c.m.bd();
            let mut v = at(10.0, (center.x, center.y));
            v.push(num(40.0, radius));
            v.push(num(50.0, start / DEG));
            v.push(num(51.0, end / DEG));
            v.extend(thickness_pairs(thick));
            v.extend(extrusion([n.x, n.y, n.z]));
            ("ARC".to_string(), v)
        }
        18 => {
            // CIRCLE
            let center = c.m.bd3();
            let radius = c.m.bd();
            let thick = c.m.bt();
            let n = c.m.be();
            let mut v = at(10.0, (center.x, center.y));
            v.push(num(40.0, radius));
            v.extend(thickness_pairs(thick));
            v.extend(extrusion([n.x, n.y, n.z]));
            ("CIRCLE".to_string(), v)
        }
        27 => {
            // a point's height (group 30) is kept, as a 3D point is in the DXF reader
            let p = c.m.bd3();
            ("POINT".to_string(), at3(10.0, [p.x, p.y, p.z]))
        }
        31 | 32 => {
            // SOLID and TRACE: four corners in the OCS
            let thick = c.m.bt();
            c.m.bd(); // elevation
            let mut corners: Vec<(f64, f64)> = Vec::new();
            for _ in 0..4 {
                corners.push(c.m.rd2());
            }
            let mut v: Vec<Pair> = Vec::new();
            for (i, p) in corners.iter().enumerate() {
                v.extend(at(10.0 + i as f64, *p));
            }
            v.extend(thickness_pairs(thick));
            let n = c.m.be();
            v.extend(extrusion([n.x, n.y, n.z]));
            (name.to_string(), v)
        }
        35 => {
            // ELLIPSE
            let center = c.m.bd3();
            let major = c.m.bd3();
            let n = c.m.bd3();
            let ratio = c.m.bd();
            let t0 = c.m.bd();
            let t1 = c.m.bd();
            let mut v = at(10.0, (center.x, center.y));
            v.extend(at(11.0, (major.x, major.y)));
            v.push(num(40.0, ratio));
            v.push(num(41.0, t0));
            v.push(num(42.0, t1));
            v.extend(extrusion([n.x, n.y, n.z]));
            ("ELLIPSE".to_string(), v)
        }
        _ => {
            // LEADER: its path; the arrowhead and the note are left to other objects
            c.m.bit();
            c.m.bs(); // annotation type
            c.m.bs(); // path type
            let count = c.m.bl();
            c.m.room(count * 6.0)?;
            let mut v: Vec<Pair> = Vec::new();
            let mut k = 0.0;
            while k < count {
                let p = c.m.bd3();
                v.extend(at(10.0, (p.x, p.y)));
                k += 1.0;
            }
            ("LEADER".to_string(), v)
        }
    };
    Ok(Body { typ: typ_name, pairs, r#ref: None, data: None, style: None })
}
