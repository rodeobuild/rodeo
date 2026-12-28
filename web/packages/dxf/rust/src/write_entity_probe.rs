//! Probe operations 123 to 147: the DXF writer's entity writers (write_entities.rs, write_dims.rs), each called with the
//! gathered input and the writer's state, for dxfEntitiesWasm.check.ts to compare with write.ts to the bit. A state is
//!   { version: "2000" | null (R12), handle: the handle counter so far, owner: the owner handle, pen: {rgb, mils} | null,
//!     paper: bool }
//! and an entity probe returns { text, handle (the counter after), ret (what the TypeScript returns, or null) }.
//! Anything with an unpaired surrogate is handed to the TypeScript (its text can't be held in a Rust string).
//!
//!   123 emit(shape, layer, ltype|null, state)           124 polyline(pts, closed, layer, ltype|null, bulges|null, state)
//!   125 spline(sp, layer, ltype|null, state)            126 arc(shape, layer, ltype|null, state)
//!   127 text(shape, layer, state)                       128 mtext(shape, layer, state) (the shape's text baselines)
//!   129 textEntity(layer, at, size, value, angle, just, state)
//!   130 hatch(loops, layer, state)                      131 boundary(loops, state)
//!   132 patternHatch(loops, layer, name, line, state)   133 gradientHatch(loops, layer, gradient, state)
//!   134 meshEntity(triangles, layer, state)             135 mesh3d(leaf, layer, state)
//!   136 insert(name, layer, at, state)                  137 insert3(name, layer, at3, state)
//!   138 viewportEntity(spec, state)                     139 dimensionEntity(layer, block, layout, state)
//!   140 anyDimensionLayout(facts, text|null) → layout   141 dimensionPairs(layout, block, modern) → [[code, value]]
//!   142 dxfLightOf(light) → fields                      143 lightPairs(fields, index) → [[code, value]]
//!   144 inkPairs(ink, state) → text                     145 layerInk(ink|null, state) → text
//!   146 entities([{shape, layer, ltype}], state) → text (the timing probe: many entities in one call)
//!   147 start(type, layer, ltype|null, subclass|null, state) → text

use rodeo_vwx::dxf_write::write_dims::{any_dimension_layout, dimension_entity, dimension_pairs, dxf_light_of, light_pairs};
use rodeo_vwx::dxf_write::write_entities::{
    arc, boundary, emit, entities, gradient_hatch, hatch, insert, insert3, layer_ink, mesh3d, mesh_entity, mtext, pattern_hatch, polyline, spline, start,
    text, text_entity, viewport_entity, Ctx, Gradient, Ink, InsertAt, Insert3D, PatternLine, Pt3, ViewportSpec, Writer, R,
};
use rodeo_vwx::dxf_write::write_geom::{poly_mesh, rgb_of, Loop};
use rodeo_vwx::dxf_write::write_text::Handles;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use rodeo_vwx::text_lines::text_baselines;
use rodeo_vwx::types::{field, items, number_list, num as vnum, truthy, Pt, Shape};

/// Hands any input with an unpaired surrogate to the TypeScript (a Rust string can't hold it), at any depth.
fn guard(v: &Value) -> R<()> {
    match v {
        Value::Str16(_) => Err(to_typescript("an unpaired surrogate")),
        Value::Arr(xs) => xs.iter().try_for_each(guard),
        Value::Obj(kv) => kv.iter().try_for_each(|(_, x)| guard(x)),
        Value::Map(kv) => kv.iter().try_for_each(|(k, x)| guard(k).and_then(|_| guard(x))),
        _ => Ok(()),
    }
}

/// A string argument (a layer, a name): an unpaired surrogate is handed over before this is called.
fn text_arg(v: &Value) -> R<String> {
    match v {
        Value::Str(s) => Ok(s.clone()),
        Value::Str16(_) => Err(to_typescript("an unpaired surrogate")),
        _ => Err(to_typescript("a string argument that is not a string")),
    }
}

/// An optional string argument: null or undefined is None.
fn opt_text_arg(v: &Value) -> R<Option<String>> {
    match v {
        Value::Undefined | Value::Null => Ok(None),
        other => text_arg(other).map(Some),
    }
}

/// The writer of a state object (see the module's header): the version, the handle counter, the owner, the pen and paper.
fn state_of(v: &Value) -> R<Writer> {
    let ctx = match field(v, "version") {
        Value::Str(version) => Some(Ctx {
            version: version.clone(),
            handles: Handles::at(vnum(field(v, "handle")).max(0.0) as u64),
            owner: text_arg(field(v, "owner"))?,
            clear_layers: matches!(field(v, "clearLayers"), Value::Bool(true)),
        }),
        _ => None,
    };
    let pen = match field(v, "pen") {
        Value::Obj(_) => {
            let mils = match field(field(v, "pen"), "mils") {
                Value::Num(m) => Some(*m),
                _ => None,
            };
            Some(Ink { rgb: vnum(field(field(v, "pen"), "rgb")), mils, opacity: vnum(field(field(v, "pen"), "opacity")) })
        }
        _ => None,
    };
    let mut w = Writer::new(ctx, truthy(field(v, "paper")));
    w.pen = pen;
    Ok(w)
}

/// The probe's result: the text, the handle counter after it, and what the entity writer returned.
fn done(w: &Writer, ret: Value) -> Value {
    let last = w.ctx.as_ref().map(|c| c.handles.last()).unwrap_or(0);
    Value::Obj(vec![("text".into(), w.text()), ("handle".into(), Value::Num(last as f64)), ("ret".into(), ret)])
}

fn pts_of(v: &Value) -> Vec<Pt> {
    items(v).iter().map(Pt::from_value).collect()
}

fn loop_of(v: &Value) -> Loop {
    Loop { points: pts_of(field(v, "points")), bulges: number_list(field(v, "bulges")), outer: truthy(field(v, "outer")) }
}

fn loops_of(v: &Value) -> Vec<Loop> {
    items(v).iter().map(loop_of).collect()
}

fn f32s_of(v: &Value) -> R<&[f32]> {
    match v {
        Value::F32s(t) => Ok(t),
        _ => Err(to_typescript("triangles that are not a Float32Array")),
    }
}

fn pair_value(pairs: Vec<(u32, String)>) -> Value {
    Value::Arr(pairs.into_iter().map(|(code, v)| Value::Arr(vec![Value::Num(code as f64), Value::Str(v)])).collect())
}

/// Writes the entities a probe's text, as the pair list the TypeScript gives (no writer state involved).
fn text_only(w: &Writer) -> Value {
    done(w, Value::Null)
}

/// The probe dispatcher for operations 123 to 147.
pub fn call(op: u32, input: &Value) -> R<Value> {
    guard(input)?;
    match op {
        123 => {
            let s = Shape::from_value(input.at(0));
            let layer = text_arg(input.at(1))?;
            let ltype = opt_text_arg(input.at(2))?;
            let mut w = state_of(input.at(3))?;
            let ret = emit(&mut w, &s, &layer, ltype.as_deref())?;
            Ok(done(&w, Value::Bool(ret)))
        }
        124 => {
            let pts = pts_of(input.at(0));
            let closed = truthy(input.at(1));
            let layer = text_arg(input.at(2))?;
            let ltype = opt_text_arg(input.at(3))?;
            let bulges: Option<Vec<f64>> = match input.at(4) {
                Value::Undefined | Value::Null => None,
                b => Some(number_list(b)),
            };
            let mut w = state_of(input.at(5))?;
            let ret = polyline(&mut w, &pts, closed, &layer, ltype.as_deref(), bulges.as_deref())?;
            Ok(done(&w, Value::Bool(ret)))
        }
        125 => {
            let sp = input.at(0);
            let control = pts_of(field(sp, "control"));
            let degree = vnum(field(sp, "degree"));
            let knots = number_list(field(sp, "knots"));
            let layer = text_arg(input.at(1))?;
            let ltype = opt_text_arg(input.at(2))?;
            let mut w = state_of(input.at(3))?;
            spline(&mut w, &control, degree, &knots, &layer, ltype.as_deref());
            Ok(done(&w, Value::Bool(true)))
        }
        126 => {
            let s = Shape::from_value(input.at(0));
            let layer = text_arg(input.at(1))?;
            let ltype = opt_text_arg(input.at(2))?;
            let mut w = state_of(input.at(3))?;
            let ret = arc(&mut w, &s, &layer, ltype.as_deref())?;
            Ok(done(&w, Value::Bool(ret)))
        }
        127 => {
            let s = Shape::from_value(input.at(0));
            let layer = text_arg(input.at(1))?;
            let mut w = state_of(input.at(2))?;
            let ret = text(&mut w, &s, &layer)?;
            Ok(done(&w, Value::Bool(ret)))
        }
        128 => {
            let s = Shape::from_value(input.at(0));
            let layer = text_arg(input.at(1))?;
            let laid = text_baselines(&s).ok_or_else(|| to_typescript("a shape with no text baselines"))?;
            let mut w = state_of(input.at(2))?;
            if w.ctx.is_none() {
                // write.ts's mtext reads the version of a file after R12 only: R12 never calls it
                return Err(to_typescript("mtext without a file after R12"));
            }
            let ret = mtext(&mut w, &s, &laid, &layer)?;
            Ok(done(&w, Value::Bool(ret)))
        }
        129 => {
            let layer = text_arg(input.at(0))?;
            let at = Pt::from_value(input.at(1));
            let size = vnum(input.at(2));
            let value: Vec<u16> = text_arg(input.at(3))?.encode_utf16().collect();
            let angle = vnum(input.at(4));
            let just = vnum(input.at(5)) as u32;
            let mut w = state_of(input.at(6))?;
            text_entity(&mut w, &layer, at, size, &value, angle, just);
            Ok(text_only(&w))
        }
        130 => {
            let loops = loops_of(input.at(0));
            let layer = text_arg(input.at(1))?;
            let mut w = state_of(input.at(2))?;
            hatch(&mut w, &loops, &layer);
            Ok(text_only(&w))
        }
        131 => {
            let loops = loops_of(input.at(0));
            let mut w = state_of(input.at(1))?;
            boundary(&mut w, &loops);
            Ok(text_only(&w))
        }
        132 => {
            let loops = loops_of(input.at(0));
            let layer = text_arg(input.at(1))?;
            let name = text_arg(input.at(2))?;
            let line = input.at(3);
            let pl = PatternLine {
                angle: vnum(field(line, "angle")),
                base: Pt::from_value(field(line, "base")),
                offset: Pt::from_value(field(line, "offset")),
                dashes: number_list(field(line, "dashes")),
            };
            let mut w = state_of(input.at(4))?;
            pattern_hatch(&mut w, &loops, &layer, &name, &pl);
            Ok(text_only(&w))
        }
        133 => {
            let loops = loops_of(input.at(0));
            let layer = text_arg(input.at(1))?;
            let g = input.at(2);
            let gradient = Gradient {
                name: text_arg(field(g, "name"))?,
                angle: vnum(field(g, "angle")),
                rgb1: rgb_of(text_arg(field(field(g, "colour1"), "color"))?.as_str()),
                rgb2: rgb_of(text_arg(field(field(g, "colour2"), "color"))?.as_str()),
            };
            let mut w = state_of(input.at(3))?;
            gradient_hatch(&mut w, &loops, &layer, &gradient);
            Ok(text_only(&w))
        }
        134 => {
            let m = poly_mesh(f32s_of(input.at(0))?);
            let layer = text_arg(input.at(1))?;
            let mut w = state_of(input.at(2))?;
            mesh_entity(&mut w, &m, &layer);
            Ok(text_only(&w))
        }
        135 => {
            let leaf = input.at(0);
            let rgb = rgb_of(text_arg(field(leaf, "color"))?.as_str());
            let tris = f32s_of(field(leaf, "triangles"))?;
            let layer = text_arg(input.at(1))?;
            let mut w = state_of(input.at(2))?;
            mesh3d(&mut w, rgb, vnum(field(leaf, "opacity")), tris, &layer);
            Ok(text_only(&w))
        }
        136 => {
            let name = text_arg(input.at(0))?;
            let layer = text_arg(input.at(1))?;
            let a = input.at(2);
            let at = InsertAt {
                x: vnum(field(a, "x")),
                y: vnum(field(a, "y")),
                sx: vnum(field(a, "sx")),
                sy: vnum(field(a, "sy")),
                rot: vnum(field(a, "rot")),
            };
            let mut w = state_of(input.at(3))?;
            insert(&mut w, &name, &layer, &at);
            Ok(text_only(&w))
        }
        137 => {
            let name = text_arg(input.at(0))?;
            let layer = text_arg(input.at(1))?;
            let a = input.at(2);
            let xyz = |v: &Value| Pt3 { x: vnum(field(v, "x")), y: vnum(field(v, "y")), z: vnum(field(v, "z")) };
            let at = Insert3D {
                at: xyz(field(a, "at")),
                ext: xyz(field(a, "ext")),
                sx: vnum(field(a, "sx")),
                sy: vnum(field(a, "sy")),
                sz: vnum(field(a, "sz")),
                rot: vnum(field(a, "rot")),
            };
            let mut w = state_of(input.at(3))?;
            insert3(&mut w, &name, &layer, &at);
            Ok(text_only(&w))
        }
        138 => {
            let s = input.at(0);
            let frozen: Vec<String> = items(field(s, "frozen")).iter().map(|h| text_arg(h)).collect::<R<Vec<String>>>()?;
            let spec = ViewportSpec {
                id: vnum(field(s, "id")),
                centre: Pt::from_value(field(s, "centre")),
                width: vnum(field(s, "width")),
                height: vnum(field(s, "height")),
                at: Pt::from_value(field(s, "at")),
                twist: vnum(field(s, "twist")),
                view_height: vnum(field(s, "viewHeight")),
                frozen,
                clip: None,
            };
            let mut w = state_of(input.at(1))?;
            viewport_entity(&mut w, &spec);
            Ok(text_only(&w))
        }
        139 => {
            let layer = text_arg(input.at(0))?;
            let block = text_arg(input.at(1))?;
            let mut w = state_of(input.at(3))?;
            dimension_entity(&mut w, &layer, &block, input.at(2));
            Ok(text_only(&w))
        }
        140 => {
            let text_pt = match input.at(1) {
                Value::Undefined | Value::Null => Value::Null,
                t => t.clone(),
            };
            Ok(any_dimension_layout(input.at(0), &text_pt))
        }
        141 => {
            let block = text_arg(input.at(1))?;
            let modern = truthy(input.at(2));
            Ok(pair_value(dimension_pairs(input.at(0), &block, modern)))
        }
        142 => Ok(dxf_light_of(input.at(0))),
        143 => Ok(pair_value(light_pairs(input.at(0), vnum(input.at(1))))),
        144 => {
            let ink = input.at(0);
            let mils = match field(ink, "mils") {
                Value::Num(m) => Some(*m),
                _ => None,
            };
            let rgb = vnum(field(ink, "rgb"));
            let mut w = state_of(input.at(1))?;
            rodeo_vwx::dxf_write::write_entities::ink_pairs(&mut w, Ink { rgb, mils, opacity: vnum(field(ink, "opacity")) });
            Ok(text_only(&w))
        }
        145 => {
            let ink = match input.at(0) {
                Value::Undefined | Value::Null => None,
                k => Some(Ink {
                    rgb: vnum(field(k, "rgb")),
                    mils: match field(k, "mils") {
                        Value::Num(m) => Some(*m),
                        _ => None,
                    },
                    opacity: vnum(field(k, "opacity")),
                }),
            };
            let mut w = state_of(input.at(1))?;
            layer_ink(&mut w, ink);
            Ok(text_only(&w))
        }
        146 => {
            let mut list: Vec<(Shape, String, Option<String>)> = Vec::new();
            for e in items(input.at(0)) {
                list.push((Shape::from_value(field(e, "shape")), text_arg(field(e, "layer"))?, opt_text_arg(field(e, "ltype"))?));
            }
            let mut w = state_of(input.at(1))?;
            entities(&mut w, &list)?;
            Ok(text_only(&w))
        }
        147 => {
            let typ = text_arg(input.at(0))?;
            let layer = text_arg(input.at(1))?;
            let ltype = opt_text_arg(input.at(2))?;
            let subclass = opt_text_arg(input.at(3))?;
            let mut w = state_of(input.at(4))?;
            start(&mut w, &typ, &layer, ltype.as_deref(), subclass.as_deref());
            Ok(text_only(&w))
        }
        _ => Err(format!("no writer entity operation {op}")),
    }
}
