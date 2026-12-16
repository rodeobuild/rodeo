//! The probes of slice 2e part 4 (lib.rs routes operations 135 to 137 here), compared with the TypeScript Painter in
//! src/pdfPainterAnnotationsWasm.check.ts. Each opens a made-up PDF file (the bytes come in), reads the objects the
//! probe names, and returns what the method left in the Painter's fields and what its draw stand-in was asked to draw.
//!
//! The stand-in draw (the same on both sides) records each call (its bytes, its resources' keys, its state's ctm, base,
//! uncoloured and fill, and its depth), then acts on the content's first byte:
//!   'P' pushes a path; 'M' sets the Type 3 state's masked flag; 'S' counts one thing skipped (kind "stand-in");
//!   'T' counts one Type 3 thing skipped (kind "stand-in type 3"); 'X' fails with "stand-in refused";
//!   'R' followed by a digit d paints one glyph of the probe's font d (code 0, the state's ctm) by paintType3, nested;
//!   anything else does nothing.
//!   135 [bytes, texts|null, fonts: [dictNumber], glyphs: flat [fontIndex, code, six...], state: {ctm, fill, uncoloured},
//!        res|null, depth, pre: {glyphs, active: [fontIndex], masked}]: paintType3; returns ran, the Type 3 counters, the
//!        page's skipped, the paths and pictures counts, masked, and what the stand-in drew
//!   136 [bytes, list: objectNumber | [objectNumber], base, res|null, form: {dr: dictNumber|null, needAppearances}]:
//!        annotations; returns the fields, the texts count, the skipped, the Type 3 counters and what the stand-in drew
//!   137 [bytes, value, da|null, x0, y0, h, form, base]: fieldText; the same result as 136
//! Pairs of [kind, count] stand for a record in its insertion order. A reference is a number (the object's number).

use std::cell::RefCell;
use std::rc::Rc;

use crate::file::{Dict, Obj, Ref, Reader};
use crate::font_load::Font;
use crate::geometry::{BBox, M6};
use crate::painter::{gray, start_state, GState, PdfColor, PdfField, PdfPath, Painter};
use crate::painter::DrawFn;
use crate::painter_annotations::{FormInfo, Type3Glyph};
use crate::page_parts::OptionalContent;
use crate::util::handed;
use rodeo_format::{Obj as VObj, Value as V};

thread_local! {
    /// the stand-in's record of its calls, in order (cleared before each probe)
    static DRAWN: RefCell<Vec<V>> = const { RefCell::new(Vec::new()) };
    /// the fonts a probe names, for the stand-in's nested glyph runs (cleared before each probe)
    static FONTS: RefCell<Vec<Rc<Font>>> = const { RefCell::new(Vec::new()) };
}

/// The stand-in draw (see the top of this file).
fn stand_in(p: &mut Painter<'_>, data: &[u8], res: Option<&Dict>, gs: &GState, depth: usize) -> Result<(), String> {
    let res_keys = match res {
        None => V::Null,
        Some(d) => V::Arr(d.entries.iter().map(|(k, _)| V::Str(k.clone())).collect()),
    };
    let fill = match gs.fill {
        None => V::Null,
        Some(c) => V::Obj(VObj::new().set("r", V::Num(c.r)).set("g", V::Num(c.g)).set("b", V::Num(c.b)).0),
    };
    let rec = VObj::new()
        .set("bytes", V::Bytes(data.to_vec()))
        .set("res", res_keys)
        .set("ctm", V::Nums(gs.ctm.to_vec()))
        .set("base", V::Nums(gs.base.to_vec()))
        .set("uncoloured", V::Bool(gs.uncoloured))
        .set("fill", fill)
        .set("depth", V::Num(depth as f64));
    DRAWN.with(|d| d.borrow_mut().push(V::Obj(rec.0)));
    match data.first().copied() {
        Some(b'P') => p.paths.push(PdfPath {
            subpaths: Vec::new(),
            stroke: None,
            fill: Some(gray(0.0)),
            width: 0.0,
            dashes: Vec::new(),
            cap: 0.0,
            join: 0.0,
            miter: 10.0,
            layer: None,
            fill_opacity: None,
            stroke_opacity: None,
            gradient: None,
        }),
        Some(b'M') => p.t3.masked = true,
        Some(b'S') => p.skip("stand-in", 1.0),
        Some(b'T') => p.skip_type3("stand-in type 3"),
        Some(b'X') => return Err("stand-in refused".to_string()),
        Some(b'R') => {
            let d = data.get(1).copied().unwrap_or(0);
            if !d.is_ascii_digit() {
                return Ok(());
            }
            let font = FONTS.with(|f| f.borrow().get((d - b'0') as usize).cloned());
            let Some(font) = font else {
                return Err("stand-in: no font".to_string());
            };
            let glyphs = vec![Type3Glyph { font, code: 0.0, ctm: gs.ctm }];
            p.paint_type3(&glyphs, gs, res, depth, stand_in as DrawFn)?;
        }
        _ => {}
    }
    Ok(())
}

fn items(v: &V) -> Result<&[V], String> {
    v.as_arr().ok_or_else(handed)
}

fn num(v: &V) -> Result<f64, String> {
    v.as_f64().ok_or_else(handed)
}

pub fn nums(v: &V) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(handed)
}

pub fn six(v: &V) -> Result<M6, String> {
    let n = nums(v)?;
    if n.len() != 6 {
        return Err(handed());
    }
    Ok([n[0], n[1], n[2], n[3], n[4], n[5]])
}

pub fn bytes(v: &V) -> Result<Vec<u8>, String> {
    v.as_bytes().map(|b| b.to_vec()).ok_or_else(handed)
}

fn reader_of(v: &V) -> Result<Reader, String> {
    let mut r = Reader::new(bytes(v)?);
    r.open()?;
    Ok(r)
}

/// A dictionary the probe names by its object number (null for none).
fn dict_of(r: &mut Reader, v: &V) -> Result<Option<Rc<Dict>>, String> {
    match v {
        V::Null | V::Undefined => Ok(None),
        _ => {
            let n = num(v)?;
            match r.get(&Obj::Ref(Ref { num: n, gen: 0.0 }))? {
                Obj::Dict(d) => Ok(Some(d)),
                _ => Err(handed()),
            }
        }
    }
}

/// The texts of a probe: a list of [name, text] (the predefined CMap files), or null.
pub fn texts_of(v: &V) -> Result<Vec<(String, Option<String>)>, String> {
    match v {
        V::Null | V::Undefined => Ok(Vec::new()),
        _ => {
            let mut out = Vec::new();
            for pair in items(v)? {
                let p = items(pair)?;
                let n = p.first().and_then(|x| x.as_str()).ok_or_else(handed)?.to_string();
                let t = p.get(1).and_then(|x| x.as_str()).ok_or_else(handed)?.to_string();
                out.push((n, Some(t)));
            }
            Ok(out)
        }
    }
}

/// A string of the probe as UTF-16 units (a JavaScript string).
fn units(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

fn num_v(x: f64) -> V {
    V::Num(x)
}

pub fn pairs_value(list: &[(String, f64)]) -> V {
    V::Arr(list.iter().map(|(k, v)| V::Arr(vec![V::Str(k.clone()), V::Num(*v)])).collect())
}

fn box_value(b: &BBox) -> V {
    V::Obj(VObj::new().set("x0", num_v(b.x0)).set("y0", num_v(b.y0)).set("x1", num_v(b.x1)).set("y1", num_v(b.y1)).0)
}

pub fn fields_value(list: &[PdfField]) -> V {
    V::Arr(
        list.iter()
            .map(|f| {
                V::Obj(
                    VObj::new()
                        .set("name", V::Str16(f.name.clone()))
                        .set("value", match &f.value {
                            None => V::Null,
                            Some(v) => V::Str16(v.clone()),
                        })
                        .set("box", box_value(&f.bbox))
                        .set("drawn", V::Bool(f.drawn))
                        .0,
                )
            })
            .collect(),
    )
}

/// The Type 3 counters and the page's skipped record, as the probes return them.
fn counters_value(p: &Painter<'_>) -> Vec<(&'static str, V)> {
    vec![
        ("fields", fields_value(&p.fields)),
        ("texts", V::Num(p.texts.len() as f64)),
        ("paths", V::Num(p.paths.len() as f64)),
        ("pictures", V::Num(p.pictures.len() as f64)),
        ("skipped", pairs_value(&p.skipped)),
        ("type3Glyphs", V::Num(p.t3.glyphs as f64)),
        ("type3Skipped", pairs_value(&p.t3.skipped)),
        ("masked", V::Bool(p.t3.masked)),
    ]
}

fn drawn_value() -> V {
    DRAWN.with(|d| V::Arr(d.borrow().clone()))
}

fn finish(mut fields: Vec<(&'static str, V)>) -> V {
    let mut o = VObj::new();
    for (k, v) in fields.drain(..) {
        o = o.set(k, v);
    }
    V::Obj(o.0)
}

/// The form the probe gives: its /DR dictionary (or null) and whether it needs appearances.
fn form_of(r: &mut Reader, v: &V) -> Result<FormInfo, String> {
    let dr = dict_of(r, v.get("dr"))?;
    let need = v.get("needAppearances").as_bool().ok_or_else(handed)?;
    Ok(FormInfo { dr: dr.map(|d| (*d).clone()), need_appearances: need })
}

pub fn call(op: u32, input: &V) -> Result<V, String> {
    match op {
        135 => {
            let mut r = reader_of(input.at(0))?;
            let texts = texts_of(input.at(1))?;
            let mut font_dicts: Vec<Rc<Dict>> = Vec::new();
            for n in nums(input.at(2))? {
                match r.get(&Obj::Ref(Ref { num: n, gen: 0.0 }))? {
                    Obj::Dict(d) => font_dicts.push(d),
                    _ => return Err(handed()),
                }
            }
            let flat = nums(input.at(3))?;
            let state = input.at(4);
            let st_ctm = six(state.get("ctm"))?;
            let fill = match state.get("fill") {
                V::Null | V::Undefined => None,
                f => {
                    let c = nums(f)?;
                    Some(PdfColor { r: c[0], g: c[1], b: c[2] })
                }
            };
            let uncoloured = state.get("uncoloured").as_bool().ok_or_else(handed)?;
            let res = dict_of(&mut r, input.at(5))?;
            let depth = num(input.at(6))? as usize;
            let pre = input.at(7);
            let pre_glyphs = num(pre.get("glyphs"))?;
            let pre_active: Vec<f64> = nums(pre.get("active"))?;
            let pre_masked = pre.get("masked").as_bool().ok_or_else(handed)?;
            let mut p = Painter::new(&mut r, OptionalContent::default(), true);
            let mut loaded: Vec<Rc<Font>> = Vec::new();
            for d in &font_dicts {
                loaded.push(p.font(d, &texts)?);
            }
            p.t3.glyphs = pre_glyphs as usize;
            p.t3.masked = pre_masked;
            for idx in pre_active {
                let f = loaded.get(idx as usize).ok_or_else(handed)?;
                if let Some(t3) = &f.type3 {
                    p.t3.active.insert(t3.key());
                }
            }
            let mut glyphs = Vec::new();
            for chunk in flat.chunks(8) {
                if chunk.len() != 8 {
                    return Err(handed());
                }
                let font = loaded.get(chunk[0] as usize).ok_or_else(handed)?;
                glyphs.push(Type3Glyph {
                    font: Rc::clone(font),
                    code: chunk[1],
                    ctm: [chunk[2], chunk[3], chunk[4], chunk[5], chunk[6], chunk[7]],
                });
            }
            let gs = {
                let mut g = start_state(st_ctm);
                g.fill = fill;
                g.uncoloured = uncoloured;
                g
            };
            DRAWN.with(|d| d.borrow_mut().clear());
            FONTS.with(|f| *f.borrow_mut() = loaded.clone());
            let ran = p.paint_type3(&glyphs, &gs, res.as_deref(), depth, stand_in as DrawFn)?;
            let mut out = vec![("ran", V::Num(ran as f64))];
            out.push(("type3Glyphs", V::Num(p.t3.glyphs as f64)));
            out.push(("type3Skipped", pairs_value(&p.t3.skipped)));
            out.push(("skipped", pairs_value(&p.skipped)));
            out.push(("paths", V::Num(p.paths.len() as f64)));
            out.push(("pictures", V::Num(p.pictures.len() as f64)));
            out.push(("masked", V::Bool(p.t3.masked)));
            out.push(("drawn", drawn_value()));
            Ok(finish(out))
        }
        136 => {
            let mut r = reader_of(input.at(0))?;
            // a number is the array's object; a list of numbers is the references of the annotations themselves
            let list = match input.at(1) {
                V::Num(n) => Obj::Ref(Ref { num: *n, gen: 0.0 }),
                v => Obj::Arr(Rc::new(nums(v)?.into_iter().map(|n| Obj::Ref(Ref { num: n, gen: 0.0 })).collect())),
            };
            let base = six(input.at(2))?;
            let res = dict_of(&mut r, input.at(3))?;
            let form = form_of(&mut r, input.at(4))?;
            let mut p = Painter::new(&mut r, OptionalContent::default(), true);
            DRAWN.with(|d| d.borrow_mut().clear());
            FONTS.with(|f| f.borrow_mut().clear());
            p.annotations(&list, base, res.as_deref(), &form, stand_in as DrawFn)?;
            let mut out = counters_value(&p);
            out.push(("drawn", drawn_value()));
            Ok(finish(out))
        }
        137 => {
            let mut r = reader_of(input.at(0))?;
            let value = units(input.at(1).as_str().ok_or_else(handed)?);
            let da = match input.at(2) {
                V::Null | V::Undefined => None,
                v => Some(units(v.as_str().ok_or_else(handed)?)),
            };
            let x0 = num(input.at(3))?;
            let y0 = num(input.at(4))?;
            let h = num(input.at(5))?;
            let form = form_of(&mut r, input.at(6))?;
            let base = six(input.at(7))?;
            let mut p = Painter::new(&mut r, OptionalContent::default(), true);
            DRAWN.with(|d| d.borrow_mut().clear());
            FONTS.with(|f| f.borrow_mut().clear());
            p.field_text(&value, da.as_deref(), x0, y0, h, &form, base, stand_in as DrawFn)?;
            let mut out = counters_value(&p);
            out.push(("drawn", drawn_value()));
            Ok(finish(out))
        }
        _ => Err(format!("no operation {op}")),
    }
}
