//! trimPlan (module 90, ../../src/trimPlan.ts): the stretch a Trim click removes from one hovered path, given the
//! paths of the other objects on the layer. One call does what trimPlan.ts does in three: nearestParam of the click,
//! intersections of the path with every boundary, and trimRange. The boundaries come flat, each path's numbers end to
//! end (cutting.ts's pathArg), with starts[i] where boundary i begins, so a hover over a layer is one crossing.

use crate::cutting::{hand_off_nan, intersections, nearest_param, path_from_nums, trim_range, Path};
use crate::geom::P;
use rodeo_format::Value;

/// The module's operations: op 9001 is trimPlan.
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            // 9001 trimPlan(path, at, boundaries, starts): [t0, t1], or null
            let path_f = input.at(0).nums().ok_or("a path is numbers")?;
            let path: Path = path_from_nums(&path_f)?;
            let at_n = input.at(1).nums().ok_or("a point is two numbers")?;
            if at_n.len() != 2 {
                return Err("a point is two numbers".into());
            }
            hand_off_nan(&at_n)?;
            let at = P { x: at_n[0], y: at_n[1] };
            let flat = input.at(2).nums().ok_or("boundaries are numbers")?;
            let starts = input.at(3).nums().ok_or("starts are numbers")?;
            let mut others: Vec<Path> = Vec::new();
            for i in 0..starts.len() {
                let lo = starts[i] as usize;
                let hi = if i + 1 < starts.len() { starts[i + 1] as usize } else { flat.len() };
                let part = flat.get(lo..hi).ok_or("a boundary's range is in the list")?;
                others.push(path_from_nums(part)?);
            }
            let hits = intersections(&path, &others);
            hand_off_nan(&hits)?;
            let t = nearest_param(&path, at);
            hand_off_nan(&[t])?;
            Ok(match trim_range(&path, t, &hits) {
                Some((t0, t1)) => Value::Nums(vec![t0, t1]),
                None => Value::Null,
            })
        }
        _ => Err(format!("no operation {own} in trimPlan")),
    }
}
