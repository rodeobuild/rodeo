//! curtainWallShapes.ts's curtainWallGeometryTs, step for step (the same float operations in the same order as the TypeScript):
//! op 2601 curtainWall(numbers). The numbers are one flat Float64Array in the order curtainNumbers writes them: the system
//! code (0 stick or shopfront, 1 frameless, 2 sliding, 3 bifold or other), the length, height, bottom, glass thickness, the
//! stick frame flag, the mullion and transom sizes, the depth, the bay width and the scale; then the transom heights (a count,
//! then the heights, already sorted and inside the wall); then the panel rows (a count, then bay (-1 for every bay), row and
//! kind for each: 1 Solid, 2 Door, 3 Open). The whole wall is built in one call: its parts (in the TypeScript's order), its
//! plan (the mark's text stays in the TypeScript), its bay count and width, its glass area and its frame length. A wall past
//! 10000 bays or 10000 leaves is handed to the TypeScript, which refuses it with the same message.
//!
//! The solids are kit.ts's (crate::kit). Materials: 0 the frame, 1 Glass, 2 the panel. Fill codes: 0 the frame's colour, 1 the
//! panel's colour.

use crate::kit::{boxed, rect_ring, turned_about, Face, P};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::collections::{HashMap, HashSet};

const LEAF_FRAME: f64 = 60.0;
const LEAF_DEPTH: f64 = 40.0;
const LEAF_OFFSET: f64 = 50.0;
const LEAF_GAP: f64 = 4.0;
const BIFOLD_MAX: f64 = 700.0;
const DOOR_OPEN: f64 = 30.0;
const HANDLE_LOW: f64 = 900.0;
const HANDLE_HIGH: f64 = 1050.0;
const SOLID_DEPTH: f64 = 60.0;
const TRACK_HEAD: f64 = 30.0;
const TRACK_SILL: f64 = 20.0;
const TRACK_DEPTH: f64 = 150.0;
const CHANNEL_JOINT: f64 = 5.0;
const CHANNEL_PLATE: f64 = 10.0;
const CHANNEL_HIGH: f64 = 100.0;
const CHANNEL_DEPTH: f64 = 30.0;
const MAX_BAYS: f64 = 10000.0;
const MAX_LEAVES: f64 = 10000.0;

const M_FRAME: u8 = 0;
const M_GLASS: u8 = 1;
const M_PANEL: u8 = 2;

const R_MULLION: u8 = 0;
const R_TRANSOM: u8 = 1;
const R_HEAD: u8 = 2;
const R_SILL: u8 = 3;
const R_DOOR_FRAME: u8 = 4;
const R_HANDLE: u8 = 5;
const R_TRACK: u8 = 6;
const R_LEAF_FRAME: u8 = 7;
const R_CHANNEL: u8 = 8;
const R_GLASS: u8 = 9;
const R_PANEL: u8 = 10;

/** A plan op: a polygon (fill 0 frame colour, 1 panel colour, -1 none), a line, or an arc. */
enum Op {
    Poly { pts: Vec<P>, closed: bool, weight: f64, fill: i32, opacity: f64 },
    Line { a: P, b: P, weight: f64 },
    Arc { center: P, radius: f64, start: f64, sweep: f64, weight: f64 },
}

/** The settings, read from the numbers. */
struct In {
    sys: u8,
    l: f64,
    h: f64,
    b: f64,
    gt: f64,
    frame: bool,
    mw: f64,
    d: f64,
    tw: f64,
    depth: f64,
    bay_width: f64,
    ts: Vec<f64>,
    rows: Vec<(f64, f64, u8)>,
}

fn read_in(input: &Value) -> Result<In, String> {
    let a = input.at(0).nums().ok_or_else(|| to_typescript("the curtain wall's numbers are a list of numbers"))?.to_vec();
    let bad = || to_typescript("the curtain wall's numbers are not all finite, or a choice is not one it builds");
    if a.len() < 14 || a.iter().any(|x| !x.is_finite()) {
        return Err(bad());
    }
    if a[0].fract() != 0.0 || !(0.0..=3.0).contains(&a[0]) || (a[5] != 0.0 && a[5] != 1.0) {
        return Err(bad());
    }
    let nt = a[12];
    if nt.fract() != 0.0 || nt < 0.0 || 13.0 + nt >= a.len() as f64 {
        return Err(bad());
    }
    let nt = nt as usize;
    let ts: Vec<f64> = a[13..13 + nt].to_vec();
    let nr_at = 13 + nt;
    let nr = a[nr_at];
    if nr.fract() != 0.0 || nr < 0.0 || nr_at as f64 + 1.0 + 3.0 * nr != a.len() as f64 {
        return Err(bad());
    }
    let mut rows = Vec::new();
    for j in 0..(nr as usize) {
        let at = nr_at + 1 + 3 * j;
        let kind = a[at + 2];
        if kind != 1.0 && kind != 2.0 && kind != 3.0 {
            return Err(bad());
        }
        rows.push((a[at], a[at + 1], kind as u8));
    }
    Ok(In {
        sys: a[0] as u8,
        l: a[1],
        h: a[2],
        b: a[3],
        gt: a[4],
        frame: a[5] == 1.0,
        mw: a[6],
        d: a[7],
        tw: a[8],
        depth: a[9],
        bay_width: a[10],
        ts,
        rows,
    })
}

/** kit.ts's leafFaces: a leaf's frame and glass between x0..x1 and zb..zt, centred on y = yc, and its grip. */
fn leaf_faces(x0: f64, x1: f64, zb: f64, zt: f64, yc: f64, gt: f64, handle: bool) -> (Vec<Face>, Vec<Face>, Vec<Face>) {
    let f = LEAF_FRAME;
    let h = LEAF_DEPTH / 2.0;
    let mut frame = boxed(x0, yc - h, zb, x0 + f, yc + h, zt);
    frame.extend(boxed(x1 - f, yc - h, zb, x1, yc + h, zt));
    frame.extend(boxed(x0 + f, yc - h, zb, x1 - f, yc + h, zb + f));
    frame.extend(boxed(x0 + f, yc - h, zt - f, x1 - f, yc + h, zt));
    let glass = boxed(x0 + f + 1.0, yc - gt / 2.0, zb + f + 1.0, x1 - f - 1.0, yc + gt / 2.0, zt - f - 1.0);
    let grip = if handle && zt - zb > HANDLE_HIGH + 150.0 { boxed(x1 - 45.0, yc - 45.0, zb + HANDLE_LOW, x1 - 25.0, yc - h, zb + HANDLE_HIGH) } else { Vec::new() };
    (frame, glass, grip)
}

/** curtainWall(numbers): the wall's parts and plan, or the TypeScript's hand-off. */
fn curtain(i: &In) -> Result<Value, String> {
    let stick = i.sys == 0;
    let l = i.l;
    let h = i.h;
    let b = i.b;
    let gt = i.gt;
    // curtainBays
    let n = js::max(1.0, (l / js::max(100.0, i.bay_width) - 1e-9).ceil());
    if !(n <= MAX_BAYS) {
        return Err(to_typescript("A curtain wall has at most 10000 bays."));
    }
    let w = l / n;
    let grid = |k: f64| k * w;
    if !stick && i.sys != 1 && i.sys != 2 {
        let nl = js::max(1.0, (w / BIFOLD_MAX - 1e-9).ceil());
        if !(n * nl <= MAX_LEAVES) {
            return Err(to_typescript("A curtain wall has at most 10000 leaves."));
        }
    }
    let nn = n as usize;

    let depth = i.depth;
    let mut plan: Vec<Op> = Vec::new();
    let mut mullions: Vec<Face> = Vec::new();
    let mut transoms: Vec<Face> = Vec::new();
    let mut heads: Vec<Face> = Vec::new();
    let mut sills: Vec<Face> = Vec::new();
    let mut doors: Vec<Face> = Vec::new();
    let mut handles: Vec<Face> = Vec::new();
    let mut tracks: Vec<Face> = Vec::new();
    let mut leaves: Vec<Face> = Vec::new();
    let mut channels: Vec<Face> = Vec::new();
    let mut glass: Vec<Face> = Vec::new();
    let mut panels: Vec<Face> = Vec::new();
    let mut glass_area = 0.0;
    let mut frame_length = 0.0;

    plan.push(Op::Line { a: P { x: 0.0, y: -depth }, b: P { x: l, y: -depth }, weight: 0.25 });
    plan.push(Op::Line { a: P { x: 0.0, y: depth }, b: P { x: l, y: depth }, weight: 0.25 });

    if stick {
        let frame = i.frame;
        let mw = i.mw;
        let dd = i.d;
        let tw = i.tw;
        let ts = &i.ts;
        let tz: Vec<f64> = ts.iter().map(|t| b + t).collect();
        let m = (ts.len() + 1) as f64;
        let sill_h = if frame { mw } else { 0.0 };
        // kindAt: 0 Glass by default, else the kind of the last row that names this bay and row
        let kind_at = |k: f64, r: f64| -> u8 {
            let mut kind = 0u8;
            for &(bay, row, kd) in &i.rows {
                if (bay == -1.0 || bay == k) && row == r {
                    kind = kd;
                }
            }
            kind
        };
        let row_bottom = |r: f64| -> f64 {
            if r == 1.0 {
                b + sill_h
            } else {
                tz[(r - 2.0) as usize] + tw / 2.0
            }
        };
        let row_top = |r: f64| -> f64 {
            if r == m {
                b + h - sill_h
            } else {
                tz[(r - 1.0) as usize] - tw / 2.0
            }
        };

        // a door runs up through the open panes above it: the transoms it passes are cut
        let mut cut: HashSet<(usize, usize)> = HashSet::new();
        let mut door_top: HashMap<(usize, usize), usize> = HashMap::new();
        let mm = m as usize;
        for k in 1..=nn {
            for r in 1..=mm {
                if kind_at(k as f64, r as f64) != 2 {
                    continue;
                }
                let mut top = r;
                while top < mm && kind_at(k as f64, (top + 1) as f64) == 3 {
                    top += 1;
                }
                door_top.insert((k, r), top);
                for j in r..top {
                    cut.insert((k, j));
                }
            }
        }

        // the uprights, full height, at every grid line (the end ones too)
        for k in 0..=nn {
            let kf = k as f64;
            mullions.extend(boxed(grid(kf) - mw / 2.0, -dd / 2.0, b, grid(kf) + mw / 2.0, dd / 2.0, b + h));
            plan.push(Op::Poly {
                pts: rect_ring(grid(kf) - mw / 2.0, -dd / 2.0, grid(kf) + mw / 2.0, dd / 2.0),
                closed: true,
                weight: 0.25,
                fill: 0,
                opacity: 0.25,
            });
        }
        frame_length += (n + 1.0) * h;

        for k in 1..=nn {
            let kf = k as f64;
            let x0 = grid(kf - 1.0) + mw / 2.0;
            let x1 = grid(kf) - mw / 2.0;
            if frame {
                heads.extend(boxed(x0, -dd / 2.0, b + h - mw, x1, dd / 2.0, b + h));
                frame_length += x1 - x0;
                // no sill under a door
                if kind_at(kf, 1.0) != 2 {
                    sills.extend(boxed(x0, -dd / 2.0, b, x1, dd / 2.0, b + mw));
                    frame_length += x1 - x0;
                }
            }
            for (idx, &t) in tz.iter().enumerate() {
                if cut.contains(&(k, idx + 1)) {
                    continue;
                }
                transoms.extend(boxed(x0, -dd / 2.0, t - tw / 2.0, x1, dd / 2.0, t + tw / 2.0));
                frame_length += x1 - x0;
            }

            for r in 1..=mm {
                let rf = r as f64;
                let kind = kind_at(kf, rf);
                if kind == 3 {
                    continue;
                }
                if kind == 2 {
                    let top = *door_top.get(&(k, r)).unwrap_or(&r) as f64;
                    let zb = if r == 1 { b } else { row_bottom(rf) };
                    let zt = row_top(top);
                    // the leaf hangs from the hinge at the mullion, 10 mm in so it swings clear
                    let px = x0 + 10.0;
                    let (lf, lg, lh) = leaf_faces(px, x1, zb, zt, 0.0, gt, true);
                    let pivot = P { x: px, y: 0.0 };
                    doors.extend(turned_about(&lf, -DOOR_OPEN, pivot));
                    handles.extend(turned_about(&lh, -DOOR_OPEN, pivot));
                    glass.extend(turned_about(&lg, -DOOR_OPEN, pivot));
                    glass_area += (x1 - 61.0 - (px + 61.0)) * (zt - 61.0 - (zb + 61.0));
                    let swing = x1 - px;
                    let a = (-DOOR_OPEN * std::f64::consts::PI) / 180.0;
                    plan.push(Op::Line { a: pivot, b: P { x: px + swing * js::cos(a), y: swing * js::sin(a) }, weight: 0.18 });
                    plan.push(Op::Arc { center: pivot, radius: swing, start: -90.0, sweep: 90.0, weight: 0.13 });
                } else if kind == 1 {
                    panels.extend(boxed(x0 + 1.0, -SOLID_DEPTH / 2.0, row_bottom(rf) + 1.0, x1 - 1.0, SOLID_DEPTH / 2.0, row_top(rf) - 1.0));
                    plan.push(Op::Poly {
                        pts: rect_ring(x0, -SOLID_DEPTH / 2.0, x1, SOLID_DEPTH / 2.0),
                        closed: true,
                        weight: 0.18,
                        fill: 1,
                        opacity: 0.25,
                    });
                } else {
                    let zlo = row_bottom(rf) + 1.0;
                    let zhi = row_top(rf) - 1.0;
                    glass.extend(boxed(x0 + 1.0, -gt / 2.0, zlo, x1 - 1.0, gt / 2.0, zhi));
                    glass_area += (x1 - x0 - 2.0) * (zhi - zlo);
                    plan.push(Op::Line { a: P { x: x0 + 1.0, y: 0.0 }, b: P { x: x1 - 1.0, y: 0.0 }, weight: 0.13 });
                }
            }
        }
    } else if i.sys == 1 {
        // a U channel along the foot and the head, its slot taking the glass
        let hb = b + h;
        channels.extend(boxed(0.0, -CHANNEL_DEPTH / 2.0, b, l, CHANNEL_DEPTH / 2.0, b + CHANNEL_PLATE));
        channels.extend(boxed(0.0, -CHANNEL_DEPTH / 2.0, b + CHANNEL_PLATE, l, -CHANNEL_DEPTH / 2.0 + 5.0, b + CHANNEL_HIGH));
        channels.extend(boxed(0.0, CHANNEL_DEPTH / 2.0 - 5.0, b + CHANNEL_PLATE, l, CHANNEL_DEPTH / 2.0, b + CHANNEL_HIGH));
        channels.extend(boxed(0.0, -CHANNEL_DEPTH / 2.0, hb - CHANNEL_PLATE, l, CHANNEL_DEPTH / 2.0, hb));
        channels.extend(boxed(0.0, -CHANNEL_DEPTH / 2.0, hb - CHANNEL_HIGH, l, -CHANNEL_DEPTH / 2.0 + 5.0, hb - CHANNEL_PLATE));
        channels.extend(boxed(0.0, CHANNEL_DEPTH / 2.0 - 5.0, hb - CHANNEL_HIGH, l, CHANNEL_DEPTH / 2.0, hb - CHANNEL_PLATE));
        frame_length += 2.0 * l;
        // one panel to each bay, a joint of 10 mm between them
        for k in 1..=nn {
            let kf = k as f64;
            let x0 = grid(kf - 1.0) + if k > 1 { CHANNEL_JOINT } else { 0.0 };
            let x1 = grid(kf) - if kf < n { CHANNEL_JOINT } else { 0.0 };
            glass.extend(boxed(x0, -gt / 2.0, b + CHANNEL_PLATE + 1.0, x1, gt / 2.0, hb - CHANNEL_PLATE - 1.0));
            glass_area += (x1 - x0) * (h - 2.0 * CHANNEL_PLATE - 2.0);
            plan.push(Op::Line { a: P { x: x0, y: 0.0 }, b: P { x: x1, y: 0.0 }, weight: 0.13 });
        }
    } else {
        // sliding or bifold leaves on a head track and a sill track
        let z0 = b + TRACK_SILL;
        let z1 = b + h - TRACK_HEAD;
        tracks.extend(boxed(0.0, -TRACK_DEPTH / 2.0, b + h - TRACK_HEAD, l, TRACK_DEPTH / 2.0, b + h));
        tracks.extend(boxed(0.0, -TRACK_DEPTH / 2.0, b, l, TRACK_DEPTH / 2.0, b + TRACK_SILL));
        frame_length += 2.0 * l;
        let mut place = |x0: f64, x1: f64, yc: f64, handle: bool, leaves: &mut Vec<Face>, glass: &mut Vec<Face>, handles: &mut Vec<Face>, plan: &mut Vec<Op>| {
            let (lf, lg, lh) = leaf_faces(x0, x1, z0, z1, yc, gt, handle);
            leaves.extend(lf);
            glass.extend(lg);
            handles.extend(lh);
            glass_area += (x1 - x0 - 2.0 * LEAF_FRAME - 2.0) * (z1 - z0 - 2.0 * LEAF_FRAME - 2.0);
            plan.push(Op::Line { a: P { x: x0, y: yc }, b: P { x: x1, y: yc }, weight: 0.13 });
        };
        for k in 1..=nn {
            let kf = k as f64;
            let xa = grid(kf - 1.0);
            if i.sys == 2 {
                // alternate leaves run either side of the centre line so they pass
                let yc = if k % 2 == 1 { LEAF_OFFSET } else { -LEAF_OFFSET };
                place(xa, grid(kf), yc, false, &mut leaves, &mut glass, &mut handles, &mut plan);
            } else {
                let nl = js::max(1.0, (w / BIFOLD_MAX - 1e-9).ceil());
                let lw = (w - LEAF_GAP * (nl - 1.0)) / nl;
                let mut j = 0.0;
                while j < nl {
                    let x0 = xa + j * (lw + LEAF_GAP);
                    place(x0, x0 + lw, 0.0, true, &mut leaves, &mut glass, &mut handles, &mut plan);
                    j += 1.0;
                }
            }
        }
    }

    // the parts, one per role, in the TypeScript's order (an empty role is left out)
    let roles: [(u8, u8, &Vec<Face>); 11] = [
        (R_MULLION, M_FRAME, &mullions),
        (R_TRANSOM, M_FRAME, &transoms),
        (R_HEAD, M_FRAME, &heads),
        (R_SILL, M_FRAME, &sills),
        (R_DOOR_FRAME, M_FRAME, &doors),
        (R_HANDLE, M_FRAME, &handles),
        (R_TRACK, M_FRAME, &tracks),
        (R_LEAF_FRAME, M_FRAME, &leaves),
        (R_CHANNEL, M_FRAME, &channels),
        (R_GLASS, M_GLASS, &glass),
        (R_PANEL, M_PANEL, &panels),
    ];
    let mut parts_nums: Vec<f64> = Vec::new();
    let mut face_lens: Vec<f64> = Vec::new();
    let mut coords: Vec<f64> = Vec::new();
    for (role, mat, faces) in roles {
        if faces.is_empty() {
            continue;
        }
        parts_nums.extend([role as f64, mat as f64, faces.len() as f64]);
        for f in faces {
            face_lens.push(f.len() as f64);
            coords.extend_from_slice(f);
        }
    }

    let plan_v: Vec<Value> = plan.iter().map(plan_value).collect();
    Ok(Value::from(
        Obj::new()
            .set("parts", Value::Nums(parts_nums))
            .set("faceLens", Value::Nums(face_lens))
            .set("coords", Value::F64s(coords))
            .set("plan", Value::Arr(plan_v))
            .set("bays", n)
            .set("bayWidth", w)
            .set("glassArea", glass_area)
            .set("frameLength", frame_length),
    ))
}

fn plan_value(op: &Op) -> Value {
    let flat = |pts: &[P]| -> Value { Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect()) };
    match op {
        Op::Poly { pts, closed, weight, fill, opacity } => Value::from(
            Obj::new()
                .set("op", 0.0)
                .set("pts", flat(pts))
                .set("closed", Value::Bool(*closed))
                .set("weight", *weight)
                .set("fill", *fill as f64)
                .set("opacity", *opacity),
        ),
        Op::Line { a, b, weight } => Value::from(Obj::new().set("op", 1.0).set("pts", flat(&[*a, *b])).set("weight", *weight)),
        Op::Arc { center, radius, start, sweep, weight } => Value::from(
            Obj::new()
                .set("op", 2.0)
                .set("pts", Value::Nums(vec![center.x, center.y]))
                .set("radius", *radius)
                .set("start", *start)
                .set("sweep", *sweep)
                .set("weight", *weight),
        ),
    }
}

/** The module's operations: op 1 is curtainWall(numbers). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // curtainWall(numbers)
        1 => curtain(&read_in(input)?),
        _ => Err(format!("no operation {own}")),
    }
}
