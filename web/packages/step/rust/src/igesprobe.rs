//! Probe operations 20 to 29 for igesWasm.check.ts: each takes an IGES text (its bytes) and applies one of iges.rs's or
//! igeswire.rs's functions where it applies, giving the TypeScript's values (a Map as an array of pairs). Operations
//! 20 to 28 take the bytes; 29 takes [which, ...] for the functions that take other arguments (see `misc`).

use crate::iges::{self, IgesFile, Param, P3};
use crate::igeswire;
use rodeo_format::text::decode_latin1;
use rodeo_format::{Obj, Value};

fn pt(p: P3) -> Value {
    Value::Nums(p.to_vec())
}

fn opt_pt(p: Option<P3>) -> Value {
    p.map_or(Value::Null, pt)
}

fn pts(v: &[P3]) -> Value {
    Value::Arr(v.iter().map(|p| pt(*p)).collect())
}

fn nums(v: &[f64]) -> Value {
    Value::Nums(v.to_vec())
}

fn param_value(p: &Param) -> Value {
    match p {
        Param::Num(n) => Value::Num(*n),
        Param::Text(s) => Value::Str(s.clone()),
        Param::Null => Value::Null,
    }
}

fn entity_value(e: &iges::Entity) -> Value {
    Value::from(
        Obj::new()
            .set("pointer", e.pointer)
            .set("type", e.typ)
            .set("form", e.form)
            .set("level", e.level)
            .set("colour", e.colour)
            .set("status", decode_latin1(&e.status))
            .set("transform", e.transform)
            .set("params", Value::Arr(e.params.iter().map(param_value).collect())),
    )
}

fn file_value(f: &IgesFile) -> Value {
    let g = &f.global;
    let global = Obj::new()
        .set("fields", Value::Arr(g.fields.iter().map(param_value).collect()))
        .set("unitFlag", g.unit_flag)
        .set("unitName", g.unit_name.clone())
        .set("version", g.version);
    let entities = f.entities.iter().map(|e| Value::Arr(vec![Value::Num(e.pointer), entity_value(e)])).collect();
    Value::from(Obj::new().set("global", Value::from(global)).set("entities", Value::Arr(entities)).set("missing", nums(&f.missing)))
}

fn solid_value(s: &iges::IgesSolid) -> Value {
    let faces = s
        .faces
        .iter()
        .map(|fc| Value::from(Obj::new().set("loop", pts(&fc.loop_points)).set("outward", fc.outward).set("colour", opt_pt(fc.colour))))
        .collect();
    Value::from(
        Obj::new()
            .set("pointer", s.pointer)
            .set("level", s.level)
            .set("name", s.name.clone())
            .set("colour", opt_pt(s.colour))
            .set("faces", Value::Arr(faces)),
    )
}

fn trimmed_value(t: &iges::IgesTrimmed) -> Value {
    Value::from(
        Obj::new()
            .set("pointer", t.pointer)
            .set("level", t.level)
            .set("name", t.name.clone())
            .set("colour", opt_pt(t.colour))
            .set("corners", pts(&t.corners))
            .set("outline", pts(&t.outline)),
    )
}

fn note_value(n: &iges::IgesNote) -> Value {
    Value::from(
        Obj::new()
            .set("pointer", n.pointer)
            .set("level", n.level)
            .set("at", pt(n.at))
            .set("height", n.height)
            .set("width", n.width)
            .set("angle", n.angle)
            .set("rotation", n.rotation)
            .set("text", n.text.clone()),
    )
}

fn levelled_value(l: &iges::IgesLevelled) -> Value {
    Value::from(Obj::new().set("name", l.name.clone()).set("level", l.level).set("lo", pt(l.lo)).set("hi", pt(l.hi)))
}

fn counts_value(c: &igeswire::Counts) -> Value {
    let mut o = Obj::new();
    for (k, n) in c {
        o.put(k.clone(), *n);
    }
    Value::from(o)
}

fn wire_value(w: &igeswire::Wire) -> Value {
    let lines = w
        .lines
        .iter()
        .map(|l| Value::from(Obj::new().set("points", nums(&l.points)).set("closed", l.closed).set("tag", l.tag.clone())))
        .collect();
    let points = w.points.iter().map(|p| Value::from(Obj::new().set("at", pt(p.at)).set("tag", p.tag.clone()))).collect();
    let texts = w
        .texts
        .iter()
        .map(|t| {
            Value::from(
                Obj::new()
                    .set("at", pt(t.at))
                    .set("text", t.text.clone())
                    .set("height", t.height)
                    .set("width", t.width)
                    .set("rotation", t.rotation)
                    .set("tag", t.tag.clone()),
            )
        })
        .collect();
    Value::from(
        Obj::new()
            .set("lines", Value::Arr(lines))
            .set("points", Value::Arr(points))
            .set("texts", Value::Arr(texts))
            .set("unitMm", w.unit_mm)
            .set("drawn", counts_value(&w.drawn))
            .set("skipped", counts_value(&w.skipped)),
    )
}

/// Op 21: every per-entity function on every entity of the file, in directory order.
fn per_entity(f: &IgesFile) -> Value {
    let mut out = Vec::new();
    for e in &f.entities {
        let line_ends = match iges::line_ends(e) {
            Some([a, b]) => Value::Arr(vec![pt(a), pt(b)]),
            None => Value::Null,
        };
        let edges = iges::edge_list(e)
            .iter()
            .map(|x| {
                Value::from(
                    Obj::new()
                        .set("curve", x.curve)
                        .set("start", x.start)
                        .set("startIndex", x.start_index)
                        .set("end", x.end)
                        .set("endIndex", x.end_index),
                )
            })
            .collect();
        let loops = iges::loop_edges(e)
            .iter()
            .map(|x| Value::from(Obj::new().set("list", x.list).set("index", x.index).set("forward", x.forward)))
            .collect();
        let notes = iges::notes_of_entity(e).iter().map(note_value).collect();
        out.push(Value::from(
            Obj::new()
                .set("pointer", e.pointer)
                .set("lineEnds", line_ends)
                .set("curvePoints", iges::curve_points(e).map_or(Value::Null, |v| pts(&v)))
                .set("arcSamples", pts(&iges::arc_samples(e, 64)))
                .set("conicSamples", pts(&iges::conic_samples(e, 64)))
                .set("curveSamples", iges::curve_samples(e, 64).map_or(Value::Null, |v| pts(&v)))
                .set("patchCorners", iges::patch_corners(e).map_or(Value::Null, |v| pts(&v)))
                .set("vertexList", pts(&iges::vertex_list(e)))
                .set("edgeList", Value::Arr(edges))
                .set("loopEdges", Value::Arr(loops))
                .set("notesOfEntity", Value::Arr(notes))
                .set("cubicSplineSamples", igeswire::cubic_spline_samples(e, 8).map_or(Value::Null, |v| pts(&v)))
                .set("propertiesAt0", nums(&iges::properties_at(e, 0.0)))
                .set("propertiesAt3", nums(&iges::properties_at(e, 3.0)))
                .set("nameOf", iges::name_of(f, e.pointer))
                .set("colourOf", opt_pt(iges::colour_of(f, e.pointer))),
        ));
    }
    Value::Arr(out)
}

fn read(bytes: &[u8]) -> Result<IgesFile, String> {
    iges::read_iges_text(bytes)
}

/// Dispatch for the probe operations (lib.rs routes 20 to 29 here).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let bytes = input.as_bytes().unwrap_or(&[]);
    match op {
        20 => Ok(file_value(&read(bytes)?)),
        21 => Ok(per_entity(&read(bytes)?)),
        22 => Ok(Value::Arr(iges::solids_of(&read(bytes)?).iter().map(solid_value).collect())),
        23 => Ok(Value::Arr(iges::trimmed_of(&read(bytes)?).iter().map(trimmed_value).collect())),
        24 => Ok(Value::Arr(iges::notes_of(&read(bytes)?).iter().map(note_value).collect())),
        25 => Ok(Value::Arr(
            iges::polylines_of(&read(bytes)?)
                .iter()
                .map(|p| Value::from(Obj::new().set("pointer", p.pointer).set("level", p.level).set("points", pts(&p.points))))
                .collect(),
        )),
        26 => Ok(Value::Arr(iges::levelled_of(&read(bytes)?).iter().map(levelled_value).collect())),
        27 => Ok(Value::Arr(
            iges::level_names_of(&read(bytes)?).into_iter().map(|(n, s)| Value::Arr(vec![Value::Num(n), Value::Str(s)])).collect(),
        )),
        28 => Ok(igeswire::wire_of_bytes(bytes).map_or(Value::Null, |w| wire_value(&w))),
        29 => misc(input),
        _ => Err(format!("no operation {op}")),
    }
}

/// Op 29: [which, ...]. 0 fieldsOf(bytes, pd, rd); 1 unitMillimetres(name); 2 unitFlagMillimetres(flag);
/// 3 unitMillimetresOf(bytes); 4 rawDiagonal(bytes); 5 unitCorrection(seen, raw, expected); 6 levelOfPart(bytes,
/// unitMm, name, lo, hi); 7 textShapesOf(bytes).
fn misc(input: &Value) -> Result<Value, String> {
    // an array of numbers alone crosses as a plain number[] (Nums): read it as the array it is
    let as_array;
    let input = match input {
        Value::Nums(v) => {
            as_array = Value::Arr(v.iter().map(|&x| Value::Num(x)).collect());
            &as_array
        }
        other => other,
    };
    let which = input.at(0).as_f64().unwrap_or(f64::NAN);
    let bytes = input.at(1).as_bytes().unwrap_or(&[]);
    let num = |i: usize| input.at(i).as_f64().unwrap_or(f64::NAN);
    let vec3 = |i: usize| -> P3 {
        match input.at(i) {
            Value::Nums(v) if v.len() == 3 => [v[0], v[1], v[2]],
            _ => [0.0; 3],
        }
    };
    match which {
        w if w == 0.0 => {
            let fields = iges::fields_of(bytes, num(2) as u8, num(3) as u8);
            Ok(Value::Arr(fields.iter().map(|p| match p {
                Param::Num(n) => Value::Num(*n),
                Param::Text(s) => Value::Str(s.clone()),
                Param::Null => Value::Null,
            }).collect()))
        }
        w if w == 1.0 => Ok(Value::Num(iges::unit_millimetres(input.at(1).as_str().unwrap_or("")))),
        w if w == 2.0 => Ok(iges::unit_flag_millimetres(num(1)).map_or(Value::Null, Value::Num)),
        w if w == 3.0 => Ok(Value::Num(iges::unit_millimetres_of(&read(bytes)?.global))),
        w if w == 4.0 => Ok(iges::raw_diagonal(&read(bytes)?).map_or(Value::Null, Value::Num)),
        w if w == 5.0 => {
            let (factor, applied) = iges::unit_correction(num(1), num(2), num(3));
            Ok(Value::from(Obj::new().set("factor", factor).set("applied", applied.map_or(Value::Null, Value::Num))))
        }
        w if w == 6.0 => {
            let f = read(bytes)?;
            let levels = iges::levelled_of(&f);
            let name = input.at(3).as_str().unwrap_or("");
            Ok(Value::from(iges::level_of_part(&levels, num(2), name, vec3(4), vec3(5))))
        }
        w if w == 7.0 => match igeswire::wire_of_bytes(bytes) {
            None => Ok(Value::Null),
            Some(w) => Ok(Value::Arr(
                igeswire::text_shapes_of(&w)
                    .into_iter()
                    .map(|t| {
                        let shape = Obj::new()
                            .set("kind", "text")
                            .set("at", Value::from(Obj::new().set("x", t.at[0]).set("y", t.at[1])))
                            .set("text", t.text)
                            .set("height", t.height)
                            .set("angle", t.angle);
                        Value::from(Obj::new().set("shape", Value::from(shape)).set("tag", t.tag))
                    })
                    .collect(),
            )),
        },
        _ => Err(format!("no probe {which}")),
    }
}

/// Operation 55, read.ts's IGES text side in one reading of the text (readIges, levelsOfIges, wireOfBytes and
/// unitScaled each read it in the TypeScript): [bytes] -> { readable, levels, wire, raw, unitMm }. `readable` is whether the
/// text reads (unitScaled leaves occt's result as it is when it doesn't); `levels` is levelsOfIges's value (the solids'
/// and trimmed surfaces' levels, the unit in millimetres and the level names as a Map, or null when every level is 0 or
/// the text doesn't read); `wire` is wireOfBytes's; `raw` is rawDiagonal's and `unitMm` unitMillimetresOf's (unitScaled's).
pub fn text_side(input: &Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    let Ok(f) = read(bytes) else {
        return Ok(Value::from(Obj::new().set("readable", false).set("levels", Value::Null).set("wire", Value::Null).set("raw", Value::Null).set("unitMm", Value::Null)));
    };
    let names = iges::level_names_of(&f);
    let list = iges::levelled_of(&f);
    let levels = if list.iter().any(|l| l.level != 0.0) {
        Value::from(
            Obj::new()
                .set("list", Value::Arr(list.iter().map(levelled_value).collect()))
                .set("unitMm", iges::unit_millimetres_of(&f.global))
                .set("names", Value::Map(names.iter().map(|(n, s)| (Value::Num(*n), Value::Str(s.clone()))).collect())),
        )
    } else {
        Value::Null
    };
    let wire = wire_value(&igeswire::wire_of(&f, &names));
    let raw = iges::raw_diagonal(&f).map_or(Value::Null, Value::Num);
    Ok(Value::from(Obj::new().set("readable", true).set("levels", levels).set("wire", wire).set("raw", raw).set("unitMm", iges::unit_millimetres_of(&f.global))))
}
