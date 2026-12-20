//! curvedJoinsShapes.ts's arithmetic, step for step (the same float operations in the same order as the TypeScript): the joins of
//! a curved wall's end to a straight wall and to another curved wall, the side joins, the mitre and side passes, a wall's door
//! refresh, and a door's pose at a click. Operations (module 31, ops 3101 to 3106):
//!
//! op 3101 straightJoin(numbers): 15 numbers: the arc (centre x and y, radius, start angle, sweep), the length, the thickness,
//! the side, the end (1 for the end, 0 for the start), the straight wall's a and b (x, y), its thickness, and the corner flag.
//! The answer: the cut's p and d (4 numbers), the move flag, the moved end (0 a, 1 b), and the square end's foot (2 numbers).
//!
//! op 3102 sideJoin(numbers): 15 numbers: the arc (as above), length, thickness, side, the end (1 for b, 0 for a), a, b,
//! the straight thickness, and the reach. The answer: a flag then to.x, to.y, sagitta, convex (1 or 0) and face (6 numbers).
//!
//! op 3103 mitrePass(numbers): a count, then per curved end 12 numbers (its wall index, at, c, ro, ri, mid, out, thickness),
//! then the reach. The answer per end: partner index (-1 for none), code (0 null, 1 none, 2 cut), then cut a's p and d and cut b's p
//! and d (10 numbers).
//!
//! op 3104 sidePass(numbers): a count, then per curved end 18 numbers (wall index, start flag, at, c, ro, ri, mid, thickness,
//! the frame x, y, t, and the arc's local centre, start angle and sweep), then the reach. The answer per end: partner flag,
//! target index (-1 for none), cut flag, then the cut's p and d (7 numbers).
//!
//! op 3105 doorRefresh(numbers): one wall. The wall's frame (3), arc (centre, radius, start angle, sweep) and length, the moved
//! flag, the old frame (3), the old arc and length, the row count; then 14 numbers per row (slot, present, at, width, height, sill,
//! the door's frame (3), its turn, the opening's width, height, sill and mid); then the lost count and 9 numbers per lost door
//! (present, slot, frame (3), width, height, sill, mid). The answer: the restored count, the row count, 5 numbers per row (at,
//! width, height, sill, slot), the move count, and 4 per move (slot, origin x, origin y, turn).
//!
//! op 3106 doorSpot(numbers): the frame (3), the arc (4), its length, the click x and y, and the opening's mid. The answer: s0,
//! origin x, origin y and turn.
//!
//! Non-finite or badly counted numbers hand the work to the TypeScript (to_typescript), which gives the same answer.

use crate::kit::P;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

const TAU: f64 = 2.0 * std::f64::consts::PI;

#[derive(Clone, Copy)]
struct Arc {
    c: P,
    r: f64,
    a0: f64,
    sweep: f64,
}

#[derive(Clone, Copy)]
struct Frame {
    x: f64,
    y: f64,
    t: f64,
}

#[derive(Clone, Copy)]
struct Cut {
    p: P,
    d: P,
}

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

fn sub(a: P, b: P) -> P {
    p(a.x - b.x, a.y - b.y)
}

fn dot(a: P, b: P) -> f64 {
    a.x * b.x + a.y * b.y
}

fn hyp(a: P) -> f64 {
    js::hypot2(a.x, a.y)
}

fn unit(a: P) -> P {
    let l = hyp(a);
    p(a.x / l, a.y / l)
}

fn tau_mod(x: f64) -> f64 {
    js::rem(js::rem(x, TAU) + TAU, TAU)
}

fn bad(what: &str) -> String {
    to_typescript(&format!("the curved joins' {what} are not all finite, or do not match their counts"))
}

/** curvedWallShapes' curvedArcPoint: the point at radius r, s mm along the centre line from the start. */
fn arc_point(arc: Arc, len: f64, r: f64, s: f64) -> P {
    let a = arc.a0 + (arc.sweep * s) / len;
    p(arc.c.x + r * js::cos(a), arc.c.y + r * js::sin(a))
}

/** curvedJoinsShapes' tangentOf: the unit direction of the centre line at s. */
fn tangent_of(arc: Arc, len: f64, s: f64) -> P {
    let a = arc.a0 + (arc.sweep * s) / len;
    let k = js::sign(arc.sweep);
    p(-k * js::sin(a), k * js::cos(a))
}

/** curvedJoinsShapes' sweepOf: the angle of p about the arc's centre, from its start, along its sweep. */
fn sweep_of(arc: Arc, q: P) -> f64 {
    let k = js::sign(arc.sweep);
    let a = js::atan2(q.y - arc.c.y, q.x - arc.c.x) - arc.a0;
    tau_mod(k * a)
}

/** curvedJoinsShapes' alongOf: how far `at` (local) lies along the centre line from the start, mm. */
fn along_of(arc: Arc, at: P) -> f64 {
    let a = js::atan2(at.y - arc.c.y, at.x - arc.c.x);
    let k = js::sign(arc.sweep);
    let t = tau_mod(k * (a - arc.a0));
    let sweep = arc.sweep.abs();
    if t <= sweep {
        return t * arc.r;
    }
    if t - sweep < TAU - t {
        sweep * arc.r
    } else {
        0.0
    }
}

/** curvedJoinsShapes' toWorldF and toLocalF. */
fn to_world_f(f: Frame, q: P) -> P {
    p(f.x + q.x * js::cos(f.t) - q.y * js::sin(f.t), f.y + q.x * js::sin(f.t) + q.y * js::cos(f.t))
}

fn to_local_f(f: Frame, q: P) -> P {
    let dx = q.x - f.x;
    let dy = q.y - f.y;
    p(dx * js::cos(f.t) + dy * js::sin(f.t), -dx * js::sin(f.t) + dy * js::cos(f.t))
}

/** curvedJoinsShapes' poseAtTs: the origin and turn a door takes at `a` along the arc. */
fn pose_at(wall: Frame, arc: Arc, len: f64, a: f64, flipped: bool, mid: f64) -> (P, f64) {
    let s0 = a - (if flipped { -1.0 } else { 1.0 }) * mid;
    let local = arc_point(arc, len, arc.r, s0);
    let tl = tangent_of(arc, len, s0);
    let turn = wall.t + js::atan2(tl.y, tl.x) + (if flipped { std::f64::consts::PI } else { 0.0 });
    (to_world_f(wall, local), turn)
}

/** curvedJoinsShapes' flippedAtTs. */
fn flipped_at(wall: Frame, arc: Arc, len: f64, s: f64, turn: f64) -> bool {
    let tl = tangent_of(arc, len, s);
    js::cos(turn - wall.t - js::atan2(tl.y, tl.x)) < 0.0
}

fn side_of(c: Cut, q: P) -> f64 {
    c.d.x * (q.y - c.p.y) - c.d.y * (q.x - c.p.x)
}

/** curvedJoinsShapes' circlesMeet. */
fn circles_meet(c1: P, r1: f64, c2: P, r2: f64) -> Vec<P> {
    let dx = c2.x - c1.x;
    let dy = c2.y - c1.y;
    let d = js::hypot2(dx, dy);
    if d < 1e-9 || d > r1 + r2 || d < (r1 - r2).abs() {
        return Vec::new();
    }
    let a = (r1 * r1 - r2 * r2 + d * d) / (2.0 * d);
    let h = js::max(0.0, r1 * r1 - a * a).sqrt();
    let mx = c1.x + (a * dx) / d;
    let my = c1.y + (a * dy) / d;
    vec![p(mx - (h * dy) / d, my + (h * dx) / d), p(mx + (h * dy) / d, my - (h * dx) / d)]
}

/** The arc's numbers from a flat slice at q (centre, radius, start angle, sweep). */
fn arc_at(a: &[f64], q: usize) -> Arc {
    Arc { c: p(a[q], a[q + 1]), r: a[q + 2], a0: a[q + 3], sweep: a[q + 4] }
}

fn frame_at(a: &[f64], q: usize) -> Frame {
    Frame { x: a[q], y: a[q + 1], t: a[q + 2] }
}

fn numbers(input: &Value, what: &str) -> Result<Vec<f64>, String> {
    let a = input.at(0).nums().ok_or_else(|| to_typescript(&format!("the curved joins' {what} are a list of numbers")))?.to_vec();
    if a.iter().any(|x| !x.is_finite()) {
        return Err(bad(what));
    }
    Ok(a)
}

fn is_flag(x: f64) -> Option<bool> {
    if x == 0.0 {
        Some(false)
    } else if x == 1.0 {
        Some(true)
    } else {
        None
    }
}

/** straightJoinTs. */
fn straight_join(a: &[f64]) -> Result<Vec<f64>, String> {
    if a.len() != 15 {
        return Err(bad("straight join"));
    }
    let (Some(at_end), Some(corner)) = (is_flag(a[8]), is_flag(a[14])) else {
        return Err(bad("straight join"));
    };
    let arc = arc_at(a, 0);
    let len = a[5];
    let thickness = a[6];
    let side = a[7];
    let sa = p(a[9], a[10]);
    let sb = p(a[11], a[12]);
    let sth = a[13];
    let along = if at_end { len } else { 0.0 };
    let e = arc_point(arc, len, arc.r, along);
    let u = unit(sub(sb, sa));
    let n0 = p(-u.y, u.x);
    let mid = arc_point(arc, len, arc.r, len / 2.0);
    let sign = if dot(sub(mid, sa), n0) < 0.0 { -1.0 } else { 1.0 };
    let n = p(n0.x * sign, n0.y * sign);
    let h = sth / 2.0;
    let off = dot(sub(e, sa), n) - h;
    let pp = p(e.x - n.x * off, e.y - n.y * off);
    let d = p(n.y, -n.x);
    if !corner {
        return Ok(vec![pp.x, pp.y, d.x, d.y, 0.0, 0.0, 0.0, 0.0]);
    }
    let near_a = js::hypot2(e.x - sa.x, e.y - sa.y) <= js::hypot2(e.x - sb.x, e.y - sb.y);
    let face_corner = |r: f64| -> P {
        let q = sub(pp, arc.c);
        let bq = dot(d, q);
        let cq = dot(q, q) - r * r;
        let root = js::max(0.0, bq * bq - cq).sqrt();
        let cands = [p(pp.x + d.x * (-bq + root), pp.y + d.y * (-bq + root)), p(pp.x + d.x * (-bq - root), pp.y + d.y * (-bq - root))];
        let mut best = cands[0];
        for c in &cands[1..] {
            if js::hypot2(c.x - e.x, c.y - e.y) < js::hypot2(best.x - e.x, best.y - e.y) {
                best = *c;
            }
        }
        best
    };
    let faces = [arc.r + side * (thickness / 2.0), arc.r - side * (thickness / 2.0)];
    let outward = if near_a { -1.0 } else { 1.0 };
    let corners = [face_corner(faces[0]), face_corner(faces[1])];
    let mut outer = corners[0];
    if outward * dot(sub(corners[1], sa), u) > outward * dot(sub(outer, sa), u) {
        outer = corners[1];
    }
    let along_ = dot(sub(outer, sa), u);
    let foot = p(sa.x + u.x * along_, sa.y + u.y * along_);
    Ok(vec![pp.x, pp.y, d.x, d.y, 1.0, if near_a { 0.0 } else { 1.0 }, foot.x, foot.y])
}

/** sideJoinTs; the answer's flag is 0 for none. */
fn side_join(a: &[f64]) -> Result<Vec<f64>, String> {
    if a.len() != 15 {
        return Err(bad("side join"));
    }
    let Some(end_b) = is_flag(a[8]) else {
        return Err(bad("side join"));
    };
    let arc = arc_at(a, 0);
    let thickness = a[6];
    let side = a[7];
    let (sa, sb) = (p(a[9], a[10]), p(a[11], a[12]));
    let sth = a[13];
    let reach = a[14];
    let none = vec![0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
    let (q0, f) = if end_b { (sb, sa) } else { (sa, sb) };
    let seg = js::hypot2(q0.x - f.x, q0.y - f.y);
    if seg < 1.0 {
        return Ok(none);
    }
    let u = unit(sub(q0, f));
    let c = arc.c;
    let faces = [arc.r + side * (thickness / 2.0), arc.r - side * (thickness / 2.0)];
    let ro = js::max(faces[0], faces[1]);
    let ri = js::min(faces[0], faces[1]);
    let qr = js::hypot2(q0.x - c.x, q0.y - c.y);
    let (convex, rf) = if qr >= ri && qr <= ro {
        let convex = qr >= (ro + ri) / 2.0;
        (convex, if convex { ro } else { ri })
    } else if qr > ro && qr <= ro + reach {
        (true, ro)
    } else if qr < ri && qr >= ri - reach {
        (false, ri)
    } else {
        return Ok(none);
    };
    let t = sth;
    if rf <= t / 2.0 {
        return Ok(none);
    }
    let d = if convex { rf } else { (rf * rf - (t / 2.0) * (t / 2.0)).sqrt() };
    let k = dot(sub(c, f), u);
    let lam0 = dot(sub(q0, f), u);
    let lam = if ((k + d) - lam0).abs() < ((k - d) - lam0).abs() { k + d } else { k - d };
    let to = p(f.x + u.x * lam, f.y + u.y * lam);
    let foot = p(c.x - u.x * (k - lam), c.y - u.y * (k - lam));
    let sweep = arc.sweep.abs();
    let ang = sweep_of(arc, foot);
    if ang > sweep + 1e-9 && ang < TAU - 1e-9 {
        return Ok(none);
    }
    Ok(vec![1.0, to.x, to.y, (t * t) / (8.0 * rf), if convex { 1.0 } else { 0.0 }, rf])
}

/** Per curved end: its wall, at, c, ro, ri, mid, out and thickness (the mitre pass's numbers). */
struct MEnd {
    wall: f64,
    at: P,
    c: P,
    ro: f64,
    ri: f64,
    mid: P,
    out: P,
    thickness: f64,
}

/** mitreTs: the mitre of two curved ends (Ok(Some(cuts)) for a cut pair, Ok(None) for null, the bool for "none"). */
enum Mitre {
    Null,
    None,
    Cuts(Cut, Cut),
}

fn mitre(a: &MEnd, b: &MEnd) -> Mitre {
    let m = p((a.at.x + b.at.x) / 2.0, (a.at.y + b.at.y) / 2.0);
    let sum = p(a.out.x + b.out.x, a.out.y + b.out.y);
    let sum_len = hyp(sum);
    if sum_len < 1e-4 && js::hypot2(a.at.x - b.at.x, a.at.y - b.at.y) <= 1.0 {
        return Mitre::None;
    }
    let near_m = |ps: Vec<P>| -> Option<P> {
        let mut it = ps.into_iter();
        let mut best = it.next()?;
        for q in it {
            if js::hypot2(q.x - m.x, q.y - m.y) < js::hypot2(best.x - m.x, best.y - m.y) {
                best = q;
            }
        }
        Some(best)
    };
    let p_out = near_m(circles_meet(a.c, a.ro, b.c, b.ro));
    let p_in = near_m(circles_meet(a.c, a.ri, b.c, b.ri));
    let (pp, d) = match (p_out, p_in) {
        (Some(po), Some(pi)) if js::hypot2(po.x - pi.x, po.y - pi.y) > 1e-6 => (po, unit(sub(po, pi))),
        _ => {
            if sum_len < 1e-9 {
                return Mitre::Null;
            }
            (m, p(sum.x / sum_len, sum.y / sum_len))
        }
    };
    let mut cut_a = Cut { p: pp, d };
    if side_of(cut_a, a.mid) < 0.0 {
        cut_a = Cut { p: pp, d: p(-d.x, -d.y) };
    }
    if side_of(cut_a, b.mid) >= 0.0 {
        return Mitre::Null;
    }
    let cut_b = Cut { p: pp, d: p(-cut_a.d.x, -cut_a.d.y) };
    Mitre::Cuts(cut_a, cut_b)
}

/** mitrePassTs. */
fn mitre_pass(a: &[f64]) -> Result<Vec<f64>, String> {
    let n = a.first().copied().unwrap_or(-1.0);
    if n.fract() != 0.0 || n < 0.0 || a.len() as f64 != 1.0 + 12.0 * n + 1.0 {
        return Err(bad("mitre pass"));
    }
    let n = n as usize;
    let ends: Vec<MEnd> = (0..n)
        .map(|i| {
            let q = 1 + 12 * i;
            MEnd {
                wall: a[q],
                at: p(a[q + 1], a[q + 2]),
                c: p(a[q + 3], a[q + 4]),
                ro: a[q + 5],
                ri: a[q + 6],
                mid: p(a[q + 7], a[q + 8]),
                out: p(a[q + 9], a[q + 10]),
                thickness: a[q + 11],
            }
        })
        .collect();
    let reach = a[1 + 12 * n];
    let mut out = Vec::with_capacity(10 * n);
    for i in 0..n {
        let ai = &ends[i];
        let partner = (0..n).find(|&k| {
            if k == i || ends[k].wall == ai.wall {
                return false;
            }
            let limit = js::max(reach, js::max(ai.thickness, ends[k].thickness) / 2.0);
            js::hypot2(ends[k].at.x - ai.at.x, ends[k].at.y - ai.at.y) <= limit
        });
        let Some(j) = partner else {
            out.extend_from_slice(&[-1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
            continue;
        };
        match mitre(ai, &ends[j]) {
            Mitre::Null => out.extend_from_slice(&[j as f64, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]),
            Mitre::None => out.extend_from_slice(&[j as f64, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]),
            Mitre::Cuts(ca, cb) => out.extend_from_slice(&[j as f64, 2.0, ca.p.x, ca.p.y, ca.d.x, ca.d.y, cb.p.x, cb.p.y, cb.d.x, cb.d.y]),
        }
    }
    Ok(out)
}

/** sidePassTs: the partner test and sideTargetTs per curved end. */
fn side_pass(a: &[f64]) -> Result<Vec<f64>, String> {
    let n = a.first().copied().unwrap_or(-1.0);
    if n.fract() != 0.0 || n < 0.0 || a.len() as f64 != 1.0 + 18.0 * n + 1.0 {
        return Err(bad("side pass"));
    }
    let n = n as usize;
    let reach = a[1 + 18 * n];
    let q_of = |i: usize| 1 + 18 * i;
    let wall = |i: usize| a[q_of(i)];
    let at = |i: usize| p(a[q_of(i) + 2], a[q_of(i) + 3]);
    let thick = |i: usize| a[q_of(i) + 10];
    let mut out = Vec::with_capacity(7 * n);
    for i in 0..n {
        let partner = (0..n).any(|k| {
            if wall(k) == wall(i) {
                return false;
            }
            let limit = js::max(reach, js::max(thick(i), thick(k)) / 2.0);
            js::hypot2(at(k).x - at(i).x, at(k).y - at(i).y) <= limit
        });
        let e_mid = p(a[q_of(i) + 8], a[q_of(i) + 9]);
        let mut found: Option<(usize, Cut)> = None;
        for k in 0..n {
            let q = q_of(k);
            // start flag, centre and radii, frame and local arc of the candidate wall
            if a[q + 1] != 1.0 || wall(k) == wall(i) {
                continue;
            }
            let t_c = p(a[q + 4], a[q + 5]);
            let t_ro = a[q + 6];
            let t_ri = a[q + 7];
            let e_at = at(i);
            let qr = js::hypot2(e_at.x - t_c.x, e_at.y - t_c.y);
            if qr == 0.0 {
                continue;
            }
            let rf = if qr >= t_ro - 1.0 && qr <= t_ro + reach {
                t_ro
            } else if qr <= t_ri + 1.0 && qr >= t_ri - reach {
                t_ri
            } else {
                continue;
            };
            if rf <= 0.0 {
                continue;
            }
            let u = p((e_at.x - t_c.x) / qr, (e_at.y - t_c.y) / qr);
            let foot = p(t_c.x + u.x * rf, t_c.y + u.y * rf);
            let local = Arc { c: p(a[q + 14], a[q + 15]), r: 0.0, a0: a[q + 16], sweep: a[q + 17] };
            let ang = sweep_of(local, to_local_f(frame_at(a, q + 11), foot));
            let sweep = local.sweep.abs();
            if ang > sweep + 1e-9 && ang < TAU - 1e-9 {
                continue;
            }
            let d = p(-u.y, u.x);
            let mut cut = Cut { p: foot, d };
            let side = side_of(cut, e_mid);
            if side.abs() < 1e-6 {
                continue;
            }
            if side < 0.0 {
                cut = Cut { p: foot, d: p(-d.x, -d.y) };
            }
            found = Some((k, cut));
            break;
        }
        out.push(if partner { 1.0 } else { 0.0 });
        match found {
            Some((k, c)) => out.extend_from_slice(&[k as f64, 1.0, c.p.x, c.p.y, c.d.x, c.d.y]),
            None => out.extend_from_slice(&[-1.0, 0.0, 0.0, 0.0, 0.0, 0.0]),
        }
    }
    Ok(out)
}

/** doorRefreshTs: one wall's rows, moves and restored lost doors. */
fn door_refresh(a: &[f64]) -> Result<Vec<f64>, String> {
    if a.len() < 20 {
        return Err(bad("door refresh"));
    }
    let wall = frame_at(a, 0);
    let arc = arc_at(a, 3);
    let len = a[8];
    let moved = is_flag(a[9]).ok_or_else(|| bad("door refresh"))?;
    let old_frame = frame_at(a, 10);
    let old_arc = arc_at(a, 13);
    let old_len = a[18];
    let nr = a[19];
    if nr.fract() != 0.0 || nr < 0.0 || 20.0 + 14.0 * nr + 1.0 > a.len() as f64 {
        return Err(bad("door refresh"));
    }
    let nr = nr as usize;
    let nl_at = 20 + 14 * nr;
    let nl = a[nl_at];
    if nl.fract() != 0.0 || nl < 0.0 || (nl_at as f64) + 1.0 + 9.0 * nl != a.len() as f64 {
        return Err(bad("door refresh"));
    }
    let nl = nl as usize;
    // rows: at, width, height, sill, slot
    let mut rows: Vec<[f64; 5]> = Vec::new();
    let mut moves: Vec<[f64; 4]> = Vec::new();
    for k in 0..nr {
        let q = 20 + 14 * k;
        let slot = a[q];
        if slot.fract() != 0.0 {
            return Err(bad("door refresh"));
        }
        if slot < 0.0 {
            rows.push([a[q + 2], a[q + 3], a[q + 4], a[q + 5], -1.0]);
            continue;
        }
        let present = is_flag(a[q + 1]).ok_or_else(|| bad("door refresh"))?;
        if !present {
            continue;
        }
        let (at, width, height, sill) = (a[q + 2], a[q + 3], a[q + 4], a[q + 5]);
        let door = frame_at(a, q + 6);
        let turn = a[q + 9];
        let (odw, odh, ods, odmid) = (a[q + 10], a[q + 11], a[q + 12], a[q + 13]);
        if moved {
            // the wall moved or was reshaped: the door stays at its row's place along the arc, on the side it faced
            let flipped = flipped_at(old_frame, old_arc, old_len, at, turn);
            rows.push([at, width, height, sill, slot]);
            let (origin, tn) = pose_at(wall, arc, len, at, flipped, odmid);
            moves.push([slot, origin.x, origin.y, tn]);
            continue;
        }
        // the door as it stands: where its origin lies along the arc, and which side it faces
        let sd = along_of(arc, to_local_f(wall, p(door.x, door.y)));
        let flipped = flipped_at(wall, arc, len, sd, door.t);
        let a_ = sd + (if flipped { -1.0 } else { 1.0 }) * odmid;
        rows.push([a_, odw, odh, ods, slot]);
        let (origin, tn) = pose_at(wall, arc, len, a_, flipped, odmid);
        moves.push([slot, origin.x, origin.y, tn]);
    }
    let mut restored = 0.0;
    for j in 0..nl {
        let q = nl_at + 1 + 9 * j;
        let present = is_flag(a[q]).ok_or_else(|| bad("door refresh"))?;
        let slot = a[q + 1];
        if slot.fract() != 0.0 {
            return Err(bad("door refresh"));
        }
        if !present || rows.iter().any(|r| r[4] == slot) {
            continue;
        }
        let door = frame_at(a, q + 2);
        let (odw, odh, ods, odmid) = (a[q + 5], a[q + 6], a[q + 7], a[q + 8]);
        let sd = along_of(arc, to_local_f(wall, p(door.x, door.y)));
        let flipped = flipped_at(wall, arc, len, sd, door.t);
        let a_ = sd + (if flipped { -1.0 } else { 1.0 }) * odmid;
        rows.push([a_, odw, odh, ods, slot]);
        let (origin, tn) = pose_at(wall, arc, len, a_, flipped, odmid);
        moves.push([slot, origin.x, origin.y, tn]);
        restored += 1.0;
    }
    let mut out = vec![restored, rows.len() as f64];
    for r in &rows {
        out.extend_from_slice(r);
    }
    out.push(moves.len() as f64);
    for m in &moves {
        out.extend_from_slice(m);
    }
    Ok(out)
}

/** doorSpotTs: where a click lies along the arc, and the door's pose there. */
fn door_spot(a: &[f64]) -> Result<Vec<f64>, String> {
    if a.len() != 12 {
        return Err(bad("door spot"));
    }
    let wall = frame_at(a, 0);
    let arc = arc_at(a, 3);
    let len = a[8];
    let at = p(a[9], a[10]);
    let mid = a[11];
    let local = to_local_f(wall, at);
    let s0 = along_of(arc, local);
    let tl = tangent_of(arc, len, s0);
    let q = arc_point(arc, len, arc.r, s0);
    let flipped = tl.x * (local.y - q.y) - tl.y * (local.x - q.x) < 0.0;
    let (origin, turn) = pose_at(wall, arc, len, s0, flipped, mid);
    Ok(vec![s0, origin.x, origin.y, turn])
}

/** The module's operations: op 1 is straightJoin, 2 sideJoin, 3 mitrePass, 4 sidePass, 5 doorRefresh, 6 doorSpot. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let name = match own {
        1 => "straight join",
        2 => "side join",
        3 => "mitre pass",
        4 => "side pass",
        5 => "door refresh",
        6 => "door spot",
        _ => return Err(format!("no operation {own}")),
    };
    let a = numbers(input, name)?;
    let out = match own {
        1 => straight_join(&a)?,
        2 => side_join(&a)?,
        3 => mitre_pass(&a)?,
        4 => side_pass(&a)?,
        5 => door_refresh(&a)?,
        _ => door_spot(&a)?,
    };
    Ok(Value::Nums(out))
}
