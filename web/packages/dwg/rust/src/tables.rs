//! read.ts's table records (LAYER, STYLE, LTYPE, VIEW, UCS, VPORT, BLOCK_HEADER and the MATERIAL object), after their names,
//! and the colour and line weight helpers they use. Step for step with the TypeScript.

use rodeo_dxf::read::PairValue;
use rodeo_dxf::source::colour_of_value;
use rodeo_dxf::tables::aci_color;
use rodeo_format::js;

use crate::bytes::R;
use crate::objects::{text, Ctx};
use crate::records::{BlockHeader, DwgLayer, DwgStyle, Material, Pair, Sun, Ucs, View, Vport};

/// A line weight table, in hundredths of a millimetre (read.ts's LINE_WEIGHTS).
const LINE_WEIGHTS: [f64; 24] = [0.0, 5.0, 9.0, 13.0, 15.0, 18.0, 20.0, 25.0, 30.0, 35.0, 40.0, 50.0, 53.0, 60.0, 70.0, 80.0, 90.0, 100.0, 106.0, 120.0, 140.0, 158.0, 200.0, 211.0];

const DEG: f64 = std::f64::consts::PI / 180.0;

/// A colour as a CMC holds it: its rgb (0xRRGGBB, None for an index) and its index.
pub struct Colour {
    pub rgb: Option<f64>,
    pub index: f64,
}

/// A weight index as hundredths of a millimetre; negative for the others (by layer, by block, the default).
pub fn line_weight_of(index: f64) -> f64 {
    match js::at(&LINE_WEIGHTS, index) {
        Some(w) => w,
        None => {
            if index == 28.0 || index == 29.0 {
                -1.0
            } else if index == 30.0 {
                -2.0
            } else {
                -3.0
            }
        }
    }
}

/// A colour as a CMC holds it (from R2004 a flagged colour, its names read past).
pub fn cmc_color(c: &mut Ctx) -> R<Colour> {
    let index = c.m.bs();
    if c.m.v < 1018 {
        return Ok(Colour { rgb: None, index });
    }
    let value = js::to_uint32(c.m.bl());
    let named = c.m.byte();
    if named & 1 != 0 {
        text(c)?;
    }
    if named & 2 != 0 {
        text(c)?;
    }
    let kind = value >> 24;
    if kind == 0xc2 {
        return Ok(Colour { rgb: Some((value & 0xffffff) as f64), index });
    }
    if kind == 0xc3 {
        return Ok(Colour { rgb: None, index: (value & 0xff) as f64 });
    }
    if kind == 0xc0 {
        return Ok(Colour { rgb: None, index: 256.0 });
    }
    if kind == 0xc1 {
        return Ok(Colour { rgb: None, index: 0.0 });
    }
    Ok(Colour { rgb: None, index })
}

/// A LAYER record after its name: whether it is shown, its weight, colour and line type.
pub fn layer_record(c: &mut Ctx, name: &str) -> R<DwgLayer> {
    let v = c.m.v;
    let mut shown: bool;
    let mut weight = -3.0;
    if v <= 1014 {
        // frozen, off, frozen in new viewports, locked
        let frozen = c.m.bit();
        let off = c.m.bit();
        c.m.bit();
        c.m.bit();
        shown = off == 0 && frozen == 0;
    } else {
        // frozen (1), off (2), frozen in new viewports (4), locked (8), plotted (16), and the weight's index
        let flags = js::to_int32(c.m.bs());
        shown = (flags & 3) == 0;
        weight = line_weight_of(((flags >> 5) & 0x1f) as f64);
    }
    let colour = cmc_color(c)?;
    // a negative index is a layer turned off
    if colour.index < 0.0 {
        shown = false;
    }
    c.h.handle(c.handle)?; // the external reference's block
    if v >= 1015 {
        c.h.handle(c.handle)?; // plot style
    }
    let material = if v >= 1021 { c.h.handle(c.handle)? } else { 0.0 }; // the MATERIAL it names, 0 for none
    let line_type = c.h.handle(c.handle)?;
    let abs_index = {
        let a = colour.index.abs();
        if a == 0.0 || a.is_nan() {
            7.0
        } else {
            a
        }
    };
    let (color, index) = match colour.rgb {
        Some(rgb) => (rgb, None),
        None => (aci_color(abs_index), Some(abs_index)),
    };
    Ok(DwgLayer {
        name: name.to_string(),
        color,
        line_type,
        weight,
        shown,
        index,
        material: if material != 0.0 && !material.is_nan() { Some(material) } else { None },
    })
}

/// A STYLE record after its name: its fixed height, width factor, oblique angle (turned to degrees), its font file.
pub fn style_record(c: &mut Ctx, name: &str) -> R<DwgStyle> {
    c.m.bit(); // a shape file
    c.m.bit(); // vertical text
    let height = c.m.bd();
    let width = c.m.bd();
    let oblique = c.m.bd();
    c.m.byte(); // text generation flags
    c.m.bd(); // last height used
    let font = text(c)?;
    text(c)?; // big font
    Ok(DwgStyle {
        name: name.to_string(),
        font,
        width_factor: if width > 0.0 { width } else { 1.0 },
        oblique: oblique / DEG,
        height: js::max(0.0, height),
    })
}

/// An LTYPE record's dashes, after its name.
pub fn line_type_dashes(c: &mut Ctx) -> R<Vec<f64>> {
    text(c)?; // description
    c.m.bd(); // pattern length
    c.m.byte(); // alignment
    let n = c.m.byte();
    let mut dashes = Vec::new();
    for _ in 0..n {
        dashes.push(c.m.bd());
        c.m.bs(); // shape number
        c.m.rd(); // x offset
        c.m.rd(); // y offset
        c.m.bd(); // scale
        c.m.bd(); // rotation
        c.m.bs(); // shape flags
    }
    Ok(dashes)
}

/// A MATERIAL colour (ODA MAT_COLOR): a flag (1 overrides the entity's colour), a factor, and the colour when the flag is 1.
pub fn colour_record(c: &mut Ctx) -> R<Option<f64>> {
    let override_flag = c.m.byte() == 1;
    c.m.bd(); // the colour's factor
    Ok(if override_flag { colour_of_value(c.m.bl()) } else { None })
}

/// A MATERIAL map (ODA MAT_MAP): its source and, for the image file, its picture's file name. None for a procedural texture.
pub fn map_record(c: &mut Ctx) -> R<Option<(String, f64)>> {
    c.m.bd(); // the blend factor
    c.m.byte(); // projection
    c.m.byte(); // tiling
    c.m.byte(); // auto-transform
    for _ in 0..16 {
        c.m.bd();
    }
    let source = c.m.byte();
    if source == 2 {
        return Ok(None);
    }
    let file = if source == 1 { text(c)? } else { String::new() };
    Ok(Some((file, source as f64)))
}

/// A MATERIAL object after its common data: its name, its colours and the maps (see read.ts's materialRecord).
pub fn material_record(c: &mut Ctx) -> R<Material> {
    let name = text(c)?;
    text(c)?; // the description
    colour_record(c)?; // the ambient colour
    let color = colour_record(c)?;
    let diffuse = map_record(c)?;
    let diffuse = match diffuse {
        Some(d) => d,
        None => return Ok(Material { name, color, opacity: None, map: None }),
    };
    // a map that is used (its source is the image file, 1) takes the colour's place
    let mapped = diffuse.0 != "" && diffuse.1 != 0.0;
    // the opacity comes after the specular colour and map, the gloss and the reflection map
    let mut opacity: Option<f64> = None;
    colour_record(c)?;
    if map_record(c)?.is_some() {
        c.m.bd(); // the specular gloss factor
        if map_record(c)?.is_some() {
            opacity = Some(js::min(1.0, js::max(0.0, c.m.bd())));
        }
    }
    let kept_color = if !mapped { color } else { None };
    let kept_opacity = match opacity {
        Some(o) if o < 1.0 => Some(o),
        _ => None,
    };
    let map = if diffuse.0 != "" { Some(diffuse.0) } else { None };
    Ok(Material { name, color: kept_color, opacity: kept_opacity, map })
}

/// A VIEW table entry after its name.
pub fn view_record(c: &mut Ctx, name: &str) -> R<View> {
    let height = c.m.bd();
    let width = c.m.bd();
    let centre = c.m.rd2();
    let target = c.m.bd3();
    let direction = c.m.bd3();
    let twist = c.m.bd();
    let lens = c.m.bd();
    c.m.bd(); // front clip
    c.m.bd(); // back clip
    // the view mode: read as a BS, which matches the twins
    let mode = js::to_int32(c.m.bs());
    Ok(View {
        name: name.to_string(),
        height,
        width,
        centre,
        direction: [direction.x, direction.y, direction.z],
        target: [target.x, target.y, target.z],
        lens,
        twist,
        perspective: (mode & 1) == 1,
    })
}

/// A UCS table entry after its name.
pub fn ucs_record(c: &mut Ctx, name: &str) -> R<Ucs> {
    let origin = c.m.bd3();
    let x_axis = c.m.bd3();
    let y_axis = c.m.bd3();
    let elevation = if c.m.v >= 1015 { c.m.bd() } else { 0.0 };
    Ok(Ucs {
        name: name.to_string(),
        origin: [origin.x, origin.y, origin.z],
        x_axis: [x_axis.x, x_axis.y, x_axis.z],
        y_axis: [y_axis.x, y_axis.y, y_axis.z],
        elevation,
    })
}

/// A VPORT table entry after its name.
pub fn vport_record(c: &mut Ctx, name: &str) -> R<Vport> {
    let height = c.m.bd();
    let stored = c.m.bd();
    let centre = c.m.rd2();
    let target = c.m.bd3();
    let direction = c.m.bd3();
    let twist = c.m.bd();
    let lens = c.m.bd();
    c.m.bd(); // front clip
    c.m.bd(); // back clip
    let perspective = c.m.bit() == 1;
    Ok(Vport {
        name: name.to_string(),
        height,
        aspect: if height != 0.0 { stored / height } else { stored },
        centre,
        target: [target.x, target.y, target.z],
        direction: [direction.x, direction.y, direction.z],
        twist,
        lens,
        perspective,
    })
}

/// A BLOCK_HEADER after its name: its flags, base point, the xref's file, and the handles of its first and last entity
/// (before R2004) or of the objects it owns (from R2004).
pub fn block_header(c: &mut Ctx, name: &str) -> R<BlockHeader> {
    let v = c.m.v;
    c.m.bit(); // anonymous
    c.m.bit(); // has attributes
    let xref = c.m.bit() == 1;
    let overlaid = c.m.bit() == 1;
    if v >= 1015 {
        c.m.bit(); // loaded
    }
    let owning = !xref && !overlaid;
    let owned_count = if v >= 1018 && owning { c.m.bl() } else { 0.0 };
    let base = c.m.bd3();
    // the file name follows the base point; it is read only for an xref
    let path = if xref || overlaid { text(c)? } else { String::new() };
    c.h.handle(c.handle)?; // null hard pointer
    c.h.handle(c.handle)?; // block_entity
    let first = if v < 1018 && owning { c.h.handle(c.handle)? } else { 0.0 };
    let last = if v < 1018 && owning { c.h.handle(c.handle)? } else { 0.0 };
    let mut owned = Vec::new();
    if v >= 1018 && owning && owned_count < 0xf00000 as f64 {
        c.h.room(owned_count * 8.0)?; // each owned entity is a handle, eight bits at least
        let mut k = 0.0;
        while k < owned_count {
            owned.push(c.h.handle(c.handle)?);
            k += 1.0;
        }
    }
    Ok(BlockHeader {
        name: name.to_string(),
        owned,
        base: (base.x, base.y),
        base_z: base.z,
        xref: xref || overlaid,
        overlay: overlaid,
        path,
        first,
        last,
    })
}

/// A SUN object after its common head (read.ts's sunOf): its version, whether it is on, its colour, its intensity, whether
/// it casts shadows (not kept), its Julian day and its time of day in milliseconds.
pub fn sun_of(c: &mut Ctx) -> R<Sun> {
    c.m.bl(); // version
    let on = c.m.bit() == 1;
    let colour = cmc_color(c)?;
    let intensity = c.m.bd();
    c.m.bit(); // casts shadows (not kept)
    let julian_day = c.m.bl();
    let millis_of_day = c.m.bl();
    let indexed = colour.index >= 1.0 && colour.index <= 255.0;
    let color = match colour.rgb {
        Some(rgb) => Some(rgb),
        None => {
            if indexed {
                Some(aci_color(colour.index))
            } else {
                None
            }
        }
    };
    Ok(Sun {
        on,
        intensity,
        color,
        index: if indexed { Some(colour.index) } else { None },
        julian_day,
        millis_of_day,
    })
}

/// A DWG MLINESTYLE's flag word as DXF's group 70 (read.ts's dxfMlineFlags): the bits trade places as ODA's table has
/// them, and the bits outside it pass through.
pub fn dxf_mline_flags(dwg: f64) -> f64 {
    const BITS: [(i32, i32); 8] = [(1, 2), (2, 1), (16, 16), (32, 64), (64, 32), (256, 256), (512, 1024), (1024, 512)];
    let d = js::to_int32(dwg);
    let all = BITS.iter().fold(0, |acc, (bit, _)| acc | bit);
    let mut out = d & !all;
    for (bit, dxf) in BITS {
        if d & bit != 0 {
            out |= dxf;
        }
    }
    out as f64
}

/// A MLINESTYLE object after its common head (read.ts's mlineStyleRecord): its name, description, flags, fill colour and
/// its element lines' offsets, colours and line types (or, from R2018, their line type handles), as DXF's groups.
pub fn mline_style_record(c: &mut Ctx, v: u32) -> R<Vec<Pair>> {
    let name = text(c)?;
    let description = text(c)?;
    let flags = dxf_mline_flags(c.m.bs());
    let fill = cmc_color(c)?;
    c.m.bd(); // start angle
    c.m.bd(); // end angle
    let count = c.m.byte();
    let mut pairs = vec![group_text(2.0, name), group_num(70.0, flags), group_text(3.0, description)];
    pairs.extend(mline_colour_pairs(&fill));
    let mut k = 0u32;
    while k < count && k < 1000 {
        let offset = c.m.bd();
        let colour = cmc_color(c)?;
        pairs.push(group_num(49.0, offset));
        pairs.extend(mline_colour_pairs(&colour));
        if v >= 1032 {
            let h = c.h.handle(c.handle)?;
            pairs.push(group_text(340.0, crate::objects::hex_upper(h)));
        } else {
            let index = c.m.bs();
            let line_type = if index == 0.0 {
                "CONTINUOUS"
            } else if index == 32766.0 {
                "BYBLOCK"
            } else {
                "BYLAYER"
            };
            pairs.push(group_text(6.0, line_type.to_string()));
        }
        k += 1;
    }
    Ok(pairs)
}

fn group_num(code: f64, x: f64) -> Pair {
    Pair { code, value: PairValue::Num(x) }
}

fn group_text(code: f64, s: String) -> Pair {
    Pair { code, value: PairValue::Text(rodeo_dxf::read::Text::from(s)) }
}

/// A colour as a multiline style gives it: a true colour (420) or an index (62, 256 by layer, 0 by block).
fn mline_colour_pairs(colour: &Colour) -> Vec<Pair> {
    match colour.rgb {
        Some(rgb) => vec![group_num(420.0, rgb)],
        None => vec![group_num(62.0, colour.index)],
    }
}
