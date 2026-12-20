//! The module's operations 40 to 49 (lib.rs routes them here): the font functions of read.ts and pdfFont.ts, compared with
//! the TypeScript by src/pdfFontWasm.check.ts. Texts come out as strings (lone surrogates kept); a dictionary is
//! {dict: [[key, value], ...]} in, and each object is in probes.rs's form.

use crate::cmap::read_cmap;
use crate::file::{Dict, Obj, Reader};
use crate::font::{byte_codes, parse_font_program, run_box, win_ansi, FontProgram, Names, TrueType};
use crate::glyphs::glyph_char;
use crate::probes::obj_of;
use crate::standard::{encoding_names, standard_face, Base};
use crate::tables::STANDARD_WIDTHS;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj as VObj, Value as V};
use std::rc::Rc;

fn bytes_arg(input: &V, i: usize) -> Result<Vec<u8>, String> {
    match input.at(i) {
        V::Bytes(b) => Ok(b.clone()),
        _ => Err(to_typescript("a probe's bytes")),
    }
}

fn str_arg(v: &V) -> Result<Option<String>, String> {
    match v {
        V::Str(s) => Ok(Some(s.clone())),
        V::Null | V::Undefined => Ok(None),
        _ => Err(to_typescript("a probe's string")),
    }
}

fn text_value(units: &[u16]) -> V {
    js::string_from_utf16(units)
}

fn num_arg(v: &V) -> Result<f64, String> {
    match v {
        V::Num(n) => Ok(*n),
        _ => Err(to_typescript("a probe's number")),
    }
}

/// A probe's object as read.ts's Obj: a dictionary is {dict: [[key, value], ...]}, anything else as probes.rs gives it.
fn obj_in(v: &V) -> Obj {
    match v {
        V::Obj(kv) => {
            if let Some((_, V::Arr(pairs))) = kv.iter().find(|(k, _)| k.as_str() == "dict") {
                let mut d = Dict::new();
                for p in pairs {
                    if let V::Arr(kvp) = p {
                        if let (Some(V::Str(k)), Some(val)) = (kvp.first(), kvp.get(1)) {
                            d.set(k.clone(), obj_in(val));
                        }
                    }
                }
                return Obj::Dict(Rc::new(d));
            }
            obj_of(v)
        }
        V::Arr(a) => Obj::Arr(Rc::new(a.iter().map(obj_in).collect())),
        _ => obj_of(v),
    }
}

fn names_value(names: &Names) -> V {
    V::Arr(names.iter().map(|n| match n {
        Some(s) => V::Str(s.clone()),
        None => V::Null,
    }).collect())
}

fn truetype_value(tt: &TrueType) -> Result<V, String> {
    // each code's glyph, advance and Unicode code point, for the codes a font's text reads (0 to 255)
    let mut rows = Vec::new();
    for code in 0..256u32 {
        let g = tt.glyph(code as f64);
        let adv = match tt.advance(g)? {
            Some(a) => V::Num(a),
            None => V::Null,
        };
        let uni = match tt.unicode(g) {
            Some(u) => V::Num(u),
            None => V::Null,
        };
        rows.push(V::Arr(vec![V::Num(code as f64), V::Num(g), adv, uni]));
    }
    Ok(V::Obj(
        VObj::new()
            .set("unitsPerEm", V::Num(tt.units_per_em))
            .set("hasUnicode", V::Bool(tt.has_unicode))
            .set("rows", V::Arr(rows))
            .0,
    ))
}

/// The operations 40 to 49.
pub fn call(op: u32, input: &V) -> Result<V, String> {
    match op {
        40 => {
            // glyphChar(name), the text a glyph name stands for ("" when none)
            let name = str_arg(input.at(0))?.ok_or_else(|| to_typescript("a probe's glyph name"))?;
            Ok(text_value(&glyph_char(&name)?))
        }
        41 => {
            // readCMap(bytes): [code, text] in the map's order
            let data = bytes_arg(input, 0)?;
            let map = read_cmap(&data)?;
            Ok(V::Arr(map.iter().map(|(c, t)| V::Arr(vec![V::Num(c), text_value(t)])).collect()))
        }
        42 => {
            // standardFace(base): {family, key} or null
            let base = str_arg(input.at(0))?;
            Ok(match standard_face(base.as_deref()) {
                None => V::Null,
                Some(f) => V::Obj(VObj::new().set("family", V::Str(f.family.to_string())).set("key", V::Str(f.key.to_string())).0),
            })
        }
        43 => {
            // standardWidthTable(key): [name, width] in the Map's order (a repeated name keeps its first place, its last width)
            let key = str_arg(input.at(0))?.ok_or_else(|| to_typescript("a probe's face key"))?;
            let Some((_, toks)) = STANDARD_WIDTHS.iter().find(|(k, _)| *k == key.as_str()) else {
                return Ok(V::Arr(Vec::new()));
            };
            let mut order: Vec<(&str, f64)> = Vec::new();
            let mut i = 0;
            while i + 1 < toks.len() {
                let w = js::to_number(toks[i + 1]);
                match order.iter_mut().find(|(n, _)| *n == toks[i]) {
                    Some(slot) => slot.1 = w,
                    None => order.push((toks[i], w)),
                }
                i += 2;
            }
            Ok(V::Arr(order.into_iter().map(|(n, w)| V::Arr(vec![V::Str(n.to_string()), V::Num(w)])).collect()))
        }
        44 => {
            // encodingNames(enc, family, fallback, builtIn): the 256 names (null for none); fallback 0 standard, 1 WinAnsi,
            // 2 MacRoman; builtIn an array of names or null
            let enc = obj_in(input.at(0));
            let family = str_arg(input.at(1))?;
            let fallback = match input.at(2) {
                V::Num(n) if *n == 1.0 => Base::WinAnsi,
                V::Num(n) if *n == 2.0 => Base::MacRoman,
                _ => Base::Standard,
            };
            let built: Option<Names> = match input.at(3) {
                V::Arr(a) => Some(
                    a.iter()
                        .map(|v| match v {
                            V::Str(s) => Some(s.clone()),
                            _ => None,
                        })
                        .collect(),
                ),
                _ => None,
            };
            let mut r = Reader::new(Vec::new());
            let names = encoding_names(&mut r, &enc, family.as_deref(), fallback, built.as_deref())?;
            Ok(names_value(&names))
        }
        45 => {
            // parseFontProgram(bytes): null, or the program's kind with its names (and glyphs, font)
            let data = bytes_arg(input, 0)?;
            Ok(match parse_font_program(&data)? {
                None => V::Null,
                Some(FontProgram::TrueType(tt)) => V::Obj(VObj::new().set("kind", V::Str("truetype".into())).set("font", truetype_value(&tt)?).0),
                Some(FontProgram::Type1 { names }) => V::Obj(
                    VObj::new()
                        .set("kind", V::Str("type1".into()))
                        .set("names", names.as_ref().map_or(V::Null, names_value))
                        .0,
                ),
                Some(FontProgram::Cff { names, glyphs, font }) => V::Obj(
                    VObj::new()
                        .set("kind", V::Str("cff".into()))
                        .set("names", names.as_ref().map_or(V::Null, names_value))
                        .set("glyphs", glyphs.as_ref().map_or(V::Null, names_value))
                        .set("font", match &font {
                            Some(tt) => truetype_value(tt)?,
                            None => V::Null,
                        })
                        .0,
                ),
            })
        }
        46 => {
            // winAnsi(code)
            let code = match input {
                V::Nums(n) => n.first().copied().ok_or_else(|| to_typescript("a probe's code"))?,
                _ => num_arg(input.at(0))?,
            };
            Ok(text_value(&win_ansi(code as u32)))
        }
        47 => {
            // runBox(start, end, angle, size): [x0, y0, x1, y1]
            let pt = |v: &V| -> Result<(f64, f64), String> {
                match v {
                    V::Nums(n) if n.len() == 2 => Ok((n[0], n[1])),
                    V::Arr(a) if a.len() == 2 => Ok((num_arg(&a[0])?, num_arg(&a[1])?)),
                    _ => Err(to_typescript("a probe's point")),
                }
            };
            let start = pt(input.at(0))?;
            let end = pt(input.at(1))?;
            let b = run_box(start, end, num_arg(input.at(2))?, num_arg(input.at(3))?);
            Ok(V::Nums(b.to_vec()))
        }
        48 => {
            // byteCodes(bytes, twoByte)
            let data = bytes_arg(input, 0)?;
            let two = matches!(input.at(1), V::Bool(true));
            Ok(V::Nums(byte_codes(&data, two)))
        }
        _ => Err(format!("no operation {op}")),
    }
}
