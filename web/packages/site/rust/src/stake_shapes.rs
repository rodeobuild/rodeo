//! stakeShapes.ts's stake, step for step (the same float operations in the same order, the js:: maths, so the same values to
//! the bit): op 2101 is the whole stake in one call (its indicator, its label's bubble, the leader, the text block's place).
//! The label's text stays in TypeScript: the caller passes the longest line's length in characters (CHAR_WIDTH and
//! LINE_PITCH too, the values TypeScript uses), and the module returns where the text block is; the TypeScript places each
//! line. The bubble's rounded corners come from note_shapes.rs's round_corners, called directly here.
//!
//! Input, 20 numbers: style (0 none, 1 triangle, 2 filledTriangle, 3 circle, 4 dot, 5 cross, 6 circleCross, 7 tick),
//! bubble (0 none, 1 box, 2 roundRect, 3 cloud, 4 hexagonal, 5 circle), markSize, markOffset x and y, markRotation,
//! textHeight, margin, cornerRadius, position (0 auto, 1 right, 2 left, 3 center), leader (0 or 1), at x and y, labelAt
//! given (0 or 1), labelAt x and y, the line count, the longest line's length, CHAR_WIDTH, LINE_PITCH.
//! Output: the outlines, the lines, the circles, the filled shapes, the cloud, then the text block (its x, its centre's y,
//! half its height, its justification: 0 left, 1 right, 2 centre; or no text block when there are no lines).
//! A non-finite number is handed back to the TypeScript.

use crate::note_shapes::round_corners;
use crate::polyline::P as QP;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use rodeo_geom::geom::P;

/** ROUND_STEPS in stakeShapes.ts: points round a dot or a Circle bubble. */
const ROUND_STEPS: usize = 32;
/** CIRCLE_CROSS_SHARE in stakeShapes.ts. */
const CIRCLE_CROSS_SHARE: f64 = 0.7;

fn turn(p: P, a: f64) -> P {
    P { x: p.x * js::cos(a) - p.y * js::sin(a), y: p.x * js::sin(a) + p.y * js::cos(a) }
}

/** roundOutline in stakeShapes.ts. */
fn round_outline(c: P, r: f64) -> Vec<P> {
    (0..ROUND_STEPS)
        .map(|k| {
            let t = (2.0 * std::f64::consts::PI * k as f64) / ROUND_STEPS as f64;
            P { x: c.x + r * js::cos(t), y: c.y + r * js::sin(t) }
        })
        .collect()
}

#[derive(Default)]
pub struct Drawing {
    pub outlines: Vec<Vec<P>>,
    pub lines: Vec<Vec<P>>,
    pub circles: Vec<(P, f64)>,
    pub filled: Vec<Vec<P>>,
    pub cloud: Option<Vec<P>>,
    /** tx, the centre's y, half the height, the justification */
    pub text: Option<(f64, f64, f64, f64)>,
}

fn hand_off<T>(what: &str) -> Result<T, String> {
    Err(to_typescript(what))
}

/** stake in stakeShapes.ts, from its twenty input numbers. */
pub fn stake(v: &[f64]) -> Result<Drawing, String> {
    if v.len() != 20 {
        return hand_off("a stake is twenty numbers");
    }
    if !v.iter().all(|x| x.is_finite()) {
        return hand_off("a stake number is not finite");
    }
    let (style, bubble, mark_size) = (v[0] as u8, v[1] as u8, v[2]);
    let (mark_off, mark_rotation) = (P { x: v[3], y: v[4] }, v[5]);
    let (text_height, margin, corner_radius) = (v[6], v[7], v[8]);
    let (position, leader) = (v[9] as u8, v[10] != 0.0);
    let at = P { x: v[11], y: v[12] };
    let label_at = if v[13] != 0.0 { Some(P { x: v[14], y: v[15] }) } else { None };
    let (line_count, max_chars, char_width, line_pitch) = (v[16], v[17], v[18], v[19]);

    let mut d = Drawing::default();
    let mark = P { x: at.x + mark_off.x, y: at.y + mark_off.y };
    let r = mark_size / 2.0;
    let placed = |pts: &[P]| -> Vec<P> { pts.iter().map(|p| turn(*p, mark_rotation)).map(|q| P { x: q.x + mark.x, y: q.y + mark.y }).collect() };
    let cross = |d: &mut Drawing, reach: f64| {
        d.lines.push(placed(&[P { x: -reach, y: 0.0 }, P { x: reach, y: 0.0 }]));
        d.lines.push(placed(&[P { x: 0.0, y: -reach }, P { x: 0.0, y: reach }]));
    };
    match style {
        1 | 2 => {
            let tri = placed(
                &[90.0, 210.0, 330.0]
                    .map(|deg: f64| P { x: r * js::cos((deg * std::f64::consts::PI) / 180.0), y: r * js::sin((deg * std::f64::consts::PI) / 180.0) }),
            );
            if style == 1 {
                d.outlines.push(tri);
            } else {
                d.filled.push(tri);
            }
        }
        3 => d.circles.push((mark, r)),
        4 => d.filled.push(round_outline(mark, r)),
        5 => cross(&mut d, r),
        6 => {
            d.circles.push((mark, r * CIRCLE_CROSS_SHARE));
            cross(&mut d, r);
        }
        7 => d.lines.push(placed(&[P { x: -r, y: 0.0 }, P { x: r, y: 0.0 }])),
        _ => {}
    }

    if line_count == 0.0 {
        return Ok(d);
    }
    // the text block and its bubble, centred on the origin first
    let h = text_height;
    let pitch = h * line_pitch;
    let hw = (max_chars * char_width * h) / 2.0;
    let hh = (h + (line_count - 1.0) * pitch) / 2.0;
    let m = if bubble == 0 { 0.0 } else { margin };
    let bx = hw + m;
    let by = hh + m;
    let boxed = [P { x: -bx, y: -by }, P { x: bx, y: -by }, P { x: bx, y: by }, P { x: -bx, y: by }];
    let mut outline: Option<Vec<P>> = None;
    let mut reach = bx;
    if bubble == 1 || bubble == 3 {
        outline = Some(boxed.to_vec());
    } else if bubble == 2 {
        // note_shapes works in polyline's point type: the same two numbers, converted in and out
        let corners: Vec<QP> = boxed.iter().map(|p| QP { x: p.x, y: p.y }).collect();
        outline = Some(round_corners(&corners, js::min_of(&[corner_radius, bx, by])).into_iter().map(|p| P { x: p.x, y: p.y }).collect());
    } else if bubble == 4 {
        reach = bx + by;
        outline = Some(vec![
            P { x: -reach, y: 0.0 },
            P { x: -bx, y: by },
            P { x: bx, y: by },
            P { x: reach, y: 0.0 },
            P { x: bx, y: -by },
            P { x: -bx, y: -by },
        ]);
    } else if bubble == 5 {
        reach = js::hypot(&[hw, hh]) + margin;
        outline = Some(round_outline(P { x: 0.0, y: 0.0 }, reach));
    }

    let point = label_at.unwrap_or(P { x: mark.x + mark_size, y: mark.y });
    // side: 1 right, 2 left, 3 centre
    let side: u8 = match position {
        1 => 1,
        2 => 2,
        3 => 3,
        _ => {
            if point.x >= mark.x {
                1
            } else {
                2
            }
        }
    };
    let centre = P {
        x: if side == 1 {
            point.x + reach
        } else if side == 2 {
            point.x - reach
        } else {
            point.x
        },
        y: point.y,
    };
    let bubble_shape = outline.map(|o| o.iter().map(|p| P { x: p.x + centre.x, y: p.y + centre.y }).collect::<Vec<P>>());
    if let Some(b) = &bubble_shape {
        if bubble != 3 {
            d.outlines.push(b.clone());
        }
    }
    let justify = match side {
        1 => 0.0,
        2 => 1.0,
        _ => 2.0,
    };
    let tx = if side == 1 {
        centre.x - hw
    } else if side == 2 {
        centre.x + hw
    } else {
        centre.x
    };
    d.text = Some((tx, centre.y, hh, justify));

    // a leader once the label lies off the indicator, from the control point (a centred label's bubble edge) to the
    // indicator's edge
    let off = js::hypot(&[point.x - mark.x, point.y - mark.y]);
    if leader && label_at.is_some() && off > 1.5 * mark_size {
        let u = P { x: (mark.x - point.x) / off, y: (mark.y - point.y) / off };
        let edge = if side != 3 {
            0.0
        } else if bubble == 5 {
            reach
        } else {
            js::min(
                if u.x.abs() > 1e-9 { bx / u.x.abs() } else { f64::INFINITY },
                if u.y.abs() > 1e-9 { by / u.y.abs() } else { f64::INFINITY },
            )
        };
        if off - r > edge {
            d.lines.push(vec![P { x: point.x + u.x * edge, y: point.y + u.y * edge }, P { x: mark.x - u.x * r, y: mark.y - u.y * r }]);
        }
    }
    if bubble == 3 {
        d.cloud = bubble_shape;
    }
    Ok(d)
}

fn pts_flat(p: &[P]) -> impl Iterator<Item = f64> + '_ {
    p.iter().flat_map(|q| [q.x, q.y])
}

/** The drawing as the TypeScript reads it: each list as a count then its items. */
pub fn drawing_value(d: &Drawing) -> Value {
    let mut f: Vec<f64> = Vec::new();
    f.push(d.outlines.len() as f64);
    for p in &d.outlines {
        f.push(p.len() as f64);
        f.extend(pts_flat(p));
    }
    f.push(d.lines.len() as f64);
    for p in &d.lines {
        f.push(p.len() as f64);
        f.extend(pts_flat(p));
    }
    f.push(d.circles.len() as f64);
    for (c, r) in &d.circles {
        f.extend_from_slice(&[c.x, c.y, *r]);
    }
    f.push(d.filled.len() as f64);
    for p in &d.filled {
        f.push(p.len() as f64);
        f.extend(pts_flat(p));
    }
    match &d.cloud {
        Some(p) => {
            f.push(1.0);
            f.push(p.len() as f64);
            f.extend(pts_flat(p));
        }
        None => f.push(0.0),
    }
    match d.text {
        Some((tx, cy, hh, justify)) => f.extend_from_slice(&[1.0, tx, cy, hh, justify]),
        None => f.push(0.0),
    }
    Value::F64s(f)
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let v = input.at(0).nums().ok_or_else(|| to_typescript("the stake is a list of numbers"))?;
            Ok(drawing_value(&stake(&v)?))
        }
        _ => Err(format!("no stake operation {own}")),
    }
}
