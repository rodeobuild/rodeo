//! Probe operations 500-599: the vwx readers of resources, stories, data and helpers (slice 8), one arm per TypeScript
//! file. Each takes its arguments as the TypeScript function does (a record's bytes for a Rec's data), and gives the
//! TypeScript's value. Nothing routes through these yet: src/<name>Wasm.check.ts puts each to the check.
//!
//!  500  readNameTable(data)                 names.ts          -> Map<number, string>
//!  501  writeNameTable(data, names)         names.ts          -> Uint8Array
//!  510  readLayerView(data)                 layerView.ts      -> LayerView | null
//!  511  writeLayerView(data, view)          layerView.ts      -> Uint8Array (throws the TypeScript's messages)
//!  520  readStyleLayers(data)               styleRecords.ts   -> StyleLayer[] | null
//!  521  styleLayout(length, count)          styleRecords.ts   -> Layout | null
//!  522  layersChain(layers)                 styleRecords.ts   -> boolean (layers: {start, end}[])
//!  523  stackThickness(layers)              styleRecords.ts   -> number (layers: {thickness}[])
//!  524  readShaderRecord(data, format)        textureShaders.ts -> ShaderRecord | null
//!  530-535  dimension facts and ticks          vwxDimension.ts   (see dimension_op)
//!  540  readStory(data)                       stories.ts        -> Story | null
//!  541  writeStory(data, change)              stories.ts        -> Uint8Array
//!  1432 writeStories(datas, change)           stories.ts        -> [Uint8Array]  (541 for every record, in order)
//!  542  storyRoundTrips(data)                  stories.ts        -> boolean
//!  543  newStory(like, suffix, elevation)     stories.ts        -> Uint8Array

use crate::legacy::R;
use crate::layer_view::{self, LayerView};
use crate::names;
use crate::params::FormatDef;
use crate::style_records::{self, layers_value};
use crate::stories;
use crate::texture_shaders;
use crate::vwx_dimension::{angular_facts, angular_value, dimension_facts_of, dimension_kind_of, dimension_ticks, linear_facts, linear_value, radial_facts, radial_value, DimensionChild};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

fn num_arg(input: &Value, i: usize) -> R<f64> {
    input.at(i).as_f64().ok_or_else(|| to_typescript("an argument that is not a number"))
}

fn num_field(v: &Value, key: &str) -> R<f64> {
    v.get(key).as_f64().ok_or_else(|| to_typescript("a field that is not a number"))
}

fn items(v: &Value) -> Vec<Value> {
    match v {
        Value::Arr(a) => a.clone(),
        _ => Vec::new(),
    }
}

fn bytes(v: &Value) -> R<&[u8]> {
    v.as_bytes().ok_or_else(|| to_typescript("an argument that is not bytes"))
}

fn view_value(v: &LayerView) -> Value {
    Obj::new()
        .set("projection", v.projection)
        .set("renderMode", v.render_mode as f64)
        .set("right", Value::Nums(v.right.to_vec()))
        .set("up", Value::Nums(v.up.to_vec()))
        .set("toward", Value::Nums(v.toward.to_vec()))
        .set("at", Value::Nums(v.at.to_vec()))
        .into()
}

/// Three numbers from a list; a list of another length is the TypeScript's (its checks read the length).
fn triple(v: &Value) -> R<[f64; 3]> {
    match v.nums() {
        Some(n) if n.len() == 3 => Ok([n[0], n[1], n[2]]),
        _ => Err(to_typescript("a list that is not three numbers")),
    }
}

/// A dimension's children as the TypeScript passes them: { type, data } for each.
fn dim_children(v: &Value) -> R<Vec<DimensionChild<'_>>> {
    match v {
        Value::Arr(a) => a
            .iter()
            .map(|c| {
                Ok(DimensionChild {
                    kind: num_field(c, "type")?,
                    data: c.get("data").as_bytes().ok_or_else(|| to_typescript("a child whose data is not bytes"))?,
                })
            })
            .collect(),
        _ => Err(to_typescript("the children are not a list")),
    }
}

/// The child types as a list of numbers.
fn child_types(v: &Value) -> R<Vec<f64>> {
    v.nums().ok_or_else(|| to_typescript("the child types are not numbers"))
}

/// Ops 530-535: vwxDimension.ts.
fn dimension_op(op: u32, input: &Value) -> R<Value> {
    let d = bytes(input.at(0))?;
    Ok(match op {
        530 => linear_facts(d, &dim_children(input.at(1))?).map_or(Value::Null, linear_value),
        531 => match dimension_ticks(d, &dim_children(input.at(1))?) {
            Some(shapes) => Value::Arr(shapes),
            None => Value::Null,
        },
        532 => dimension_kind_of(d).map_or(Value::Null, |k| Value::Num(k as f64)),
        533 => angular_facts(d, &dim_children(input.at(1))?).map_or(Value::Null, angular_value),
        534 => radial_facts(d, &child_types(input.at(1))?).map_or(Value::Null, radial_value),
        _ => dimension_facts_of(d, &dim_children(input.at(1))?).unwrap_or(Value::Null),
    })
}

/// A string's UTF-16 units as the TypeScript's string has them (a lone surrogate arrives as Str16).
fn units_of(v: &Value) -> R<Vec<u16>> {
    match v {
        Value::Str(s) => Ok(s.encode_utf16().collect()),
        Value::Str16(u) => Ok(u.clone()),
        _ => Err(to_typescript("a value that is not a string")),
    }
}

/// A StoryChange as writeStory takes it; a part that is undefined or null is left out.
fn story_change(v: &Value) -> R<stories::StoryChange> {
    let present = |x: &Value| !matches!(x, Value::Undefined | Value::Null);
    let suffix = match v.get("suffix") {
        x if present(x) => Some(units_of(x)?),
        _ => None,
    };
    let elevation = match v.get("elevation") {
        x if present(x) => Some(x.as_f64().ok_or_else(|| to_typescript("an elevation that is not a number"))?),
        _ => None,
    };
    let layers = match v.get("layers") {
        Value::Map(kv) => Some(
            kv.iter()
                .map(|(k, val)| Ok((units_of(k)?, units_of(val)?)))
                .collect::<R<Vec<(Vec<u16>, Vec<u16>)>>>()?,
        ),
        x if present(x) => return Err(to_typescript("the layers are not a Map")),
        _ => None,
    };
    let levels = match v.get("levels") {
        Value::Arr(items) => Some(
            items
                .iter()
                .map(|l| {
                    let from = match l.get("from") {
                        x if present(x) => Some(x.as_f64().ok_or_else(|| to_typescript("a from that is not a number"))?),
                        _ => None,
                    };
                    Ok(stories::LevelSpec {
                        from,
                        kind: units_of(l.get("type"))?,
                        elevation: num_field(l, "elevation")?,
                        layer: units_of(l.get("layer"))?,
                    })
                })
                .collect::<R<Vec<stories::LevelSpec>>>()?,
        ),
        x if present(x) => return Err(to_typescript("the levels are not a list")),
        _ => None,
    };
    Ok(stories::StoryChange { suffix, elevation, layers, levels })
}

/// The call's routing for ops 500-599.
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        500 => {
            let names = names::read_name_table(bytes(input.at(0))?)?;
            Ok(Value::Map(names.into_iter().map(|(i, s)| (Value::Num(i as f64), Value::Str(s))).collect()))
        }
        501 => {
            let entries: Vec<(f64, Value)> = match input.at(1) {
                Value::Map(kv) => kv
                    .iter()
                    .map(|(k, v)| match k {
                        Value::Num(n) => Ok((*n, v.clone())),
                        _ => Err(to_typescript("a name table key that is not a number")),
                    })
                    .collect::<R<_>>()?,
                _ => return Err(to_typescript("the names are not a Map")),
            };
            Ok(Value::Bytes(names::write_name_table(bytes(input.at(0))?, &entries)?))
        }
        510 => Ok(match layer_view::read_layer_view(bytes(input.at(0))?) {
            Some(v) => view_value(&v),
            None => Value::Null,
        }),
        511 => {
            let d = bytes(input.at(0))?;
            let view = input.at(1);
            let projection = view.get("projection").as_str();
            let render_mode = view.get("renderMode").as_f64().ok_or_else(|| to_typescript("a render mode that is not a number"))?;
            let axes = [triple(view.get("right"))?, triple(view.get("up"))?, triple(view.get("toward"))?];
            let at = triple(view.get("at"))?;
            Ok(Value::Bytes(layer_view::write_layer_view(d, projection, render_mode, &axes, &at)?))
        }
        520 => Ok(match style_records::read_style_layers(bytes(input.at(0))?) {
            Some(layers) => layers_value(&layers),
            None => Value::Null,
        }),
        521 => Ok(style_records::layout_value(style_records::style_layout(num_arg(input, 0)?, num_arg(input, 1)?))),
        522 => {
            let layers = items(input.at(0)).iter().map(|l| Ok((num_field(l, "start")?, num_field(l, "end")?))).collect::<R<Vec<(f64, f64)>>>()?;
            Ok(Value::Bool(style_records::layers_chain(&layers)))
        }
        523 => {
            let t = items(input.at(0)).iter().map(|l| num_field(l, "thickness")).collect::<R<Vec<f64>>>()?;
            Ok(Value::Num(style_records::stack_thickness(&t)))
        }
        530..=535 => dimension_op(op, input),
        544..=548 => crate::dataviz::probe(op, input),
        552..=554 => crate::parasolid::probe(op, input),
        555..=560 => crate::resources::probe(op, input),
        540 => stories::read_story(bytes(input.at(0))?),
        541 => {
            let change = story_change(input.at(1))?;
            Ok(Value::Bytes(stories::write_story(bytes(input.at(0))?, &change)?))
        }
        1432 => {
            // writeStory for every record of the list, with the one change: each written as 541 writes it, in order
            let change = story_change(input.at(1))?;
            let Value::Arr(items) = input.at(0) else {
                return Err(to_typescript("the story records are not a list"));
            };
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                out.push(Value::Bytes(stories::write_story(bytes(item)?, &change)?));
            }
            Ok(Value::Arr(out))
        }
        542 => Ok(Value::Bool(stories::story_round_trips(bytes(input.at(0))?)?)),
        543 => {
            let suffix = units_of(input.at(1))?;
            let elevation = num_arg(input, 2)?;
            Ok(Value::Bytes(stories::new_story(bytes(input.at(0))?, &suffix, elevation)))
        }
        524 => {
            let fmt = FormatDef::from_value(input.at(1))?;
            Ok(texture_shaders::read_shader_record(bytes(input.at(0))?, &fmt)?.unwrap_or(Value::Null))
        }
        _ => Err(format!("no operation {op}")),
    }
}
