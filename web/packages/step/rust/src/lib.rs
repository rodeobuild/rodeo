//! @rodeo.build/step's text side of STEP reading in Rust (../src/read.ts, stepSplit.ts, stepLayers.ts, stepTessellated.ts):
//! the STEP text the OpenCascade reader is given, cut into batches (op 0, body.rs and split.rs), and the layers and
//! tessellated geometry read from the text (ops 10 to 19, layers.rs and tess.rs), and IGES's text side (igesRead.ts and
//! igesWire.ts: ops 20 to 29, iges.rs, igeswire.rs and igesprobe.rs). Built to WebAssembly as ../step.wasm
//! (`npx tsx scripts/rust.ts build step`).

pub mod body;
pub mod iges;
pub mod igesprobe;
pub mod igeswire;
pub mod layers;
pub mod split;
pub mod tess;

use layers::{box_of_positions, box_of_shape, extremes_of_shape, latin, layer_of_mesh, layers_of_step, refs_of, statements_of, strings_of, Bounds};
use rodeo_format::{Obj, Value};
use tess::{arg_value, body_faces, face_triangles, lines_of, placed_line, placed_triangles, surface_triangles, tess_context, values_of};

/// The text of a probe's first input: STEP text bytes.
fn text_of(v: &Value) -> &[u8] {
    v.as_bytes().unwrap_or(&[])
}

/// The numbers of a probe's input (a number[] or a typed array of numbers).
fn nums_of(v: &Value) -> Vec<f64> {
    match v {
        Value::Nums(n) | Value::F64s(n) => n.clone(),
        Value::F32s(n) => n.iter().map(|&x| f64::from(x)).collect(),
        _ => Vec::new(),
    }
}

fn bounds_value(b: Option<Bounds>) -> Value {
    match b {
        Some(b) => Value::from(Obj::new().set("lo", b.lo.to_vec()).set("hi", b.hi.to_vec())),
        None => Value::Null,
    }
}

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 is the body of [bytes, batch]; 10 to 19 are probes of
/// stepLayers.ts and stepTessellated.ts, each taking the STEP text (or the numbers) and giving what the TypeScript gives.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => body::step_body_value(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_f64().unwrap_or(f64::NAN)),
        // statementsOf: [number, type, args] of every statement, in the Map's order
        10 => {
            let ents = statements_of(text_of(input.at(0)));
            Ok(Value::Arr(ents.iter().map(|(k, s)| Value::Arr(vec![Value::Num(k), latin(s.ty), latin(s.args)])).collect()))
        }
        // stringsOf and refsOf of every statement's arguments
        11 => {
            let ents = statements_of(text_of(input.at(0)));
            Ok(Value::Arr(
                ents.iter()
                    .map(|(k, s)| {
                        let strings = strings_of(s.args).iter().map(|x| Value::Str(rodeo_format::js::latin1(x))).collect();
                        Value::Arr(vec![Value::Num(k), Value::Arr(strings), Value::Nums(refs_of(s.args))])
                    })
                    .collect(),
            ))
        }
        // layersOfStep: the shapes (product, shape, layer) and mmPerUnit
        12 => {
            let layers = layers_of_step(text_of(input.at(0)));
            let shapes = layers
                .shapes
                .iter()
                .map(|s| Value::Arr(vec![latin(&s.product), Value::Num(s.shape), s.layer.as_ref().map_or(Value::Null, |l| latin(l))]))
                .collect();
            Ok(Value::from(Obj::new().set("shapes", Value::Arr(shapes)).set("mm", layers.mm_per_unit.map_or(Value::Null, Value::Num))))
        }
        // boxOfShape and extremesOfShape of the numbers given (every statement's, when none are): [text, numbers?]
        13 => {
            let text = text_of(input.at(0));
            let mut layers = layers_of_step(text);
            let keys: Vec<f64> = match input.at(1) {
                Value::Undefined => layers.ents.iter().map(|(k, _)| k).collect(),
                v => nums_of(v),
            };
            let mut rows = Vec::with_capacity(keys.len());
            for k in keys {
                let b = box_of_shape(&mut layers, k);
                let e = extremes_of_shape(&mut layers, k);
                rows.push(Value::Arr(vec![Value::Num(k), bounds_value(b), Value::Arr(e.iter().map(|p| Value::Nums(p.to_vec())).collect())]));
            }
            Ok(Value::Arr(rows))
        }
        // layerOfMesh for each query [name, [lo x y z, hi x y z]]: undefined, null or the layer
        14 => {
            let mut layers = layers_of_step(text_of(input.at(0)));
            let mut out = Vec::new();
            for q in input.at(1).as_arr().unwrap_or(&[]) {
                let name = q.at(0).as_bytes().unwrap_or(&[]);
                let n = nums_of(q.at(1));
                let bx = Bounds { lo: [n[0], n[1], n[2]], hi: [n[3], n[4], n[5]] };
                out.push(match layer_of_mesh(&mut layers, name, bx) {
                    None => Value::Undefined,
                    Some(None) => Value::Null,
                    Some(Some(l)) => latin(&l),
                });
            }
            Ok(Value::Arr(out))
        }
        // boxOfPositions of x, y, z triples
        15 => {
            let b = box_of_positions(&nums_of(input.at(0)));
            Ok(Value::from(Obj::new().set("lo", b.lo.to_vec()).set("hi", b.hi.to_vec())))
        }
        // valuesOf of every statement's arguments
        16 => {
            let ents = statements_of(text_of(input.at(0)));
            Ok(Value::Arr(
                ents.iter()
                    .map(|(k, s)| Value::Arr(vec![Value::Num(k), Value::Arr(values_of(s.args).iter().map(arg_value).collect())]))
                    .collect(),
            ))
        }
        // subsOf of every statement's arguments: [type, args] of each sub-statement
        17 => {
            let ents = statements_of(text_of(input.at(0)));
            Ok(Value::Arr(
                ents.iter()
                    .map(|(k, s)| {
                        let subs = tess::subs_of(s.args).iter().map(|x| Value::Arr(vec![latin(x.ty), latin(x.args)])).collect();
                        Value::Arr(vec![Value::Num(k), Value::Arr(subs)])
                    })
                    .collect(),
            ))
        }
        // faceTriangles, surfaceTriangles, bodyFaces and linesOf of every statement, with one context for the file
        18 => {
            let text = text_of(input.at(0));
            let ents = statements_of(text);
            let mut ctx = tess_context(&ents, input.at(1).as_f64().unwrap_or(f64::NAN));
            let keys: Vec<f64> = ents.iter().map(|(k, _)| k).collect();
            let mut rows = Vec::with_capacity(keys.len());
            for k in keys {
                let faces = face_triangles(&mut ctx, k).map_or(Value::Null, |t| Value::Arr(t.iter().map(|x| Value::Nums(x.to_vec())).collect()));
                let surf = surface_triangles(&mut ctx, k).map_or(Value::Null, |t| Value::Arr(t.iter().map(|x| Value::Nums(x.to_vec())).collect()));
                let bodies = body_faces(&mut ctx, k).map_or(Value::Null, |fs| {
                    Value::Arr(
                        fs.iter()
                            .map(|f| Value::from(Obj::new().set("id", f.id).set("triangles", Value::Arr(f.triangles.iter().map(|x| Value::Nums(x.to_vec())).collect()))))
                            .collect(),
                    )
                });
                let lines = lines_of(&mut ctx, k, 0);
                rows.push(Value::Arr(vec![Value::Num(k), faces, surf, bodies, Value::Arr(lines.into_iter().map(Value::Nums).collect())]));
            }
            let skipped = ctx.skipped.iter().map(|(r, n)| Value::Arr(vec![Value::Str((*r).to_string()), Value::Num(*n as f64)])).collect();
            Ok(Value::from(Obj::new().set("rows", Value::Arr(rows)).set("skipped", Value::Arr(skipped))))
        }
        // placedTriangles and placedLine: [triangles (nine numbers each), line, r (nine), t (three)]
        19 => {
            let tris: Vec<[f64; 9]> = nums_of(input.at(0)).chunks_exact(9).map(|c| <[f64; 9]>::try_from(c).unwrap_or([0.0; 9])).collect();
            let line = nums_of(input.at(1));
            let r = nums_of(input.at(2));
            let t = nums_of(input.at(3));
            let placed = placed_triangles(&tris, &r, &t);
            let pline = placed_line(&line, &r, &t);
            Ok(Value::from(Obj::new().set("tris", Value::Arr(placed.iter().map(|x| Value::Nums(x.to_vec())).collect())).set("line", pline)))
        }
        20..=29 => igesprobe::call(op, &input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
