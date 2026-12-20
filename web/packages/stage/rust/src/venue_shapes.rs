//! venueShapes.ts's venueParts, step for step (the same float operations in the same order as the TypeScript body, which
//! still runs without stage.wasm as venuePartsTs): module 46, op 4601, the whole plan in one call. The rows of seats, the
//! dashes, the apron's lip, the arena's vomitories and the seat-count and label anchors are the loops here; the TypeScript
//! keeps the seat blocks (audienceOf), the label strings, heights and justifications, and rebuilds the objects.
//!
//! Input: one Float64Array: the kind (0 proscenium, 1 thrust, 2 arena, 3 blackbox, 4 traverse: VENUE_KINDS' order), the
//! spec's stageWidthMm, stageDepthMm, prosWidthMm, apronMm, wingMm, houseDepthMm, rows, seatsPerRow, rowSpacingMm,
//! doorWidthMm, ironUpMm, then labelMm; then the block count and each block's acrossMm, downMm, rows (already counted),
//! rowSpacingMm and curveUpMm.
//!
//! Output: one Float64Array: four lists of polylines (the walls' filled rectangles, the stage's outlines, the stage's lines,
//! the seating's lines), each as its count and then each polyline as its point count and its x, y pairs; then the seat-count
//! anchors (one x, y per block with rows, in block order); then the notes' labels: their count, then a code (the index in
//! venueShapes.ts's NOTE_LABELS), x and y for each.
//!
//! A venue with more than 1,000 rows is refused (its loops would never end), as the TypeScript refuses it too.

use rodeo_format::js;
use rodeo_format::Value;

/** a seat's width along its row, mm */
const SEAT_MM: f64 = 500.0;
/** clear floor between the front row and the stage's edge (or the walls), mm */
const AISLE_MM: f64 = 2000.0;
/** a wall's thickness, mm */
const WALL_MM: f64 = 300.0;
/** segments of the apron's curved lip */
const APRON_SEGMENTS: usize = 24;
/** points along a curved row of seats */
const ROW_POINTS: usize = 9;
/** the most rows a venue may have */
const MAX_ROWS: f64 = 1000.0;

/** a point: (across, up) */
type P = (f64, f64);

/** One seat block of the venue's audience. */
#[derive(Clone, Copy)]
struct Block {
    across: f64,
    down: f64,
    rows: f64,
    row_spacing: f64,
    curve_up: f64,
}

/** Math.max(0, Math.round(n)): the venue's counts. */
fn count(n: f64) -> f64 {
    js::max(0.0, js::round(n))
}

/** rad(deg): degrees to radians. */
fn rad(deg: f64) -> f64 {
    (deg * std::f64::consts::PI) / 180.0
}

/** rect(a0, a1, u0, u1): a rectangle over the stage's points. */
fn rect(a0: f64, a1: f64, u0: f64, u1: f64) -> Vec<P> {
    vec![(a0, u0), (a1, u0), (a1, u1), (a0, u1)]
}

/** rowLine(b, r, seats): a row of seats as a polyline, straight across or along an arc about the block's centre. */
fn row_line(b: &Block, r: f64, seats: f64) -> Vec<P> {
    let half = (seats * SEAT_MM) / 2.0;
    if b.curve_up == 0.0 {
        let up = -(b.down + r * b.row_spacing);
        return vec![(b.across + half, up), (b.across - half, up)];
    }
    let r0 = js::hypot2(b.across, b.down + b.curve_up);
    let phi = js::atan2(b.across, b.down + b.curve_up);
    let rr = r0 + r * b.row_spacing;
    let a = half / rr;
    (0..ROW_POINTS)
        .map(|i| {
            let th = phi - a + (2.0 * a * i as f64) / (ROW_POINTS as f64 - 1.0);
            (rr * js::sin(th), b.curve_up - rr * js::cos(th))
        })
        .collect()
}

/** outermostRow(b): the row of a block furthest from the plaster line: its last, or its first for a block upstage. */
fn outermost_row(b: &Block) -> f64 {
    if b.curve_up != 0.0 {
        return b.rows - 1.0;
    }
    if b.down.abs() >= (b.down + (b.rows - 1.0) * b.row_spacing).abs() {
        0.0
    } else {
        b.rows - 1.0
    }
}

/** apronLip(half, apron): an arc through (±half, 0) and (0, -apron), its ends on the plaster line; straight with no apron. */
fn apron_lip(half: f64, apron: f64) -> Vec<P> {
    if apron <= 0.0 || half <= 0.0 {
        return vec![(-half, 0.0), (half, 0.0)];
    }
    let rr = (half * half + apron * apron) / (2.0 * apron);
    let cy = -apron + rr;
    let end = js::asin(js::min(1.0, half / rr));
    (0..=APRON_SEGMENTS)
        .map(|i| {
            let t = -end + (2.0 * end * i as f64) / APRON_SEGMENTS as f64;
            (rr * js::sin(t), cy - rr * js::cos(t))
        })
        .collect()
}

/** roomWalls(x, front, back, door): the back wall with a gap for the load-in door, both sides and the front. */
fn room_walls(x: f64, front: f64, back: f64, door_across: f64, door_width: f64) -> Vec<Vec<P>> {
    let lo = -x - WALL_MM;
    let hi = x + WALL_MM;
    let gap_lo = door_across - door_width / 2.0;
    let gap_hi = door_across + door_width / 2.0;
    let mut walls: Vec<Vec<P>> = Vec::new();
    if gap_lo > lo {
        walls.push(rect(lo, js::min(gap_lo, hi), back, back + WALL_MM));
    }
    if gap_hi < hi {
        walls.push(rect(js::max(gap_hi, lo), hi, back, back + WALL_MM));
    }
    walls.push(rect(x, x + WALL_MM, front - WALL_MM, back + WALL_MM));
    walls.push(rect(-x - WALL_MM, -x, front - WALL_MM, back + WALL_MM));
    walls.push(rect(lo, hi, front - WALL_MM, front));
    walls
}

/** dashes(from, to, up): 20 dashes along a line at height up, each half the length of its gap pair. */
fn dashes(from: f64, to: f64, up: f64) -> Vec<Vec<P>> {
    let step = (to - from) / 40.0;
    (0..40)
        .step_by(2)
        .map(|i| {
            let i = i as f64;
            vec![(from + i * step, up), (from + (i + 1.0) * step, up)]
        })
        .collect()
}

/** The number of a text's label in NOTE_LABELS (venueShapes.ts): Iron, Vomitory, STAGE, HOUSE, SL, SR, Load-in door. */
const NOTE_IRON: f64 = 0.0;
const NOTE_VOMITORY: f64 = 1.0;
const NOTE_STAGE: f64 = 2.0;
const NOTE_HOUSE: f64 = 3.0;
const NOTE_SL: f64 = 4.0;
const NOTE_SR: f64 = 5.0;
const NOTE_LOAD_IN: f64 = 6.0;

/** The venue's plan (venueParts) from the input's numbers, as the output described above. */
fn parts(f: &[f64]) -> Result<Value, String> {
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let kind = g(0);
    let w = g(1);
    let d = g(2);
    let pw = g(3);
    let a = g(4);
    let wing = g(5);
    let house = g(6);
    let rows_raw = g(7);
    let seats_raw = g(8);
    let spacing = g(9);
    let door_width = g(10);
    let iron = g(11);
    let label = g(12);
    let nb = g(13) as usize;
    let blocks: Vec<Block> = (0..nb)
        .map(|k| Block {
            across: g(14 + 5 * k),
            down: g(15 + 5 * k),
            rows: g(16 + 5 * k),
            row_spacing: g(17 + 5 * k),
            curve_up: g(18 + 5 * k),
        })
        .collect();
    if count(rows_raw) > MAX_ROWS {
        return Err(format!("a venue has at most {MAX_ROWS} rows"));
    }

    let seats = count(seats_raw);
    let last = js::max(0.0, count(rows_raw) - 1.0) * spacing;
    let cu = js::max(1.0, d / 2.0);
    let door_across = -w / 4.0;
    let wing_x = w / 2.0 + wing;

    // the room's outer walls: the house and stage's ends and sides
    let mut x = w / 2.0 + wing;
    let mut front = -house;
    let mut back = d;
    if kind == 4.0 {
        front = -(2.0 * AISLE_MM + last);
        back = d + 2.0 * AISLE_MM + last;
    } else if kind == 2.0 {
        x = js::max(w, d) / 2.0 + AISLE_MM + last + AISLE_MM;
        front = cu - x;
        back = cu + x;
    }
    let mut walls = room_walls(x, front, back, door_across, door_width);

    let mut stage_outlines: Vec<Vec<P>> = Vec::new();
    let mut stage_lines: Vec<Vec<P>> = Vec::new();
    // the notes: (code, x, y) in the order the TypeScript pushes them
    let mut notes: Vec<(f64, f64, f64)> = Vec::new();

    if kind == 0.0 {
        // the proscenium wall: two thick pieces either side of the opening; the apron's curved lip in the house
        walls.push(rect(pw / 2.0, wing_x, -WALL_MM / 2.0, WALL_MM / 2.0));
        walls.push(rect(-wing_x, -pw / 2.0, -WALL_MM / 2.0, WALL_MM / 2.0));
        stage_outlines.push(apron_lip(pw / 2.0, a));
        stage_lines.extend(dashes(-pw / 2.0, pw / 2.0, iron));
        notes.push((NOTE_IRON, pw / 2.0 + label * 2.0, iron));
    }
    // the stage floor: a thrust's runs out into the house by its apron
    let floor_front = if kind == 1.0 { -a } else { 0.0 };
    stage_outlines.push(rect(-w / 2.0, w / 2.0, floor_front, d));

    // seating: one line per row, and each block's seat count beyond its outermost row
    let mut seat_rows: Vec<Vec<P>> = Vec::new();
    let mut seat_counts: Vec<P> = Vec::new();
    for b in &blocks {
        let mut r = 0.0;
        while r < b.rows {
            seat_rows.push(row_line(b, r, seats));
            r += 1.0;
        }
        if b.rows == 0.0 {
            continue;
        }
        // the seat count sits beyond the block's outermost row, away from the stage
        let mid = row_line(b, outermost_row(b), seats);
        let m = mid[mid.len() / 2];
        let dx = m.0;
        let dy = m.1 - b.curve_up;
        let hyp = js::hypot2(dx, dy);
        let l = if hyp == 0.0 || hyp.is_nan() { 1.0 } else { hyp };
        let at = if b.curve_up == 0.0 {
            let s = if m.1 == 0.0 || m.1.is_nan() { -1.0 } else { m.1 };
            (m.0, m.1 + js::sign(s) * label * 2.0)
        } else {
            (m.0 + (dx / l) * label * 2.0, m.1 + (dy / l) * label * 2.0)
        };
        seat_counts.push(at);
    }

    // the arena's four vomitories: gaps between the blocks, two radial lines and a label each
    if kind == 2.0 {
        let r0 = js::max(w, d) / 2.0 + AISLE_MM;
        let outer = r0 + last + label;
        for deg in [45.0, 135.0, 225.0, 315.0] {
            let phi = rad(deg);
            for side in [-1.0, 1.0] {
                let dd = js::asin(js::min(1.0, (side * 600.0) / r0));
                let along = |rr: f64| (rr * js::sin(phi + dd), cu - rr * js::cos(phi + dd));
                seat_rows.push(vec![along(r0 - 1000.0), along(outer)]);
            }
            notes.push((
                NOTE_VOMITORY,
                (outer + label * 2.0) * js::sin(phi),
                cu - (outer + label * 2.0) * js::cos(phi),
            ));
        }
    }

    // labels
    notes.push((NOTE_STAGE, 0.0, (d + floor_front) / 2.0));
    if kind == 4.0 || kind == 2.0 {
        notes.push((NOTE_HOUSE, 0.0, front - label * 2.0));
    } else {
        notes.push((NOTE_HOUSE, 0.0, -house / 2.0));
    }
    notes.push((NOTE_SL, x + WALL_MM + label * 2.0, d / 2.0));
    notes.push((NOTE_SR, -(x + WALL_MM + label * 2.0), d / 2.0));
    notes.push((NOTE_LOAD_IN, door_across, back + WALL_MM + label * 1.5));

    let mut out: Vec<f64> = Vec::new();
    for list in [&walls, &stage_outlines, &stage_lines, &seat_rows] {
        out.push(list.len() as f64);
        for poly in list.iter() {
            out.push(poly.len() as f64);
            for &(p, q) in poly {
                out.push(p);
                out.push(q);
            }
        }
    }
    for &(p, q) in &seat_counts {
        out.push(p);
        out.push(q);
    }
    out.push(notes.len() as f64);
    for &(code, p, q) in &notes {
        out.push(code);
        out.push(p);
        out.push(q);
    }
    Ok(Value::F64s(out))
}

/** The module's operations of this file: called by lib.rs for the ops 4601 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let f = input
                .at(0)
                .nums()
                .ok_or_else(|| "the venue's numbers are numbers".to_string())?;
            parts(&f)
        }
        _ => Err(format!("no operation {own} in venueShapes")),
    }
}
