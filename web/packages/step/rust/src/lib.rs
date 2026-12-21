//! @rodeo.build/step's text side of STEP reading in Rust (../src/read.ts, stepSplit.ts, stepLayers.ts, stepTessellated.ts):
//! the STEP text the OpenCascade reader is given, cut into batches (op 0, body.rs and split.rs), and the layers and
//! tessellated geometry read from the text (ops 10 to 19, layers.rs and tess.rs), and IGES's text side (igesRead.ts and
//! igesWire.ts: ops 20 to 29, iges.rs, igeswire.rs and igesprobe.rs). Built to WebAssembly as ../step.wasm
//! (`npx tsx scripts/rust.ts build step`). The PMI (stepPmi.ts: pmi.rs, ops 40 to 46) and the saved views (stepViews.ts: views.rs,
//! ops 47 to 49) read the same text. Op 1 is one batch's whole text side for readShapes (batch.rs).

pub mod assembly;
pub mod batch;
pub mod body;
pub mod colours;
pub mod iges;
pub mod igesprobe;
pub mod igeswire;
pub mod layers;
pub mod pmi;
pub mod split;
pub mod tess;
pub mod views;
pub mod bodies;
pub mod faces;
pub mod fx;
pub mod write;
pub mod write_iges;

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
/// The writers (50, 51) are called from here and the rest from `call_rest`, each its own function: V8 compiles a function
/// whole the first time it runs, so a first export compiles only the dispatch and its writer, not every other op's code
/// inlined into one function (25 KB of it; a fresh export of one box 0.4 ms sooner).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        50 => write_step_op(&input),
        51 => write_iges_op(&input),
        _ => call_rest(op, input),
    }
}

/// exportStep: [model (write.ts's gatherModel), trimmed, title, now (ms), version] (write.rs)
#[inline(never)]
fn write_step_op(input: &Value) -> Result<Value, String> {
    let model = write::model_of(input.at(0))?;
    write::export_step(&model, matches!(input.at(1), Value::Bool(true)), str_of(input.at(2))?, num_of(input.at(3))?, str_of(input.at(4))?)
}

/// exportIges: [model, trimmed, base, now (ms)] (write_iges.rs)
#[inline(never)]
fn write_iges_op(input: &Value) -> Result<Value, String> {
    let model = write::model_of(input.at(0))?;
    write_iges::export_iges(&model, matches!(input.at(1), Value::Bool(true)), str_of(input.at(2))?, num_of(input.at(3))?)
}

/// Every operation but the writers.
#[inline(never)]
fn call_rest(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => body::step_body_value(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_f64().unwrap_or(f64::NAN)),
        // readShapes' text side for one STEP batch: [bytes, shapes] (batch.rs)
        1 => Ok(batch::batch_text(input.at(0).as_bytes().unwrap_or(&[]), matches!(input.at(1), Value::Bool(true)))),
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
        // styledColours: each styled item's [item, itemType, name, color, overriding] (colours.rs)
        30 => {
            let text = text_of(input.at(0));
            let rows = colours::styled_colours(text).into_iter().map(|c| Value::from(Obj::new().set("item", c.item).set("itemType", c.item_type).set("name", c.name).set("color", Value::Nums(c.color.to_vec())).set("overriding", c.overriding))).collect();
            Ok(Value::Arr(rows))
        }
        // srgbEncode of each number
        31 => Ok(Value::Nums(nums_of(input.at(0)).into_iter().map(colours::srgb_encode).collect())),
        // placedSolidBoxes: the boxes of the B-rep solids, or null when the unit is not metric (assembly.rs)
        32 => {
            let text = text_of(input.at(0));
            Ok(match assembly::placed_of_text(text) {
                None => Value::Null,
                Some(f) => Value::Arr(f.solids.iter().filter(|p| matches!(p.kind, assembly::Kind::Brep { .. })).map(|p| assembly::box_value(&p.bounds)).collect()),
            })
        }
        // productNameOfDefinition of every PRODUCT_DEFINITION: [number, name or null]
        33 => {
            let text = text_of(input.at(0));
            let ents = layers::statements_of(text);
            let rows = ents
                .iter()
                .filter(|(_, e)| layers::is(e.ty, "PRODUCT_DEFINITION"))
                .map(|(id, _)| Value::Arr(vec![Value::Num(id), assembly::product_name_of_definition(&ents, id).map_or(Value::Null, Value::Str)]))
                .collect();
            Ok(Value::Arr(rows))
        }
        // placedSolidsOf: the whole PlacedFile, or null when the unit is not metric
        34 => {
            let text = text_of(input.at(0));
            Ok(match assembly::placed_of_text(text) {
                None => Value::Null,
                Some(f) => {
                    let mut skipped = Obj::new();
                    for (reason, n) in &f.skipped {
                        skipped = skipped.set(*reason, *n as f64);
                    }
                    Value::from(
                        Obj::new()
                            .set("solids", Value::Arr(f.solids.iter().map(assembly::solid_value).collect()))
                            .set("copies", f.copies)
                            .set("skipped", skipped),
                    )
                }
            })
        }
        // layerOfPlacedBox of the file's solids for each box (lo then hi, six numbers): undefined, null or the layer
        35 => {
            let text = text_of(input.at(0));
            Ok(match assembly::placed_of_text(text) {
                None => Value::Null,
                Some(f) => Value::Arr(
                    rows_of(input.at(1))
                        .iter()
                        .map(|q| match assembly::layer_of_placed_box(&f.solids, &bounds_of(q)) {
                            None => Value::Undefined,
                            Some(None) => Value::Null,
                            Some(Some(layer)) => Value::Str(layer),
                        })
                        .collect(),
                ),
            })
        }
        // placedOnOf for each list of points (x, y, z triples): the solid or undefined
        36 => {
            let text = text_of(input.at(0));
            Ok(match assembly::placed_of_text(text) {
                None => Value::Null,
                Some(f) => Value::Arr(rows_of(input.at(1)).iter().map(|pos| assembly::placed_on_of(&f.solids, pos).map_or(Value::Undefined, assembly::solid_value)).collect()),
            })
        }
        // placedHitOf for each box (lo then hi): the solid or undefined
        37 => {
            let text = text_of(input.at(0));
            Ok(match assembly::placed_of_text(text) {
                None => Value::Null,
                Some(f) => Value::Arr(rows_of(input.at(1)).iter().map(|q| assembly::placed_hit_of(&f.solids, &bounds_of(q)).map_or(Value::Undefined, assembly::solid_value)).collect()),
            })
        }
        // compose of each pair of placements (a's nine rotation numbers and three translation, then b's): {r, t}
        38 => Ok(Value::Arr(
            rows_of(input.at(0))
                .iter()
                .map(|q| {
                    let g = |i: usize| q.get(i).copied().unwrap_or(f64::NAN);
                    let a = assembly::Placement { r: std::array::from_fn(|i| g(i)), t: std::array::from_fn(|i| g(9 + i)) };
                    let b = assembly::Placement { r: std::array::from_fn(|i| g(12 + i)), t: std::array::from_fn(|i| g(21 + i)) };
                    assembly::placement_value(&assembly::compose(&a, &b))
                })
                .collect(),
        )),
        // graphicalPmiOf, graphicalPmiSurfacesOf, pmiKeyOf, pmiSetsOf and the helpers (pmi.rs)
        40..=46 => pmi::probe(op, &input),
        // savedViewsOf, shownInOf and pmiClassesOf (views.rs)
        47..=49 => views::probe(op, &input),
        // probes of bodies.ts: objectBodies of [pieces] (pieces as { color, triangles }): { pts, bodies, colours } as the TypeScript gives them
        52 => {
            let mut pieces = Vec::new();
            for p in input.at(0).as_arr().unwrap_or(&[]) {
                pieces.push(bodies::Piece { color: str_of(p.get("color"))?.to_string(), triangles: write::tris_of(p.get("triangles"))? });
            }
            let ob = bodies::object_bodies(&pieces);
            let bodies_v = Value::Arr(
                ob.bodies
                    .iter()
                    .map(|b| Value::Arr(b.iter().map(|f| Value::from(Obj::new().set("v", Value::Nums(f.v.iter().map(|&x| x as f64).collect())).set("color", ob.colours[f.color].clone()))).collect()))
                    .collect(),
            );
            Ok(Value::from(Obj::new().set("pts", Value::Arr(ob.pts.iter().map(|p| Value::Nums(p.to_vec())).collect())).set("bodies", bodies_v)))
        }
        // probe facePlane: [v (corner numbers), pts] -> null or { n, x }
        53 => {
            let v: Vec<usize> = input.at(0).nums().unwrap_or_default().iter().map(|&x| x as usize).collect();
            let pts: Vec<bodies::V3> = input.at(1).as_arr().unwrap_or(&[]).iter().map(|p| { let n = p.nums().unwrap_or_default(); [n[0], n[1], n[2]] }).collect();
            let f = bodies::Face { v, color: 0 };
            Ok(match bodies::face_plane(&f, &pts) {
                None => Value::Null,
                Some((n, x)) => Value::from(Obj::new().set("n", n.to_vec()).set("x", x.to_vec())),
            })
        }
        // probe closes: [faces as corner numbers (an array of number arrays)] -> bool
        54 => {
            let faces: Vec<bodies::Face> = input.at(0).as_arr().unwrap_or(&[]).iter().map(|f| bodies::Face { v: f.nums().unwrap_or_default().iter().map(|&x| x as usize).collect(), color: 0 }).collect();
            Ok(Value::Bool(bodies::closes(&faces)))
        }
        // readIges's text side in one reading: [bytes] -> { readable, levels, wire, raw } (igesprobe.rs text_side)
        55 => igesprobe::text_side(&input),
        // isTessellatedBody(type) (stepTessellated.ts's TESSELLATED_BODY): a type name, text that is not a string handed over
        56 => match input.as_str() {
            Some(ty) => Ok(Value::Bool(matches!(ty, "TESSELLATED_SOLID" | "TESSELLATED_SHELL"))),
            None => Err(rodeo_format::wasm::to_typescript("a type that is not a string")),
        },
        // 57 decodeLatin1 of the bytes (format's text.rs, windows-1252): read.ts's schema note, igesWire's IGES text and
        // stepSplit's empty lists, routed by decodeLatin1Route.ts once they are long enough
        57 => Ok(Value::Str(rodeo_format::text::decode_latin1(input.at(0).as_bytes().unwrap_or(&[])))),
        _ => Err(format!("no operation {op}")),
    }
}

/// A string argument, or the TypeScript's when it can't be given (a lone surrogate).
fn str_of(v: &Value) -> Result<&str, String> {
    match v {
        Value::Str(s) => Ok(s.as_str()),
        _ => Err(rodeo_format::wasm::to_typescript("an argument that is not a string")),
    }
}

/// A number argument.
fn num_of(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(rodeo_format::wasm::to_typescript("an argument that is not a number")),
    }
}


/// Each row of a probe's input (an array of number arrays).
fn rows_of(v: &Value) -> Vec<Vec<f64>> {
    match v {
        Value::Arr(items) => items.iter().map(nums_of).collect(),
        _ => Vec::new(),
    }
}

/// A box given as six numbers (lo, then hi).
fn bounds_of(q: &[f64]) -> layers::Bounds {
    let g = |i: usize| q.get(i).copied().unwrap_or(f64::NAN);
    layers::Bounds { lo: [g(0), g(1), g(2)], hi: [g(3), g(4), g(5)] }
}

rodeo_format::exports!(call);
