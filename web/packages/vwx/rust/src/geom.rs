//! The slice-4 geometry helpers' probe operations (lib.rs dispatches 100 to 159 here). Each operation is one exported
//! function of the TypeScript files, in the order its input lists the arguments. See src/vwxGeomWasm.check.ts.
//!   100  readWallBreaks(data, components, sizes)           wallBreaks.ts   -> WallBreakList | null
//!   101  wallComponentCount(type69Length, sizes)           wallBreaks.ts   -> number | null
//!   102  solveBreakSizes(walls)                            wallBreaks.ts   -> sizes | null
//!   103  fallbackBreakSizes(year, walls)                   wallBreaks.ts   -> sizes | null
//!   104  moveWallBreak(data, list, index, off)             wallBreaks.ts   -> Uint8Array
//!   105  removeWallBreak(data, list, index)                wallBreaks.ts   -> Uint8Array
//!   106  addSymbolBreak(data, list, block, off, flags, height, ref)  wallBreaks.ts -> Uint8Array
//!   107  symbolBreakFlags(isPlugin, mirrored, yAgainstLeft, keep)    wallBreaks.ts -> number
//!   108  symbolBlockFromHead(data, components, sizes)      wallBreaks.ts   -> null
//!   110  mapUvs(tris, spec)                                 texcoords.ts    -> Float64Array
//!   111  perimeterDistances(tris, smoothOnly)               texcoords.ts    -> Float64Array
//!   112  capOf(tris, t)                                     texcoords.ts    -> 1 | -1 | 0
//!   120  simplifyMesh(m, keep)                               decimate.ts     -> Simplified | null
//!   140  solidEdges(tris)                                   wallCut3d.ts   -> Float64Array
//!   141  solidVolume(tris)                                    wallCut3d.ts   -> number
//!   142  cutOpening(tris, frame, o)                          wallCut3d.ts   -> CutSolid | null
//!   143  fillOpening(tris, frame, o)                          wallCut3d.ts   -> CutSolid | null
//!   144  lastRefusal()                                       wallCut3d.ts   -> string
//!   130  cutPlanOpening(parts, a0, a1)                       wallCutPlan.ts  -> PlanChange[]
//!   131  closePlanOpening(parts, a0, a1, trim)                 wallCutPlan.ts  -> PlanChange[]

use crate::decimate::simplify_mesh;
use crate::wall_cut3d::{cut_opening, fill_opening, last_refusal, solid_edges, solid_volume, CutSolid, Frame, Opening};
use crate::wall_cut_plan::{changes_value, close_plan_opening, cut_plan_opening, PlanPart};
use crate::texcoords::{cap_of, map_uvs, perimeter_distances, MapSpec};
use crate::types::{field, items, num, truthy};
use crate::wall_breaks::{
    add_symbol_break, fallback_break_sizes, integral, list_value, move_wall_break, read_wall_breaks, remove_wall_break, solve_break_sizes,
    symbol_break_flags, wall_component_count, ListIn, Sizes, Wall,
};
use rodeo_format::{wasm, Obj, Value};

fn arg(input: &Value, i: usize) -> &Value {
    input.at(i)
}

fn bytes<'a>(v: &'a Value, what: &str) -> Result<&'a [u8], String> {
    v.as_bytes().ok_or_else(|| format!("{what} is not bytes"))
}

/// A Float64Array's numbers, as they crossed.
fn f64s<'a>(v: &'a Value, what: &str) -> Result<&'a [f64], String> {
    match v {
        Value::F64s(a) => Ok(a.as_slice()),
        _ => Err(format!("{what} is not a Float64Array")),
    }
}

fn opt_num(v: &Value) -> Option<f64> {
    match v {
        Value::Undefined | Value::Null => None,
        x => Some(num(x)),
    }
}

/// The walls of solveBreakSizes and fallbackBreakSizes: {data, components69}.
fn walls_of(v: &Value) -> Result<Vec<Wall<'_>>, String> {
    items(v)
        .iter()
        .map(|w| Ok(Wall { data: bytes(field(w, "data"), "a wall")?, components69: opt_num(field(w, "components69")) }))
        .collect()
}

/// The sizes and component count of a wall are whole numbers in what the TypeScript passes; anything else goes back to
/// the TypeScript (a fraction would move the block arithmetic off whole bytes).
fn whole(components: f64, sizes: &Sizes) -> Result<(), String> {
    if integral(components) && sizes.integral() {
        Ok(())
    } else {
        Err(wasm::to_typescript("a fraction in a wall's sizes or components"))
    }
}

/// A wall list's own fields, checked as whole for the same reason.
fn list_in(v: &Value) -> Result<ListIn, String> {
    let list = ListIn::from_value(v);
    if integral(list.components) && list.sizes.integral() && integral(list.count_at) {
        Ok(list)
    } else {
        Err(wasm::to_typescript("a fraction in a wall's break list"))
    }
}

/// Runs probe operation `op` (100 to 159) on its input.
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let out = match op {
        100 => {
            let d = bytes(arg(input, 0), "the record")?;
            let components = num(arg(input, 1));
            let sizes = Sizes::from_value(arg(input, 2));
            whole(components, &sizes)?;
            match read_wall_breaks(d, components, &sizes) {
                Some((count_at, breaks)) => list_value(count_at, &breaks, components, arg(input, 2).clone()),
                None => Value::Null,
            }
        }
        101 => {
            let sizes = arg(input, 1);
            let base = num(field(sizes, "comp69Base"));
            let stride = num(field(sizes, "comp69Stride"));
            match wall_component_count(opt_num(arg(input, 0)), base, stride) {
                Some(n) => Value::Num(n),
                None => Value::Null,
            }
        }
        102 => {
            let walls = walls_of(arg(input, 0))?;
            match solve_break_sizes(&walls) {
                Some(s) => s.to_value(),
                None => Value::Null,
            }
        }
        103 => {
            let walls = walls_of(arg(input, 1))?;
            match fallback_break_sizes(opt_num(arg(input, 0)), &walls) {
                Some(s) => s.to_value(),
                None => Value::Null,
            }
        }
        104 => {
            let d = bytes(arg(input, 0), "the record")?;
            let list = list_in(arg(input, 1))?;
            Value::Bytes(move_wall_break(d, &list, num(arg(input, 2)), num(arg(input, 3)))?)
        }
        105 => {
            let d = bytes(arg(input, 0), "the record")?;
            let list = list_in(arg(input, 1))?;
            Value::Bytes(remove_wall_break(d, &list, num(arg(input, 2)))?)
        }
        106 => {
            let d = bytes(arg(input, 0), "the record")?;
            let list = list_in(arg(input, 1))?;
            let block = match arg(input, 2) {
                Value::Bytes(b) => b.as_slice(),
                _ => return Err("the block to add is not bytes".to_string()),
            };
            Value::Bytes(add_symbol_break(
                d,
                &list,
                block,
                num(arg(input, 3)),
                num(arg(input, 4)),
                num(arg(input, 5)),
                num(arg(input, 6)),
            )?)
        }
        107 => {
            let keep = match arg(input, 3) {
                Value::Undefined => 0.0,
                k => num(k),
            };
            Value::Num(symbol_break_flags(
                crate::types::truthy(arg(input, 0)),
                crate::types::truthy(arg(input, 1)),
                crate::types::truthy(arg(input, 2)),
                keep,
            ))
        }
        108 => Value::Null,
        110 => Value::F64s(map_uvs(f64s(arg(input, 0), "the triangles")?, &MapSpec::from_value(arg(input, 1)))),
        111 => Value::F64s(perimeter_distances(f64s(arg(input, 0), "the triangles")?, truthy(arg(input, 1)))),
        112 => Value::Num(cap_of(f64s(arg(input, 0), "the triangles")?, num(arg(input, 1))) as f64),
        120 => simplify(arg(input, 0), num(arg(input, 1)))?,
        140 => Value::F64s(solid_edges(f64s(arg(input, 0), "the solid")?)),
        141 => Value::Num(solid_volume(f64s(arg(input, 0), "the solid")?)),
        142 => solid_value(cut_opening(f64s(arg(input, 0), "the solid")?, frame_of(arg(input, 1)), opening_of(arg(input, 2)))),
        143 => solid_value(fill_opening(f64s(arg(input, 0), "the solid")?, frame_of(arg(input, 1)), opening_of(arg(input, 2)))),
        144 => Value::from(last_refusal().as_str()),
        130 => changes_value(&cut_plan_opening(&plan_parts(arg(input, 0)), num(arg(input, 1)), num(arg(input, 2)), &[])?),
        131 => {
            let trim = match arg(input, 3) {
                Value::Undefined => 60.0,
                t => num(t),
            };
            changes_value(&close_plan_opening(&plan_parts(arg(input, 0)), num(arg(input, 1)), num(arg(input, 2)), trim, &[])?)
        }
        _ => return Err(format!("no geometry operation {op}")),
    };
    Ok(out)
}

/// simplifyMesh(m, keep): m = {points, carried?: {values, size}, triangles, parts}. Returns {points, carried, triangles,
/// parts, given} as Float64Arrays and a number, or null where the TypeScript would read an undefined value.
fn simplify(m: &Value, keep: f64) -> Result<Value, String> {
    let points = arg_nums(field(m, "points"), "the points")?;
    let triangles = arg_nums(field(m, "triangles"), "the triangles")?;
    let parts = arg_nums(field(m, "parts"), "the parts")?;
    let carried = match field(m, "carried") {
        Value::Undefined | Value::Null => None,
        c => Some((arg_nums(field(c, "values"), "the carried values")?, num(field(c, "size")) as usize)),
    };
    let carried_ref = carried.as_ref().map(|(v, s)| (v.as_slice(), *s));
    let out = match simplify_mesh(&points, carried_ref, &triangles, &parts, keep) {
        Ok(o) => o,
        Err(why) => return Err(why),
    };
    Ok(Value::from(
        Obj::new()
            .set("points", Value::F64s(out.points))
            .set("carried", Value::F64s(out.carried))
            .set("triangles", Value::F64s(out.triangles))
            .set("parts", Value::F64s(out.parts))
            .set("given", out.given as f64),
    ))
}

fn arg_nums(v: &Value, what: &str) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(|| format!("{what} is not a list of numbers"))
}

/// The parts of a wall plan (PlanPart[]), read as they crossed.
fn plan_parts(v: &Value) -> Vec<PlanPart> {
    items(v).iter().map(PlanPart::from_value).collect()
}

fn frame_of(v: &Value) -> Frame {
    let (start, u) = (field(v, "start"), field(v, "u"));
    Frame { sx: num(field(start, "x")), sy: num(field(start, "y")), ux: num(field(u, "x")), uy: num(field(u, "y")) }
}

fn opening_of(v: &Value) -> Opening {
    Opening { a0: num(field(v, "a0")), a1: num(field(v, "a1")), z0: num(field(v, "z0")), z1: num(field(v, "z1")) }
}

/// A CutSolid as {triangles, edges} (Float64Arrays), or null.
fn solid_value(s: Option<CutSolid>) -> Value {
    match s {
        None => Value::Null,
        Some(s) => Value::from(Obj::new().set("triangles", Value::F64s(s.triangles)).set("edges", Value::F64s(s.edges))),
    }
}
