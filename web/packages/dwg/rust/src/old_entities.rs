//! dwgOld.ts's object walk for the releases before R13: forEachObject (the records of a run, by their size), commonOf (an
//! object's common data), decode (each drawn type's entries, with the pairs of its layer, colour and line type), entityRun
//! (a polyline's vertices, an insert's attributes and its SEQEND), and readEntities and readBlocks. A record that fails
//! is counted as unreadable by its type, as the TypeScript's try/catch counts it; an unlisted type is counted as skipped.

use rodeo_dxf::read::PairValue;
use rodeo_dxf::ordered::Ordered;
use rodeo_dxf::read::{Entry, Extra, Pair};

use crate::old::{bump, byte_at, old_block_key, type_name, Rd, R};

pub const T_LINE: u8 = 1;
pub const T_POINT: u8 = 2;
pub const T_CIRCLE: u8 = 3;
pub const T_SHAPE: u8 = 4;
pub const T_TEXT: u8 = 7;
pub const T_ARC: u8 = 8;
pub const T_TRACE: u8 = 9;
pub const T_SOLID: u8 = 11;
pub const T_BLOCK: u8 = 12;
pub const T_ENDBLK: u8 = 13;
pub const T_INSERT: u8 = 14;
pub const T_ATTDEF: u8 = 15;
pub const T_ATTRIB: u8 = 16;
pub const T_SEQEND: u8 = 17;
pub const T_JUMP: u8 = 18;
pub const T_POLYLINE: u8 = 19;
pub const T_VERTEX: u8 = 20;
pub const T_3DLINE: u8 = 21;
pub const T_3DFACE: u8 = 22;
pub const T_DIMENSION: u8 = 23;

/// dwgOld.ts's deg: 180 / Math.PI.
fn deg() -> f64 {
    180.0 / std::f64::consts::PI
}

/// The parts of the walk's reader: the file, the layout generation, the names the records refer to, and the counts.
pub struct Ctx<'a> {
    pub bytes: &'a [u8],
    pub gen: u8,
    pub layer_names: Vec<String>,
    /// the STYLE table's names in table order: a TEXT's style is its index here
    pub style_names: Vec<String>,
    pub ltype_names: Vec<String>,
    pub skipped: Ordered<f64>,
    pub unreadable: Ordered<f64>,
}

/// Where an entity goes: the model space, the paper space, or the block whose index is given.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Dest {
    Model,
    Paper,
    Block(usize),
}

/// The lists the walks fill: model space, paper space, each block's entities and each block's base point.
pub struct Lists {
    pub model: Vec<Entry>,
    pub paper: Vec<Entry>,
    pub blocks: Vec<Vec<Entry>>,
    pub bases: Vec<(f64, f64)>,
}

impl Lists {
    pub fn new(blocks: usize) -> Lists {
        Lists { model: Vec::new(), paper: Vec::new(), blocks: vec![Vec::new(); blocks], bases: vec![(0.0, 0.0); blocks] }
    }

    pub fn push(&mut self, dest: Dest, e: Entry) {
        match dest {
            Dest::Model => self.model.push(e),
            Dest::Paper => self.paper.push(e),
            Dest::Block(i) => self.blocks[i].push(e),
        }
    }
}

/// A record's start and type, by forEachObject: the records of [start, end) in the file, each a whole record, stopping at
/// padding (a zero type and size), at a record too short to be one or past the end, and at the end of the run. Records of
/// a type above 127 are deleted objects, skipped without a visit.
pub struct Objects<'a> {
    b: &'a [u8],
    at: u64,
    limit: u64,
}

pub fn objects(b: &[u8], start: u64, end: u64) -> Objects<'_> {
    Objects { b, at: start, limit: end.min(b.len() as u64) }
}

impl Iterator for Objects<'_> {
    type Item = (u64, u8);

    fn next(&mut self) -> Option<(u64, u8)> {
        let len = self.b.len() as u64;
        while self.at < self.limit {
            let at = self.at;
            if at + 4 > len {
                return None;
            }
            let ty = self.b[at as usize];
            let size = (byte_at(self.b, at + 2) | (byte_at(self.b, at + 3) << 8)) as u64;
            if ty == 0 && size == 0 {
                return None;
            }
            if size < 4 || at + size > len {
                return None;
            }
            self.at = at + size;
            if ty <= 127 {
                return Some((at, ty));
            }
        }
        None
    }
}

/// An object's common data (dwgOld.ts's Common).
pub struct Common {
    pub flag: u32,
    pub layer: usize,
    pub opts: u32,
    pub elev: f64,
    pub color: Option<f64>,
    pub ltype: Option<u64>,
}

/// Types whose elevation is not stored in their common data from R10 on (LINE, POINT, 3DLINE and 3DFACE).
fn no_elevation(ty: u8) -> bool {
    matches!(ty, 1 | 2 | 21 | 22)
}

/// commonOf: the common data of the object at `at` (of type `ty`), and a reader positioned after it.
pub fn common_of<'a>(ctx: &Ctx<'a>, at: u64, ty: u8) -> R<(Rd<'a>, Common)> {
    let mut r = Rd::new(ctx.bytes, at + 1);
    let flag = r.u8()? as u32;
    r.u16()?; // the size, already used to step
    let layer = r.u16()? as usize;
    let opts = r.u16()? as u32;
    let extra = if flag & 0x40 != 0 { r.u8()? as u32 } else { 0 };
    // extended entity data before R13: one block, a 16-bit size and that many bytes, which are not kept
    if extra & 2 != 0 {
        let n = r.u16()? as u64;
        r.skip(n)?;
    }
    let color = if flag & 1 != 0 { Some(r.s8()? as f64) } else { None };
    let ltype = if flag & 2 != 0 {
        Some(if ctx.gen == 11 { r.u16()? as u64 } else { r.u8()? as u64 })
    } else {
        None
    };
    let mut elev = 0.0;
    let has_elev = if ctx.gen == 9 { flag & 4 != 0 } else { flag & 4 != 0 && !no_elevation(ty) };
    if has_elev {
        elev = r.f64()?;
    }
    if flag & 8 != 0 {
        r.f64()?; // thickness, not kept
    }
    if flag & 0x20 != 0 {
        let h = r.u8()?; // a handle: its length is in the low nibble of this byte
        r.skip((h & 0x0f) as u64)?;
    }
    if extra & 4 != 0 {
        r.skip(2)?; // the viewport handle
    }
    Ok((r, Common { flag, layer, opts, elev, color, ltype: ltype }))
}

/// An entity's entries from one object (a polyline's vertices come separately, and `mesh` tells whether the polyline is a mesh).
pub struct Decoded {
    pub entries: Vec<Entry>,
    pub mesh: Option<bool>,
}

fn entry(kind: &str, pairs: Vec<Pair>) -> Entry {
    Entry { kind: kind.to_string(), pairs, extra: Extra::default() }
}

fn pr(code: f64, value: &str) -> Pair {
    Pair { code, value: PairValue::Text(rodeo_dxf::read::Text::from(value.to_string())) }
}

/// `{ code, value: String(v) }`
fn nm(code: f64, v: f64) -> Pair {
    Pair { code, value: PairValue::Num(v) }
}

/// `xyz(p, z, code)`: the point's x at `code`, y at code + 10 and z at code + 20.
fn xyz(p: (f64, f64), z: f64, code: f64) -> Vec<Pair> {
    vec![nm(code, p.0), nm(code + 10.0, p.1), nm(code + 20.0, z)]
}

/// `pairsOf(...rest)`: the layer (8), the colour (62, when it is set and not BYLAYER), the line type (6), then the rest.
fn pairs_of(ctx: &Ctx, c: &Common, layer: &str, rest: Vec<Pair>) -> Vec<Pair> {
    let mut out = vec![pr(8.0, layer)];
    if let Some(color) = c.color {
        if color != 0.0 {
            out.push(nm(62.0, color));
        }
    }
    if let Some(lt) = c.ltype {
        let name = ctx.ltype_names.get(lt as usize).map(|s| s.as_str()).unwrap_or("");
        out.push(pr(6.0, name));
    }
    out.extend(rest);
    out
}

/// A point of a DIMENSION: two doubles, and z when `z3`.
fn dim_point(d: &mut Rd, z3: bool) -> R<((f64, f64), f64)> {
    let p = d.pt2()?;
    let z = if z3 { d.f64()? } else { 0.0 };
    Ok((p, z))
}

/// One of the DIMENSION's points after the first two, as group `code`.
fn dim_at(d: &mut Rd, rest: &mut Vec<Pair>, code: f64, z3: bool) -> R<()> {
    let (p, z) = dim_point(d, z3)?;
    rest.extend(xyz(p, z, code));
    Ok(())
}

/// The optional fields an ATTRIB or ATTDEF carries after its flags, each when its bit of the options is set.
fn attribute_tail(ctx: &Ctx, r: &mut Rd, c: &Common, pairs: &mut Vec<Pair>) -> R<()> {
    let opts = c.opts;
    if opts & 2 != 0 {
        pairs.push(nm(50.0, r.f64()? * deg()));
    }
    if opts & 4 != 0 {
        pairs.push(nm(41.0, r.f64()?));
    }
    if opts & 8 != 0 {
        pairs.push(nm(51.0, r.f64()? * deg()));
    }
    if opts & 16 != 0 {
        let index = r.u8()? as usize;
        if let Some(name) = ctx.style_names.get(index) {
            pairs.push(pr(7.0, name));
        }
    }
    if opts & 32 != 0 {
        r.u8()?; // the generation flags
    }
    if opts & 64 != 0 {
        pairs.push(nm(72.0, r.u8()? as f64));
    }
    let align = if opts & 128 != 0 { Some(r.pt2()?) } else { None };
    if opts & 256 != 0 {
        r.skip(24)?; // the extrusion, not kept
    }
    if opts & 512 != 0 {
        pairs.push(nm(74.0, r.u8()? as f64));
    }
    if let Some(a) = align {
        pairs.push(nm(11.0, a.0));
        pairs.push(nm(21.0, a.1));
        pairs.push(nm(31.0, c.elev));
    }
    Ok(())
}

/// decode: the entries of an object of a drawn type, or None when it is not drawn. Err where the record runs past the end.
pub fn decode(ctx: &Ctx, at: u64, ty: u8) -> R<Option<Decoded>> {
    let (mut r, c) = common_of(ctx, at, ty)?;
    let layer: &str = ctx.layer_names.get(c.layer).map(|s| s.as_str()).unwrap_or("0");
    let deg = deg();
    let opts = c.opts;
    let flag = c.flag;
    let elev = c.elev;
    let one = |kind: &str, rest: Vec<Pair>| -> Option<Decoded> { Some(Decoded { entries: vec![entry(kind, pairs_of(ctx, &c, layer, rest))], mesh: None }) };

    match ty {
        T_LINE => {
            // R9 is 2D, R10 and later are 2D with flag 4 and 3D without it
            if ctx.gen == 9 || flag & 4 != 0 {
                let a = r.pt2()?;
                let b = r.pt2()?;
                let mut rest = xyz(a, 0.0, 10.0);
                rest.extend(xyz(b, 0.0, 11.0));
                Ok(one("LINE", rest))
            } else {
                let a = r.pt2()?;
                let az = r.f64()?;
                let b = r.pt2()?;
                let bz = r.f64()?;
                let mut rest = xyz(a, az, 10.0);
                rest.extend(xyz(b, bz, 11.0));
                Ok(one("LINE", rest))
            }
        }
        T_POINT => {
            let p = r.pt2()?;
            let z = if ctx.gen >= 10 && (flag & 4) == 0 { r.f64()? } else { 0.0 };
            Ok(one("POINT", xyz(p, z, 10.0)))
        }
        T_CIRCLE => {
            let p = r.pt2()?;
            let mut rest = xyz(p, elev, 10.0);
            rest.push(nm(40.0, r.f64()?));
            Ok(one("CIRCLE", rest))
        }
        T_ARC => {
            let p = r.pt2()?;
            let radius = r.f64()?;
            let start = r.f64()?;
            let end = r.f64()?;
            let mut rest = xyz(p, elev, 10.0);
            rest.push(nm(40.0, radius));
            rest.push(nm(50.0, start * deg));
            rest.push(nm(51.0, end * deg));
            Ok(one("ARC", rest))
        }
        T_TRACE | T_SOLID => {
            let mut corners = Vec::with_capacity(4);
            for _ in 0..4 {
                corners.push(r.pt2()?);
            }
            let mut pairs: Vec<Pair> = Vec::new();
            for (k, p) in corners.iter().enumerate() {
                let k = k as f64;
                pairs.push(nm(10.0 + k, p.0));
                pairs.push(nm(20.0 + k, p.1));
                pairs.push(nm(30.0 + k, elev));
            }
            if elev != 0.0 {
                pairs.push(nm(38.0, elev));
            }
            Ok(one(if ty == T_TRACE { "TRACE" } else { "SOLID" }, pairs))
        }
        T_3DFACE => {
            // R9 says per corner whether it has a z (options 1, 2, 4 and 8); R10 and later store 2D corners with flag 4 and 3D corners without it
            let mut corners: Vec<Pair> = Vec::new();
            for k in 0..4u32 {
                let has_z = if ctx.gen == 9 { (opts & (1 << k)) != 0 } else { (flag & 4) == 0 };
                let code = 10.0 + k as f64;
                if has_z {
                    let p = r.pt2()?;
                    let z = r.f64()?;
                    corners.extend(xyz(p, z, code));
                } else {
                    let p = r.pt2()?;
                    corners.extend(xyz(p, 0.0, code));
                }
            }
            Ok(one("3DFACE", corners))
        }
        T_3DLINE => {
            let z = |bit: u32| if ctx.gen == 9 { (opts & bit) != 0 } else { (flag & 4) == 0 };
            let a = r.pt2()?;
            let az = if z(1) { r.f64()? } else { 0.0 };
            let b = r.pt2()?;
            let bz = if z(2) { r.f64()? } else { 0.0 };
            let mut rest = xyz(a, az, 10.0);
            rest.extend(xyz(b, bz, 11.0));
            Ok(one("3DLINE", rest))
        }
        T_TEXT => {
            let ins = r.pt2()?;
            let height = r.f64()?;
            let text = r.tv()?;
            let mut pairs = xyz(ins, elev, 10.0);
            pairs.push(nm(40.0, height));
            pairs.push(pr(1.0, &text));
            // the turn and the slant are in radians, as an arc's angles are
            if opts & 1 != 0 {
                pairs.push(nm(50.0, r.f64()? * deg));
            }
            if opts & 2 != 0 {
                pairs.push(nm(41.0, r.f64()?));
            }
            if opts & 4 != 0 {
                pairs.push(nm(51.0, r.f64()? * deg));
            }
            // the style, by its index in the STYLE table: its name is what the text's font is looked up by
            if opts & 8 != 0 {
                let index = r.u8()? as usize;
                if let Some(name) = ctx.style_names.get(index) {
                    pairs.push(pr(7.0, name));
                }
            }
            if opts & 16 != 0 {
                r.u8()?; // the generation flags
            }
            if opts & 32 != 0 {
                pairs.push(nm(72.0, r.u8()? as f64));
            }
            let align = if opts & 64 != 0 { Some(r.pt2()?) } else { None };
            if opts & 128 != 0 {
                r.skip(24)?; // the extrusion, not kept
            }
            if opts & 256 != 0 {
                pairs.push(nm(73.0, r.u8()? as f64));
            }
            if let Some(a) = align {
                pairs.push(nm(11.0, a.0));
                pairs.push(nm(21.0, a.1));
                pairs.push(nm(31.0, elev));
            }
            Ok(one("TEXT", pairs))
        }
        T_INSERT => {
            let block = r.u16()? as usize;
            let ins = r.pt2()?;
            // the scale in x, the scale in y, the rotation and the scale in z, each present by its option bit (1, 2, 4, 8)
            let sx = if opts & 1 != 0 { r.f64()? } else { 1.0 };
            let sy = if opts & 2 != 0 { r.f64()? } else { 1.0 };
            let rotation = if opts & 4 != 0 { r.f64()? } else { 0.0 };
            let sz = if opts & 8 != 0 { r.f64()? } else { 1.0 };
            let mut pairs = vec![pr(2.0, &old_block_key(block))];
            pairs.extend(xyz(ins, elev, 10.0));
            pairs.push(nm(41.0, sx));
            pairs.push(nm(42.0, sy));
            pairs.push(nm(43.0, sz));
            pairs.push(nm(50.0, rotation * deg));
            if opts & 16 != 0 {
                pairs.push(nm(70.0, r.u16()? as f64));
            }
            if opts & 32 != 0 {
                pairs.push(nm(71.0, r.u16()? as f64));
            }
            if opts & 64 != 0 {
                pairs.push(nm(44.0, r.f64()?));
            }
            if opts & 128 != 0 {
                pairs.push(nm(45.0, r.f64()?));
            }
            if flag & 0x80 != 0 {
                pairs.push(nm(66.0, 1.0)); // the attributes follow, each an ATTRIB record before the SEQEND
            }
            Ok(one("INSERT", pairs))
        }
        T_ATTRIB => {
            // as TEXT with the tag and the flags after the value, and its optional fields one bit higher
            let ins = r.pt2()?;
            let height = r.f64()?;
            let value = r.tv()?;
            let tag = r.tv()?;
            let mut pairs = xyz(ins, elev, 10.0);
            pairs.push(nm(40.0, height));
            pairs.push(pr(1.0, &value));
            pairs.push(pr(2.0, &tag));
            pairs.push(nm(70.0, r.u8()? as f64));
            attribute_tail(ctx, &mut r, &c, &mut pairs)?;
            Ok(one("ATTRIB", pairs))
        }
        T_ATTDEF => {
            // an attribute definition: as ATTRIB with the prompt between the default value and the tag
            let ins = r.pt2()?;
            let height = r.f64()?;
            let value = r.tv()?;
            let prompt = r.tv()?;
            let tag = r.tv()?;
            let mut pairs = xyz(ins, elev, 10.0);
            pairs.push(nm(40.0, height));
            pairs.push(pr(1.0, &value));
            pairs.push(pr(3.0, &prompt));
            pairs.push(pr(2.0, &tag));
            pairs.push(nm(70.0, r.u8()? as f64));
            attribute_tail(ctx, &mut r, &c, &mut pairs)?;
            Ok(one("ATTDEF", pairs))
        }
        T_POLYLINE => {
            let flags = if opts & 1 != 0 { r.u8()? as f64 } else { 0.0 };
            let mesh = (opts & 0x30) != 0; // the M and N vertex counts make a polygon mesh, not drawn
            let mut rest = vec![pr(66.0, "1"), nm(70.0, flags)];
            if elev != 0.0 {
                rest.push(nm(30.0, elev));
            }
            Ok(Some(Decoded { entries: vec![entry("POLYLINE", pairs_of(ctx, &c, layer, rest))], mesh: Some(mesh) }))
        }
        T_VERTEX => {
            let p = r.pt2()?;
            let mut rest = xyz(p, elev, 10.0);
            if opts & 1 != 0 {
                rest.push(nm(40.0, r.f64()?));
            }
            if opts & 2 != 0 {
                rest.push(nm(41.0, r.f64()?));
            }
            if opts & 4 != 0 {
                rest.push(nm(42.0, r.f64()?));
            }
            if opts & 8 != 0 {
                r.u8()?; // the vertex's status flag, not kept
            }
            if opts & 16 != 0 {
                r.skip(8)?; // the tangent direction, not kept
            }
            Ok(one("VERTEX", rest))
        }
        T_JUMP => {
            // a JUMP record has no data of its own: it is the header of the next polyline, whose vertices follow it;
            // the option bit 0x8000 marks that polyline as closed
            let flags = if opts & 0x8000 != 0 { 1.0 } else { 0.0 };
            let rest = vec![pr(66.0, "1"), nm(70.0, flags)];
            Ok(Some(Decoded { entries: vec![entry("POLYLINE", pairs_of(ctx, &c, layer, rest))], mesh: Some(false) }))
        }
        T_DIMENSION => {
            // A pre-R13 dimension, laid out as LibreDWG's dwg.spec gives it: the block index is the u16 at byte 8 of the
            // record; the defining point is two doubles in R9 and three from R10; the text midpoint is two doubles; then
            // the clone point (option 1), the kind byte (option 2) and the user text (option 4), and the points of the kind.
            let three_d = ctx.gen > 9;
            let block = Rd::new(ctx.bytes, at + 8).u16()? as usize;
            let mut d = Rd::new(ctx.bytes, at + 10);
            let (def_p, def_z) = dim_point(&mut d, three_d)?;
            let (mid_p, mid_z) = dim_point(&mut d, false)?;
            let mut rest = vec![pr(2.0, &old_block_key(block))];
            rest.extend(xyz(def_p, def_z, 10.0));
            rest.extend(xyz(mid_p, mid_z, 11.0));
            if opts & 1 != 0 {
                d.skip(16)?;
            }
            let kind_flag = if opts & 2 != 0 { d.u8()? as u32 } else { 0 };
            if opts & 4 != 0 {
                d.tv()?; // the user text, not kept
            }
            let kind = kind_flag & 0x0f;
            match kind {
                0 | 1 => {
                    if opts & 8 != 0 {
                        dim_at(&mut d, &mut rest, 13.0, three_d)?;
                    }
                    if opts & 16 != 0 {
                        dim_at(&mut d, &mut rest, 14.0, three_d)?;
                    }
                }
                2 => {
                    if opts & 8 != 0 {
                        dim_at(&mut d, &mut rest, 13.0, three_d)?;
                    }
                    if opts & 16 != 0 {
                        dim_at(&mut d, &mut rest, 14.0, three_d)?;
                    }
                    if opts & 32 != 0 {
                        dim_at(&mut d, &mut rest, 15.0, three_d)?;
                    }
                    if opts & 64 != 0 {
                        dim_at(&mut d, &mut rest, 16.0, false)?; // the second angular line's arc point is two doubles in every release
                    }
                }
                3 | 4 => {
                    if opts & 32 != 0 {
                        dim_at(&mut d, &mut rest, 15.0, three_d)?;
                    }
                }
                5 => {
                    if opts & 8 != 0 {
                        dim_at(&mut d, &mut rest, 13.0, three_d)?;
                    }
                    if opts & 16 != 0 {
                        dim_at(&mut d, &mut rest, 14.0, three_d)?;
                    }
                    if opts & 32 != 0 {
                        dim_at(&mut d, &mut rest, 15.0, three_d)?;
                    }
                }
                _ => return Ok(None),
            }
            rest.push(nm(70.0, kind_flag as f64));
            Ok(one("DIMENSION", rest))
        }
        T_SHAPE => {
            // A shape of a SHX shape file: the insertion point, the size, the shape number (one byte, no DXF group), then
            // by option bits the rotation (1, radians), the style index (2, one byte, not kept), the width factor (4) and
            // the oblique angle (8, radians). The SHX file is not read, so the shape is counted as skipped by its entries.
            let ins = r.pt2()?;
            let size = r.f64()?;
            r.u8()?; // the shape number in its file
            let rotation = if opts & 1 != 0 { r.f64()? } else { 0.0 };
            if opts & 2 != 0 {
                r.u8()?; // the style index, not kept
            }
            let mut pairs = xyz(ins, elev, 10.0);
            pairs.push(nm(40.0, size));
            pairs.push(nm(50.0, rotation * deg));
            if opts & 4 != 0 {
                pairs.push(nm(41.0, r.f64()?));
            }
            if opts & 8 != 0 {
                pairs.push(nm(51.0, r.f64()? * deg));
            }
            Ok(one("SHAPE", pairs))
        }
        T_BLOCK => Ok(Some(Decoded { entries: Vec::new(), mesh: None })),
        _ => Ok(None),
    }
}

/// count(ctx, type): an object of a type that is not drawn, counted by its name.
fn count(ctx: &mut Ctx, ty: u8) {
    bump(&mut ctx.skipped, &type_name(ty));
}

/// entityRun's state: a polyline open (and whether it is a mesh), and an INSERT whose attributes follow, with the
/// list it went into and the ATTRIB entries read so far.
#[derive(Default)]
pub struct Run {
    poly_open: bool,
    poly_mesh: bool,
    insert: Option<(Dest, Vec<Entry>)>,
}

impl Run {
    /// One object of the run: its entries go to `dest` (a polyline's SEQEND as a DXF file gives it; an INSERT's attributes
    /// and their SEQEND after the insert). Err where the object could not be read.
    pub fn step(&mut self, ctx: &mut Ctx, at: u64, ty: u8, dest: Dest, lists: &mut Lists) -> R<()> {
        if ty == T_SEQEND {
            // an insert's attribute list ends here: its attributes and its end, as a DXF file gives them
            if let Some((list, attribs)) = self.insert.take() {
                for a in attribs {
                    lists.push(list, a);
                }
                lists.push(list, entry("SEQEND", Vec::new()));
                return Ok(());
            }
            // a polyline's end
            if self.poly_open && !self.poly_mesh {
                lists.push(dest, entry("SEQEND", Vec::new()));
            }
            self.poly_open = false;
            return Ok(());
        }
        if ty == T_ATTRIB {
            if let Some((_, attribs)) = self.insert.as_mut() {
                match decode(ctx, at, ty)? {
                    None => count(ctx, ty),
                    Some(out) => attribs.extend(out.entries),
                }
                return Ok(());
            }
        }
        if ty == T_VERTEX && (!self.poly_open || self.poly_mesh) {
            count(ctx, ty);
            return Ok(());
        }
        let Some(out) = decode(ctx, at, ty)? else {
            count(ctx, ty);
            return Ok(());
        };
        if ty == T_POLYLINE || ty == T_JUMP {
            self.poly_open = true;
            self.poly_mesh = out.mesh == Some(true);
        }
        for e in out.entries {
            lists.push(dest, e);
        }
        // the flag 0x80 says the attributes follow, each an ATTRIB record until the SEQEND
        if ty == T_INSERT && (byte_at(ctx.bytes, at + 1) & 0x80) != 0 {
            self.insert = Some((dest, Vec::new()));
        }
        Ok(())
    }
}

/// readEntities: the objects of the entities section, into model space or paper space by their paper bit (0x40).
pub fn read_entities(ctx: &mut Ctx, start: u64, end: u64, lists: &mut Lists) {
    let b = ctx.bytes;
    let mut run = Run::default();
    for (at, ty) in objects(b, start, end) {
        let dest = if (byte_at(b, at + 1) & 0x40) != 0 { Dest::Paper } else { Dest::Model };
        if run.step(ctx, at, ty, dest, lists).is_err() {
            bump(&mut ctx.unreadable, &type_name(ty));
        }
    }
}

/// readBase: the base point of a BLOCK entity, its two doubles after the common data.
fn read_base(ctx: &Ctx, at: u64) -> R<(f64, f64)> {
    let (mut r, _) = common_of(ctx, at, T_BLOCK)?;
    r.pt2()
}

/// readBlocks: the blocks section. Each BLOCK entity picks its block by its offset (`(at - start) | prefix`), and its
/// entities go into that block until its ENDBLK. A BLOCK whose offset no block has is left with its entities out.
pub fn read_blocks(ctx: &mut Ctx, start: u64, end: u64, prefix: u32, offsets: &[u32], lists: &mut Lists) {
    let b = ctx.bytes;
    let mut target: Option<usize> = None;
    let mut run = Run::default();
    for (at, ty) in objects(b, start, end) {
        if ty == T_BLOCK {
            let key = ((at - start) as u32) | prefix;
            target = None;
            let Some(index) = offsets.iter().position(|&o| o == key) else {
                continue;
            };
            // a block record given twice (the same offset) replaces the earlier list, as the TypeScript's Map does
            lists.blocks[index].clear();
            target = Some(index);
            run = Run::default();
            lists.bases[index] = read_base(ctx, at).unwrap_or((0.0, 0.0));
            continue;
        }
        if ty == T_ENDBLK {
            target = None;
            continue;
        }
        if let Some(t) = target {
            if run.step(ctx, at, ty, Dest::Block(t), lists).is_err() {
                bump(&mut ctx.unreadable, &type_name(ty));
            }
        }
    }
}
