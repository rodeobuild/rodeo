//! siteModelShapes.ts's alignedHeights and borderRings in Rust (module 53), step for step, so the same values to the bit:
//! op 5301 alignedHeights (an aligned modifier's corners take the height of the pads, sample sets and lines they touch,
//! the last drawn first, or else its own elevation; the modifiers are read by terrain_chain.rs's decoder, the same one the
//! terrain chain uses), op 5302 borderRings (each ring of the surface's edge, from edge_loops in terrain_chain.rs).

use crate::terrain_chain::{against_ring, edge_loops, line_height_at, modifier, nearest_on, nearest_sample, pad_height, path_length, Modf};
use crate::{indices, points2, points3};
use rodeo_format::Value;
use rodeo_geom::geom::{point_in_polygon, P};

/// alignedHeights: the height of each corner of `ring` (`reach` is how near a modifier must be to count). `others` are the
/// modifiers in the order the TypeScript has them; the last drawn is looked at first.
pub(crate) fn aligned_heights(ring: &[P], others: &[Modf], own: f64, reach: f64) -> Vec<f64> {
    ring.iter()
        .map(|&v| {
            for m in others.iter().rev() {
                if m.kind == "pad" && (point_in_polygon(v, &m.ring) || against_ring(v, &m.ring, reach)) {
                    return pad_height(m, v);
                }
                if let Some(samples) = &m.samples {
                    if point_in_polygon(v, &m.ring) || against_ring(v, &m.ring, reach) {
                        return nearest_sample(samples, v);
                    }
                }
                if m.kind == "line" {
                    let near = nearest_on(v, &m.ring, false);
                    if near.off <= reach {
                        return line_height_at(m, v, near.run, path_length(&m.ring));
                    }
                }
            }
            own
        })
        .collect()
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            // alignedHeights(others, ring, own, reach): others are modifiers as the terrain chain takes them
            let list = input.at(0).as_arr().ok_or_else(|| rodeo_format::wasm::to_typescript("the modifiers are a list"))?;
            let others = list.iter().map(modifier).collect::<Result<Vec<Modf>, String>>()?;
            let ring: Vec<P> = points2(input.at(1))?.into_iter().map(|q| P { x: q[0], y: q[1] }).collect();
            let own_h = input.at(2).as_f64().filter(|x| x.is_finite()).ok_or_else(|| rodeo_format::wasm::to_typescript("the elevation is a number"))?;
            let reach = input.at(3).as_f64().filter(|x| x.is_finite()).ok_or_else(|| rodeo_format::wasm::to_typescript("the reach is a number"))?;
            Ok(Value::F64s(aligned_heights(&ring, &others, own_h, reach)))
        }
        2 => {
            // borderRings(surface): each edge loop of the surface, as its points (x, y pairs)
            let points = points3(input.at(0))?;
            let triangles = indices(input.at(1), points.len())?;
            let loops = edge_loops(&triangles);
            Ok(Value::Arr(
                loops
                    .iter()
                    .map(|lp| Value::F64s(lp.iter().flat_map(|&i| [points[i][0], points[i][1]]).collect()))
                    .collect(),
            ))
        }
        _ => Err(format!("no aligned border operation {own}")),
    }
}
