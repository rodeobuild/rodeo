//! @rodeo.build/svg in Rust: the SVG reader (../src/read.ts) step for step, so it gives the TypeScript's drawing exactly,
//! faster. Built to WebAssembly as ../svg.wasm (`npx tsx scripts/rust.ts build svg`).
//!
//! parseSvg and parseSvgReport (operations 0 and 1) read the whole file here, and index.ts routes both; the other
//! operations are the parts' own functions (units, matrices, path data, colours, CSS), for the checks
//! (src/svgWasm.check.ts) to compare with read.ts's one by one, and the writer (30, probe only: slower than the
//! TypeScript). 38 and 39 time format's wire alone (38 decodes the input and gives null, 39 gives the input back),
//! for web/scripts/writer-copy-in.ts.

pub mod colour;
pub mod colour_names;
pub mod css;
pub mod geom;
pub mod path;
pub mod path_text;
pub mod paint;
pub mod reader;
pub mod render;
pub mod shapes;
pub mod svg_image;
pub mod units;
/// the writer (svgFromGather) lives in the vwx crate, so vwx.wasm can write a drawing it holds (svg_held.rs) with it
pub use rodeo_vwx::svg_write as write;

use colour::Colour;
use geom::{ViewBox, M, P};
use path::{Op, Sub};
use rodeo_format::{Obj, Value};

fn pt(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn sub_value(s: &Sub) -> Value {
    let ops: Vec<Value> = s
        .ops
        .iter()
        .map(|op| match *op {
            Op::L { p } => Value::from(Obj::new().set("k", "L").set("p", pt(p))),
            Op::C { p1, p2, p } => Value::from(Obj::new().set("k", "C").set("p1", pt(p1)).set("p2", pt(p2)).set("p", pt(p))),
            Op::A { cx, cy, rx, ry, phi, t1, dt, p } => Value::from(
                Obj::new()
                    .set("k", "A")
                    .set("cx", cx)
                    .set("cy", cy)
                    .set("rx", rx)
                    .set("ry", ry)
                    .set("phi", phi)
                    .set("t1", t1)
                    .set("dt", dt)
                    .set("p", pt(p)),
            ),
        })
        .collect();
    Value::from(Obj::new().set("start", pt(s.start)).set("ops", ops).set("closed", s.closed))
}

fn opt_str(v: &Option<String>) -> Value {
    match v {
        Some(s) => Value::from(s.as_str()),
        None => Value::Null,
    }
}

fn simple_value(s: &css::Simple) -> Value {
    let attrs: Vec<Value> = s
        .attrs
        .iter()
        .map(|(n, v)| Value::from(Obj::new().set("name", n.as_str()).set("value", opt_str(v))))
        .collect();
    Value::from(
        Obj::new()
            .set("tag", opt_str(&s.tag))
            .set("id", opt_str(&s.id))
            .set("classes", s.classes.iter().map(|c| Value::from(c.as_str())).collect::<Vec<Value>>())
            .set("attrs", attrs)
            .set("spec", s.spec),
    )
}

fn complex_value(c: &css::Complex) -> Value {
    let links: Vec<Value> = c
        .links
        .iter()
        .map(|l| Value::from(Obj::new().set("simple", simple_value(&l.simple)).set("combinator", l.combinator)))
        .collect();
    Value::from(Obj::new().set("links", links).set("spec", c.spec))
}

/// The text of a parseSvg input (a string, or the bytes of a gzip file, unpacked) and its pictures.
fn svg_input(input: &Value) -> Result<(String, Vec<(String, Vec<u8>)>), String> {
    let items = input.as_arr().ok_or("parseSvg takes [text, images]")?;
    let text = match items.first() {
        Some(Value::Str(s)) => s.clone(),
        // a string with a lone surrogate has no UTF-8 form: read.ts reads it
        Some(Value::Str16(_)) => return Err(rodeo_format::wasm::to_typescript("a lone surrogate in the text")),
        Some(Value::Bytes(b)) => {
            // a gzip stream gunzip refuses is refused by index.ts's gunzip too, with its own message
            let raw = if b.len() >= 2 && b[0] == 0x1f && b[1] == 0x8b {
                rodeo_codecs::gzip::gunzip(b).map_err(|_| rodeo_format::wasm::to_typescript("a gzip stream the module refuses"))?
            } else {
                b.clone()
            };
            // as TextDecoder decodes: a leading byte-order mark dropped, bad bytes as U+FFFD
            rodeo_format::js::decode_utf8(&raw)
        }
        _ => return Err("parseSvg takes the text of the file".into()),
    };
    let mut images = Vec::new();
    for pair in items.get(1).and_then(|v| v.as_arr()).unwrap_or(&[]) {
        if let Some([Value::Str(name), Value::Bytes(data)]) = pair.as_arr() {
            images.push((name.clone(), data.clone()));
        }
    }
    Ok((text, images))
}

fn counts_value(c: &css::Counts) -> Value {
    let mut o = Obj::new();
    for (k, v) in &c.0 {
        o = o.set(k.clone(), *v);
    }
    Value::from(o)
}

/// The elements of a document in order, each with whether the selector matches it (its ancestors root first).
fn match_walk<'a>(n: &'a rodeo_codecs::xml::XmlNode, anc: &mut Vec<&'a rodeo_codecs::xml::XmlNode>, c: &css::Complex, out: &mut Vec<Value>) {
    out.push(Value::Bool(css::matches_complex(c, n, anc)));
    anc.push(n);
    for ch in &n.children {
        match_walk(ch, anc, c, out);
    }
    anc.pop();
}

fn opt_num(v: Option<f64>) -> Value {
    match v {
        Some(x) => Value::Num(x),
        None => Value::Null,
    }
}

/// The number at `i` of an array of numbers, which comes as a plain number[] (Nums) or as an array (Arr); NaN past its end.
fn num_at(v: &Value, i: usize) -> f64 {
    match v {
        Value::Nums(a) => a.get(i).copied().unwrap_or(f64::NAN),
        Value::Arr(a) => a.get(i).and_then(Value::as_f64).unwrap_or(f64::NAN),
        _ => f64::NAN,
    }
}

fn m_of(v: &Value) -> M {
    [num_at(v, 0), num_at(v, 1), num_at(v, 2), num_at(v, 3), num_at(v, 4), num_at(v, 5)]
}

/// The module's operations, for @rodeo.build/format's wasm.ts. The parts already ported, each as its TypeScript function:
/// 2 parseTransform(raw), 3 lengthPx(raw, ref, em), 4 viewBoxMatrix([x, y, w, h], w, h, par), 5 fraction(raw),
/// 6 parsePath(d), 7 flatten of parsePath(d), 8 circleArc of parsePath(d) under the matrix m.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        2 => {
            let m = geom::parse_transform(input.as_str());
            Ok(Value::Nums(m.to_vec()))
        }
        3 => {
            let raw = input.at(0).as_str();
            let r = units::length_px(raw, input.at(1).as_f64().unwrap_or(f64::NAN), input.at(2).as_f64().unwrap_or(f64::NAN));
            Ok(opt_num(r))
        }
        4 => {
            let v = input.at(0);
            let vb = ViewBox {
                x: num_at(v, 0),
                y: num_at(v, 1),
                w: num_at(v, 2),
                h: num_at(v, 3),
            };
            let w = input.at(1).as_f64().unwrap_or(f64::NAN);
            let h = input.at(2).as_f64().unwrap_or(f64::NAN);
            let par = input.at(3).as_str().unwrap_or("");
            Ok(Value::Nums(geom::view_box_matrix(vb, w, h, par).to_vec()))
        }
        5 => Ok(opt_num(units::fraction(input.as_str()))),
        6 => Ok(Value::Arr(path::parse_path(input.as_str().unwrap_or("")).iter().map(sub_value).collect())),
        7 => {
            let subs = path::parse_path(input.as_str().unwrap_or(""));
            let all: Vec<Value> = subs
                .iter()
                .map(|s| Value::Arr(path::flatten(s).into_iter().map(pt).collect()))
                .collect();
            Ok(Value::Arr(all))
        }
        8 => {
            let subs = path::parse_path(input.at(0).as_str().unwrap_or(""));
            let m = m_of(input.at(1));
            let all: Vec<Value> = subs
                .iter()
                .map(|s| match path::circle_arc(s, m) {
                    Some(a) => Value::from(
                        Obj::new()
                            .set("center", pt(a.center))
                            .set("radius", a.radius)
                            .set("start", a.start)
                            .set("sweep", a.sweep),
                    ),
                    None => Value::Null,
                })
                .collect();
            Ok(Value::Arr(all))
        }
        10 => Ok(match colour::parse_color(input.as_str().unwrap_or("")) {
            None => Value::Null,
            Some(Colour::Current) => Value::from("current"),
            Some(Colour::Rgba(c)) => Value::from(Obj::new().set("rgb", c.rgb as f64).set("alpha", c.alpha)),
        }),
        // 20 the reader's style table for every element, in document order: [text]
        20 => {
            use reader::{decl_get, paint_value, style_value, PaintGeo};
            let mut notes = css::Counts::default();
            let root = reader::read_root(input.as_str().unwrap_or(""), &mut notes)?;
            let mut rd = reader::set_up(&root, notes);
            let geo = PaintGeo { m: geom::ID, bx: Some(geom::Bx { x0: 0.0, y0: 0.0, x1: 10.0, y1: 5.0 }) };
            let mut rows = Vec::new();
            for i in 0..rd.doc.nodes.len() {
                let decl = rd.decl_of(i);
                let style = rd.style_of(&reader::initial_style(), &decl);
                let color = decl_get(&decl, "color").unwrap_or("black").to_string();
                let fill = match decl_get(&decl, "fill") {
                    None => Value::Null,
                    Some(f) => paint_value(rd.paint_of(f, &color, Some(&geo))),
                };
                let stroke = match decl_get(&decl, "stroke") {
                    None => Value::Null,
                    Some(st) => paint_value(rd.paint_of(st, &color, None)),
                };
                let dash = rd.dash_of(decl_get(&decl, "stroke-dasharray").unwrap_or("none"), 2.0).unwrap_or(Value::Null);
                let pairs: Vec<Value> = decl.iter().map(|(k, v)| Value::Arr(vec![Value::from(k.as_str()), Value::from(v.as_str())])).collect();
                rows.push(Value::from(Obj::new().set("decls", pairs).set("style", style_value(&style)).set("fill", fill).set("stroke", stroke).set("dash", dash)));
            }
            Ok(Value::from(Obj::new().set("rows", rows).set("notes", counts_value(&rd.notes))))
        }
        // 9 the compute alone: parsePath(d) as a flat number[] of each segment's end point (no objects), for timing
        9 => {
            let subs = path::parse_path(input.as_str().unwrap_or(""));
            let mut flat = Vec::new();
            for s in &subs {
                for op in &s.ops {
                    let p = match *op {
                        Op::L { p } | Op::C { p, .. } | Op::A { p, .. } => p,
                    };
                    flat.push(p.x);
                    flat.push(p.y);
                }
            }
            Ok(Value::Nums(flat))
        }
        // 11 parseComplex(sel)
        11 => Ok(match css::parse_complex(input.as_str().unwrap_or("")) {
            Some(c) => complex_value(&c),
            None => Value::Null,
        }),
        // 12 parseSheet(css): { rules, notes }
        12 => {
            let mut notes = css::Counts::default();
            let rules = css::parse_sheet(input.as_str().unwrap_or(""), &mut notes);
            let rv: Vec<Value> = rules
                .iter()
                .map(|r| {
                    let decls: Vec<Value> = r.decls.iter().map(|(n, v)| Value::Arr(vec![Value::from(n.as_str()), Value::from(v.as_str())])).collect();
                    Value::from(Obj::new().set("selector", complex_value(&r.selector)).set("order", r.order as f64).set("decls", decls))
                })
                .collect();
            Ok(Value::from(Obj::new().set("rules", rv).set("notes", counts_value(&notes))))
        }
        // 13 expandEntities(src): { text, notes }, or the error
        13 => {
            let mut notes = css::Counts::default();
            let text = css::expand_entities(input.as_str().unwrap_or(""), &mut notes)?;
            Ok(Value::from(Obj::new().set("text", text.as_str()).set("notes", counts_value(&notes))))
        }
        // 14 the selector's match for every element of the document [sel, text], in document order
        14 => {
            let Some(c) = css::parse_complex(input.at(0).as_str().unwrap_or("")) else {
                return Ok(Value::Null);
            };
            let root = rodeo_codecs::xml::parse_xml(input.at(1).as_str().unwrap_or(""))?;
            let mut out = Vec::new();
            match_walk(&root, &mut Vec::new(), &c, &mut out);
            Ok(Value::Arr(out))
        }
        // 0 parseSvg and 1 parseSvgReport (render::parse_svg_report): the input is [text, [[name, bytes], ...]], the text a
        // string or the bytes of a gzip (.svgz) file
        0 | 1 => {
            let (text, images) = svg_input(&input)?;
            let (drawing, notes) = render::parse_svg_report(&text, images)?;
            if op == 0 {
                Ok(drawing)
            } else {
                Ok(Value::from(Obj::new().set("drawing", drawing).set("notes", counts_value(&notes))))
            }
        }
        // 21 the shapes of every element of a document, in document order (shapes::shapes_table; read.ts's shapesTable)
        21 => {
            let (entities, notes) = shapes::shapes_table(input.as_str().unwrap_or(""))?;
            Ok(Value::from(Obj::new().set("entities", entities).set("notes", counts_value(&notes))))
        }
        // the SVG writer's pure step: gatherSvg's data to the parts of the text (write.rs)
        30 => write::svg_from_gather(&input).map(|parts| Value::Arr(parts.into_iter().map(Value::Str).collect())),
        // the flat gather (svgFlat in write.ts): the same writer, the objects read from typed rows
        40 => write::svg_from_flat(&input).map(|parts| Value::Arr(parts.into_iter().map(Value::Str).collect())),
        // probes of the writer's small pieces (write.rs, the probe_ functions), for the check
        31 => Ok(write::probe_nums(&input)),
        32 => Ok(write::probe_strings(&input, write::xml_escape)),
        33 => Ok(write::probe_strings(&input, write::sanitize_id)),
        34 => Ok(write::probe_unique_ids(&input)),
        35 => Ok(write::probe_dash(&input)),
        36 => Ok(write::probe_dashed(&input)),
        37 => Ok(write::probe_path(&input)),
        // timing probes for scripts/writer-copy-in.ts: 38 the input decoded and dropped, 39 the input given back
        // (decoded, then encoded), so the wire's Rust side is timed apart from any writer
        38 => Ok(Value::Null),
        39 => Ok(input),
        41..=44 => path_text::call(op, &input),
        // 45 gradientPaint's element for a new id (paint.rs; the id, the ids taken and the defs stay in write.ts)
        45 => paint::call(&input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
