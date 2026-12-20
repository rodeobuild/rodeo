//! dwgOld.ts's reader for the releases before R13 (AC1.40, AC2.10, AC1002, AC1003, AC1004, AC1006 and AC1009): the
//! header's entity addresses, the five table locators, the tables (readOldDwg's first part) and the record walks that
//! fill the parts. Step for step with ../../src/dwgOld.ts, so the parts give the TypeScript's values to the bit.
//! The entities and blocks are in old_entities.rs, AutoCAD 1.4's walk in old_r14.rs, and the drawing in old_draw.rs.

use rodeo_dxf::ordered::Ordered;
use rodeo_dxf::read::Entry;
use rodeo_dxf::tables::{aci_color, Layer, LineType, TextStyle, Tables};
use rodeo_format::js;
use rodeo_format::text::decode_latin1;

pub type R<T> = Result<T, String>;

/// The message of a read past the end of the file (dwgOld.ts's RangeError).
pub const RANGE: &str = "the record runs past the end of the file";

/// OLD_RELEASES: the release name of a version code.
pub fn release_name(code: &str) -> Option<&'static str> {
    Some(match code {
        "AC1.40" => "R1.4",
        "AC2.10" => "R2.10",
        "AC1002" => "R2.5",
        "AC1003" => "R2.6",
        "AC1004" => "R9",
        "AC1006" => "R10",
        "AC1009" => "R11/R12",
        _ => return None,
    })
}

/// GENERATION: the layout generation of a version code (9, 10 or 11), for every code but AC1.40.
pub fn generation(code: &str) -> Option<u8> {
    Some(match code {
        "AC2.10" | "AC1002" | "AC1003" | "AC1004" => 9,
        "AC1006" => 10,
        "AC1009" => 11,
        _ => return None,
    })
}

/// TYPE_NAMES, with dwgOld.ts's `TYPE${type}` for a number it does not list.
pub fn type_name<T: Into<u32>>(t: T) -> String {
    let t: u32 = t.into();
    let name = match t {
        1 => "LINE",
        2 => "POINT",
        3 => "CIRCLE",
        4 => "SHAPE",
        5 => "REPEAT",
        6 => "ENDREP",
        7 => "TEXT",
        8 => "ARC",
        9 => "TRACE",
        10 => "LOAD",
        11 => "SOLID",
        12 => "BLOCK",
        13 => "ENDBLK",
        14 => "INSERT",
        15 => "ATTDEF",
        16 => "ATTRIB",
        17 => "SEQEND",
        18 => "JUMP",
        19 => "POLYLINE",
        20 => "VERTEX",
        21 => "3DLINE",
        22 => "3DFACE",
        23 => "DIMENSION",
        24 => "VIEWPORT",
        _ => return format!("TYPE{t}"),
    };
    name.to_string()
}

/// dwgOld.ts's decodeText: windows-1252 as browsers decode it, without the NULs at its end.
pub fn decode_text(bytes: &[u8]) -> String {
    decode_latin1(bytes).trim_end_matches('\0').to_string()
}

/// `b[p]` as a number: 0 past the end (JavaScript's undefined, which the bit operators and the comparisons read as 0).
pub fn byte_at(b: &[u8], p: u64) -> u32 {
    b.get(p as usize).copied().unwrap_or(0) as u32
}

/// dwgOld.ts's `Rd`: a little-endian reader that moves along the file's bytes and fails (Err) past the end.
#[derive(Clone, Copy)]
pub struct Rd<'a> {
    pub b: &'a [u8],
    pub p: u64,
}

impl<'a> Rd<'a> {
    pub fn new(b: &'a [u8], p: u64) -> Rd<'a> {
        Rd { b, p }
    }

    fn need(&self, n: u64) -> R<()> {
        if self.p.saturating_add(n) > self.b.len() as u64 {
            Err(RANGE.to_string())
        } else {
            Ok(())
        }
    }

    pub fn u8(&mut self) -> R<u8> {
        self.need(1)?;
        let x = self.b[self.p as usize];
        self.p += 1;
        Ok(x)
    }

    pub fn s8(&mut self) -> R<i32> {
        let x = self.u8()? as i32;
        Ok(if x > 127 { x - 256 } else { x })
    }

    pub fn u16(&mut self) -> R<u16> {
        self.need(2)?;
        let p = self.p as usize;
        let x = u16::from_le_bytes([self.b[p], self.b[p + 1]]);
        self.p += 2;
        Ok(x)
    }

    pub fn s16(&mut self) -> R<i16> {
        Ok(self.u16()? as i16)
    }

    pub fn u32(&mut self) -> R<u32> {
        self.need(4)?;
        let p = self.p as usize;
        let x = u32::from_le_bytes([self.b[p], self.b[p + 1], self.b[p + 2], self.b[p + 3]]);
        self.p += 4;
        Ok(x)
    }

    pub fn f64(&mut self) -> R<f64> {
        self.need(8)?;
        let p = self.p as usize;
        let mut w = [0u8; 8];
        w.copy_from_slice(&self.b[p..p + 8]);
        self.p += 8;
        Ok(f64::from_le_bytes(w))
    }

    /// Two doubles, an x and a y.
    pub fn pt2(&mut self) -> R<(f64, f64)> {
        let x = self.f64()?;
        Ok((x, self.f64()?))
    }

    /// Moves past n bytes that are not read.
    pub fn skip(&mut self, n: u64) -> R<()> {
        self.need(n)?;
        self.p += n;
        Ok(())
    }

    /// A fixed-length name, cut at its first NUL. A negative length gives "" and reads nothing (an empty subarray).
    pub fn name(&mut self, n: i64) -> R<String> {
        if n < 0 {
            return Ok(String::new());
        }
        self.need(n as u64)?;
        let p = self.p as usize;
        let bytes = &self.b[p..p + n as usize];
        self.p += n as u64;
        let end = bytes.iter().position(|&c| c == 0);
        Ok(decode_text(match end {
            Some(e) => &bytes[..e],
            None => bytes,
        }))
    }

    /// A text value: a 16-bit length, then that many characters.
    pub fn tv(&mut self) -> R<String> {
        let n = self.u16()? as usize;
        self.need(n as u64)?;
        let p = self.p as usize;
        let s = decode_text(&self.b[p..p + n]);
        self.p += n as u64;
        Ok(s)
    }
}

/// One of the five table locators: a record's size, the number of records, and the address of the first.
pub struct Loc {
    pub size: u64,
    pub number: u64,
    pub address: u64,
}

fn locator(b: &[u8], i: u64) -> R<Loc> {
    let mut r = Rd::new(b, 0x2c + i * 10);
    let size = r.u16()? as u64;
    let number = r.u16()? as u64;
    r.u16()?;
    let address = r.u32()? as u64;
    Ok(Loc { size, number, address })
}

/// `counts[key] = (counts[key] ?? 0) + 1`, in first-seen order.
pub fn bump(counts: &mut Ordered<f64>, key: &str) {
    let n = counts.get(key).copied().unwrap_or(0.0) + 1.0;
    counts.set(key.to_string(), n);
}

/// One block of the parts: its name, its base point (x, y), and its entities.
pub struct OldBlock {
    pub name: String,
    pub base: (f64, f64),
    pub entries: Vec<Entry>,
}

/// The parts of a pre-R13 drawing (dwgOld.ts's OldParts). Block i is keyed `*OLD${i}` (see old_block_key).
pub struct OldParts {
    pub block_names: Vec<String>,
    pub model: Vec<Entry>,
    pub paper: Vec<Entry>,
    pub blocks: Vec<OldBlock>,
    pub tables: Tables,
    pub skipped: Ordered<f64>,
    pub unreadable: Ordered<f64>,
}

/// dwgOld.ts's oldBlockKey.
pub fn old_block_key(index: usize) -> String {
    format!("*OLD{index}")
}

/// The tables readOldDwg makes: no views and no records (none are read before R13).
pub fn tables_of_parts(layers: Ordered<Layer>, line_types: Ordered<LineType>, styles: Ordered<TextStyle>, ltscale: f64) -> Tables {
    Tables { layers, line_types, styles, ltscale, views: Vec::new(), records: Vec::new() }
}

/// readOldDwg: reads a pre-R13 drawing (AC1.40 through AC1009) into its parts. Err where the TypeScript throws.
pub fn read_old_dwg(bytes: &[u8], code: &str) -> R<OldParts> {
    if code == "AC1.40" {
        return crate::old_r14::read_r14(bytes);
    }
    let gen = generation(code).ok_or_else(|| format!("it is an AutoCAD {code} drawing, which Rodeo does not read"))?;
    let mut head = Rd::new(bytes, 0x14);
    let entities_start = head.u32()? as u64;
    let entities_end = head.u32()? as u64;
    let blocks_start = head.u32()? as u64;
    let blocks_end = blocks_start + (head.u32()? & 0xffffff) as u64;
    let len = bytes.len() as u64;
    if entities_start > len || entities_end > len || blocks_start > len {
        return Err("the drawing's entity addresses are past the end of the file".to_string());
    }

    let block_table = locator(bytes, 0)?;
    let layer_table = locator(bytes, 1)?;
    let ltype_table = locator(bytes, 3)?;

    // in R11 each table record has two more fields after its name, so the offsets below move by two
    let r11: u64 = if gen == 11 { 2 } else { 0 };

    // a BLOCK's offset in the blocks section is marked with 0x40000000 from R2.5 on; AC2.10 keeps the plain offset
    let block_prefix: u32 = if code == "AC2.10" { 0 } else { 0x4000_0000 };
    let mut block_names: Vec<String> = Vec::new();
    let mut block_offsets: Vec<u32> = Vec::new();
    for i in 0..block_table.number {
        let base = block_table.address + i * block_table.size;
        block_names.push(Rd::new(bytes, base + 1).name(32)?);
        block_offsets.push(Rd::new(bytes, base + 33 + r11).u32()?);
    }

    // LTYPE records: the name and the dash list, read by the count and pattern of the record
    let mut ltype_names: Vec<String> = Vec::new();
    let mut line_types: Ordered<LineType> = Ordered::default();
    for i in 0..ltype_table.number {
        let base = ltype_table.address + i * ltype_table.size;
        let name = Rd::new(bytes, base + 1).name(32)?;
        let after = base + 33 + r11 + 48; // after the description: alignment, dash count, pattern length, dashes
        let count = byte_at(bytes, after + 1) as u64;
        let mut dashes: Vec<f64> = Vec::new();
        let mut k = 0u64;
        while k < count && k < 12 {
            let d = Rd::new(bytes, after + 10 + 8 * k).f64()?;
            if d.is_finite() {
                dashes.push(d);
            }
            k += 1;
        }
        ltype_names.push(name.clone());
        line_types.set(name.to_uppercase(), LineType { name, dashes, xdata: None });
    }

    // LAYER records: the name, the colour (negative when off) and the line type index
    let mut layer_names: Vec<String> = Vec::new();
    let mut layers: Ordered<Layer> = Ordered::default();
    for i in 0..layer_table.number {
        let base = layer_table.address + i * layer_table.size;
        let flag = byte_at(bytes, base);
        let name = Rd::new(bytes, base + 1).name(32)?;
        let mut colour_at = Rd::new(bytes, base + 33 + r11);
        let color = colour_at.s16()? as f64;
        let ltype = colour_at.u16()? as usize;
        let index = {
            let a = color.abs();
            if a == 0.0 {
                7.0
            } else {
                a
            }
        };
        let line_type = ltype_names.get(ltype).cloned().unwrap_or_default();
        layer_names.push(name.clone());
        let line_type = if line_type.to_uppercase() == "CONTINUOUS" { String::new() } else { line_type };
        layers.set(
            name.to_uppercase(),
            Layer { color: aci_color(index), index: Some(index), line_type, weight: -3.0, shown: color >= 0.0 && (flag & 1) == 0, opacity: None, xdata: None, material: None },
        );
    }

    // STYLE records: the name, then the fixed height (33), the width factor (41), the oblique angle (49), the last
    // height and the font file (66), counted from the record's start; R11 has two more bytes after the name
    let style_table = locator(bytes, 2)?;
    let mut style_names: Vec<String> = Vec::new();
    let mut styles: Ordered<TextStyle> = Ordered::default();
    for i in 0..style_table.number {
        let base = style_table.address + i * style_table.size;
        let name = Rd::new(bytes, base + 1).name(32)?;
        let field = |off: u64| Rd::new(bytes, base + off + r11);
        let width = field(41).f64()?;
        let font = field(66).name(style_table.size as i64 - 66 - r11 as i64)?;
        let oblique = field(49).f64()?;
        let height = js::max(0.0, field(33).f64()?);
        style_names.push(name.clone());
        styles.set(name.to_uppercase(), TextStyle { font, width_factor: if width > 0.0 { width } else { 1.0 }, oblique, height, xdata: None });
    }
    let tables = tables_of_parts(layers, line_types, styles, 1.0);

    let mut ctx = crate::old_entities::Ctx {
        bytes,
        gen,
        layer_names,
        style_names,
        ltype_names,
        skipped: Ordered::default(),
        unreadable: Ordered::default(),
    };
    let mut lists = crate::old_entities::Lists::new(block_names.len());
    crate::old_entities::read_entities(&mut ctx, entities_start, entities_end, &mut lists);

    // the blocks section: each BLOCK entity starts the block whose offset it has
    crate::old_entities::read_blocks(&mut ctx, blocks_start, blocks_end, block_prefix, &block_offsets, &mut lists);

    let mut blocks: Vec<OldBlock> = Vec::with_capacity(block_names.len());
    for (i, name) in block_names.iter().enumerate() {
        blocks.push(OldBlock { name: name.clone(), base: lists.bases[i], entries: std::mem::take(&mut lists.blocks[i]) });
    }
    Ok(OldParts { block_names, model: lists.model, paper: lists.paper, blocks, tables, skipped: ctx.skipped, unreadable: ctx.unreadable })
}
