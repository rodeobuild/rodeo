//! photometry.ts's sums, step for step (the same float operations in the same order as the TypeScript's bodies, which run
//! without stage.wasm as poolRingTs and statsOfTs): module 3, ops 301 to 399. Op 301 poolRing, the rays of a pool's outline
//! from a lens along the axes the TypeScript sets up (the set-up stays in TS); op 302 statsOf, the min, average, max and
//! uniformity of a grid of lux. A vector is [x, y, z]; a point is [x, y]. A number that is not finite is handed to the
//! TypeScript (to_typescript).

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::{Obj, Value};

use crate::detail::{finite, num_arg, pts_value, P};

#[derive(Clone, Copy)]
pub struct V3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

fn v3_arg(v: &Value) -> Result<V3, String> {
    let n = v.nums().ok_or("a vector is three numbers")?;
    if n.len() != 3 {
        return Err("a vector is three numbers".into());
    }
    finite(&n)?;
    Ok(V3 { x: n[0], y: n[1], z: n[2] })
}

/// poolRingTs's loop: `steps` rays about `axis`, each opening by `alpha` (radians) round the axes e1 and e2; a ray that
/// reaches the plane `z_plane` (downward, within `steep_cos` of straight down) ends there, the others at `far` mm.
pub fn pool_ring(lens: V3, axis: V3, e1: V3, e2: V3, alpha: f64, steep_cos: f64, z_plane: f64, steps: f64, far: f64) -> Vec<P> {
    let ca = js::cos(alpha);
    let sa = js::sin(alpha);
    let mut out = Vec::new();
    let mut i = 0.0;
    while i < steps {
        let psi = (2.0 * PI * i) / steps;
        let c = js::cos(psi);
        let sn = js::sin(psi);
        let dx = ca * axis.x + sa * (c * e1.x + sn * e2.x);
        let dy = ca * axis.y + sa * (c * e1.y + sn * e2.y);
        let dz = ca * axis.z + sa * (c * e1.z + sn * e2.z);
        let reaches = dz < 0.0 && -dz >= steep_cos;
        let t = if reaches { (z_plane - lens.z) / dz } else { 0.0 };
        if reaches && t > 0.0 {
            out.push(P { x: lens.x + t * dx, y: lens.y + t * dy });
        } else {
            out.push(P { x: lens.x + far * dx, y: lens.y + far * dy });
        }
        i += 1.0;
    }
    out
}

/// statsOfTs: min, average, max and min over average of a grid of lux, summed in order; all zero for an empty grid.
pub fn stats_of(lux: &[f64]) -> Value {
    let n = lux.len();
    if n == 0 {
        return Value::from(Obj::new().set("min", 0.0).set("avg", 0.0).set("max", 0.0).set("uniformity", 0.0));
    }
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    let mut sum = 0.0;
    for &v in lux {
        if v < min {
            min = v;
        }
        if v > max {
            max = v;
        }
        sum += v;
    }
    let avg = sum / (n as f64);
    let uniformity = if avg > 0.0 { min / avg } else { 0.0 };
    Value::from(Obj::new().set("min", min).set("avg", avg).set("max", max).set("uniformity", uniformity))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // poolRing(lens, axis, e1, e2, alpha, steepCos, zPlane, steps, far)
        1 => {
            let lens = v3_arg(input.at(0))?;
            let axis = v3_arg(input.at(1))?;
            let e1 = v3_arg(input.at(2))?;
            let e2 = v3_arg(input.at(3))?;
            let alpha = num_arg(input.at(4), "the alpha")?;
            let steep_cos = num_arg(input.at(5), "the steep cosine")?;
            let z_plane = num_arg(input.at(6), "the plane")?;
            let steps = num_arg(input.at(7), "the steps")?;
            let far = num_arg(input.at(8), "the far distance")?;
            Ok(pts_value(&pool_ring(lens, axis, e1, e2, alpha, steep_cos, z_plane, steps, far)))
        }
        // statsOf(lux)
        2 => {
            let lux = input.at(0).nums().ok_or("the lux is a list of numbers")?;
            Ok(stats_of(&lux))
        }
        _ => Err(format!("no operation {own}")),
    }
}
