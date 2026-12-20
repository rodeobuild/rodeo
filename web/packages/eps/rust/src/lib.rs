//! @rodeo.build/eps in Rust: the EPS reader (../src/read.ts), the picture routines the writer uses (../src/epsPicture.ts) and the
//! writer (../src/write.ts with epsPreview.ts), step for step, so they give the TypeScript's values exactly, faster. Built to
//! WebAssembly as ../eps.wasm (`npx tsx scripts/rust.ts build eps`), where operation 0 reads [bytes] (readEps), 1 [bytes]
//! (epsiGrey), 2 [bytes] (psPicture), 3 [bytes] (ascii85) and 4 [page, title, date] (pageEps); as an rlib, `read_eps` and
//! friends give the same values to Rust programs.

pub mod latin1;
pub mod picture;
pub mod preview;
pub mod read;
pub mod write;

use rodeo_format::{js, Obj, Value};

use write::{Font, Page, U};

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 readEps, 1 epsiGrey, 2 psPicture, 3 ascii85, 4 pageEps.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    if op == 4 {
        return page_eps(&input);
    }
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    match op {
        0 => read::read_eps(bytes),
        1 => Ok(read::epsi_grey(bytes).unwrap_or(Value::Null)),
        2 => Ok(picture::ps_picture(bytes).unwrap_or(Value::Null)),
        3 => Ok(Value::Str(picture::ascii85(bytes))),
        _ => Err(format!("no operation {op}")),
    }
}

/// A string's units: a JavaScript string the module was handed (Str, or Str16 with a lone surrogate).
fn units(v: &Value) -> Result<U, String> {
    match v {
        Value::Str(s) => Ok(s.encode_utf16().collect()),
        Value::Str16(u) => Ok(u.clone()),
        _ => Err(write::handed()),
    }
}

/// A DrawnPage (pdf/write's), read as the TypeScript's pageEps does. A field of another shape is the TypeScript's to read.
fn page_of(v: &Value) -> Result<Page, String> {
    let num = |x: &Value| x.as_f64().ok_or_else(write::handed);
    let mut states = std::collections::HashMap::new();
    for (k, d) in v.get("states").entries() {
        states.insert(units(k)?, units(d)?);
    }
    let mut fonts: Vec<(U, Font)> = Vec::new();
    for (k, spec) in v.get("fonts").entries() {
        let font = match spec.get("kind").as_str() {
            Some("simple") => {
                let mut names = Vec::new();
                match spec.get("names") {
                    Value::Arr(items) => {
                        for item in items {
                            names.push(match item {
                                Value::Null | Value::Undefined => None,
                                other => Some(units(other)?),
                            });
                        }
                    }
                    _ => return Err(write::handed()),
                }
                Font::Simple { face: units(spec.get("face"))?, names }
            }
            Some("cid") => Font::Cid,
            Some("symbol") => Font::Symbol,
            _ => return Err(write::handed()),
        };
        fonts.push((units(k)?, font));
    }
    let mut pictures = std::collections::HashMap::new();
    for (k, b) in v.get("pictures").entries() {
        match b {
            Value::Bytes(bytes) => {
                pictures.insert(units(k)?, bytes.clone());
            }
            _ => return Err(write::handed()),
        }
    }
    let unwritten = match v.get("unwritten") {
        Value::Undefined | Value::Null => 0.0,
        other => num(other)?,
    };
    Ok(Page {
        width: num(v.get("width"))?,
        height: num(v.get("height"))?,
        content: units(v.get("content"))?,
        states,
        images: num(v.get("images"))?,
        fonts,
        unwritten,
        pictures,
    })
}

/// Operation 4: pageEps(page, title, date) as { parts, imagesLeftOut, charactersLeftOut }.
fn page_eps(input: &Value) -> Result<Value, String> {
    let page = page_of(input.at(0))?;
    let title = units(input.at(1))?;
    let date = units(input.at(2))?;
    let date = String::from_utf16_lossy(&date);
    let eps = write::page_eps(&page, &title, &date)?;
    let parts = Value::Arr(eps.parts.iter().map(|p| js::string_from_utf16(p)).collect());
    Ok(Obj::new().set("parts", parts).set("imagesLeftOut", eps.images_left_out).set("charactersLeftOut", eps.chars_left_out).into())
}

rodeo_format::exports!(call);
