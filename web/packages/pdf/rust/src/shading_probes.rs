//! The probes of shadings and meshes (slice_probes.rs routes operations 77 to 82 here), compared with the TypeScript in
//! src/pdfColourWasm.check.ts. Points are flat numbers (x, y, x, y, ...); a piece is {pts, rgb}.
//!   77 [bytes, type, layout]        readMeshTriangles then meshTriangles: a list of pieces, or null
//!   78 [bytes, type, layout]        readMeshPatches then meshPatches: a list of pieces, or null
//!   79 [subject, convex]            clipToConvex, flat points
//!   80 [samples]                    {stops: [{at, rgb}] or null, tv (totalVariation), bands (bandCount of tv)}
//!   81 [kind, numbers]              0 axialStrip [x0,y0,x1,y1,sa,sb]; 1 discPolygon [cx,cy,r]; 2 boxOfPoints [flat points];
//!                                   3 boxesMeet [8 numbers]; flat points, a box, or a boolean
//!   82 [bytes, stream, type, cs, fn] meshAverage: the average colour, or null
//! A layout is {bpcoord, bpcomp, bpflag, decode, comps, verticesPerRow}. The colour of a mesh here is test_rgb, which is
//! the same function on both sides (the check's rgbOf), so the probes need no colour space to be built.

use crate::colour;
use crate::file::{Obj, Ref, Reader};
use crate::geometry::{BBox, Pt};
use crate::mesh::{mesh_patches, mesh_triangles, read_mesh_patches, read_mesh_triangles, MeshLayout, MeshPiece};
use crate::shading::{axial_strip, band_count, box_of_points, boxes_meet, clip_to_convex, disc_polygon, fit_stops, total_variation, FittedStop};
use crate::util::{handed, num};
use rodeo_format::js;
use rodeo_format::{Obj as VObj, Value};

/// The colour a probe's mesh gives a colour: null for none (no components, or a first one above 0.97), else the
/// first three components clamped to 0 to 1 (the second and third standing in for the first when missing).
pub fn test_rgb(c: &[f64]) -> Option<[f64; 3]> {
    if c.is_empty() || c[0] > 0.97 {
        return None;
    }
    let clamp = |x: f64| js::min(1.0, js::max(0.0, x));
    let c1 = c.get(1).copied().unwrap_or(c[0]);
    let c2 = c.get(2).copied().unwrap_or(c[0]);
    Some([clamp(c[0]), clamp(c1), clamp(c2)])
}

fn bytes_arg(v: &Value) -> Result<Vec<u8>, String> {
    match v {
        Value::Bytes(b) => Ok(b.clone()),
        _ => Err(handed()),
    }
}

fn nums_arg(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::Nums(n) => Ok(n.clone()),
        Value::Arr(a) => a
            .iter()
            .map(|x| match x {
                Value::Num(n) => Ok(*n),
                _ => Err(handed()),
            })
            .collect(),
        Value::Undefined | Value::Null => Ok(Vec::new()),
        _ => Err(handed()),
    }
}

fn flat(pts: &[Pt]) -> Value {
    Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect())
}

fn pts_arg(v: &Value) -> Result<Vec<Pt>, String> {
    let n = nums_arg(v)?;
    if n.len() % 2 != 0 {
        return Err(handed());
    }
    Ok(n.chunks(2).map(|c| Pt { x: c[0], y: c[1] }).collect())
}

/// A non-negative whole number field, or a hand-off (the TypeScript validates layouts before it reads them).
fn whole(v: f64) -> Result<usize, String> {
    if v >= 0.0 && v.fract() == 0.0 && v.is_finite() {
        Ok(v as usize)
    } else {
        Err(handed())
    }
}

/// A mesh layout from its probe list: [bpcoord, bpcomp, bpflag, decode, comps, verticesPerRow].
fn layout_of(v: &Value) -> Result<MeshLayout, String> {
    let bpcoord = whole(num(v.at(0))?)?;
    let bpcomp = whole(num(v.at(1))?)?;
    let bpflag = whole(num(v.at(2))?)?;
    let decode = nums_arg(v.at(3))?;
    let comps = whole(num(v.at(4))?)?;
    let vertices_per_row = num(v.at(5))?;
    Ok(MeshLayout { bpcoord, bpcomp, bpflag, decode, comps, vertices_per_row })
}

fn piece_value(p: &MeshPiece) -> Value {
    Value::Obj(VObj::new().set("pts", flat(&p.pts)).set("rgb", Value::Nums(p.rgb.to_vec())).0)
}

fn pieces_value(pieces: &[MeshPiece]) -> Value {
    Value::Arr(pieces.iter().map(piece_value).collect())
}

fn ref_obj(num: f64) -> Obj {
    Obj::Ref(Ref { num, gen: 0.0 })
}

pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        77 => {
            let data = bytes_arg(input.at(0))?;
            let typ = num(input.at(1))?;
            let layout = layout_of(input.at(2))?;
            if typ != 4.0 && typ != 5.0 {
                return Err(handed());
            }
            match read_mesh_triangles(&data, typ as u32, &layout)? {
                Some(tris) => Ok(pieces_value(&mesh_triangles(&tris, &mut test_rgb))),
                None => Ok(Value::Null),
            }
        }
        78 => {
            let data = bytes_arg(input.at(0))?;
            let typ = num(input.at(1))?;
            let layout = layout_of(input.at(2))?;
            if typ != 6.0 && typ != 7.0 {
                return Err(handed());
            }
            match read_mesh_patches(&data, typ as u32, &layout) {
                Some(patches) => Ok(pieces_value(&mesh_patches(&patches, &mut test_rgb))),
                None => Ok(Value::Null),
            }
        }
        79 => {
            let subject = pts_arg(input.at(0))?;
            let convex = pts_arg(input.at(1))?;
            Ok(flat(&clip_to_convex(&subject, &convex)))
        }
        80 => {
            let samples: Vec<Vec<f64>> = match input.at(0) {
                Value::Arr(a) => a.iter().map(nums_arg).collect::<Result<_, _>>()?,
                _ => return Err(handed()),
            };
            let tv = if samples.is_empty() { 0.0 } else { total_variation(&samples) };
            let stops = match fit_stops(&samples) {
                Some(stops) => Value::Arr(stops.iter().map(stop_value).collect()),
                None => Value::Null,
            };
            Ok(Value::Obj(VObj::new().set("stops", stops).set("tv", tv).set("bands", band_count(tv)).0))
        }
        81 => {
            let kind = num(input.at(0))?;
            let nums = nums_arg(input.at(1))?;
            let arg = |i: usize| nums.get(i).copied().unwrap_or(f64::NAN);
            match kind as u32 {
                0 => Ok(flat(&axial_strip(arg(0), arg(1), arg(2), arg(3), arg(4), arg(5)))),
                1 => Ok(flat(&disc_polygon(arg(0), arg(1), arg(2)))),
                2 => {
                    let pts = pts_arg(input.at(1))?;
                    Ok(match box_of_points(&pts) {
                        Some(b) => Value::Nums(vec![b.x0, b.y0, b.x1, b.y1]),
                        None => Value::Null,
                    })
                }
                3 => {
                    let a = BBox { x0: arg(0), y0: arg(1), x1: arg(2), y1: arg(3) };
                    let b = BBox { x0: arg(4), y0: arg(5), x1: arg(6), y1: arg(7) };
                    Ok(Value::Bool(boxes_meet(&a, &b)))
                }
                _ => Err(handed()),
            }
        }
        82 => {
            let stream_num = num(input.at(1))?;
            let typ = num(input.at(2))?;
            let cs_num = num(input.at(3))?;
            let fn_num = match input.at(4) {
                Value::Null | Value::Undefined => None,
                v => Some(num(v)?),
            };
            let mut r = reader_of(bytes_arg(input.at(0))?)?;
            let stream = match r.get(&ref_obj(stream_num))? {
                Obj::Stream(s) => s,
                _ => return Ok(Value::Null),
            };
            let cs = colour::colour_space(&mut r, Some(&ref_obj(cs_num)), None)?;
            let fnobj = fn_num.map(ref_obj);
            match crate::shading::mesh_average(&mut r, &stream, typ as u32, &cs, fnobj.as_ref())? {
                Some(avg) => Ok(Value::Nums(avg)),
                None => Ok(Value::Null),
            }
        }
        _ => Err(format!("no operation {op}")),
    }
}

fn stop_value(s: &FittedStop) -> Value {
    Value::Obj(VObj::new().set("at", s.at).set("rgb", Value::Nums(s.rgb.clone())).0)
}

fn reader_of(bytes: Vec<u8>) -> Result<Reader, String> {
    let mut r = Reader::new(bytes);
    r.open()?;
    Ok(r)
}
