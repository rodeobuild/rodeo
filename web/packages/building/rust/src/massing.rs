//! massingShapes.ts in Rust (module 22, op 2201): the levels of a massing model's floors. Each floor is a slab from its
//! level to its level plus the slab's thickness, the levels evenly spaced up the height, and the floors' count is the
//! floor count rounded down and at least one (Math.max(1, Math.floor(floors))). A count above MOST_FLOORS is refused,
//! in both bodies, because the floors are drawn one solid each and more would not finish. The solids themselves (prism)
//! stay in TypeScript between the steps, as the brief for this port says.
//!
//! Op 2201 floorLevels(base, height, floors, slab): [1, then each floor's level and top bottom up], or [0] when refused.
//! The values are the same to the bit: z is base + (i * height) / count, its top is z + slab (JavaScript's operations in
//! the same order), and the count uses Math.floor and Math.max with their JavaScript meanings (NaN stays NaN and draws no
//! floor, as the TypeScript loop does).

use rodeo_format::js;
use rodeo_format::Value;

/// the most floors a massing is drawn with (MOST_FLOORS in massingShapes.ts)
const MOST_FLOORS: f64 = 1000.0;

fn floats(v: &Value) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(|| "expected a list of numbers".to_string())
}

/// floorLevels: see the header.
fn floor_levels(base: f64, height: f64, floors: f64, slab: f64) -> Option<Vec<f64>> {
    let count = js::max(1.0, floors.floor());
    if count > MOST_FLOORS {
        return None;
    }
    let mut out = Vec::new();
    // a NaN count draws no floor: the loop's `i < count` is false from the start
    let n = if count.is_nan() { 0 } else { count as usize };
    for i in 0..n {
        let z = base + (i as f64 * height) / count;
        out.push(z);
        out.push(z + slab);
    }
    Some(out)
}

/// The module's operations of this file (see the header).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            // 2201 floorLevels(base, height, floors, slab)
            let p = floats(input.at(0))?;
            if p.len() != 4 {
                return Err("base, height, floors and slab are four numbers".into());
            }
            match floor_levels(p[0], p[1], p[2], p[3]) {
                Some(levels) => {
                    let mut out = Vec::with_capacity(1 + levels.len());
                    out.push(1.0);
                    out.extend_from_slice(&levels);
                    Ok(Value::Nums(out))
                }
                None => Ok(Value::Nums(vec![0.0])),
            }
        }
        _ => Err(format!("no operation 22{:02}", own)),
    }
}
