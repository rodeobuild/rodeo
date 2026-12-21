//! alignLeaders (leaderAlign.ts, geom module 33 op 3304): where each leader's shoulder point and label point go.
//! Input: [leaders, options, reference]. leaders: six numbers a leader (target x, y; shoulder x, y; label x, y).
//! options: shoulders, labels, moveShoulders (0 or 1) and spacing (0 none, 1 parallel, 2 equal). reference: four numbers
//! (the reference line's two ends, x y x y) or null. Answers the message the TypeScript returns, or four numbers a leader
//! (shoulder x, y then label x, y), in order.

use rodeo_format::js;
use rodeo_format::Value;

const EPS: f64 = 1e-9;

#[derive(Clone, Copy)]
struct Pt {
    x: f64,
    y: f64,
}

#[derive(Clone, Copy)]
struct Leader {
    target: Pt,
    shoulder: Pt,
    label: Pt,
}

#[derive(Clone, Copy)]
struct Opts {
    shoulders: bool,
    labels: bool,
    move_shoulders: bool,
    spacing: u8,
}

/// The reference line's ends, when there is one.
type Ref = Option<(Pt, Pt)>;

fn refx(rf: Ref, y: f64) -> f64 {
    match rf {
        Some((a, b)) => a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y),
        None => 0.0,
    }
}

/// One leader's new shoulder and label points: `y` is the shoulder's height, `dir` the target line's direction
/// (parallel spacing) when there is one.
fn place(l: &Leader, y: f64, dir: Option<Pt>, o: Opts, rf: Ref) -> (Pt, Pt) {
    let rise = l.label.y - l.shoulder.y;
    let length = l.label.x - l.shoulder.x;
    let mut s = Pt { x: l.shoulder.x, y };
    let on_target = |x: f64| -> f64 {
        match dir {
            Some(d) => l.target.y + ((x - l.target.x) * d.y) / d.x,
            None => y,
        }
    };
    // where that target line meets the reference line, a shoulder line's `length` and `rise` short of it
    let meet = |s_x: f64, length: f64, rise: f64| -> f64 {
        // only called where the reference line is there (the options that need one were checked)
        let (a, b) = rf.expect("the reference line");
        let d = dir.expect("the target direction");
        let dxdy = (b.x - a.x) / (b.y - a.y);
        let slope = d.y / d.x;
        let den = 1.0 - dxdy * slope;
        if den.abs() > EPS {
            (a.x + dxdy * (l.target.y - slope * l.target.x + rise - a.y) - length) / den
        } else {
            s_x
        }
    };
    if o.shoulders {
        let x = if dir.is_some() { meet(s.x, 0.0, 0.0) } else { refx(rf, s.y) };
        s = Pt { x, y: on_target(x) };
    } else if o.labels && o.move_shoulders {
        let x = if dir.is_some() { meet(s.x, length, rise) } else { refx(rf, s.y + rise) - length };
        s = Pt { x, y: on_target(x) };
    } else if dir.is_some() {
        s = Pt { x: s.x, y: on_target(s.x) };
    }
    let label = if o.labels && !o.shoulders && !o.move_shoulders {
        Pt { x: refx(rf, s.y + rise), y: s.y + rise }
    } else {
        Pt { x: s.x + length, y: s.y + rise }
    };
    (s, label)
}

pub fn call(input: &Value) -> Result<Value, String> {
    let flat = input.at(0).nums().unwrap_or_default();
    let flags = input.at(1).nums().unwrap_or_default();
    let rf: Ref = match input.at(2).nums() {
        Some(v) if v.len() == 4 => Some((Pt { x: v[0], y: v[1] }, Pt { x: v[2], y: v[3] })),
        _ => None,
    };
    let n = flat.len() / 6;
    if n == 0 {
        return Ok(Value::Str("Select callouts or leader lines with a shoulder.".into()));
    }
    let o = Opts {
        shoulders: flags.first().is_some_and(|&f| f != 0.0),
        labels: flags.get(1).is_some_and(|&f| f != 0.0),
        move_shoulders: flags.get(2).is_some_and(|&f| f != 0.0),
        spacing: flags.get(3).map_or(0, |&f| f as u8),
    };
    if o.shoulders || o.labels {
        match rf {
            None => return Ok(Value::Str("Draw the reference line the points go onto.".into())),
            Some((a, b)) => {
                if (b.y - a.y).abs() <= EPS * js::max(1.0, (b.x - a.x).abs()) {
                    return Ok(Value::Str("The reference line must not be horizontal.".into()));
                }
            }
        }
    }
    let leaders: Vec<Leader> = (0..n)
        .map(|i| {
            let k = 6 * i;
            Leader {
                target: Pt { x: flat[k], y: flat[k + 1] },
                shoulder: Pt { x: flat[k + 2], y: flat[k + 3] },
                label: Pt { x: flat[k + 4], y: flat[k + 5] },
            }
        })
        .collect();
    // the topmost (highest shoulder point) first, then the rest, the sort the TypeScript makes
    let mut ys: Vec<f64> = leaders.iter().map(|l| l.shoulder.y).collect();
    let mut order: Vec<usize> = (0..n).collect();
    js::sort_by(&mut order, |a, b| leaders[*b].shoulder.y - leaders[*a].shoulder.y);
    let top = leaders[order[0]];
    // equal spacing: the shoulder points as far apart as the top two, down from the top
    if o.spacing == 2 && n > 1 {
        let gap = top.shoulder.y - leaders[order[1]].shoulder.y;
        for (i, &k) in order.iter().enumerate() {
            ys[k] = top.shoulder.y - (i as f64) * gap;
        }
    }
    let first = place(&top, ys[order[0]], None, o, rf);
    // the topmost's target line as it now runs, which parallel spacing turns the others' to
    let d = Pt { x: first.0.x - top.target.x, y: first.0.y - top.target.y };
    let dir = if o.spacing == 1 && d.x.abs() > EPS { Some(d) } else { None };
    let mut out: Vec<(Pt, Pt)> = Vec::with_capacity(n);
    for (k, l) in leaders.iter().enumerate() {
        out.push(if k == order[0] { first } else { place(l, ys[k], dir, o, rf) });
    }
    // with both, every label point lines up under the topmost's
    if o.shoulders && o.labels {
        let x = out[order[0]].1.x;
        for p in out.iter_mut() {
            p.1 = Pt { x, y: p.1.y };
        }
    }
    let mut res: Vec<f64> = Vec::with_capacity(n * 4);
    for (s, l) in out {
        res.extend([s.x, s.y, l.x, l.y]);
    }
    Ok(Value::F64s(res))
}
