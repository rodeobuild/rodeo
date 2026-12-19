//! railingBuildShapes.ts's railingBuildGeometryTs, step for step (the same float operations in the same order as the TypeScript):
//! op 2701 railingBuild(numbers). The numbers are one flat Float64Array in the order railingBuildNumbers writes them: the
//! bottom, the height, the infill code (0 balusters, 1 glass panels, 2 horizontal bars, 3 cables, 4 pickets, 5 none), the posts
//! flag, the top rail flag, the bottom rail flag, the round rail flag, the rail size, the rail depth (the TypeScript's rd), the
//! post size, the round post flag, the infill size, the glass thickness, the infill gap (before the 1 floor), the post spacing
//! (before the 300 floor), the bottom gap, the scale, the closed flag, then the corner count and the corners' x, y pairs. The whole
//! railing is built in one call: its posts, top rail, bottom rail, balusters, pickets, bars, cables and glass (each a list of
//! faces), its plan (in the TypeScript's order; the mark's text is added in TypeScript), the total run length, the post count and
//! the infill count. The infill gap widens (by 1.1, at most 300 times) until the parts fit the budget, as the TypeScript does.
//!
//! The solids are kit.ts's (crate::kit). Plan fill codes: -1 no fill, 0 the post colour (TypeScript supplies it).

use crate::kit::{circle_ring, cylinder, dist, prism, rect_ring, round_bar, Face, P, P3};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

const INF_BALUSTERS: f64 = 0.0;
const INF_GLASS: f64 = 1.0;
const INF_BARS: f64 = 2.0;
const INF_CABLES: f64 = 3.0;
const INF_PICKETS: f64 = 4.0;

/** A straight run between two corners: its unit along and left, its length, its bays and the bay's length. */
#[derive(Clone, Copy)]
struct Run {
    a: P,
    b: P,
    u: P,
    n: P,
    length: f64,
    bays: f64,
    bay: f64,
}

/** One plan item, in the order the TypeScript pushes them. */
enum Op {
    Poly { pts: Vec<P>, closed: bool, weight: f64, fill: bool, opacity: f64 },
    Line { a: P, b: P, weight: f64 },
}

/** The settings, read from the numbers. */
struct In {
    b: f64,
    h: f64,
    infill: f64,
    posts: bool,
    top: bool,
    bot: bool,
    round_rail: bool,
    rw: f64,
    rd: f64,
    post_w: f64,
    round_post: bool,
    size: f64,
    thk: f64,
    gap: f64,
    spacing: f64,
    bot_gap: f64,
    scale: f64,
    closed: bool,
    pts: Vec<P>,
}

fn read_in(input: &Value) -> Result<In, String> {
    let a = input.at(0).nums().ok_or_else(|| to_typescript("the railing's numbers are a list of numbers"))?.to_vec();
    let bad = || to_typescript("the railing's numbers are not all finite, or a choice is not one it builds");
    if a.len() < 19 || a.iter().any(|x| !x.is_finite()) {
        return Err(bad());
    }
    let n = a[18];
    if n.fract() != 0.0 || n < 0.0 || a.len() as f64 != 19.0 + 2.0 * n {
        return Err(bad());
    }
    let flag = |x: f64| x == 0.0 || x == 1.0;
    if !(flag(a[3]) && flag(a[4]) && flag(a[5]) && flag(a[6]) && flag(a[10]) && flag(a[17])) {
        return Err(bad());
    }
    if a[2].fract() != 0.0 || !(0.0..=5.0).contains(&a[2]) {
        return Err(bad());
    }
    let pts = (0..n as usize).map(|k| P { x: a[19 + 2 * k], y: a[20 + 2 * k] }).collect();
    Ok(In {
        b: a[0],
        h: a[1],
        infill: a[2],
        posts: a[3] == 1.0,
        top: a[4] == 1.0,
        bot: a[5] == 1.0,
        round_rail: a[6] == 1.0,
        rw: a[7],
        rd: a[8],
        post_w: a[9],
        round_post: a[10] == 1.0,
        size: a[11],
        thk: a[12],
        gap: a[13],
        spacing: a[14],
        bot_gap: a[15],
        scale: a[16],
        closed: a[17] == 1.0,
        pts,
    })
}

fn add(a: P, b: P) -> P {
    P { x: a.x + b.x, y: a.y + b.y }
}

fn sub(a: P, b: P) -> P {
    P { x: a.x - b.x, y: a.y - b.y }
}

fn scale(a: P, k: f64) -> P {
    P { x: a.x * k, y: a.y * k }
}

fn lerp(a: P, b: P, t: f64) -> P {
    P { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

/** kit.ts's left: a direction turned a quarter turn counter-clockwise. */
fn left(v: P) -> P {
    P { x: -v.y, y: v.x }
}

/** kit.ts's unit: the unit vector from a to b ((1, 0) when they are the same point). */
fn unit(a: P, b: P) -> P {
    let d = dist(a, b);
    if d > 1e-9 {
        P { x: (b.x - a.x) / d, y: (b.y - a.y) / d }
    } else {
        P { x: 1.0, y: 0.0 }
    }
}

fn p3(p: P, z: f64) -> P3 {
    [p.x, p.y, z]
}

/** railingBuildShapes' slab: a rectangle centred on c, `along` either side of it along u and `across` to either side of it. */
fn slab(c: P, u: P, along: f64, across: f64) -> Vec<P> {
    let n = left(u);
    let corner = |s: f64, t: f64| P { x: c.x + u.x * s + n.x * t, y: c.y + u.y * s + n.y * t };
    vec![corner(-along, -across), corner(along, -across), corner(along, across), corner(-along, across)]
}

/** infillFit: how many pieces of `size` fit a clear run of `clear` with no clear gap more than `gap`, and the even gap they leave. */
fn infill_fit(clear: f64, size: f64, gap: f64) -> (f64, f64) {
    if clear <= 0.0 {
        return (0.0, 0.0);
    }
    let count = js::min(js::max(0.0, ((clear - gap) / (size + gap) - 1e-9).ceil()), (clear / size).floor());
    (count, if count != 0.0 { (clear - count * size) / (count + 1.0) } else { clear })
}

/** runsOf: the straight runs between the corners (and back to the first when closed). */
fn runs_of(pts: &[P], closed: bool, spacing: f64) -> Vec<Run> {
    let mut ends: Vec<(P, P)> = Vec::new();
    for k in 0..pts.len().saturating_sub(1) {
        ends.push((pts[k], pts[k + 1]));
    }
    if closed && !pts.is_empty() {
        ends.push((pts[pts.len() - 1], pts[0]));
    }
    ends.into_iter()
        .map(|(a, b)| {
            let len = dist(a, b);
            let u = unit(a, b);
            let bays = js::max(1.0, ((len / spacing) - 1e-9).ceil());
            Run { a, b, u, n: left(u), length: len, bays, bay: len / bays }
        })
        .collect()
}

/** postSpots: the centre of every post, at each bay's start, and at the last corner of an open path. */
fn post_spots(runs: &[Run], closed: bool) -> Vec<P> {
    let mut out: Vec<P> = Vec::new();
    for r in runs {
        for k in 0..(r.bays as usize) {
            out.push(add(r.a, scale(r.u, k as f64 * r.bay)));
        }
    }
    if !closed && !runs.is_empty() {
        out.push(runs[runs.len() - 1].b);
    }
    out
}

fn plan_flat(pts: &[P]) -> Value {
    Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect())
}

fn plan_value(op: &Op) -> Value {
    match op {
        Op::Poly { pts, closed, weight, fill, opacity } => Value::from(
            Obj::new()
                .set("op", 0.0)
                .set("pts", plan_flat(pts))
                .set("closed", Value::Bool(*closed))
                .set("weight", *weight)
                .set("fill", if *fill { 0.0 } else { -1.0 })
                .set("opacity", *opacity),
        ),
        Op::Line { a, b, weight } => Value::from(Obj::new().set("op", 1.0).set("pts", plan_flat(&[*a, *b])).set("weight", *weight)),
    }
}

/** railingBuildGeometryTs, in the module. */
fn build(i: &In) -> Value {
    let picket = i.infill == INF_PICKETS;
    let half = if i.posts { i.post_w / 2.0 } else { 0.0 };
    let spacing = js::max(300.0, i.spacing);
    let runs = runs_of(&i.pts, i.closed, spacing);
    let spots = post_spots(&runs, i.closed);
    let (b, h) = (i.b, i.h);

    // the levels, up from Bottom
    let bot_bot = b + i.bot_gap;
    let bot_top = bot_bot + i.rd;
    let top_top = (b + h) - if picket && i.top { 150.0 } else { 0.0 };
    let top_bot = top_top - i.rd;
    let post_top = if i.top && !picket { top_bot } else { b + h };
    let inf_lo = if i.bot { bot_top } else { b };
    let inf_hi = if i.top { top_bot } else { b + h };
    let glass_hi = if i.top { top_bot - 20.0 } else { b + h };
    let pick_lo = if i.bot { bot_bot } else { b };
    let pick_hi = (b + h) - 100.0;

    // the infill's gap: widened, when there would be more than 600 parts in all, until there are not
    let count_at = |gap: f64| -> f64 {
        runs.iter().fold(0.0, |sum, r| {
            if i.infill == INF_BALUSTERS || picket {
                sum + r.bays * infill_fit(r.bay - 2.0 * half, i.size, gap).0
            } else if i.infill == INF_BARS || i.infill == INF_CABLES {
                sum + r.bays * infill_fit(inf_hi - inf_lo, i.size, gap).0
            } else if i.infill == INF_GLASS {
                sum + r.bays
            } else {
                sum
            }
        })
    };
    let budget = js::max(0.0, 600.0 - if i.posts { spots.len() as f64 } else { 0.0 });
    let mut gap = js::max(1.0, i.gap);
    let mut tries = 0;
    while tries < 300 && count_at(gap) > budget {
        gap *= 1.1;
        tries += 1;
    }

    // the posts
    let mut posts_f: Vec<Face> = Vec::new();
    if i.posts {
        for p in &spots {
            if i.round_post {
                posts_f.extend(cylinder(*p, i.post_w / 2.0, b, post_top, 16.0));
            } else {
                posts_f.extend(prism(&rect_ring(p.x - i.post_w / 2.0, p.y - i.post_w / 2.0, p.x + i.post_w / 2.0, p.y + i.post_w / 2.0), b, post_top));
            }
        }
    }

    // the rails, each run from post face to post face
    let rail = |z0: f64, z1: f64, out: &mut Vec<Face>| {
        for r in &runs {
            let from = add(r.a, scale(r.u, half));
            let to = sub(r.b, scale(r.u, half));
            let len = dist(from, to);
            if len < 1.0 {
                continue;
            }
            if i.round_rail {
                out.extend(round_bar(&[p3(from, (z0 + z1) / 2.0), p3(to, (z0 + z1) / 2.0)], i.rw / 2.0, 12));
            } else {
                out.extend(prism(&slab(lerp(from, to, 0.5), r.u, len / 2.0, i.rw / 2.0), z0, z1));
            }
        }
    };
    let mut top_f: Vec<Face> = Vec::new();
    let mut bot_f: Vec<Face> = Vec::new();
    if i.top {
        rail(top_bot, top_top, &mut top_f);
    }
    if i.bot {
        rail(bot_bot, bot_top, &mut bot_f);
    }

    // the infill, bay by bay
    let mut balusters: Vec<Face> = Vec::new();
    let mut pickets: Vec<Face> = Vec::new();
    let mut bars: Vec<Face> = Vec::new();
    let mut cables: Vec<Face> = Vec::new();
    let mut glass: Vec<Face> = Vec::new();
    let mut plan: Vec<Op> = Vec::new();
    let mut infill_count = 0.0;
    if inf_hi > inf_lo + 1.0 || picket {
        for r in &runs {
            let at = |d: f64| add(r.a, scale(r.u, d));
            for k in 0..(r.bays as usize) {
                let clear_start = k as f64 * r.bay + half;
                let clear = r.bay - 2.0 * half;
                if clear <= 0.0 {
                    continue;
                }
                if i.infill == INF_BALUSTERS || picket {
                    let (count, fgap) = infill_fit(clear, i.size, gap);
                    for j in 0..(count as usize) {
                        let c0 = at(clear_start + fgap + i.size / 2.0 + j as f64 * (i.size + fgap));
                        if picket {
                            // a board fixed to the outside (right of travel) of the two rails, 20 thick
                            let c = add(c0, scale(r.n, -(i.rw / 2.0 + 10.0)));
                            pickets.extend(prism(&slab(c, r.u, i.size / 2.0, 10.0), pick_lo, pick_hi));
                            plan.push(Op::Poly { pts: slab(c, r.u, i.size / 2.0, 10.0), closed: true, weight: 0.18, fill: false, opacity: 0.0 });
                        } else {
                            balusters.extend(prism(&slab(c0, r.u, i.size / 2.0, i.size / 2.0), inf_lo, inf_hi));
                            plan.push(Op::Poly { pts: slab(c0, r.u, i.size / 2.0, i.size / 2.0), closed: true, weight: 0.18, fill: false, opacity: 0.0 });
                        }
                        infill_count += 1.0;
                    }
                } else if i.infill == INF_BARS || i.infill == INF_CABLES {
                    let (count, fgap) = infill_fit(inf_hi - inf_lo, i.size, gap);
                    for j in 0..(count as usize) {
                        let z = inf_lo + fgap * (j as f64 + 1.0) + i.size * j as f64 + i.size / 2.0;
                        let run3 = [p3(at(clear_start), z), p3(at(clear_start + clear), z)];
                        if i.infill == INF_BARS {
                            bars.extend(round_bar(&run3, i.size / 2.0, 10));
                        } else {
                            cables.extend(round_bar(&run3, i.size / 2.0, 6));
                        }
                        infill_count += 1.0;
                    }
                } else if i.infill == INF_GLASS && glass_hi > inf_lo + 1.0 {
                    // one panel per bay, 20 clear of the posts each side
                    let d0 = clear_start + 20.0;
                    let d1 = clear_start + clear - 20.0;
                    if d1 - d0 > 1.0 {
                        let c = at((d0 + d1) / 2.0);
                        glass.extend(prism(&slab(c, r.u, (d1 - d0) / 2.0, i.thk / 2.0), inf_lo, glass_hi));
                        plan.push(Op::Line { a: at(d0), b: at(d1), weight: 0.18 });
                        infill_count += 1.0;
                    }
                }
            }
        }
    }

    // the plan: the rail band, each post's section
    if i.top || i.bot {
        for r in &runs {
            let from = add(r.a, scale(r.u, half));
            let to = sub(r.b, scale(r.u, half));
            for side in [1.0, -1.0] {
                let off = scale(r.n, (side * i.rw) / 2.0);
                plan.push(Op::Line { a: add(from, off), b: add(to, off), weight: 0.18 });
            }
        }
    }
    if i.posts {
        for p in &spots {
            if i.round_post {
                plan.push(Op::Poly { pts: circle_ring(*p, i.post_w / 2.0, 16.0), closed: true, weight: 0.25, fill: true, opacity: 0.25 });
            } else {
                plan.push(Op::Poly {
                    pts: rect_ring(p.x - i.post_w / 2.0, p.y - i.post_w / 2.0, p.x + i.post_w / 2.0, p.y + i.post_w / 2.0),
                    closed: true,
                    weight: 0.25,
                    fill: true,
                    opacity: 0.25,
                });
            }
        }
    }

    // where the mark goes: the middle of the longest run, off its outside
    let mark_at: Vec<f64> = if runs.is_empty() {
        Vec::new()
    } else {
        let mut li = 0;
        for (k, r) in runs.iter().enumerate().skip(1) {
            if r.length > runs[li].length {
                li = k;
            }
        }
        let longest = runs[li];
        let m = add(lerp(longest.a, longest.b, 0.5), scale(longest.n, i.rw / 2.0 + 2.5 * i.scale));
        vec![m.x, m.y]
    };

    let groups: [&Vec<Face>; 8] = [&posts_f, &top_f, &bot_f, &balusters, &pickets, &bars, &cables, &glass];
    let counts: Vec<f64> = groups.iter().map(|g| g.len() as f64).collect();
    let mut face_lens: Vec<f64> = Vec::new();
    let mut coords: Vec<f64> = Vec::new();
    for g in groups {
        for f in g {
            face_lens.push(f.len() as f64);
            coords.extend_from_slice(f);
        }
    }
    let total = runs.iter().fold(0.0, |sum, r| sum + r.length);
    let post_count = if i.posts { spots.len() as f64 } else { 0.0 };
    let plan_v: Vec<Value> = plan.iter().map(plan_value).collect();
    Value::from(
        Obj::new()
            .set("counts", Value::Nums(counts))
            .set("faceLens", Value::Nums(face_lens))
            .set("coords", Value::F64s(coords))
            .set("plan", Value::Arr(plan_v))
            .set("length", total)
            .set("postCount", post_count)
            .set("infillCount", infill_count)
            .set("markAt", Value::Nums(mark_at)),
    )
}

/** The module's operations: op 1 is railingBuild(numbers). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // railingBuild(numbers)
        1 => Ok(build(&read_in(input)?)),
        _ => Err(format!("no operation {own}")),
    }
}
