//! Probe operations 100 to 123: the DXF writer's small pieces (write_text.rs, write_geom.rs), each called with its
//! arguments in the TypeScript's order, for dxfWriteWasm.check.ts to compare with the TypeScript to the bit. Nothing
//! here reads a document: a colour is its CSS text, a shape or a stop is the object the TypeScript has.
//!
//!   100 num(v)                       101 preciseNum(v)             102 dxfString(s)
//!   103 normDeg(d)                   104 aciOf(rgb)                105 weightOf(mils)
//!   106 names: [raws, version|null, taken] → the names in order, sharing `taken` (symbolName: null is R12's uniqueName)
//!   107 patternName(raw, n)          108 mtextText(s, version)     109 encodeChar(ch, version)
//!   110 escapesText(version)         111 fitText(s, version)       112 handles(n) → [handles, seed]
//!   113 ellipseFrame(rx, ry, a0, sweep, full)
//!   114 rgbOf(css)                   115 xyBoundsOf(Float32Array)  116 polyMeshOf(Float32Array)
//!   117 solidFill(attrs, back, fore) 118 roundRectLoop(corners, rx, ry)
//!   119 fillLoops(shape)             120 smoothSpline(shape)       121 patternLineOf(family)
//!   122 dxfGradientOf(stops, map|undefined, bbox)

use rodeo_vwx::dxf_write::write_geom::{
    aci_of, dxf_gradient_of, ellipse_frame, fill_loops, pattern_line_of, poly_mesh_of, rgb_of, round_rect_loop, smooth_spline, solid_fill, weight_of, xy_bounds_of,
    Loop,
};
use rodeo_vwx::dxf_write::write_text::{dxf_string_units, encode_char, escapes_text, fit_text, mtext_text, norm_deg, num, pattern_name, precise_num, symbol_name, text_of, Handles, Taken};
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use rodeo_vwx::hatch_lines::HatchFamily;
use rodeo_vwx::types::{field, items, num as vnum, BBox, FillMapping, Pt, Shape};

/// Argument i as a number: a number list crosses packed (Nums) and reads by index.
fn num_arg(input: &Value, i: usize) -> f64 {
    match input {
        Value::Nums(v) => v.get(i).copied().unwrap_or(f64::NAN),
        other => vnum(other.at(i)),
    }
}

/// Argument i as a string, or the TypeScript's own handling when it has an unpaired surrogate.
fn str_arg(input: &Value, i: usize) -> Result<&str, String> {
    text_of(input.at(i).as_str())
}

/// Argument i as a list of strings.
fn strs_arg(input: &Value, i: usize) -> Result<Vec<String>, String> {
    items(input.at(i)).iter().map(|v| text_of(v.as_str()).map(str::to_string)).collect()
}

/// The version argument: null for R12, else the version's name.
fn version_arg(input: &Value, i: usize) -> Result<Option<&str>, String> {
    match input.at(i) {
        Value::Str(s) => Ok(Some(s.as_str())),
        Value::Str16(_) => Err(to_typescript("a version with an unpaired surrogate")),
        _ => Ok(None),
    }
}

fn str_value(s: String) -> Value {
    Value::Str(s)
}

fn f32s(v: &Value) -> Result<&[f32], String> {
    match v {
        Value::F32s(t) => Ok(t),
        _ => Err(to_typescript("a piece's triangles that are not a Float32Array")),
    }
}

fn pt_arg(v: &Value) -> Pt {
    Pt::from_value(v)
}

fn loop_value(l: &Loop) -> Value {
    l.to_value()
}

/// The loops of a fill (or null), as the TypeScript's list.
fn loops_value(loops: Option<Vec<Loop>>) -> Value {
    match loops {
        Some(ls) => Value::Arr(ls.iter().map(loop_value).collect()),
        None => Value::Null,
    }
}

/// The module's probe operations 100 to 122.
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        100 => Ok(str_value(num(num_arg(input, 0)))),
        101 => Ok(str_value(precise_num(num_arg(input, 0)))),
        102 => {
            let units: Vec<u16> = match input.at(0) {
                Value::Str(s) => s.encode_utf16().collect(),
                Value::Str16(u) => u.clone(),
                _ => return Err(to_typescript("dxfString of something that is not a string")),
            };
            Ok(rodeo_format::js::string_from_utf16(&dxf_string_units(&units)))
        }
        103 => Ok(Value::Num(norm_deg(num_arg(input, 0)))),
        104 => Ok(Value::Num(aci_of(num_arg(input, 0)))),
        105 => Ok(Value::Num(weight_of(num_arg(input, 0)))),
        106 => {
            let raws = strs_arg(input, 0)?;
            let version = version_arg(input, 1)?;
            let mut taken = Taken::of(&strs_arg(input, 2)?);
            let mut out = Vec::with_capacity(raws.len());
            for raw in &raws {
                out.push(str_value(symbol_name(raw, &mut taken, version)?));
            }
            Ok(Value::Arr(out))
        }
        107 => Ok(str_value(pattern_name(str_arg(input, 0)?, num_arg(input, 1)))),
        108 => {
            let v = version_arg(input, 1)?.ok_or_else(|| to_typescript("mtextText without a version"))?;
            Ok(str_value(mtext_text(str_arg(input, 0)?, v)))
        }
        109 => {
            let v = version_arg(input, 1)?.ok_or_else(|| to_typescript("encodeChar without a version"))?;
            let ch = str_arg(input, 0)?;
            Ok(str_value(encode_char(ch.chars().next().unwrap_or('\0'), v)))
        }
        110 => {
            let v = version_arg(input, 0)?.ok_or_else(|| to_typescript("escapesText without a version"))?;
            Ok(Value::Bool(escapes_text(v)))
        }
        111 => {
            let v = version_arg(input, 1)?.ok_or_else(|| to_typescript("fitText without a version"))?;
            Ok(str_value(fit_text(str_arg(input, 0)?, v)))
        }
        112 => {
            let n = num_arg(input, 0);
            let mut h = Handles::default();
            let count = if n.is_finite() && n > 0.0 { n as u64 } else { 0 };
            let mut out = Vec::new();
            for _ in 0..count {
                out.push(str_value(h.next()));
            }
            Ok(Value::Obj(vec![("handles".into(), Value::Arr(out)), ("seed".into(), str_value(h.seed()))]))
        }
        113 => {
            let full = matches!(input.at(4), Value::Bool(true));
            Ok(ellipse_frame(num_arg(input, 0), num_arg(input, 1), num_arg(input, 2), num_arg(input, 3), full))
        }
        114 => Ok(Value::Num(rgb_of(str_arg(input, 0)?))),
        115 => Ok(xy_bounds_of(f32s(input.at(0))?)),
        116 => Ok(poly_mesh_of(f32s(input.at(0))?)),
        117 => solid_fill(input.at(0), str_arg(input, 1)?, str_arg(input, 2)?),
        118 => {
            let corners: Vec<Pt> = items(input.at(0)).iter().map(pt_arg).collect();
            Ok(match round_rect_loop(&corners, num_arg(input, 1), num_arg(input, 2)) {
                Some(l) => loop_value(&l),
                None => Value::Null,
            })
        }
        119 => {
            let shape = Shape::from_value(input.at(0));
            Ok(loops_value(fill_loops(&shape)?))
        }
        120 => {
            let shape = Shape::from_value(input.at(0));
            Ok(match smooth_spline(&shape) {
                Some((control, knots)) => Value::Obj(vec![
                    ("control".into(), Value::Arr(control.iter().map(|p| p.to_value()).collect())),
                    ("degree".into(), Value::Num(2.0)),
                    ("knots".into(), Value::Nums(knots)),
                ]),
                None => Value::Null,
            })
        }
        121 => Ok(pattern_line_of(&family_of(input.at(0)))),
        122 => {
            let stops = items(input.at(0)).to_vec();
            let map = match input.at(1) {
                Value::Undefined | Value::Null => None,
                m => Some(FillMapping::from_value(m)),
            };
            let b = BBox::from_value(input.at(2));
            Ok(dxf_gradient_of(&stops, map.as_ref(), &b).unwrap_or(Value::Null))
        }
        _ => Err(format!("no writer probe operation {op}")),
    }
}

/// A hatch family from its object (types.ts HatchFamily as hatchFamilies gives it).
fn family_of(v: &Value) -> HatchFamily {
    HatchFamily {
        color: vnum(field(v, "color")),
        weight: vnum(field(v, "weight")),
        base: pt_arg(field(v, "base")),
        offset: pt_arg(field(v, "offset")),
        dir: pt_arg(field(v, "dir")),
        period: vnum(field(v, "period")),
        on: vnum(field(v, "on")),
    }
}
