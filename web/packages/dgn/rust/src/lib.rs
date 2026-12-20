//! @rodeo.build/dgn in Rust: the MicroStation V7 DGN reader (../src/read.ts and its dgn* modules) step for step, so it
//! gives the TypeScript's values exactly, faster. Built to WebAssembly as ../dgn.wasm (`npx tsx scripts/rust.ts build
//! dgn`). parseDgn (operation 0) and inspectDgn (1) read the whole file here, and index.ts routes both; the element
//! walk, level symbology and B-spline curves (10 to 16) and the V8 helpers (50 to 54) are probes the checks compare
//! with their TypeScript.

pub mod bspline;
pub mod cells;
pub mod colors;
pub mod curves;
pub mod named;
pub mod read;
pub mod surfaces;
pub mod symbology;
pub mod tcb;
pub mod v8;
pub mod v8_helpers;
pub mod views;

use rodeo_format::{Obj, Value};
use views::{scan, Element};

fn element_value(e: &Element) -> Value {
    Value::from(
        Obj::new()
            .set("at", e.at as f64)
            .set("end", e.end as f64)
            .set("type", e.ty as f64)
            .set("level", e.level as f64)
            .set("complex", e.complex)
            .set("deleted", e.deleted)
            ,
    )
}

/// The element at index `i` of the walk, or None when the index is -1 or past the end.
fn element_at(elements: &[Element], i: f64) -> Option<&Element> {
    if i < 0.0 {
        return None;
    }
    elements.get(i as usize)
}

/// The curve inputs: [bytes, dimension, header, pole, knot, weight], elements named by their index in the walk (-1 for none).
fn curve_args(input: &Value) -> Result<(Vec<Element>, Vec<u8>, usize, f64, f64, f64, f64), String> {
    let b = input.at(0).as_bytes().unwrap_or(&[]).to_vec();
    let elements = scan(&b);
    let num = |i: usize| input.at(i).as_f64().unwrap_or(-1.0);
    Ok((elements, b, num(1) as usize, num(2), num(3), num(4), num(5)))
}

fn curve_result(input: &Value) -> Result<Result<curves::Curve, &'static str>, String> {
    let (elements, b, dimension, header, pole, knot, weight) = curve_args(input)?;
    let header = element_at(&elements, header).ok_or("no header element")?;
    let pole = element_at(&elements, pole).ok_or("no pole element")?;
    let kids = curves::Kids { pole, knot: element_at(&elements, knot), weight: element_at(&elements, weight) };
    Ok(curves::read_bspline_curve(&b, header, &kids, dimension))
}

/// The surface inputs: [bytes, dimension, header index, the chain's element indexes (a number[]), steps].
fn surface_args(input: &Value) -> (Vec<Element>, Vec<u8>, usize, usize, Vec<usize>) {
    let b = input.at(0).as_bytes().unwrap_or(&[]).to_vec();
    let elements = scan(&b);
    let dimension = input.at(1).as_f64().unwrap_or(2.0) as usize;
    let header = input.at(2).as_f64().unwrap_or(0.0) as usize;
    let chain: Vec<usize> = match input.at(3) {
        Value::Nums(v) => v.iter().map(|&x| x as usize).collect(),
        _ => Vec::new(),
    };
    (elements, b, dimension, header, chain)
}

fn surface_value(s: &surfaces::Surface) -> Value {
    let pts = |rows: &Vec<Vec<[f64; 3]>>| Value::Arr(rows.iter().map(|r| Value::Arr(r.iter().map(|p| Value::Nums(p.to_vec())).collect())).collect());
    let weights = match &s.weights {
        Some(w) => Value::Arr(w.iter().map(|r| Value::Nums(r.clone())).collect()),
        None => Value::Null,
    };
    let trim = match &s.trim {
        None => Value::Null,
        Some(t) => Value::from(
            Obj::new()
                .set("loops", Value::Arr(t.loops.iter().map(|l| Value::Arr(l.iter().map(|p| Value::Nums(p.to_vec())).collect())).collect()))
                .set("holes", t.holes),
        ),
    };
    Value::from(
        Obj::new()
            .set("poles", pts(&s.poles))
            .set("weights", weights)
            .set("knotsU", Value::Nums(s.knots_u.clone()))
            .set("knotsV", Value::Nums(s.knots_v.clone()))
            .set("degreeU", s.degree_u as f64)
            .set("degreeV", s.degree_v as f64)
            .set("trim", trim),
    )
}


/// A surface from sampleSurface's input object: poles as rows of [x, y, z] poles, weights (null or rows of numbers),
/// the knots and degrees (dgnSurfaces.ts BsplineSurface, the trims left out).
fn surface_of_object(input: &Value) -> surfaces::Surface {
    let poles: Vec<Vec<[f64; 3]>> = input
        .get("poles")
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|row| {
            row.as_arr()
                .unwrap_or(&[])
                .iter()
                .map(|p| {
                    let n = p.nums().unwrap_or_default();
                    [n.first().copied().unwrap_or(f64::NAN), n.get(1).copied().unwrap_or(f64::NAN), n.get(2).copied().unwrap_or(f64::NAN)]
                })
                .collect()
        })
        .collect();
    let weights = match input.get("weights") {
        Value::Null | Value::Undefined => None,
        w => Some(w.as_arr().unwrap_or(&[]).iter().map(|row| row.nums().unwrap_or_default()).collect()),
    };
    let nums = |k: &str| input.get(k).nums().unwrap_or_default();
    surfaces::Surface {
        poles,
        weights,
        knots_u: nums("knotsU"),
        knots_v: nums("knotsV"),
        degree_u: input.get("degreeU").as_f64().unwrap_or(0.0) as usize,
        degree_v: input.get("degreeV").as_f64().unwrap_or(0.0) as usize,
        trim: None,
    }
}

/// The module's operations, for @rodeo.build/format's wasm.ts. Operations 0 and 1 (parseDgn, inspectDgn) are not
/// ported yet and hand their input to the TypeScript.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        40..=44 | 55..=59 => v8::call(op, input),
        50..=54 => v8_helpers::call(op, input),
        _ => call_rest(op, input),
    }
}

/// The other operations, in their own function: a V8 operation's first call compiles only its own functions.
#[inline(never)]
fn call_rest(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => read::parse_dgn(input.as_bytes().unwrap_or(&[])),
        1 => read::inspect_dgn(input.as_bytes().unwrap_or(&[])),
        10 => Ok(Value::Arr(scan(input.as_bytes().unwrap_or(&[])).iter().map(element_value).collect())),
        11 => {
            let c = symbology::components_of(input.as_f64().unwrap_or(f64::NAN));
            Ok(Value::from(Obj::new().set("style", c.style).set("weight", c.weight).set("colour", c.colour)))
        }
        12 => {
            let s = symbology::symbology_of_word(input.as_f64().unwrap_or(f64::NAN));
            Ok(Value::from(
                Obj::new().set("colour", s.colour as f64).set("weight", s.weight as f64).set("style", s.style as f64),
            ))
        }
        13 => {
            let b = input.as_bytes().unwrap_or(&[]);
            let elements = scan(b);
            Ok(match symbology::level_symbology_of(b, &elements) {
                None => Value::Null,
                Some(ls) => Value::from(Obj::new().set("flags", ls.flags as f64).set("words", ls.words)),
            })
        }
        14 => {
            let flags: Vec<f64> = match &input {
                Value::Nums(v) => v.clone(),
                _ => input.as_arr().unwrap_or(&[]).iter().map(|v| v.as_f64().unwrap_or(f64::NAN)).collect(),
            };
            Ok(Value::Bool(symbology::level_symbology_on(&flags)))
        }
        15 => Ok(match curve_result(&input)? {
            Err(reason) => Value::Str(reason.to_string()),
            Ok(c) => Value::from(
                Obj::new()
                    .set("poles", Value::from(c.poles))
                    .set("weights", match c.weights {
                        Some(w) => Value::Nums(w),
                        None => Value::Null,
                    })
                    .set("knots", Value::Nums(c.knots))
                    .set("degree", c.degree as f64)
                    .set("closed", c.closed)
                    ,
            ),
        }),
        16 => Ok(match curve_result(&input)? {
            Err(reason) => Value::Str(reason.to_string()),
            Ok(c) => Value::from(curves::sample_bspline(&c)),
        }),
        20 | 21 | 22 => {
            let b = input.at(0).as_bytes().unwrap_or(&[]);
            let elements = scan(b);
            let el = element_at(&elements, input.at(1).as_f64().unwrap_or(-1.0)).ok_or("no element")?;
            Ok(match op {
                20 => Value::Str(cells::shared_name(b, el)),
                21 => Value::Num(cells::shared_definition_end(b, el) as f64),
                _ => {
                    let p = cells::shared_placement(b, el, input.at(2).as_f64().unwrap_or(0.0) as u32)?;
                    Value::from(Obj::new().set("name", p.name).set("m", Value::Nums(p.m)).set("o", Value::Nums(p.o)))
                }
            })
        }
        30 => {
            let (elements, b, dimension, header, chain) = surface_args(&input);
            let header = element_at(&elements, header as f64).ok_or("no header element")?;
            let chain: Vec<Element> = chain.iter().map(|&i| elements[i]).collect();
            Ok(match surfaces::read_bspline_surface(&b, header, &chain, dimension) {
                Err(reason) => Value::Str(reason),
                Ok(s) => surface_value(&s),
            })
        }
        31 => {
            let (elements, b, dimension, header, chain) = surface_args(&input);
            let steps = input.at(4).as_f64().unwrap_or(1.0) as usize;
            let header = element_at(&elements, header as f64).ok_or("no header element")?;
            let chain: Vec<Element> = chain.iter().map(|&i| elements[i]).collect();
            Ok(match surfaces::read_bspline_surface(&b, header, &chain, dimension) {
                Err(reason) => Value::Str(reason),
                Ok(s) => match surfaces::mesh_surface(&s, steps) {
                    Err(reason) => Value::Str(reason),
                    Ok(m) => Value::from(
                        Obj::new()
                            .set("polygons", Value::Arr(m.polygons.iter().map(|p| Value::Arr(p.iter().map(|c| Value::Nums(c.to_vec())).collect())).collect()))
                            .set("uv", Value::Arr(m.uv.iter().map(|p| Value::Arr(p.iter().map(|c| Value::Nums(c.to_vec())).collect())).collect())),
                    ),
                },
            })
        }
        62 => {
            let grid = surfaces::sample_surface(&surface_of_object(&input), input.get("steps").as_f64().unwrap_or(1.0) as usize);
            Ok(Value::Arr(grid.iter().map(|row| Value::Arr(row.iter().map(|p| Value::Nums(p.to_vec())).collect())).collect()))
        }
        60 | 61 => {
            let b = input.at(0).as_bytes().unwrap_or(&[]);
            let elements = named::elements_of(&input.at(1).nums().unwrap_or_default());
            let (list, damaged) = if op == 60 {
                let f = input.at(2).nums().unwrap_or_default();
                let frame = tcb::ViewFrame {
                    dimension: f.first().copied().unwrap_or(f64::NAN) as u32,
                    uor_per_master: f.get(1).copied().unwrap_or(f64::NAN),
                    origin: [f.get(2).copied().unwrap_or(f64::NAN), f.get(3).copied().unwrap_or(f64::NAN), f.get(4).copied().unwrap_or(f64::NAN)],
                };
                named::named_views_of(b, &elements, &frame)
            } else {
                named::attachments_of(b, &elements)
            };
            Ok(Value::from(Obj::new().set(if op == 60 { "views" } else { "attachments" }, Value::Arr(list)).set("damaged", damaged as f64)))
        }
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
