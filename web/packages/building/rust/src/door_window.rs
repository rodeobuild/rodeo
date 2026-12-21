//! doorWindowShapes.ts, step for step (the same float operations in the same order as the TypeScript), module 12. Op 1201
//! drawDoor(p) and op 1202 drawWindow(p): the plan shapes, the 3D solids and the opening of one door or window, as flat lists.
//! Op 1203 arcPoints (an arc's sampled points), 1204 doorParams and 1205 windowParams (doorWindowFields.ts: the parameters read
//! from a record's fields, which come in as an object keyed by field name).
//! Every shape and solid comes back in the order the TypeScript pushes them; the TypeScript rebuilds the objects (drawnOf).
//! A field the TypeScript would read differently (a size or count that is not a number, a flag that is not a boolean, a
//! window's columns or rows that never end or are not finite) is handed to the TypeScript, which throws where it throws.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

// roles, in the order the TypeScript's PartRole names them
const FRAME: u8 = 0;
const LEAF: u8 = 1;
const SWING: u8 = 2;
const GLASS: u8 = 3;
const SASH: u8 = 4;
const SILL: u8 = 5;
const THRESHOLD: u8 = 6;
const TRIM: u8 = 7;
const MULLION: u8 = 8;

// shape kinds: polygon, polyline, arc
const POLYGON: u8 = 0;
const POLYLINE: u8 = 1;
const ARC: u8 = 2;

const GLASS_T: f64 = 6.0;
const STILE: f64 = 100.0;
const TRIM_DEPTH: f64 = 19.05;
const SILL_SLAB: f64 = 40.0;
const THRESHOLD_HEIGHT: f64 = 15.0;
const CASEMENT_SWEEP: f64 = 30.0;
const FOLD: f64 = 30.0;

#[derive(Clone, Copy, Debug, PartialEq)]
struct P {
    x: f64,
    y: f64,
}

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** rect(x0, x1, y0, y1) in drawDoor's order: (x0, y0), (x1, y0), (x1, y1), (x0, y1) */
fn rect(x0: f64, x1: f64, y0: f64, y1: f64) -> Vec<P> {
    vec![at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]
}

#[derive(Clone)]
struct Shape {
    role: u8,
    kind: u8,
    pts: Vec<P>,
    /** centre x, centre y, radius, start, sweep (arcs only) */
    arc: [f64; 5],
}

fn poly(role: u8, pts: Vec<P>) -> Shape {
    Shape { role, kind: POLYGON, pts, arc: [0.0; 5] }
}

fn polyline(role: u8, pts: Vec<P>) -> Shape {
    Shape { role, kind: POLYLINE, pts, arc: [0.0; 5] }
}

fn arc(role: u8, centre: P, radius: f64, start: f64, sweep: f64) -> Shape {
    Shape { role, kind: ARC, pts: Vec::new(), arc: [centre.x, centre.y, radius, start, sweep] }
}

#[derive(Clone)]
struct Solid {
    role: u8,
    outline: Vec<P>,
    z0: f64,
    z1: f64,
}

fn prism(role: u8, x0: f64, x1: f64, y0: f64, y1: f64, z0: f64, z1: f64) -> Solid {
    Solid { role, outline: rect(x0, x1, y0, y1), z0, z1 }
}

struct Drawn {
    plan: Vec<Shape>,
    solids: Vec<Solid>,
    /** x0, x1, z0, z1 */
    opening: [f64; 4],
}

/** bar(a, b, t): the segment a to b as a rectangle t thick, centred on it */
fn bar(a: P, b: P, t: f64) -> Vec<P> {
    let len = js::hypot(&[b.x - a.x, b.y - a.y]);
    let nx = (-(b.y - a.y) / len) * (t / 2.0);
    let ny = ((b.x - a.x) / len) * (t / 2.0);
    vec![at(a.x + nx, a.y + ny), at(b.x + nx, b.y + ny), at(b.x - nx, b.y - ny), at(a.x - nx, a.y - ny)]
}

/** leafSolids: a leaf in its closed plane, as one prism or, for a glass leaf, a stile-and-rail frame round a pane */
fn leaf_solids(x0: f64, x1: f64, y0: f64, y1: f64, h: f64, glass: bool) -> Vec<Solid> {
    if !glass {
        return vec![prism(LEAF, x0, x1, y0, y1, 0.0, h)];
    }
    let s = js::min_of(&[STILE, (x1 - x0) / 4.0, h / 4.0]);
    let yc = (y0 + y1) / 2.0;
    vec![
        prism(LEAF, x0, x0 + s, y0, y1, 0.0, h),
        prism(LEAF, x1 - s, x1, y0, y1, 0.0, h),
        prism(LEAF, x0 + s, x1 - s, y0, y1, 0.0, s),
        prism(LEAF, x0 + s, x1 - s, y0, y1, h - s, h),
        prism(GLASS, x0 + s, x1 - s, yc - GLASS_T / 2.0, yc + GLASS_T / 2.0, s, h - s),
    ]
}

/** trimBoards: the boards round an opening on each face (interior first, then exterior) */
fn trim_boards(x0: f64, x1: f64, z0: f64, z1: f64, interior: f64, exterior: f64, jd: f64, plan: &mut Vec<Shape>, solids: &mut Vec<Solid>) {
    let faces = [(interior, jd / 2.0, jd / 2.0 + TRIM_DEPTH), (exterior, -jd / 2.0 - TRIM_DEPTH, -jd / 2.0)];
    for (tw, y0, y1) in faces {
        if !(tw > 0.0) {
            continue;
        }
        plan.push(poly(TRIM, rect(x0 - tw, x0, y0, y1)));
        plan.push(poly(TRIM, rect(x1, x1 + tw, y0, y1)));
        solids.push(prism(TRIM, x0 - tw, x1 + tw, y0, y1, z1, z1 + tw));
        solids.push(prism(TRIM, x0 - tw, x0, y0, y1, z0, z1));
        solids.push(prism(TRIM, x1, x1 + tw, y0, y1, z0, z1));
    }
}

/** swingLeaf: plan shape open at `angle` from its hinge, and a closed prism set in the frame's +y face */
fn swing_leaf(hinge: P, dir: f64, len: f64, t: f64, h: f64, glass: bool, angle: f64, plan: &mut Vec<Shape>, solids: &mut Vec<Solid>) {
    let a = (angle * PI) / 180.0;
    let end = at(hinge.x + dir * len * js::cos(a), hinge.y + len * js::sin(a));
    plan.push(poly(LEAF, bar(hinge, end, t)));
    let xa = js::min(hinge.x, hinge.x + dir * len);
    let xb = js::max(hinge.x, hinge.x + dir * len);
    solids.extend(leaf_solids(xa, xb, hinge.y - t / 2.0, hinge.y + t / 2.0, h, glass));
}

/** swingArc: a leaf's swing from its closed position to `sweep` degrees round its hinge */
fn swing_arc(hinge: P, dir: f64, radius: f64, sweep: f64) -> Shape {
    let start = if dir > 0.0 { 0.0 } else { 180.0 - sweep };
    arc(SWING, hinge, radius, start, sweep)
}

#[derive(Clone, Copy, PartialEq)]
enum DoorCfg {
    Opening,
    CasedOpening,
    SwingBi,
    SwingDouble,
    Pocket,
    PocketBi,
    Slider,
    BarnBypass,
    BarnSimple,
    BiFold,
    BiFoldBi,
    Revolving,
    Overhead,
    /** Swing Simple, Swing Dutch, and anything else: the default swing */
    Swing,
}

fn door_cfg(v: &Value) -> DoorCfg {
    match v.as_str() {
        Some("Opening") => DoorCfg::Opening,
        Some("Cased Opening") => DoorCfg::CasedOpening,
        Some("Swing Bi-part") => DoorCfg::SwingBi,
        Some("Swing Double Acting") => DoorCfg::SwingDouble,
        Some("Pocket Simple") => DoorCfg::Pocket,
        Some("Pocket Bi-part") => DoorCfg::PocketBi,
        Some("Slider") => DoorCfg::Slider,
        Some("Barn Bypass") => DoorCfg::BarnBypass,
        Some("Barn Simple") => DoorCfg::BarnSimple,
        Some("Bi-fold Simple") => DoorCfg::BiFold,
        Some("Bi-fold Bi-part") => DoorCfg::BiFoldBi,
        Some("Revolving") => DoorCfg::Revolving,
        Some("Overhead") => DoorCfg::Overhead,
        _ => DoorCfg::Swing,
    }
}

struct DoorP {
    width: f64,
    height: f64,
    cfg: DoorCfg,
    thickness: f64,
    jamb_width: f64,
    jamb_depth: f64,
    wall_thickness: f64,
    open_angle: f64,
    glass: bool,
    threshold: bool,
    transom: f64,
    side_left: f64,
    side_right: f64,
    trim_interior: f64,
    trim_exterior: f64,
}

/** drawDoor(p) */
fn draw_door(p: &DoorP) -> Drawn {
    let mut plan: Vec<Shape> = Vec::new();
    let mut solids: Vec<Solid> = Vec::new();
    let w = p.width;
    let h = p.height;
    let hw = w / 2.0;
    let jw = p.jamb_width;
    let jd = p.jamb_depth;
    let t = p.thickness;
    let wt = p.wall_thickness;
    let a = p.open_angle;
    // swing leaves close in the frame's +y face: their outer face is the face of the frame
    let hy = jd / 2.0 - t / 2.0;
    // the face band a sliding or barn leaf runs in, just outside the +y face
    let face_y0 = jd / 2.0;
    let face_y1 = jd / 2.0 + t;

    if p.cfg == DoorCfg::Opening {
        return Drawn { plan, solids, opening: [-hw, hw, 0.0, h] };
    }

    let ox0 = -(hw + jw + p.side_left);
    let ox1 = hw + jw + p.side_right;
    let top = h + jw + p.transom;
    let opening = [ox0, ox1, 0.0, top];

    // the frame: jambs in plan, prisms up to the top; a head over the door (the transom's mullion when there is one)
    for x0 in [-hw - jw, hw] {
        plan.push(poly(FRAME, rect(x0, x0 + jw, -jd / 2.0, jd / 2.0)));
        solids.push(prism(FRAME, x0, x0 + jw, -jd / 2.0, jd / 2.0, 0.0, top));
    }
    solids.push(prism(if p.transom > 0.0 { MULLION } else { FRAME }, ox0, ox1, -jd / 2.0, jd / 2.0, h, h + jw));
    if p.transom > 0.0 {
        solids.push(prism(FRAME, ox0, ox1, -jd / 2.0, jd / 2.0, top - jw, top));
        solids.push(prism(GLASS, ox0 + jw, ox1 - jw, -GLASS_T / 2.0, GLASS_T / 2.0, h + jw, top - jw));
    }
    // side lights: an outer jamb and a pane between it and the door's jamb
    if p.side_left > 0.0 {
        plan.push(poly(FRAME, rect(ox0, ox0 + jw, -jd / 2.0, jd / 2.0)));
        solids.push(prism(FRAME, ox0, ox0 + jw, -jd / 2.0, jd / 2.0, 0.0, top));
        plan.push(poly(GLASS, rect(ox0 + jw, -hw - jw, -GLASS_T / 2.0, GLASS_T / 2.0)));
        solids.push(prism(GLASS, ox0 + jw, -hw - jw, -GLASS_T / 2.0, GLASS_T / 2.0, 0.0, h));
    }
    if p.side_right > 0.0 {
        plan.push(poly(FRAME, rect(ox1 - jw, ox1, -jd / 2.0, jd / 2.0)));
        solids.push(prism(FRAME, ox1 - jw, ox1, -jd / 2.0, jd / 2.0, 0.0, top));
        plan.push(poly(GLASS, rect(hw + jw, ox1 - jw, -GLASS_T / 2.0, GLASS_T / 2.0)));
        solids.push(prism(GLASS, hw + jw, ox1 - jw, -GLASS_T / 2.0, GLASS_T / 2.0, 0.0, h));
    }

    if p.threshold {
        plan.push(poly(THRESHOLD, rect(-hw, hw, -wt / 2.0, wt / 2.0)));
        solids.push(prism(THRESHOLD, -hw, hw, -wt / 2.0, wt / 2.0, 0.0, THRESHOLD_HEIGHT));
    }

    // the leaves, by configuration; a cased opening has a frame and no leaf, a dutch door is drawn as a simple swing
    let g = p.glass;
    match p.cfg {
        DoorCfg::SwingBi => {
            swing_leaf(at(-hw, hy), 1.0, hw, t, h, g, a, &mut plan, &mut solids);
            swing_leaf(at(hw, hy), -1.0, hw, t, h, g, a, &mut plan, &mut solids);
            plan.push(swing_arc(at(-hw, hy), 1.0, hw, a));
            plan.push(swing_arc(at(hw, hy), -1.0, hw, a));
        }
        DoorCfg::SwingDouble => {
            let hinge = at(-hw, hy);
            plan.push(poly(LEAF, bar(hinge, at(hw, hy), t)));
            solids.extend(leaf_solids(-hw, hw, hy - t / 2.0, hy + t / 2.0, h, g));
            // a swing to either side: the same leaf's arc on the interior side and on the exterior side
            plan.push(swing_arc(hinge, 1.0, w, a));
            plan.push(swing_arc(hinge, 1.0, w, -a));
        }
        DoorCfg::Pocket | DoorCfg::PocketBi => {
            // the leaf slides half into the wall beside the opening, inside the wall's thickness
            let pocket_y0 = -wt / 2.0;
            let pocket_y1 = wt / 2.0;
            let leaves: Vec<(f64, f64)> = if p.cfg == DoorCfg::Pocket { vec![(0.0, w)] } else { vec![(0.0, hw), (hw, w)] };
            for (x0, x1) in leaves {
                plan.push(poly(LEAF, rect(x0, x1, -t / 2.0, t / 2.0)));
                solids.extend(leaf_solids(x0, x1, -t / 2.0, t / 2.0, h, g));
            }
            plan.push(polyline(SWING, rect(hw, w, pocket_y0, pocket_y1)));
        }
        DoorCfg::Slider | DoorCfg::BarnSimple => {
            plan.push(poly(LEAF, rect(0.0, w, face_y0, face_y1)));
            solids.extend(leaf_solids(0.0, w, face_y0, face_y1, h, g));
        }
        DoorCfg::BarnBypass => {
            // two leaves on two tracks, one each just outside the other
            plan.push(poly(LEAF, rect(-hw, hw, face_y0, face_y1)));
            solids.extend(leaf_solids(-hw, hw, face_y0, face_y1, h, g));
            plan.push(poly(LEAF, rect(0.0, w, face_y1, face_y1 + t)));
            solids.extend(leaf_solids(0.0, w, face_y1, face_y1 + t, h, g));
        }
        DoorCfg::BiFold | DoorCfg::BiFoldBi => {
            // panels folded in a V at 30 degrees from the wall, the V's point at the middle of each leaf
            let tan_fold = js::tan((FOLD * PI) / 180.0);
            let halves: Vec<(f64, f64)> = if p.cfg == DoorCfg::BiFold { vec![(-hw, hw)] } else { vec![(-hw, 0.0), (0.0, hw)] };
            for (xa, xb) in halves {
                let xm = (xa + xb) / 2.0;
                let fold = at(xm, hy + ((xb - xa) / 2.0) * tan_fold);
                let ends = [at(xa, hy), fold, at(xb, hy)];
                for (p0, p1) in [(ends[0], ends[1]), (ends[1], ends[2])] {
                    plan.push(poly(LEAF, bar(p0, p1, t)));
                    solids.push(Solid { role: LEAF, outline: bar(p0, p1, t), z0: 0.0, z1: h });
                }
            }
        }
        DoorCfg::Revolving => {
            // four leaves crossing at the middle of the opening, and their sweep as a circle
            let centre = at(0.0, 0.0);
            for k in 0..4 {
                let th = ((k as f64) * PI) / 2.0;
                let end = at(hw * js::cos(th), hw * js::sin(th));
                plan.push(poly(LEAF, bar(centre, end, t)));
                solids.push(Solid { role: LEAF, outline: bar(centre, end, t), z0: 0.0, z1: h });
            }
            plan.push(arc(SWING, centre, hw, 0.0, 360.0));
        }
        DoorCfg::Overhead => {
            // the door up, in the space above the opening on the interior side: no leaf in the wall
            plan.push(polyline(SWING, rect(-hw, hw, jd / 2.0, jd / 2.0 + h)));
        }
        DoorCfg::CasedOpening => {}
        DoorCfg::Swing | DoorCfg::Opening => {
            // Swing Simple, Swing Dutch
            swing_leaf(at(-hw, hy), 1.0, w, t, h, g, a, &mut plan, &mut solids);
            plan.push(swing_arc(at(-hw, hy), 1.0, w, a));
        }
    }

    trim_boards(ox0, ox1, 0.0, top, p.trim_interior, p.trim_exterior, jd, &mut plan, &mut solids);
    Drawn { plan, solids, opening }
}

#[derive(Clone, Copy, PartialEq)]
enum WinCfg {
    Opening,
    Casement,
    /** Double Hung, Single Hung, Sliding (H) */
    Hung,
    Other,
}

fn win_cfg(v: &Value) -> WinCfg {
    match v.as_str() {
        Some("Opening") => WinCfg::Opening,
        Some("Casement") => WinCfg::Casement,
        Some("Double Hung") | Some("Single Hung") | Some("Sliding (H)") => WinCfg::Hung,
        _ => WinCfg::Other,
    }
}

struct WinP {
    width: f64,
    height: f64,
    sill: f64,
    cfg: WinCfg,
    jamb_width: f64,
    jamb_depth: f64,
    sash_width: f64,
    sash_depth: f64,
    columns: f64,
    rows: f64,
    sill_depth: f64,
    trim_interior: f64,
    trim_exterior: f64,
}

/** drawWindow(p). The caller has checked that columns and rows are finite. */
fn draw_window(p: &WinP) -> Drawn {
    let mut plan: Vec<Shape> = Vec::new();
    let mut solids: Vec<Solid> = Vec::new();
    let w = p.width;
    let h = p.height;
    let hw = w / 2.0;
    let s = p.sill;
    let jw = p.jamb_width;
    let jd = p.jamb_depth;
    let sw = p.sash_width;
    let sd = p.sash_depth;
    let opening = [-hw, hw, s, s + h];
    if p.cfg == WinCfg::Opening {
        return Drawn { plan, solids, opening };
    }

    // the frame: jambs in plan and prisms, a head and a sill inside the opening
    for x0 in [-hw, hw - jw] {
        plan.push(poly(FRAME, rect(x0, x0 + jw, -jd / 2.0, jd / 2.0)));
        solids.push(prism(FRAME, x0, x0 + jw, -jd / 2.0, jd / 2.0, s, s + h));
    }
    solids.push(prism(FRAME, -hw, hw, -jd / 2.0, jd / 2.0, s + h - jw, s + h));
    solids.push(prism(SILL, -hw, hw, -jd / 2.0, jd / 2.0, s, s + jw));

    // glass and sashes: one sash frame and one pane for each column and row
    let gx0 = -hw + jw;
    let gx1 = hw - jw;
    let gz0 = s + jw;
    let gz1 = s + h - jw;
    let cols = p.columns;
    let rows = p.rows;
    let cw = (gx1 - gx0) / cols;
    let rh = (gz1 - gz0) / rows;
    let mut c = 0.0;
    while c < cols {
        let mut r = 0.0;
        while r < rows {
            let x0 = gx0 + c * cw;
            let x1 = x0 + cw;
            let z0 = gz0 + r * rh;
            let z1 = z0 + rh;
            solids.push(prism(SASH, x0, x0 + sw, -sd / 2.0, sd / 2.0, z0, z1));
            solids.push(prism(SASH, x1 - sw, x1, -sd / 2.0, sd / 2.0, z0, z1));
            solids.push(prism(SASH, x0 + sw, x1 - sw, -sd / 2.0, sd / 2.0, z0, z0 + sw));
            solids.push(prism(SASH, x0 + sw, x1 - sw, -sd / 2.0, sd / 2.0, z1 - sw, z1));
            solids.push(prism(GLASS, x0 + sw, x1 - sw, -GLASS_T / 2.0, GLASS_T / 2.0, z0 + sw, z1 - sw));
            r += 1.0;
        }
        c += 1.0;
    }

    // plan: the pane as one thin rectangle, sashes either side (two offset lines for hung and sliding sashes)
    plan.push(poly(GLASS, rect(gx0, gx1, -GLASS_T / 2.0, GLASS_T / 2.0)));
    if p.cfg == WinCfg::Hung {
        for yc in [-sd / 4.0, sd / 4.0] {
            plan.push(poly(SASH, rect(gx0, gx1, yc - sw / 2.0, yc + sw / 2.0)));
        }
    } else {
        plan.push(poly(SASH, rect(gx0, gx1, GLASS_T / 2.0, GLASS_T / 2.0 + sw)));
        plan.push(poly(SASH, rect(gx0, gx1, -GLASS_T / 2.0 - sw, -GLASS_T / 2.0)));
    }
    let mut k = 1.0;
    while k < cols {
        let x = gx0 + k * cw;
        plan.push(poly(MULLION, rect(x - sw / 2.0, x + sw / 2.0, -sd / 2.0, sd / 2.0)));
        k += 1.0;
    }
    if p.cfg == WinCfg::Casement {
        plan.push(arc(SWING, at(gx0, 0.0), gx1 - gx0, 0.0, CASEMENT_SWEEP));
    }

    if p.sill_depth > 0.0 {
        let d = p.sill_depth;
        plan.push(poly(SILL, rect(-hw, hw, -jd / 2.0 - d, -jd / 2.0)));
        solids.push(prism(SILL, -hw, hw, -jd / 2.0 - d, -jd / 2.0, js::max(0.0, s - SILL_SLAB), s));
    }

    trim_boards(-hw, hw, s, s + h, p.trim_interior, p.trim_exterior, jd, &mut plan, &mut solids);
    Drawn { plan, solids, opening }
}

// ---- the wire

/** A number field; anything else is handed to the TypeScript. */
fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a door or window's number is not a number")),
    }
}

fn flag(v: &Value) -> Result<bool, String> {
    v.as_bool().ok_or_else(|| to_typescript("a door's flag is not a boolean"))
}

fn read_door(v: &Value) -> Result<DoorP, String> {
    let sl = v.get("sideLights");
    let tr = v.get("trim");
    Ok(DoorP {
        width: num(v.get("width"))?,
        height: num(v.get("height"))?,
        cfg: door_cfg(v.get("config")),
        thickness: num(v.get("thickness"))?,
        jamb_width: num(v.get("jambWidth"))?,
        jamb_depth: num(v.get("jambDepth"))?,
        wall_thickness: num(v.get("wallThickness"))?,
        open_angle: num(v.get("openAngle"))?,
        glass: v.get("leaf").as_str() == Some("Glass"),
        threshold: flag(v.get("threshold"))?,
        transom: num(v.get("transom"))?,
        side_left: num(sl.get("left"))?,
        side_right: num(sl.get("right"))?,
        trim_interior: num(tr.get("interior"))?,
        trim_exterior: num(tr.get("exterior"))?,
    })
}

fn read_window(v: &Value) -> Result<WinP, String> {
    let tr = v.get("trim");
    Ok(WinP {
        width: num(v.get("width"))?,
        height: num(v.get("height"))?,
        sill: num(v.get("sill"))?,
        cfg: win_cfg(v.get("config")),
        jamb_width: num(v.get("jambWidth"))?,
        jamb_depth: num(v.get("jambDepth"))?,
        sash_width: num(v.get("sashWidth"))?,
        sash_depth: num(v.get("sashDepth"))?,
        columns: num(v.get("columns"))?,
        rows: num(v.get("rows"))?,
        sill_depth: num(v.get("sillDepth"))?,
        trim_interior: num(tr.get("interior"))?,
        trim_exterior: num(tr.get("exterior"))?,
    })
}

/** The drawing as flat lists: plan roles, kinds and point counts, the points, the arcs (five numbers a shape), the solids'
 *  roles and outline counts and points, their heights, and the opening. */
fn drawn_value(d: &Drawn) -> Value {
    let mut pr: Vec<f64> = Vec::new();
    let mut pk: Vec<f64> = Vec::new();
    let mut pc: Vec<f64> = Vec::new();
    let mut pp: Vec<f64> = Vec::new();
    let mut pa: Vec<f64> = Vec::new();
    for s in &d.plan {
        pr.push(s.role as f64);
        pk.push(s.kind as f64);
        pc.push(s.pts.len() as f64);
        for q in &s.pts {
            pp.push(q.x);
            pp.push(q.y);
        }
        pa.extend_from_slice(&s.arc);
    }
    let mut sr: Vec<f64> = Vec::new();
    let mut sc: Vec<f64> = Vec::new();
    let mut sp: Vec<f64> = Vec::new();
    let mut sz: Vec<f64> = Vec::new();
    for s in &d.solids {
        sr.push(s.role as f64);
        sc.push(s.outline.len() as f64);
        for q in &s.outline {
            sp.push(q.x);
            sp.push(q.y);
        }
        sz.push(s.z0);
        sz.push(s.z1);
    }
    Value::from(
        Obj::new()
            .set("pr", Value::Nums(pr))
            .set("pk", Value::Nums(pk))
            .set("pc", Value::Nums(pc))
            .set("pp", Value::Nums(pp))
            .set("pa", Value::Nums(pa))
            .set("sr", Value::Nums(sr))
            .set("sc", Value::Nums(sc))
            .set("sp", Value::Nums(sp))
            .set("sz", Value::Nums(sz))
            .set("opening", Value::Nums(d.opening.to_vec())),
    )
}

/// The doorWindowFields.ts readers: `get` is a lookup of the record's fields by name (the values come in as an object keyed by
/// field name, an absent field as undefined). num: a finite number, else the fallback; flag: true; text: a non-empty string,
/// else the fallback.
fn field_num(v: &Value, fallback: f64) -> f64 {
    match v {
        Value::Num(n) if n.is_finite() => *n,
        _ => fallback,
    }
}

fn field_flag(v: &Value) -> bool {
    matches!(v, Value::Bool(true))
}

fn field_text(v: &Value, fallback: &str) -> String {
    match v {
        Value::Str(s) if !s.is_empty() => s.clone(),
        _ => fallback.to_string(),
    }
}

const DOOR_CONFIG_NAMES: [&str; 15] = [
    "Swing Simple", "Swing Bi-part", "Swing Double Acting", "Swing Dutch", "Pocket Simple", "Pocket Bi-part", "Slider", "Bi-fold Simple", "Bi-fold Bi-part", "Barn Bypass", "Barn Simple", "Overhead", "Revolving", "Opening", "Cased Opening",
];
const WINDOW_CONFIG_NAMES: [&str; 10] = ["Fixed Glass", "Casement", "Awning", "Hopper", "Double Hung", "Single Hung", "Sliding (H)", "Pivot", "Louver", "Opening"];

/// doorParams(get, wallThickness): the door's parameters from its record's fields (doorWindowFields.ts's doorParams).
fn door_params(f: &Value, wall_thickness: f64) -> Value {
    let config_name = field_text(f.get("Config"), "Swing Simple");
    let leaf_name = field_text(f.get("LeafType"), "Solid");
    let leaf = if leaf_name == "Panel" || leaf_name == "Glass" { leaf_name } else { "Solid".to_string() };
    // a transom's height has no field in the 2023 layout; TopPanelHeight is the nearest and is unverified
    let transom = if field_flag(f.get("Transom")) { field_num(f.get("TopPanelHeight"), 0.0) } else { 0.0 };
    let config = if DOOR_CONFIG_NAMES.contains(&config_name.as_str()) { config_name } else { "Swing Simple".to_string() };
    let sl = field_flag(f.get("SideLights"));
    let (left, right) = (if sl { field_num(f.get("LeftLiteWidth"), 0.0) } else { 0.0 }, if sl { field_num(f.get("RightLiteWidth"), 0.0) } else { 0.0 });
    let int_trim = field_flag(f.get("IntTrim"));
    let ext_trim = field_flag(f.get("ExtTrim"));
    let interior = if int_trim { field_num(f.get("IntTrimWidth"), 0.0) } else { 0.0 };
    let exterior = if ext_trim { field_num(f.get("ExtTrimWidth"), 0.0) } else { 0.0 };
    Value::from(
        Obj::new()
            .set("width", field_num(f.get("DoorWidth"), 900.0))
            .set("height", field_num(f.get("DoorHeight"), 2100.0))
            .set("config", Value::Str(config))
            .set("thickness", field_num(f.get("DoorThickness"), 40.0))
            .set("jambWidth", field_num(f.get("JambWidth"), 50.0))
            .set("jambDepth", field_num(f.get("JambDepth"), 100.0))
            .set("wallThickness", wall_thickness)
            .set("openAngle", field_num(f.get("OpenAngle"), 90.0))
            .set("leaf", Value::Str(leaf))
            .set("threshold", field_flag(f.get("Threshold")))
            .set("transom", transom)
            .set("sideLights", Value::from(Obj::new().set("left", left).set("right", right)))
            .set("trim", Value::from(Obj::new().set("interior", interior).set("exterior", exterior))),
    )
}

/// windowParams(get, wallThickness): the window's parameters from its record's fields (doorWindowFields.ts's windowParams).
fn window_params(f: &Value, wall_thickness: f64) -> Value {
    let height = field_num(f.get("Height"), 1200.0);
    let elevation = field_num(f.get("Elevation"), 2100.0);
    let at_head = field_text(f.get("ElevationSetAt"), "Sill of Window").contains("Head");
    // a custom sash operation names its operation in CustSashOpPopup
    let operation = field_text(f.get("SashOperation"), "Fixed Glass");
    let config_name = if operation == "Custom" { field_text(f.get("CustSashOpPopup"), "Fixed Glass") } else { operation };
    let config = if WINDOW_CONFIG_NAMES.contains(&config_name.as_str()) { config_name } else { "Fixed Glass".to_string() };
    let sill_depth = if field_flag(f.get("IncludeSill")) { field_num(f.get("SillDepth"), 0.0) } else { 0.0 };
    let int_trim = field_flag(f.get("IntTrim"));
    let ext_trim = field_flag(f.get("ExtTrim"));
    let interior = if int_trim { field_num(f.get("IntTrimWidth"), 0.0) } else { 0.0 };
    let exterior = if ext_trim { field_num(f.get("ExtTrimWidth"), 0.0) } else { 0.0 };
    Value::from(
        Obj::new()
            .set("width", field_num(f.get("Width"), 1200.0))
            .set("height", height)
            .set("sill", if at_head { elevation - height } else { elevation })
            .set("config", Value::Str(config))
            .set("jambWidth", field_num(f.get("JambWidth"), 50.0))
            .set("jambDepth", field_num(f.get("JambDepth"), 100.0))
            .set("sashWidth", field_num(f.get("SashWidth"), 19.05))
            .set("sashDepth", field_num(f.get("SashDepth"), 38.1))
            .set("wallThickness", wall_thickness)
            .set("columns", js::max(1.0, js::round(field_num(f.get("Cols"), 1.0))))
            .set("rows", js::max(1.0, js::round(field_num(f.get("Rows"), 1.0))))
            .set("sillDepth", sill_depth)
            .set("trim", Value::from(Obj::new().set("interior", interior).set("exterior", exterior))),
    )
}

/// arcPoints(centre, radius, start, sweep, steps): the points of an arc at steps + 1 even angles (doorWindowShapes.ts's arcPoints):
/// the angle in degrees is (start + sweep * k / steps) turned to radians, then the point on the circle, as x, y pairs.
fn arc_points(a: &[f64]) -> Vec<f64> {
    let (cx, cy, r, start, sweep, steps) = (a[0], a[1], a[2], a[3], a[4], a[5]);
    let mut out: Vec<f64> = Vec::new();
    let n = steps as usize;
    for k in 0..=n {
        let th = ((start + (sweep * k as f64) / steps) * std::f64::consts::PI) / 180.0;
        out.push(cx + r * js::cos(th));
        out.push(cy + r * js::sin(th));
    }
    out
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // arcPoints(numbers): op 3
        3 => {
            let a = input.at(0).nums().ok_or_else(|| to_typescript("an arc is a list of numbers"))?;
            if a.len() != 6 {
                return Err(to_typescript("an arc is centre, radius, start, sweep and steps"));
            }
            Ok(Value::Nums(arc_points(&a)))
        }
        // doorParams(fields, wallThickness) and windowParams(fields, wallThickness): ops 4 and 5
        4 | 5 => {
            let wall = match input.at(1) {
                Value::Num(n) => *n,
                _ => return Err(to_typescript("the wall thickness is a number")),
            };
            if own == 4 { Ok(door_params(input.at(0), wall)) } else { Ok(window_params(input.at(0), wall)) }
        }
        // drawDoor(p)
        1 => {
            let p = read_door(input.at(0))?;
            Ok(drawn_value(&draw_door(&p)))
        }
        // drawWindow(p): a window whose columns or rows are not finite is handed to the TypeScript, which throws
        2 => {
            let p = read_window(input.at(0))?;
            if p.cfg != WinCfg::Opening && (!p.columns.is_finite() || !p.rows.is_finite()) {
                return Err(to_typescript("a window's columns and rows must be finite"));
            }
            Ok(drawn_value(&draw_window(&p)))
        }
        _ => Err(format!("no operation {own}")),
    }
}

/// The fast lane for doorParams (1204) and windowParams (1205): the record already read as numbers (see doorWindowFields.ts:
/// the enums as codes, the flags as 1 or 0, an absent or mistyped number as NaN so its fallback applies here). The answer is
/// the same parameters as the general call, flat: the door 15 numbers, the window 14 (the TypeScript builds the objects).
fn fast_num(v: f64, fallback: f64) -> f64 {
    if v.is_finite() {
        v
    } else {
        fallback
    }
}

pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        4 if input.len() == 19 => {
            let f = input;
            let transom = if f[2] == 1.0 { fast_num(f[3], 0.0) } else { 0.0 };
            let side = f[11] == 1.0;
            let (left, right) = if side { (fast_num(f[12], 0.0), fast_num(f[13], 0.0)) } else { (0.0, 0.0) };
            let interior = if f[14] == 1.0 { fast_num(f[15], 0.0) } else { 0.0 };
            let exterior = if f[16] == 1.0 { fast_num(f[17], 0.0) } else { 0.0 };
            out.extend_from_slice(&[
                fast_num(f[4], 900.0),
                fast_num(f[5], 2100.0),
                f[0].clamp(0.0, 14.0),
                fast_num(f[6], 40.0),
                fast_num(f[7], 50.0),
                fast_num(f[8], 100.0),
                f[18],
                fast_num(f[9], 90.0),
                f[1].clamp(0.0, 2.0),
                if f[10] == 1.0 { 1.0 } else { 0.0 },
                transom,
                left,
                right,
                interior,
                exterior,
            ]);
            true
        }
        5 if input.len() == 18 => {
            let f = input;
            let sill = if f[0] == 1.0 { fast_num(f[2], 2100.0) - fast_num(f[1], 1200.0) } else { fast_num(f[2], 2100.0) };
            let sill_depth = if f[11] == 1.0 { fast_num(f[12], 0.0) } else { 0.0 };
            let interior = if f[13] == 1.0 { fast_num(f[14], 0.0) } else { 0.0 };
            let exterior = if f[15] == 1.0 { fast_num(f[16], 0.0) } else { 0.0 };
            out.extend_from_slice(&[
                fast_num(f[4], 1200.0),
                fast_num(f[1], 1200.0),
                sill,
                f[3].clamp(0.0, 9.0),
                fast_num(f[5], 50.0),
                fast_num(f[6], 100.0),
                fast_num(f[7], 19.05),
                fast_num(f[8], 38.1),
                f[17],
                js::max(1.0, js::round(fast_num(f[9], 1.0))),
                js::max(1.0, js::round(fast_num(f[10], 1.0))),
                sill_depth,
                interior,
                exterior,
            ]);
            true
        }
        _ => false,
    }
}
