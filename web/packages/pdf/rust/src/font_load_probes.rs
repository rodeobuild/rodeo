//! The module's operations 100 to 119 (lib.rs routes them here): the CMap functions of pdfCMap.ts, and then read.ts's
//! loadFont, compared with the TypeScript by src/pdfFontLoadWasm.check.ts. A CMap comes out as {entries, codes, cids}:
//! entries the flat [key, cid, key, cid, ...] in the Map's order, codes the keys of the probe's bytes, cids each code's CID.
//! The predefined files come in as a Map of name to text (the TypeScript fetches them first); null is a file it can't give.

use crate::file::{Obj, Reader, Ref};
use crate::font_load::load_font;
use crate::predefined::{collection_characters, embedded_cmap, japan1_unicode, latin1_text, parse_cmap, predefined_cmap, CMap};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj as VObj, Value as V};

fn bytes_arg(input: &V, i: usize) -> Result<Vec<u8>, String> {
    match input.at(i) {
        V::Bytes(b) => Ok(b.clone()),
        _ => Err(to_typescript("a probe's bytes")),
    }
}

fn str_arg(v: &V) -> Result<String, String> {
    match v {
        V::Str(s) => Ok(s.clone()),
        _ => Err(to_typescript("a probe's string")),
    }
}

/// The files a probe gives: a Map of name to text (Null or undefined for none).
fn texts_arg(v: &V) -> Result<Vec<(String, Option<String>)>, String> {
    match v {
        V::Null | V::Undefined => Ok(Vec::new()),
        V::Map(kv) => kv
            .iter()
            .map(|(k, t)| match (k, t) {
                (V::Str(k), V::Str(t)) => Ok((k.clone(), Some(t.clone()))),
                _ => Err(to_typescript("a probe's file")),
            })
            .collect(),
        _ => Err(to_typescript("a probe's files")),
    }
}

fn flat(pairs: &[(f64, f64)]) -> V {
    let mut out = Vec::with_capacity(pairs.len() * 2);
    for &(a, b) in pairs {
        out.push(a);
        out.push(b);
    }
    V::Nums(out)
}

/// A CMap as the probes give it, for the probe's bytes: its entries, the codes they read, and each code's CID.
fn cmap_value(cm: &CMap, probe: &[u8]) -> V {
    let codes = cm.codes(probe);
    let cids: Vec<f64> = codes.iter().map(|&k| cm.cid(k)).collect();
    V::Obj(
        VObj::new()
            .set("entries", flat(&cm.entries()))
            .set("codes", V::Nums(codes))
            .set("cids", V::Nums(cids))
            .0,
    )
}

/// The probe operations 100 to 104.
pub fn call(op: u32, input: &V) -> Result<V, String> {
    match op {
        100 => {
            // parseCMap(text, bytes): the CMap of a text (its codes read from the bytes)
            let text = str_arg(input.at(0))?;
            let probe = bytes_arg(input, 1)?;
            Ok(cmap_value(&CMap::Parsed(parse_cmap(&text)), &probe))
        }
        101 => {
            // japan1Unicode(texts): the CID-to-code-point pairs of the Unicode CMap texts given, in the Map's order
            let items = match input.at(0) {
                V::Arr(a) => a,
                _ => return Err(to_typescript("a probe's CMap texts")),
            };
            let maps: Vec<CMap> = items.iter().map(|t| Ok(CMap::Parsed(parse_cmap(&str_arg(t)?)))).collect::<Result<_, String>>()?;
            let refs: Vec<&CMap> = maps.iter().collect();
            let table = japan1_unicode(&refs);
            Ok(flat(&table.iter().map(|(c, u)| (c, *u)).collect::<Vec<_>>()))
        }
        102 => {
            // embeddedCMap(streamBytes, texts, probeBytes): the stream's text read as latin1, its base from texts
            let stream = bytes_arg(input, 0)?;
            let texts = texts_arg(input.at(1))?;
            let probe = bytes_arg(input, 2)?;
            Ok(match embedded_cmap(&latin1_text(&stream), &texts) {
                None => V::Null,
                Some(cm) => cmap_value(&cm, &probe),
            })
        }
        103 => {
            // predefinedCMap(name, texts, probeBytes)
            let name = str_arg(input.at(0))?;
            let texts = texts_arg(input.at(1))?;
            let probe = bytes_arg(input, 2)?;
            Ok(match predefined_cmap(&name, &texts) {
                None => V::Null,
                Some(cm) => cmap_value(&cm, &probe),
            })
        }
        104 => {
            // collectionCharacters(ordering, texts): the CID-to-code-point pairs, or null
            let ordering = str_arg(input.at(0))?;
            let texts = texts_arg(input.at(1))?;
            Ok(match collection_characters(&ordering, &texts) {
                None => V::Null,
                Some(table) => flat(&table.iter().map(|(c, u)| (c, *u)).collect::<Vec<_>>()),
            })
        }
        105 => load_font_probe(input),
        _ => Err(format!("no operation {op}")),
    }
}

/// loadFont of a font object in a file: [file bytes, object number, generation, codes, probe bytes, CMap files]. Each code
/// gives its width and text; a Type 3 font also its matrix, whether it has resources, and each code's procedure's bytes.
fn load_font_probe(input: &V) -> Result<V, String> {
    let file = bytes_arg(input, 0)?;
    let num = match input.at(1) {
        V::Num(n) => *n,
        _ => return Err(to_typescript("a probe's object number")),
    };
    let gen = match input.at(2) {
        V::Num(n) => *n,
        _ => return Err(to_typescript("a probe's generation")),
    };
    let codes: Vec<f64> = match input.at(3) {
        V::Nums(n) => n.clone(),
        V::Arr(a) => a.iter().map(|v| match v {
            V::Num(n) => Ok(*n),
            _ => Err(to_typescript("a probe's code")),
        }).collect::<Result<_, String>>()?,
        _ => return Err(to_typescript("a probe's codes")),
    };
    let probe = bytes_arg(input, 4)?;
    let texts = texts_arg(input.at(5))?;
    let mut r = Reader::new(file);
    r.open()?;
    let dict = match r.get(&Obj::Ref(Ref { num, gen }))? {
        Obj::Dict(d) => d,
        _ => return Err(to_typescript("a probe's font is not a dictionary")),
    };
    let font = load_font(&mut r, &dict, &texts)?;
    let widths: Vec<f64> = codes.iter().map(|&c| font.width(c)).collect::<Result<_, String>>()?;
    let texts_out: Vec<V> = codes
        .iter()
        .map(|&c| font.text(c).map(|t| js::string_from_utf16(&t)))
        .collect::<Result<_, String>>()?;
    let type3 = match &font.type3 {
        None => V::Null,
        Some(t3) => {
            let mut procs = Vec::with_capacity(codes.len());
            for &c in &codes {
                procs.push(match t3.proc(&mut r, c)? {
                    None => V::Null,
                    Some(s) => V::Bytes(r.raw_of(&s).to_vec()),
                });
            }
            V::Obj(
                VObj::new()
                    .set("matrix", V::Nums(t3.matrix.to_vec()))
                    .set("resources", V::Bool(t3.resources.is_some()))
                    .set("procs", V::Arr(procs))
                    .0,
            )
        }
    };
    Ok(V::Obj(
        VObj::new()
            .set("twoByte", V::Bool(font.two_byte))
            .set("codes", match font.codes(&probe) {
                Some(k) => V::Nums(k),
                None => V::Null,
            })
            .set("widths", V::Nums(widths))
            .set("texts", V::Arr(texts_out))
            .set("type3", type3)
            .0,
    ))
}
