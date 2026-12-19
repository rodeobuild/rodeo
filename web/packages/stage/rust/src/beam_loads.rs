//! loadBeam.ts's solveBeam, step for step (the same float operations in the same order as the TypeScript body, which still
//! runs without stage.wasm as solveBeamTs): module 42, op 4201, the whole beam in one call. The beam's stiffness matrix, the
//! Gaussian elimination, the reactions and the stations' shear and moment are all loops, so the whole solve is one call.
//!
//! Input: one Float64Array: the length (mm, above zero: the TypeScript checks it first), the uniform load (kg a metre), the
//! support count, each support's position (mm), the point load count, then each load's position (mm) and kg.
//!
//! Output: one Float64Array: 1 if the beam is unstable (fewer than two distinct supports) and 0 if not, the reaction count
//! and each reaction (kg, one a support), the largest moment and largest shear (kg·m and kg), the station count, then each
//! station's position, shear, shear just before, and moment. The TypeScript builds the BeamResult from them, in the same key
//! order. A singular system is handed to the TypeScript, which throws its message.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/** Stations are this many equal parts along the beam, plus one at each node. */
const PARTS: f64 = 40.0;
/** Points this close (mm) are one node. */
const MERGE_MM: f64 = 0.5;
/** Tolerance for "at or before a station", mm. */
const EPS_MM: f64 = 1e-6;

fn hand(why: &str) -> String {
    to_typescript(why)
}

/** distinctMm: the values sorted, with each one within MERGE_MM of the one before dropped. */
fn distinct_mm(values: &[f64]) -> Vec<f64> {
    let mut sorted = values.to_vec();
    js::sort_by(&mut sorted, |a, b| a - b);
    let mut out: Vec<f64> = Vec::new();
    for v in sorted {
        if out.is_empty() || v - out[out.len() - 1] > MERGE_MM {
            out.push(v);
        }
    }
    out
}

/** nearest: the index of the node nearest `mm`. */
fn nearest(nodes: &[f64], mm: f64) -> usize {
    let mut best = 0usize;
    for i in 1..nodes.len() {
        if (nodes[i] - mm).abs() < (nodes[best] - mm).abs() {
            best = i;
        }
    }
    best
}

/** gridMm: the even stations along a length, end to end. */
fn grid_mm(length: f64) -> Vec<f64> {
    (0..=PARTS as usize).map(|k| (length * k as f64) / PARTS).collect()
}

/** solveLinear: Gaussian elimination with partial pivoting. A zero pivot is handed to the TypeScript, which throws. */
fn solve_linear(a: Vec<Vec<f64>>, b: Vec<f64>) -> Result<Vec<f64>, String> {
    let n = b.len();
    let mut m: Vec<Vec<f64>> = a
        .into_iter()
        .enumerate()
        .map(|(i, mut row)| {
            row.push(b[i]);
            row
        })
        .collect();
    for c in 0..n {
        let mut p = c;
        for r in c + 1..n {
            if m[r][c].abs() > m[p][c].abs() {
                p = r;
            }
        }
        m.swap(c, p);
        if m[c][c] == 0.0 {
            return Err(hand("The beam can't be solved: its supports don't hold it."));
        }
        for r in c + 1..n {
            let f = m[r][c] / m[c][c];
            for k in c..=n {
                let mck = m[c][k];
                m[r][k] -= f * mck;
            }
        }
    }
    let mut x = vec![0.0f64; n];
    for r in (0..n).rev() {
        let mut s = m[r][n];
        for k in r + 1..n {
            s -= m[r][k] * x[k];
        }
        x[r] = s / m[r][r];
    }
    Ok(x)
}

/** One station: its position, shear, shear just before it, and moment. */
type Station = [f64; 4];

/** The answer, flat: unstable (1 or 0), the reaction count and the reactions, the largest moment and shear, the station count
 *  and each station's four numbers. */
fn pack(unstable: bool, reactions: &[f64], max_moment: f64, max_shear: f64, stations: &[Station]) -> Value {
    let mut out: Vec<f64> = vec![if unstable { 1.0 } else { 0.0 }, reactions.len() as f64];
    out.extend_from_slice(reactions);
    out.push(max_moment);
    out.push(max_shear);
    out.push(stations.len() as f64);
    for s in stations {
        out.extend_from_slice(s);
    }
    Value::F64s(out)
}

/** solveBeam(lengthMm, supportsMm, pointLoads, udlKgPerM) after the TypeScript's length check. */
fn solve(input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the beam is numbers".to_string())?;
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let length = g(0);
    let w = g(1);
    if !(length > 0.0) {
        return Err(hand("A beam needs a length above zero."));
    }
    let n_sup = g(2) as usize;
    let clamp = |mm: f64| js::min(length, js::max(0.0, mm));
    let supports: Vec<f64> = (0..n_sup).map(|k| clamp(g(3 + k))).collect();
    let at_loads = 3 + n_sup;
    let n_loads = g(at_loads) as usize;
    let loads_raw: Vec<(f64, f64)> = (0..n_loads)
        .map(|k| (g(at_loads + 1 + 2 * k), g(at_loads + 2 + 2 * k)))
        .collect();
    let loads_mm: Vec<f64> = loads_raw.iter().map(|(mm, _)| clamp(*mm)).collect();
    let sum_kg = loads_raw.iter().fold(0.0f64, |sum, (_, kg)| sum + kg);
    let total_kg = sum_kg + (w * length) / 1000.0;

    if distinct_mm(&supports).len() < 2 {
        let each = if n_sup > 0 { total_kg / n_sup as f64 } else { 0.0 };
        let mut values = grid_mm(length);
        values.extend_from_slice(&supports);
        values.extend_from_slice(&loads_mm);
        let stations: Vec<Station> = distinct_mm(&values).iter().map(|&mm| [mm, 0.0, 0.0, 0.0]).collect();
        let reactions = vec![each; n_sup];
        return Ok(pack(true, &reactions, 0.0, 0.0, &stations));
    }

    // nodes at the ends, every support and every load; elements between neighbours, two dofs (deflection, rotation) each
    let mut node_values = vec![0.0, length];
    node_values.extend_from_slice(&supports);
    node_values.extend_from_slice(&loads_mm);
    let nodes = distinct_mm(&node_values);
    let n = nodes.len();
    let dofs = 2 * n;
    let mut k_mat = vec![vec![0.0f64; dofs]; dofs];
    let mut force = vec![0.0f64; dofs];
    for e in 0..n.saturating_sub(1) {
        let l = (nodes[e + 1] - nodes[e]) / 1000.0;
        let l2 = l * l;
        let l3 = l2 * l;
        let ke = [
            [12.0 / l3, 6.0 / l2, -12.0 / l3, 6.0 / l2],
            [6.0 / l2, 4.0 / l, -6.0 / l2, 2.0 / l],
            [-12.0 / l3, -6.0 / l2, 12.0 / l3, -6.0 / l2],
            [6.0 / l2, 2.0 / l, -6.0 / l2, 4.0 / l],
        ];
        let d = [2 * e, 2 * e + 1, 2 * e + 2, 2 * e + 3];
        for a in 0..4 {
            for b in 0..4 {
                k_mat[d[a]][d[b]] += ke[a][b];
            }
        }
        // the uniform load as equivalent nodal forces; the load is down, so these are upward positive
        let fe = [(-w * l) / 2.0, (-w * l2) / 12.0, (-w * l) / 2.0, (w * l2) / 12.0];
        for a in 0..4 {
            force[d[a]] += fe[a];
        }
    }
    for (i, (_, kg)) in loads_raw.iter().enumerate() {
        force[2 * nearest(&nodes, loads_mm[i])] -= kg;
    }

    // pinned deflection at each support; the free dofs are solved, then each support's reaction is what it must make up
    let support_nodes: Vec<usize> = supports.iter().map(|&mm| nearest(&nodes, mm)).collect();
    let pinned: Vec<usize> = support_nodes.iter().map(|&node| 2 * node).collect();
    let free: Vec<usize> = (0..dofs).filter(|i| !pinned.contains(i)).collect();
    let a: Vec<Vec<f64>> = free
        .iter()
        .map(|&i| free.iter().map(|&j| k_mat[i][j]).collect())
        .collect();
    let b: Vec<f64> = free.iter().map(|&i| force[i]).collect();
    let sol = solve_linear(a, b)?;
    let mut u = vec![0.0f64; dofs];
    for (k, &dof) in free.iter().enumerate() {
        u[dof] = sol[k];
    }

    // reactionOf: a Map keyed by node, in the order each node first appears among the supports
    let mut reaction_of: Vec<(usize, f64)> = Vec::new();
    for &node in &support_nodes {
        if reaction_of.iter().any(|(nd, _)| *nd == node) {
            continue;
        }
        let mut acc = 0.0f64;
        for j in 0..dofs {
            acc += k_mat[2 * node][j] * u[j];
        }
        reaction_of.push((node, acc - force[2 * node]));
    }
    // two supports at one node share its reaction; rounded to a billionth
    let count_of = |node: usize| support_nodes.iter().filter(|&&nd| nd == node).count();
    let reactions: Vec<f64> = support_nodes
        .iter()
        .map(|&node| {
            let kg = reaction_of
                .iter()
                .find(|(nd, _)| *nd == node)
                .map(|(_, kg)| *kg)
                .unwrap_or(0.0);
            let share = kg / count_of(node) as f64;
            js::round(share * 1e9) / 1e9
        })
        .collect();

    // shear and moment by statics from the reactions and loads before each station
    let reactions_at: Vec<(f64, f64)> = reaction_of.iter().map(|(nd, kg)| (nodes[*nd], *kg)).collect();
    let loads_at: Vec<(f64, f64)> = loads_raw
        .iter()
        .enumerate()
        .map(|(i, (_, kg))| (nodes[nearest(&nodes, loads_mm[i])], *kg))
        .collect();
    let at = |mm: f64| -> (f64, f64) {
        let x = mm / 1000.0;
        let mut shear = -w * x;
        let mut moment = (-w * x * x) / 2.0;
        for &(rmm, rkg) in &reactions_at {
            if rmm <= mm + EPS_MM {
                shear += rkg;
                moment += rkg * (x - rmm / 1000.0);
            }
        }
        for &(pmm, pkg) in &loads_at {
            if pmm <= mm + EPS_MM {
                shear -= pkg;
                moment -= pkg * (x - pmm / 1000.0);
            }
        }
        (shear, moment)
    };
    let mut station_values = nodes.clone();
    station_values.extend(grid_mm(length));
    let station_mms = distinct_mm(&station_values);
    let stations: Vec<Station> = station_mms
        .iter()
        .map(|&mm| {
            let (shear, moment) = at(mm);
            let (shear_before, _) = at(mm - 2.0 * EPS_MM);
            [mm, shear, shear_before, moment]
        })
        .collect();

    let mut max_shear = 0.0f64;
    let mut max_moment = 0.0f64;
    for s in &stations {
        // just before a station too, where a load or support makes the shear jump
        max_shear = js::max(max_shear, js::max(s[1].abs(), s[2].abs()));
        max_moment = js::max(max_moment, s[3].abs());
    }
    // under the uniform load the shear falls in a straight line between stations, so the moment peaks where it is zero
    if w > 0.0 {
        for i in 0..stations.len().saturating_sub(1) {
            let a = stations[i];
            let x = a[0] + (1000.0 * a[1]) / w;
            if x > a[0] + EPS_MM && x < stations[i + 1][0] - EPS_MM {
                max_moment = js::max(max_moment, at(x).1.abs());
            }
        }
    }
    Ok(pack(false, &reactions, max_moment, max_shear, &stations))
}

/** The module's operations of this file: called by lib.rs for the ops 4201 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => solve(input),
        _ => Err(format!("no operation {own} in loadBeam")),
    }
}
