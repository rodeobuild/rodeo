//! The OBJECTS section's entries by handle (read.ts's objectsByHandle) and the multiline styles of its MLINESTYLE
//! objects (read.ts's MlineStyle and mlineStyleOf, dxfMlineStyles).

use crate::entry::text_at;
use crate::entry::num_of;
use crate::ordered::Ordered;
use crate::read::{Entry};
use crate::fast::trim;
use rodeo_format::js;
use rodeo_format::Value;

/// read.ts's objectsByHandle: the entries that have a handle (group 5, trimmed, upper case), by it, in the order the
/// file gives them. A handle given twice keeps its first place and its last entry, as a Map does.
pub fn objects_by_handle(list: &[Entry]) -> Ordered<Entry> {
    let mut out: Ordered<Entry> = Ordered::default();
    for e in list {
        let h = trim(&text_at(e, 5.0)).to_uppercase();
        if !h.is_empty() {
            out.set(h, e.clone());
        }
    }
    out
}

/// read.ts's MlineColour: an ACI index (256 for by layer) and an RGB value, None when the file gives none.
#[derive(Clone, Debug, PartialEq)]
pub struct MlineColour {
    pub aci: f64,
    pub rgb: Option<f64>,
}

/// read.ts's MlineElement: its offset (49), its colour (62, 420) and its line type (6).
#[derive(Clone, Debug)]
pub struct MlineElement {
    pub offset: f64,
    pub colour: MlineColour,
    pub line_type: String,
}

/// read.ts's MlineStyle: the caps, joints and fill its flags (70) ask for, the fill colour and the elements in order.
#[derive(Clone, Debug)]
pub struct MlineStyle {
    pub name: String,
    pub fill: bool,
    pub miters: bool,
    pub start_square: bool,
    pub start_inner: bool,
    pub start_round: bool,
    pub end_square: bool,
    pub end_inner: bool,
    pub end_round: bool,
    pub fill_colour: MlineColour,
    pub elements: Vec<MlineElement>,
}

/// read.ts's mlineStyleOf: a multiline style read from its MLINESTYLE entry.
pub fn mline_style_of(e: &Entry) -> MlineStyle {
    let mut fill_colour = MlineColour { aci: 256.0, rgb: None };
    let mut elements: Vec<MlineElement> = Vec::new();
    for p in &e.pairs {
        // the fill colour comes before the first element (49); each element's colour and line type follow its offset
        let has_current = !elements.is_empty();
        if p.code == 49.0 {
            elements.push(MlineElement { offset: p.value.parse(), colour: MlineColour { aci: 256.0, rgb: None }, line_type: "BYLAYER".to_string() });
        } else if p.code == 62.0 {
            if has_current {
                let cur = elements.last_mut().expect("an element is there");
                cur.colour = MlineColour { aci: js::round(p.value.parse()), rgb: cur.colour.rgb };
            } else {
                fill_colour.aci = js::round(p.value.parse());
            }
        } else if p.code == 420.0 {
            if has_current {
                let cur = elements.last_mut().expect("an element is there");
                cur.colour = MlineColour { aci: cur.colour.aci, rgb: Some((js::to_int32(js::round(p.value.parse())) & 0xff_ffff) as f64) };
            } else {
                fill_colour.rgb = Some((js::to_int32(js::round(p.value.parse())) & 0xff_ffff) as f64);
            }
        } else if p.code == 6.0 && has_current {
            // ByLayer, ByBlock and Continuous are the names a file gives them in any case: upper case, as the DXF writes them
            let name_text = p.value.text();
            let name = trim(&name_text);
            let special = name.to_uppercase();
            let line_type = if special == "BYLAYER" || special == "BYBLOCK" || special == "CONTINUOUS" { special } else { name.to_string() };
            elements.last_mut().expect("an element is there").line_type = line_type;
        }
    }
    let f = js::to_int32(js::round(num_of(e, 70.0, 0.0)));
    MlineStyle {
        name: trim(&text_at(e, 2.0)).to_string(),
        fill: (f & 1) != 0,
        miters: (f & 2) != 0,
        start_square: (f & 16) != 0,
        start_inner: (f & 32) != 0,
        start_round: (f & 64) != 0,
        end_square: (f & 256) != 0,
        end_inner: (f & 512) != 0,
        end_round: (f & 1024) != 0,
        fill_colour,
        elements,
    }
}

/// An MlineColour as its object: `{ aci, rgb }`, rgb null when the file gives none.
fn colour_value(c: &MlineColour) -> Value {
    Value::Obj(vec![
        ("aci".into(), Value::Num(c.aci)),
        ("rgb".into(), c.rgb.map(Value::Num).unwrap_or(Value::Null)),
    ])
}

/// A MlineStyle as its object, its keys in the order read.ts sets them.
pub fn mline_style_value(s: &MlineStyle) -> Value {
    Value::Obj(vec![
        ("name".into(), Value::Str(s.name.clone())),
        ("fill".into(), Value::Bool(s.fill)),
        ("miters".into(), Value::Bool(s.miters)),
        ("startSquare".into(), Value::Bool(s.start_square)),
        ("startInner".into(), Value::Bool(s.start_inner)),
        ("startRound".into(), Value::Bool(s.start_round)),
        ("endSquare".into(), Value::Bool(s.end_square)),
        ("endInner".into(), Value::Bool(s.end_inner)),
        ("endRound".into(), Value::Bool(s.end_round)),
        ("fillColour".into(), colour_value(&s.fill_colour)),
        (
            "elements".into(),
            Value::Arr(
                s.elements
                    .iter()
                    .map(|el| Value::Obj(vec![("offset".into(), Value::Num(el.offset)), ("colour".into(), colour_value(&el.colour)), ("lineType".into(), Value::Str(el.line_type.clone()))]))
                    .collect(),
            ),
        ),
    ])
}

/// read.ts's dxfMlineStyles: the MLINESTYLE objects of the OBJECTS section by handle, as a Map.
pub fn mline_styles_value(objects: &Ordered<Entry>) -> Value {
    let mut kv: Vec<(Value, Value)> = Vec::new();
    for (handle, e) in objects.iter() {
        if e.kind == "MLINESTYLE" {
            kv.push((Value::Str(handle.clone()), mline_style_value(&mline_style_of(e))));
        }
    }
    Value::Map(kv)
}
