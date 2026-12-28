//! The DxfGather's objects as flat rows (dxfGatherFlat.ts's flatBlock, sent by operation 151). A block is one layer's or one
//! definition's objects: a Float64Array row per object, the points and vertices as arrays, a string table, and the `rest`
//! list of objects the TypeScript sent whole. Each row is read here as obj_of and Shape::from_value would read the same
//! object, so the writer sees the same Obj and Shape with no Value tree built for it. A row with flags -1 is one of the
//! `rest` objects, read in order by obj_of. The slots and flags are dxfGatherFlat.ts's; keep the two in step.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

use super::write_gather::{obj_of, text_ref, AttrRef, FlatAttrs, Obj, ShapeRef, R};
use crate::types::{field, items, BBox, Pt, RoundRect, Shape, Vertex};

/// Floats a row takes (FLAT_W in dxfGatherFlat.ts).
pub const FLAT_W: usize = 46;

// the flags (slot 1), one bit each
const FL_WIRE: u64 = 1;
const FL_ATTRS: u64 = 2;
const FL_SHAPE: u64 = 4;
const FL_PARENT: u64 = 8;
const FL_SYMBOL: u64 = 16;
const FL_INSERT: u64 = 32;
const FL_PATSCALE: u64 = 64;
const FL_BBOX: u64 = 128;
const FL_CLOSED: u64 = 256;
const FL_POINTS: u64 = 512;
const FL_CENTER: u64 = 1024;
const FL_RX: u64 = 2048;
const FL_RY: u64 = 4096;
const FL_START: u64 = 8192;
const FL_SWEEP: u64 = 16384;
const FL_TEXT: u64 = 32768;
const FL_ANCHOR: u64 = 65536;
const FL_TSIZE: u64 = 131072;
const FL_TANG: u64 = 262144;
const FL_HALIGN: u64 = 524288;
const FL_VALIGN: u64 = 1048576;
const FL_FONT: u64 = 2097152;
const FL_TSTYLE: u64 = 4194304;
const FL_BOLD: u64 = 8388608;
const FL_BOLD_ON: u64 = 16777216;
const FL_ITALIC: u64 = 33554432;
const FL_ITALIC_ON: u64 = 67108864;
const FL_UNDERLINE: u64 = 134217728;
const FL_UNDERLINE_ON: u64 = 268435456;
const FL_VERTS: u64 = 536870912;
const FL_ROUND: u64 = 1073741824;

// the slots (dxfGatherFlat.ts's S)
const S_TYPE: usize = 0;
const S_FLAGS: usize = 1;
const S_ID: usize = 2;
const S_KIND: usize = 3;
const S_PARENT: usize = 4;
const S_CLASS: usize = 5;
const S_SYMBOL: usize = 6;
const S_INS_X: usize = 7;
const S_INS_Y: usize = 8;
const S_PATTERN_SCALE: usize = 9;
const S_LINE_STYLE: usize = 10;
const S_LINE_WEIGHT: usize = 11;
const S_PEN_FORE: usize = 12;
const S_FILL_BACK: usize = 13;
const S_FILL_FORE: usize = 14;
const S_FILL_PATTERN: usize = 15;
const S_FILL_OPACITY: usize = 16;
const S_SHAPE_KIND: usize = 17;
const S_POINTS_AT: usize = 18;
const S_POINTS_N: usize = 19;
const S_BX0: usize = 20;
const S_BY0: usize = 21;
const S_BX1: usize = 22;
const S_BY1: usize = 23;
const S_CX: usize = 24;
const S_CY: usize = 25;
const S_RX: usize = 26;
const S_RY: usize = 27;
const S_START: usize = 28;
const S_SWEEP: usize = 29;
const S_TEXT: usize = 30;
const S_AX: usize = 31;
const S_AY: usize = 32;
const S_TEXT_SIZE: usize = 33;
const S_TEXT_ANGLE: usize = 34;
const S_H_ALIGN: usize = 35;
const S_V_ALIGN: usize = 36;
const S_FONT: usize = 37;
const S_TEXT_STYLE: usize = 38;
const S_VERTS_AT: usize = 39;
const S_VERTS_N: usize = 40;
const S_ROUND_AT: usize = 41;
const S_ROUND_N: usize = 42;
const S_ROUND_RX: usize = 43;
const S_ROUND_RY: usize = 44;
const S_PEN_OPACITY: usize = 45;

fn f64s_of(v: &Value) -> R<&[f64]> {
    match v {
        Value::F64s(n) | Value::Nums(n) => Ok(n),
        _ => Err(to_typescript("a flat block's array that is not a Float64Array")),
    }
}

/// A string-table entry by its index (the index is one the flat block wrote).
fn sref<'g>(strs: &[&'g str], x: f64) -> R<&'g str> {
    strs.get(x as usize).copied().ok_or_else(|| to_typescript("a flat block's string index out of range"))
}

/// A flat block's objects, in order (see the module's header).
pub fn flat_block_of(block: &Value) -> R<Vec<Obj<'_>>> {
    let rows = f64s_of(field(block, "rows"))?;
    let pts = f64s_of(field(block, "pts"))?;
    let verts = f64s_of(field(block, "verts"))?;
    let strs: Vec<&str> = items(field(block, "strs")).iter().map(text_ref).collect::<R<Vec<&str>>>()?;
    let mut next_rest = items(field(block, "rest")).iter();
    let mut out = Vec::with_capacity(rows.len() / FLAT_W);
    for r in rows.chunks_exact(FLAT_W) {
        if r[S_FLAGS] < 0.0 {
            let pair = next_rest.next().map(items).unwrap_or_default();
            let whole = pair.get(1).ok_or_else(|| to_typescript("a flat block's rest object is missing"))?;
            out.push(obj_of(whole)?);
        } else {
            out.push(flat_obj(r, pts, verts, &strs)?);
        }
    }
    Ok(out)
}

/// One row as an object (obj_of's reading of the same object).
fn flat_obj<'g>(r: &[f64], pts: &[f64], verts: &[f64], strs: &[&'g str]) -> R<Obj<'g>> {
    let fl = r[S_FLAGS] as u64;
    let on = |b: u64| fl & b != 0;
    let shape = if on(FL_SHAPE) { Some(ShapeRef::Own(Box::new(flat_shape(r, fl, pts, verts, strs)?))) } else { None };
    let attrs = if on(FL_ATTRS) {
        Some(AttrRef::Flat(FlatAttrs {
            line_style: r[S_LINE_STYLE],
            line_weight: r[S_LINE_WEIGHT],
            pen_fore: r[S_PEN_FORE],
            fill_back: r[S_FILL_BACK],
            fill_fore: r[S_FILL_FORE],
            fill_pattern: r[S_FILL_PATTERN],
            fill_opacity: r[S_FILL_OPACITY],
            pen_opacity: r[S_PEN_OPACITY],
        }))
    } else {
        None
    };
    Ok(Obj {
        id: sref(strs, r[S_ID])?,
        typ: r[S_TYPE],
        kind: sref(strs, r[S_KIND])?,
        parent_id: if on(FL_PARENT) { Some(sref(strs, r[S_PARENT])?) } else { None },
        class_name: sref(strs, r[S_CLASS])?,
        shape,
        attrs,
        symbol: if on(FL_SYMBOL) { Some(r[S_SYMBOL]) } else { None },
        insertion: if on(FL_INSERT) { Some(Pt { x: r[S_INS_X], y: r[S_INS_Y] }) } else { None },
        pattern_scale: if on(FL_PATSCALE) { Some(r[S_PATTERN_SCALE]) } else { None },
        fill_map: None,
        wireframe: on(FL_WIRE),
    })
}

/// A row's shape as Shape::from_value reads it: the base fields every shape has, and each optional one only where its flag is.
fn flat_shape(r: &[f64], fl: u64, pts: &[f64], verts: &[f64], strs: &[&str]) -> R<Shape> {
    let on = |b: u64| fl & b != 0;
    let pt = |k: usize| Pt { x: pts[2 * k], y: pts[2 * k + 1] };
    let points = if on(FL_POINTS) {
        let at = r[S_POINTS_AT] as usize;
        Some((at..at + r[S_POINTS_N] as usize).map(pt).collect::<Vec<Pt>>())
    } else {
        None
    };
    let vertices = if on(FL_VERTS) {
        let at = r[S_VERTS_AT] as usize;
        let mut vs = Vec::with_capacity(r[S_VERTS_N] as usize);
        for k in at..at + r[S_VERTS_N] as usize {
            let v = &verts[4 * k..4 * k + 4];
            let kind = if v[3] < 0.0 { String::new() } else { sref(strs, v[3])?.to_string() };
            vs.push(Vertex { p: Pt { x: v[0], y: v[1] }, kind, radius: v[2] });
        }
        Some(vs)
    } else {
        None
    };
    let round_rect = if on(FL_ROUND) {
        let at = r[S_ROUND_AT] as usize;
        Some(RoundRect { corners: (at..at + r[S_ROUND_N] as usize).map(pt).collect(), rx: r[S_ROUND_RX], ry: r[S_ROUND_RY] })
    } else {
        None
    };
    Ok(Shape {
        kind: sref(strs, r[S_SHAPE_KIND])?.to_string(),
        points,
        closed: on(FL_CLOSED),
        bbox: if on(FL_BBOX) { Some(BBox { x0: r[S_BX0], y0: r[S_BY0], x1: r[S_BX1], y1: r[S_BY1] }) } else { None },
        vertices,
        center: if on(FL_CENTER) { Some(Pt { x: r[S_CX], y: r[S_CY] }) } else { None },
        rx: if on(FL_RX) { Some(r[S_RX]) } else { None },
        ry: if on(FL_RY) { Some(r[S_RY]) } else { None },
        start_angle: if on(FL_START) { Some(r[S_START]) } else { None },
        sweep_angle: if on(FL_SWEEP) { Some(r[S_SWEEP]) } else { None },
        text: if on(FL_TEXT) { Some(sref(strs, r[S_TEXT])?.to_string()) } else { None },
        anchor: if on(FL_ANCHOR) { Some(Pt { x: r[S_AX], y: r[S_AY] }) } else { None },
        text_size: if on(FL_TSIZE) { Some(r[S_TEXT_SIZE]) } else { None },
        text_angle: if on(FL_TANG) { Some(r[S_TEXT_ANGLE]) } else { None },
        h_align: if on(FL_HALIGN) { Some(r[S_H_ALIGN]) } else { None },
        v_align: if on(FL_VALIGN) { Some(r[S_V_ALIGN]) } else { None },
        font_index: if on(FL_FONT) { Some(r[S_FONT]) } else { None },
        text_style: if on(FL_TSTYLE) { Some(r[S_TEXT_STYLE]) } else { None },
        bold: if on(FL_BOLD) { Some(on(FL_BOLD_ON)) } else { None },
        italic: if on(FL_ITALIC) { Some(on(FL_ITALIC_ON)) } else { None },
        underline: if on(FL_UNDERLINE) { Some(on(FL_UNDERLINE_ON)) } else { None },
        round_rect,
        ..Shape::default()
    })
}
