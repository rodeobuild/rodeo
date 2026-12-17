//! read.ts's readObjects and readObject: each object of the objects section, read into the Db (records.rs). The table
//! records are in tables.rs and the entity decoders in entities.rs; the objects that are not ported (see the
//! to_typescript returns below) hand the whole call to the TypeScript, which reads the file.
//!
//! Errors: a message from `to_typescript` ends the call (the TypeScript reads the file); any other error counts the
//! object's entity name as unreadable, as readObjects' catch does.

use rodeo_format::js;
use rodeo_format::text::decode_latin1;
use rodeo_format::wasm::{is_to_typescript, to_typescript};

use crate::bits::{Bits, Text};
use crate::bytes::R;
use crate::classes::DwgClass;
use crate::entities::{decode_entity, entity_head, pair, proxy_class_drawn};
use crate::file::File;
use crate::header::string_stream;
use crate::records::{Db, Eed, Filter, FMap, Group, Layout, LineType, Pair, Rec, SMap, TableEed};
use crate::entities_geom::underlay_def_of;
use rodeo_dxf::proxy::{proxy_graphic, proxy_style};
use rodeo_dxf::read::Pair as DxfPair;

/// A group as dxf's Pair (the same code and text, for the proxy graphic's shapes).
fn to_dxf(p: &Pair) -> DxfPair {
    DxfPair { code: p.code, value: p.value.clone() }
}

fn from_dxf(p: &DxfPair) -> Pair {
    Pair { code: p.code, value: p.value.clone() }
}

use crate::tables::{block_header,layer_record, line_type_dashes, material_record, mline_style_record, style_record, sun_of, ucs_record, view_record, vport_record};

pub const BY_LAYER: f64 = -1.0;
pub const BY_BLOCK: f64 = -2.0;
pub const CONTINUOUS: f64 = -3.0;

/// Fixed object types (read.ts's constants).
pub const DICTIONARY: f64 = 42.0;
pub const LAYOUT: f64 = 82.0;
pub const XRECORD: f64 = 79.0;
pub const BLOCK_HEADER: f64 = 49.0;
pub const LAYER: f64 = 51.0;
pub const LTYPE: f64 = 57.0;
pub const STYLE: f64 = 53.0;
pub const VIEW: f64 = 61.0;
pub const UCS: f64 = 63.0;
pub const VPORT: f64 = 65.0;
pub const APPID: f64 = 67.0;
pub const DIMSTYLE: f64 = 69.0;
pub const GROUP: f64 = 72.0;
pub const MLINESTYLE: f64 = 73.0;

/// The ACIS types (dxf's ACIS_TYPES).
pub const ACIS_TYPES: [&str; 10] = [
    "3DSOLID", "REGION", "BODY", "SURFACE", "PLANESURFACE", "EXTRUDEDSURFACE", "LOFTEDSURFACE", "REVOLVEDSURFACE", "SWEPTSURFACE", "NURBSURFACE",
];

/// The reader state of one object: its data stream (`m`), its handle stream (`h`), its string stream (`t`, from R2007),
/// its handle and the bit where its data ends (read.ts's Ctx).
pub struct Ctx<'a> {
    pub m: Bits<'a>,
    pub h: Bits<'a>,
    pub t: Option<Bits<'a>>,
    pub handle: f64,
    pub end: f64,
}

/// A TV string: in the data stream before R2007, in the string stream after.
pub fn text(c: &mut Ctx) -> R<String> {
    if c.m.v >= 1021 {
        match c.t.as_mut() {
            Some(t) => t.tu(),
            None => Ok(String::new()),
        }
    } else {
        c.m.tv()
    }
}

/// The entity name of a fixed type number (read.ts's ENTITY_NAMES).
pub fn entity_name(t: f64) -> Option<&'static str> {
    if t.fract() != 0.0 || !(0.0..=5000.0).contains(&t) {
        return None;
    }
    Some(match t as u32 {
        1 => "TEXT",
        2 => "ATTRIB",
        3 => "ATTDEF",
        4 => "BLOCK",
        5 => "ENDBLK",
        6 => "SEQEND",
        7 => "INSERT",
        8 => "MINSERT",
        10 | 11 | 12 | 13 | 14 => "VERTEX",
        15 | 16 | 29 | 30 => "POLYLINE",
        17 => "ARC",
        18 => "CIRCLE",
        19 => "LINE",
        20..=26 => "DIMENSION",
        27 => "POINT",
        28 => "3DFACE",
        31 => "SOLID",
        32 => "TRACE",
        33 => "SHAPE",
        34 => "VIEWPORT",
        35 => "ELLIPSE",
        36 => "SPLINE",
        37 => "REGION",
        38 => "3DSOLID",
        39 => "BODY",
        40 => "RAY",
        41 => "XLINE",
        43 => "OLEFRAME",
        44 => "MTEXT",
        45 => "LEADER",
        46 => "TOLERANCE",
        47 => "MLINE",
        74 => "OLE2FRAME",
        77 => "LWPOLYLINE",
        78 => "HATCH",
        498 => "ACAD_PROXY_ENTITY",
        _ => return None,
    })
}

/// read.ts's real(v): a whole number keeps its ".0", other values as JavaScript writes them.
pub fn real(v: f64) -> String {
    if v.is_finite() && v.fract() == 0.0 {
        js::to_fixed(v, 1)
    } else {
        js::num_to_string(v)
    }
}

/// An 8-byte handle as DXF writes it: upper-case hex without leading zeros.
pub fn handle_hex(r: &mut Bits) -> String {
    let mut s = String::with_capacity(16);
    for _ in 0..8 {
        s.push_str(&format!("{:02X}", r.byte()));
    }
    let t = s.trim_start_matches('0');
    if t.is_empty() {
        "0".to_string()
    } else {
        t.to_string()
    }
}

/// `n.toString(16).toUpperCase()` for a handle (an integer, maybe negative).
pub fn hex_upper(n: f64) -> String {
    if n.is_finite() && n.fract() == 0.0 {
        let a = n.abs();
        let body = if a < 9007199254740992.0 { format!("{:X}", a as u64) } else { exact_hex(a) };
        if n < 0.0 {
            format!("-{body}")
        } else {
            body
        }
    } else {
        js::num_to_string(n)
    }
}

/// The hex digits of a whole double of 2^53 or more, exactly as its binary value (V8's toString(16) gives them so): its
/// 53-bit mantissa, shifted by its exponent, is that many zeros after its own digits.
fn exact_hex(a: f64) -> String {
    let bits = a.to_bits();
    let exponent = ((bits >> 52) & 0x7ff) as i64;
    let mantissa = (bits & ((1u64 << 52) - 1)) | (1u64 << 52);
    let shift = exponent - 1075;
    let digits = format!("{:X}", mantissa << (shift % 4));
    let mut out = digits;
    for _ in 0..(shift / 4) {
        out.push('0');
    }
    out
}

/// readObjects: the Db of the objects at each place in the object map, the ACIS data attached by handle.
pub fn read_objects(file: &File, buf: &[u8], map: &[(f64, f64)], classes: &FMap<DwgClass>, acis: &FMap<Vec<u8>>) -> R<Db> {
    let mut db = Db::default();
    for &(_, at) in map {
        let mut named = String::new();
        match read_object(file, buf, at, classes, &mut db, &mut named) {
            Ok(()) => {}
            Err(e) if is_to_typescript(&e) => return Err(e),
            Err(_) => {
                if !named.is_empty() {
                    let n = db.unreadable.get(&named).copied().unwrap_or(0.0);
                    db.unreadable.set(named, n + 1.0);
                }
            }
        }
    }
    // from R2013 a solid's ACIS data is not in the entity: it comes from the prototype section, by handle
    for i in 0..db.recs.len() {
        let handle = db.recs[i].handle;
        if let Some(data) = acis.get(handle) {
            if ACIS_TYPES.contains(&db.recs[i].typ.as_str()) {
                db.recs[i].data = Some(data.clone());
            }
        }
    }
    Ok(db)
}

/// readObject: reads the object at byte `at`. `named` hears an entity's DXF name before its data is decoded.
fn read_object(file: &File, buf: &[u8], at: f64, classes: &FMap<DwgClass>, db: &mut Db, named: &mut String) -> R<()> {
    let v = file.v;
    let mut r = Bits::new(buf, (at * 8.0) as i64, v, file.text);
    let size = r.ms();
    let handle_bits = if v >= 1024 { r.mc() } else { 0.0 };
    let start = r.pos as f64;
    let end = start + size * 8.0;
    if size <= 0.0 || end > buf.len() as f64 * 8.0 {
        return Ok(());
    }
    let typ = if v >= 1024 { r.ot() } else { r.bs() };
    let cls = if typ >= 500.0 { classes.get(typ) } else { None };
    let entity = match cls {
        Some(c) => c.entity,
        None => entity_name(typ).is_some(),
    };
    let filter = cls.is_some_and(|c| c.name == "SPATIAL_FILTER");
    let sort = cls.is_some_and(|c| c.name == "SORTENTSTABLE");
    let cls_name: &str = cls.map_or("", |c| c.name.as_str());
    // a LAYOUT is the fixed type 82, or a class object named LAYOUT, as AutoCAD 2000 writes it
    let layout = typ == LAYOUT || cls_name == "LAYOUT";
    let listed = [LAYER, BLOCK_HEADER, LTYPE, STYLE, VIEW, UCS, VPORT, DICTIONARY, XRECORD, APPID, DIMSTYLE, GROUP, MLINESTYLE].contains(&typ);
    let class_listed = matches!(cls_name, "IMAGEDEF" | "PDFDEFINITION" | "DWFDEFINITION" | "DGNDEFINITION" | "SUN" | "MATERIAL");
    if !entity && !listed && !layout && !class_listed && !filter && !sort {
        return Ok(());
    }
    let name: String = match cls {
        Some(c) => c.name.clone(),
        None => entity_name(typ).unwrap_or("").to_string(),
    };
    if entity {
        named.clear();
        named.push_str(&name);
    }

    // where the handle stream starts: given before the handle from R2000, after the EED in R13 and R14
    let mut hpos = end - handle_bits;
    if v >= 1015 && v < 1024 {
        hpos = start + r.rl();
    }
    let handle = r.handle(0.0)?;
    let eed = eed_of(&mut r)?;
    let mut graphic: Option<Vec<u8>> = None;
    if entity && r.bit() == 1 {
        // a proxy graphic image, read for the shapes it holds (a proxy's shapes are not ported: see below)
        let bytes = if v >= 1024 { r.bll() } else { r.rl() };
        r.room(bytes * 8.0)?;
        let n = bytes as usize;
        let mut g = Vec::with_capacity(n);
        for _ in 0..n {
            g.push(r.byte() as u8);
        }
        graphic = Some(g);
    }
    if v <= 1014 {
        hpos = start + r.rl();
    }
    if hpos < start || hpos > end {
        return Err("an object's handles are out of place".to_string());
    }
    let t = if v >= 1021 { string_stream(buf, hpos - 1.0, v, file.text) } else { None };
    let c_end = match &t {
        Some(s) => s.pos as f64,
        None => hpos,
    };
    let h = Bits::new(buf, hpos as i64, v, file.text);
    let mut c = Ctx { m: r, h, t, handle, end: c_end };

    if !entity && (typ == DICTIONARY || typ == XRECORD || filter) {
        let xdic = object_head(&mut c, v)?;
        if typ == DICTIONARY {
            let d = dictionary_of(&mut c, v)?;
            db.dicts.set(handle, d);
        } else if typ == XRECORD {
            if invert_mark(&mut c)? {
                db.inverted.set(handle, ());
            }
        } else {
            let pairs = spatial_filter(&mut c)?;
            db.filters.set(handle, Filter { pairs, xdic });
        }
        return Ok(());
    }
    if !entity {
        object_head(&mut c, v)?;
        if cls_name == "MATERIAL" {
            let m = material_record(&mut c)?;
            db.materials.set(handle, m);
            return Ok(());
        }
        if sort {
            // the block it sorts comes next in the handle stream, then the (entity, sort) pairs
            let block = c.h.handle(handle)?;
            let table = sort_table_of(&mut c)?;
            db.sorts.set(block, table);
            return Ok(());
        }
        if layout {
            let l = layout_of(&mut c, v)?;
            db.layouts.set(handle, l);
            return Ok(());
        }
        if typ == GROUP {
            let g = group_of(&mut c)?;
            db.groups.set(handle, g);
            return Ok(());
        }
        if typ == MLINESTYLE {
            let p = mline_style_record(&mut c, v)?;
            db.mline_styles.set(handle, p);
            return Ok(());
        }
        if cls_name == "IMAGEDEF" {
            let path = image_def_of(&mut c)?;
            db.image_defs.set(handle, path);
            return Ok(());
        }
        if matches!(cls_name, "PDFDEFINITION" | "DWFDEFINITION" | "DGNDEFINITION") {
            let def = underlay_def_of(&mut c)?;
            db.underlay_defs.set(handle, def);
            return Ok(());
        }
        if cls_name == "SUN" {
            let s = sun_of(&mut c)?;
            db.suns.push(s);
            return Ok(());
        }
        if typ == DIMSTYLE {
            // a dimension style: its name is the first field, and its extended data is kept as a table record's
            let title = text(&mut c)?;
            if !eed.is_empty() {
                db.table_eed.set(handle, TableEed { table: "DIMSTYLE".to_string(), name: title, eed });
            }
            return Ok(());
        }
        let title = text(&mut c)?;
        if v >= 1021 {
            c.m.bs();
        } else {
            c.m.bit();
            c.m.bs();
            c.m.bit();
        }
        // a table record's extended data is kept by its handle, with its table and name
        if !eed.is_empty() {
            let table = match typ {
                LAYER => "LAYER",
                LTYPE => "LTYPE",
                STYLE => "STYLE",
                VIEW => "VIEW",
                UCS => "UCS",
                VPORT => "VPORT",
                APPID => "APPID",
                _ => "BLOCK_RECORD",
            };
            db.table_eed.set(handle, TableEed { table: table.to_string(), name: title.clone(), eed: eed.clone() });
        }
        if typ == LAYER {
            let l = layer_record(&mut c, &title)?;
            db.layers.set(handle, l);
        } else if typ == LTYPE {
            let dashes = line_type_dashes(&mut c)?;
            db.line_types.set(handle, LineType { name: title, dashes });
        } else if typ == STYLE {
            let s = style_record(&mut c, &title)?;
            db.styles.set(handle, s);
        } else if typ == VIEW {
            let vw = view_record(&mut c, &title)?;
            db.views.set(handle, vw);
        } else if typ == UCS {
            let u = ucs_record(&mut c, &title)?;
            db.ucs.set(handle, u);
        } else if typ == VPORT {
            let p = vport_record(&mut c, &title)?;
            db.vports.set(handle, p);
        } else if typ == APPID {
            db.appids.set(handle, title);
        } else {
            let b = block_header(&mut c, &title)?;
            db.blocks.set(handle, b);
        }
        return Ok(());
    }

    let head = entity_head(&mut c, v)?;
    if v < 1018 {
        db.links.set(handle, head.next);
    }
    // invisible entities are not drawn
    if (js::to_int32(head.invisible) & 1) != 0 {
        return Ok(());
    }
    let body = decode_entity(&mut c, typ, cls_name, &name)?;
    // an entity this reader does not draw comes back with no codes; a proxy with a graphic draws it instead
    // (a solid or surface with ACIS data is drawn from that data, so its graphic is used only without data)
    let proxy = match (&graphic, &body) {
        (Some(g), Some(b)) if b.pairs.is_empty() && b.data.is_none() && proxy_class_drawn(&name) => Some(proxy_graphic(g)),
        _ => None,
    };
    if let Some(p) = proxy {
        if p.refused {
            let key = if name.is_empty() { format!("type {}", js::num_to_string(typ)) } else { name.clone() };
            let n = db.unreadable.get(&key).copied().unwrap_or(0.0);
            db.unreadable.set(key, n + 1.0);
            return Ok(());
        }
        if !p.shapes.is_empty() {
            for shape in &p.shapes {
                let own: Vec<DxfPair> = head.style.iter().map(to_dxf).collect();
                let set: Vec<DxfPair> = shape.style.clone();
                let mut pairs: Vec<Pair> = shape.pairs.iter().map(from_dxf).collect();
                pairs.extend(proxy_style(&own, &set).iter().map(from_dxf));
                db.recs.push(Rec {
                    handle,
                    typ: shape.kind.to_string(),
                    pairs,
                    mode: head.mode,
                    owner: head.owner,
                    layer: head.layer,
                    r#ref: 0.0,
                    line_type: head.line_type,
                    data: None,
                    xdic: head.xdic,
                    style: 0.0,
                    eed: eed.clone(),
                });
            }
            return Ok(());
        }
    }
    if let Some(b) = body {
        let mut pairs = b.pairs;
        pairs.extend(head.style);
        db.recs.push(Rec {
            handle,
            typ: b.typ,
            pairs,
            mode: head.mode,
            owner: head.owner,
            layer: head.layer,
            r#ref: b.r#ref.unwrap_or(0.0),
            line_type: head.line_type,
            data: b.data,
            xdic: head.xdic,
            style: b.style.unwrap_or(0.0),
            eed,
        });
    }
    Ok(())
}

/// The extended data after an entity's handle: each record is its size, its application's handle and its values.
fn eed_of(r: &mut Bits) -> R<Vec<Eed>> {
    let mut out = Vec::new();
    let mut size = r.bs();
    while size != 0.0 {
        let app = r.handle(0.0)?;
        r.room(size * 8.0)?;
        let end = r.pos as f64 + size * 8.0;
        let mut pairs: Vec<Pair> = Vec::new();
        while (r.pos as f64) < end {
            pairs.extend(eed_value(r, end)?);
        }
        r.pos = end as i64;
        out.push(Eed { app, pairs });
        size = r.bs();
    }
    Ok(out)
}

/// One XDATA value: a kind byte, then the value for that kind, as the DXF group codes give it.
fn eed_value(r: &mut Bits, end: f64) -> R<Vec<Pair>> {
    let kind = r.byte();
    match kind {
        0 => {
            // from R2007 a string is its length in characters (RS) and then that many UTF-16 characters (RS each)
            if r.v >= 1021 {
                let n = r.rs();
                let mut units: Vec<u16> = Vec::new();
                let mut k = 0.0;
                while k < n && (r.pos as f64) < end {
                    units.push(((r.rs() as i64) & 0xffff) as u16);
                    k += 1.0;
                }
                let s = String::from_utf16(&units).map_err(|_| to_typescript("an XDATA string with a lone surrogate"))?;
                return Ok(vec![pair(1000.0, s)]);
            }
            // before, its length (RC), its code page (RS, high byte first), then the bytes
            let n = r.byte();
            r.byte();
            r.byte();
            let mut bytes = Vec::with_capacity(n as usize);
            for _ in 0..n {
                bytes.push(r.byte() as u8);
            }
            match r.text {
                Text::Win1252 => Ok(vec![pair(1000.0, decode_latin1(&bytes))]),
                Text::Codec(c) => match rodeo_dxf::codepage::decode(c, &bytes) {
                    Some(s) => Ok(vec![pair(1000.0, s)]),
                    None => Err(to_typescript("an XDATA text in a code page the module's tables do not read here")),
                },
                Text::Engine => Err(to_typescript("an XDATA text in a code page only the engine decodes")),
            }
        }
        2 => {
            let s = if r.byte() == 0 { "{" } else { "}" };
            Ok(vec![pair(1002.0, s.to_string())])
        }
        3 => Ok(vec![pair(1003.0, handle_hex(r))]),
        4 => {
            let n = r.byte();
            let mut s = String::new();
            for _ in 0..n {
                s.push_str(&format!("{:02X}", r.byte()));
            }
            Ok(vec![pair(1004.0, s)])
        }
        5 => Ok(vec![pair(1005.0, handle_hex(r))]),
        10..=13 => {
            let base = 1010.0 + (kind as f64 - 10.0);
            let a = real(r.rd());
            let b = real(r.rd());
            let c = real(r.rd());
            Ok(vec![pair(base, a), pair(base + 10.0, b), pair(base + 20.0, c)])
        }
        40..=42 => Ok(vec![pair(1000.0 + kind as f64, real(r.rd()))]),
        70 => Ok(vec![pair(1070.0, js::num_to_string(r.rs()))]),
        71 => Ok(vec![pair(1071.0, js::num_to_string(r.rl()))]),
        _ => {
            r.pos = end as i64;
            Ok(Vec::new())
        }
    }
}

/// The data every non-graphic object starts with: its owner, reactors and extension dictionary (its handle, 0 for none).
pub fn object_head(c: &mut Ctx, v: u32) -> R<f64> {
    c.h.handle(c.handle)?;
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
        c.m.bit();
    }
    Ok(xdic)
}

/// A GROUP object's data after its common head.
pub fn group_of(c: &mut Ctx) -> R<Group> {
    let description = text(c)?;
    let unnamed = c.m.bs() != 0.0;
    let selectable = c.m.bs() != 0.0;
    let count = c.m.bl();
    if count < 0.0 || count > c.h.buf.len() as f64 * 8.0 {
        return Err("a group's member count is past its data".to_string());
    }
    c.h.room(count * 8.0)?; // each member is a handle, eight bits at least
    let mut members = Vec::new();
    let mut k = 0.0;
    while k < count {
        members.push(c.h.handle(c.handle)?);
        k += 1.0;
    }
    Ok(Group { description, unnamed, selectable, members })
}

/// An IMAGEDEF's picture file name, trimmed.
pub fn image_def_of(c: &mut Ctx) -> R<String> {
    c.m.bl();
    c.m.rd2();
    let t = text(c)?;
    Ok(js::trim(&t).to_string())
}

/// A DICTIONARY's entries, name to handle.
pub fn dictionary_of(c: &mut Ctx, v: u32) -> R<SMap<f64>> {
    let count = c.m.bl();
    c.m.room(count)?;
    if v == 1014 {
        c.m.byte();
    }
    if v >= 1015 {
        c.m.bs();
        c.m.byte();
    }
    let mut names = Vec::new();
    let mut k = 0.0;
    while k < count {
        names.push(text(c)?);
        k += 1.0;
    }
    let mut out = SMap::new();
    for name in names {
        let h = c.h.handle(c.handle)?;
        out.set(name, h);
    }
    Ok(out)
}

/// A LAYOUT object (after its common data, which object_head has read).
pub fn layout_of(c: &mut Ctx, v: u32) -> R<Layout> {
    text(c)?; // the printer or config file (1)
    text(c)?; // the paper size (2)
    c.m.bs(); // plot flags (70)
    c.m.bd();
    c.m.bd();
    c.m.bd();
    c.m.bd(); // margins (40 to 43)
    let width = c.m.bd(); // paper width (44), in millimetres
    let height = c.m.bd(); // paper height (45), in millimetres
    text(c)?; // the canonical media name
    c.m.bd();
    c.m.bd(); // plot origin (46, 47)
    let paper_units = c.m.bs(); // 0 inches, 1 millimetres (72)
    let rotation = c.m.bs(); // 73
    c.m.bs(); // plot type (74)
    c.m.bd();
    c.m.bd();
    c.m.bd();
    c.m.bd(); // plot window (48, 49, 140, 141)
    if v <= 1015 {
        text(c)?; // the plot view's name, before R2000i
    }
    c.m.bd();
    c.m.bd(); // paper units and drawing units (142, 143)
    text(c)?; // style sheet (7)
    c.m.bs(); // standard scale type (75)
    c.m.bd(); // standard scale factor (147)
    c.m.bd();
    c.m.bd(); // paper image origin (148, 149)
    if v >= 1018 {
        c.m.bs();
        c.m.bs();
        c.m.bs(); // shade plot type, resolution and custom dpi (76 to 78)
    }
    let name = text(c)?; // the layout's name (1)
    let tab = c.m.bs(); // tab order (71)
    c.m.bs(); // layout flags (70)
    c.m.bd3(); // insertion base
    let limits = (c.m.rd2(), c.m.rd2()); // limits minimum and maximum (10, 11)
    c.m.bd3();
    c.m.bd3();
    c.m.bd3();
    c.m.bd(); // UCS origin, X and Y direction, and elevation (13, 16, 17, 146)
    c.m.bs(); // UCS ortho view (76)
    c.m.bd3();
    c.m.bd3(); // extents minimum and maximum (14, 15)
    let count = if v >= 1018 { c.m.bl() } else { 0.0 };
    // the handle stream: the plot view (from R2004), the shade plot (from R2007), the paper-space block, the active
    // viewport, the base and named UCS, then the viewports
    if v >= 1018 {
        c.h.handle(c.handle)?;
    }
    if v >= 1021 {
        c.h.handle(c.handle)?;
    }
    let block = c.h.handle(c.handle)?;
    c.h.handle(c.handle)?;
    c.h.handle(c.handle)?;
    c.h.handle(c.handle)?;
    let mut viewports = Vec::new();
    let mut k = 0.0;
    while k < count && k < 10000.0 {
        viewports.push(c.h.handle(c.handle)?);
        k += 1.0;
    }
    Ok(Layout { name: js::trim(&name).to_string(), tab, width, height, paper_units, rotation, block, viewports, limits })
}

/// True when an XRECORD's data names ACAD_INVERTEDCLIP_ROUNDTRIP.
pub fn invert_mark(c: &mut Ctx) -> R<bool> {
    let size = c.m.bl();
    c.m.room(size * 8.0)?;
    let n = size as usize;
    let mut bytes = Vec::with_capacity(n);
    for _ in 0..n {
        bytes.push(c.m.byte() as u8);
    }
    let mark = "ACAD_INVERTEDCLIP_ROUNDTRIP";
    let latin: Vec<u8> = bytes.iter().copied().take_while(|&b| b != 0).collect();
    if contains_bytes(&latin, mark.as_bytes()) {
        return Ok(true);
    }
    let needle: Vec<u16> = mark.encode_utf16().collect();
    let even = n & !1;
    if contains_units(&utf16_units(&bytes[..even]), &needle) {
        return Ok(true);
    }
    if n >= 1 {
        let end = 1 + ((n - 1) & !1);
        if contains_units(&utf16_units(&bytes[1..end]), &needle) {
            return Ok(true);
        }
    }
    Ok(false)
}

fn contains_bytes(hay: &[u8], needle: &[u8]) -> bool {
    needle.is_empty() || hay.windows(needle.len()).any(|w| w == needle)
}

fn contains_units(hay: &[u16], needle: &[u16]) -> bool {
    needle.is_empty() || hay.windows(needle.len()).any(|w| w == needle)
}

/// read.ts's utf16(b): little-endian code units, an odd last byte left out (lone surrogates kept as units).
fn utf16_units(b: &[u8]) -> Vec<u16> {
    b.chunks_exact(2).map(|c| c[0] as u16 | ((c[1] as u16) << 8)).collect()
}

/// A SPATIAL_FILTER as the DXF groups the xclip reader takes: its boundary points (10, 20), whether it clips (71), and its
/// two matrices (40s).
pub fn spatial_filter(c: &mut Ctx) -> R<Vec<Pair>> {
    let count = c.m.bs();
    c.m.room(count * 128.0)?;
    let mut pairs = vec![pair(70.0, js::num_to_string(count))];
    let mut k = 0.0;
    while k < count {
        let (x, y) = c.m.rd2();
        pairs.push(pair(10.0, js::num_to_string(x)));
        pairs.push(pair(20.0, js::num_to_string(y)));
        k += 1.0;
    }
    c.m.bd3(); // normal
    c.m.bd3(); // origin
    pairs.push(pair(71.0, js::num_to_string(c.m.bs())));
    if c.m.bs() != 0.0 {
        c.m.bd(); // front clip plane
    }
    if c.m.bs() != 0.0 {
        c.m.bd(); // back clip plane
    }
    for _ in 0..24 {
        let x = c.m.bd();
        pairs.push(pair(40.0, js::num_to_string(x)));
    }
    Ok(pairs)
}

/// A SORTENTSTABLE's sort handle for each entity handle (entity 0 is a deleted entity, left out).
pub fn sort_table_of(c: &mut Ctx) -> R<FMap<f64>> {
    let count = c.m.bl();
    if count > (1u32 << 20) as f64 {
        return Err("a sort table is out of range".to_string());
    }
    // each entry is a handle in each stream, eight bits at least, so a damaged count stops where the data does
    c.m.room(count * 8.0)?;
    c.h.room(count * 8.0)?;
    let mut sorts = Vec::new();
    let mut k = 0.0;
    while k < count {
        sorts.push(c.m.handle(0.0)?);
        k += 1.0;
    }
    let mut out = FMap::new();
    for sort in sorts {
        let entity = c.h.handle(c.handle)?;
        if entity != 0.0 {
            out.set(entity, sort);
        }
    }
    Ok(out)
}
