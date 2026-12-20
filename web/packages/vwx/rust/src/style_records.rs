//! styleRecords.ts: the layers of a style's type-69 child (readStyleLayers and the layouts it reads by), and the layer
//! chain's two sums. styleLayersOf walks the Rec's children, which are objects, so it stays in the TypeScript.
//! Every read is inside the child: a layout is taken only when the child's length is exactly its head plus count
//! blocks, so nothing here runs past the data or loops on a corrupt count (the count is a u16).

use rodeo_format::js;
use rodeo_format::Obj;
use rodeo_format::Value;

const COUNT_AT: usize = 0x50;
const NAME_SIZE: usize = 0x80;

/// A block layout: where blocks start, how long they are, and where the fields sit inside one.
#[derive(Clone, Copy, Debug)]
pub struct Layout {
    pub head: usize,
    pub stride: usize,
    pub edges: [usize; 2],
    pub number: Option<usize>,
    pub fills: Option<[usize; 2]>,
}

const LAYOUTS: [Layout; 3] = [
    Layout { head: 0x52, stride: 0x11c, edges: [0x8e, 0x96], number: None, fills: None },
    Layout { head: 0x52, stride: 0x126, edges: [0x98, 0xa0], number: Some(0x80), fills: Some([0xf4, 0xf8]) },
    Layout { head: 0x54, stride: 0x128, edges: [0x98, 0xa0], number: Some(0x80), fills: Some([0xf4, 0xf8]) },
];

/// One layer of a style, as the TypeScript's StyleLayer reads.
#[derive(Clone, Debug, PartialEq)]
pub struct StyleLayer {
    /// the 128-byte name's UTF-16 units up to the first zero unit
    pub name: Vec<u16>,
    pub number: Option<u16>,
    pub start: f64,
    pub end: f64,
    pub thickness: f64,
    pub fills: Option<[u16; 2]>,
}

/// The layout a child of `length` bytes holding `count` layers has, or None when it has none known.
pub fn style_layout(length: f64, count: f64) -> Option<Layout> {
    LAYOUTS.iter().copied().find(|l| length == (l.head as f64) + count * (l.stride as f64))
}

fn u16_at(d: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([d[at], d[at + 1]])
}

fn f64_at(d: &[u8], at: usize) -> f64 {
    let mut a = [0u8; 8];
    a.copy_from_slice(&d[at..at + 8]);
    f64::from_le_bytes(a)
}

/// The 128-byte name at a block's start, as UTF-16 units to the first zero unit (the TypeScript's loop, bounded by the
/// data).
fn block_name(d: &[u8], at: usize) -> Vec<u16> {
    let mut out = Vec::new();
    let mut k = 0;
    while k < NAME_SIZE && at + k + 2 <= d.len() {
        let c = u16_at(d, at + k);
        if c == 0 {
            break;
        }
        out.push(c);
        k += 2;
    }
    out
}

/// The layers in a type-69 child's data, or None when its length is not a known layout or an edge doesn't read.
pub fn read_style_layers(d: &[u8]) -> Option<Vec<StyleLayer>> {
    if d.len() < COUNT_AT + 2 {
        return None;
    }
    let count = u16_at(d, COUNT_AT) as usize;
    let layout = style_layout(d.len() as f64, count as f64)?;
    let mut out = Vec::with_capacity(count);
    for i in 0..count {
        let at = layout.head + i * layout.stride;
        let start = f64_at(d, at + layout.edges[0]);
        let end = f64_at(d, at + layout.edges[1]);
        if !start.is_finite() || !end.is_finite() {
            return None;
        }
        out.push(StyleLayer {
            name: block_name(d, at),
            number: layout.number.map(|n| u16_at(d, at + n)),
            start,
            end,
            thickness: start - end,
            fills: layout.fills.map(|f| [u16_at(d, at + f[0]), u16_at(d, at + f[1])]),
        });
    }
    Some(out)
}

/// True when each layer ends where the next starts.
pub fn layers_chain(layers: &[(f64, f64)]) -> bool {
    layers.iter().enumerate().all(|(i, l)| i == 0 || layers[i - 1].1 == l.0)
}

/// The total thickness of a stack, summed from 0 in order (the TypeScript's reduce).
pub fn stack_thickness(thicknesses: &[f64]) -> f64 {
    thicknesses.iter().fold(0.0, |sum, t| sum + t)
}

fn layer_value(l: &StyleLayer) -> Value {
    Obj::new()
        .set("name", js::string_from_utf16(&l.name))
        .set("number", opt_num(l.number.map(|n| n as f64)))
        .set("start", l.start)
        .set("end", l.end)
        .set("thickness", l.thickness)
        .set("fills", opt_pair(l.fills))
        .into()
}

pub fn layers_value(layers: &[StyleLayer]) -> Value {
    Value::Arr(layers.iter().map(layer_value).collect())
}

pub fn layout_value(l: Option<Layout>) -> Value {
    match l {
        None => Value::Null,
        Some(l) => Obj::new()
            .set("head", l.head as f64)
            .set("stride", l.stride as f64)
            .set("edges", Value::Nums(vec![l.edges[0] as f64, l.edges[1] as f64]))
            .set("number", opt_num(l.number.map(|n| n as f64)))
            .set("fills", l.fills.map_or(Value::Null, |f| Value::Nums(vec![f[0] as f64, f[1] as f64])))
            .into(),
    }
}

fn opt_num(v: Option<f64>) -> Value {
    v.map_or(Value::Null, Value::Num)
}

fn opt_pair(v: Option<[u16; 2]>) -> Value {
    v.map_or(Value::Null, |f| Value::Nums(vec![f[0] as f64, f[1] as f64]))
}
