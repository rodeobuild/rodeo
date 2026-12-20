//! sitePath.ts's redraw of a path modifier, step for step (site module 4, op 415, `redraw`): the figures it writes back
//! (the start, end and slope of its profile, the chosen profile's index and count), the plan's shapes with their looks
//! (the outline, the centre line and its height labels, the arrows, the transverse lines, names and heights), and the
//! quads of its 3D surface when it is shown in 3D. The text of a label is left for the caller (its formatting needs the
//! drawing's units): each text shape comes back with an empty `text`, and `labels` lists (shape, kind, value) triples:
//! kind 0 an elevation (formatted as a length), 1 a slope (a ratio, formatted as a percentage), 2 the name of transverse
//! profile number `value`. A look comes back as four numbers: 0 pen (colour, mils, line style), 1 text (colour), 2 solid
//! (colour). Input: the sections (seven numbers a section), the profile (at and z pairs), the transverse profiles (each its
//! station, then off and rise pairs), and the options as 14 numbers (text points, layer scale, turn, main and highlight
//! colour, dashed style, the five flags as 1 or 0, the selected index, show in 3D, the layer's elevation). Anything not
//! finite is handed back to the TypeScript, as are the inputs path_shapes.rs hands back.

use crate::path_shapes::{path_grid, path_outline, profile_breaks, profile_height, grid_faces, section_at, sections_length, sections_in, pairs_in, nums_of, hand_off, Cross, Sec};
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use rodeo_geom::geom::P;

const LABEL_ELEVATION: f64 = 0.0;
const LABEL_SLOPE: f64 = 1.0;
const LABEL_NAME: f64 = 2.0;

fn finite_or_hand_off(xs: &[f64]) -> Result<(), String> {
    if xs.iter().all(|x| x.is_finite()) {
        Ok(())
    } else {
        hand_off("a path's numbers are finite")
    }
}

fn pt(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn pts_value(v: &[P]) -> Value {
    Value::Arr(v.iter().map(|p| pt(*p)).collect())
}

/// The redraw's settings, read from the options list.
struct Ctx {
    sections: Vec<Sec>,
    profile: Vec<[f64; 2]>,
    crosses: Vec<Cross>,
    text_height: f64,
    turned: f64,
    main: f64,
    highlight: f64,
    dashed: f64,
    show_line: bool,
    show_elevation: bool,
    show_names: bool,
    show_slopes: bool,
    arrow: bool,
    selected: f64,
}

#[derive(Default)]
struct Out {
    shapes: Vec<Value>,
    looks: Vec<f64>,
    labels: Vec<f64>,
}

impl Ctx {
    /// upright(deg) in sitePath.ts.
    fn upright(&self, deg: f64) -> f64 {
        let world = js::rem(js::rem(deg + self.turned + 180.0, 360.0) + 360.0, 360.0) - 180.0;
        if world > 90.0 || world <= -90.0 {
            deg + 180.0
        } else {
            deg
        }
    }

    /// directionAt in sitePath.ts: the unit direction of the centre line at a station.
    fn direction_at(&self, at: f64) -> Result<(f64, f64), String> {
        let a = section_at(&self.sections, js::max(0.0, at - 1.0))?.c;
        let b = section_at(&self.sections, js::min(sections_length(&self.sections), at + 1.0))?.c;
        let len = or1(js::hypot(&[b.x - a.x, b.y - a.y]));
        Ok(((b.x - a.x) / len, (b.y - a.y) / len))
    }
}

/// `x || 1`: a zero becomes 1.
fn or1(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}

impl Out {
    fn add(&mut self, shape: Value, look: [f64; 4]) {
        self.shapes.push(shape);
        self.looks.extend_from_slice(&look);
    }

    fn pen(&mut self, shape: Value, colour: f64, mils: f64, style: f64) {
        self.add(shape, [0.0, colour, mils, style]);
    }

    fn solid(&mut self, shape: Value, colour: f64) {
        self.add(shape, [2.0, colour, 0.0, 0.0]);
    }

    /// A text shape with its label to fill in (see the module's note).
    fn text(&mut self, ctx: &Ctx, at: P, kind: f64, value: f64, angle: f64, colour: f64) {
        let shape = Obj::new()
            .set("kind", Value::Str("text".into()))
            .set("at", pt(at))
            .set("text", Value::Str(String::new()))
            .set("height", Value::Num(ctx.text_height))
            .set("hAlign", Value::Num(2.0))
            .set("vAlign", Value::Num(3.0))
            .set("angle", Value::Num(ctx.upright(angle)));
        self.labels.extend_from_slice(&[self.shapes.len() as f64, kind, value]);
        self.add(Value::from(shape), [1.0, colour, 0.0, 0.0]);
    }
}

fn polygon(points: Value, closed: bool) -> Value {
    Value::from(Obj::new().set("kind", Value::Str("polygon".into())).set("points", points).set("closed", Value::Bool(closed)))
}

fn line(a: P, b: P) -> Value {
    Value::from(Obj::new().set("kind", Value::Str("line".into())).set("a", pt(a)).set("b", pt(b)))
}

/// plan(s, p) in sitePath.ts: the shapes and looks, in the TypeScript's order.
fn plan(ctx: &Ctx, out: &mut Out) -> Result<(), String> {
    let sections = &ctx.sections;
    let (main, text_height) = (ctx.main, ctx.text_height);
    out.pen(polygon(pts_value(&path_outline(sections)), true), main, 7.0, 2.0);
    if ctx.show_line {
        let centre: Vec<P> = sections.iter().map(|x| x.c).collect();
        out.pen(polygon(pts_value(&centre), false), main, 5.0, ctx.dashed);
        let labelled = profile_breaks(&ctx.profile, text_height * 8.0);
        for i in 0..labelled.len() {
            let point = labelled[i];
            let (at, z) = (point[0], point[1]);
            let here = section_at(sections, at)?;
            let (dx, dy) = ctx.direction_at(at)?;
            let angle = js::atan2(dy, dx) * 180.0 / std::f64::consts::PI;
            let up = text_height * 0.9;
            if ctx.show_elevation {
                out.text(ctx, P { x: here.c.x - dy * up, y: here.c.y + dx * up }, LABEL_ELEVATION, z, angle, main);
            }
            let next = match labelled.get(i + 1) {
                Some(n) if n[0] > at => *n,
                _ => continue,
            };
            let mid_at = (at + next[0]) / 2.0;
            let mid = section_at(sections, mid_at)?;
            let (mx, my) = ctx.direction_at(mid_at)?;
            let mid_angle = js::atan2(my, mx) * 180.0 / std::f64::consts::PI;
            if ctx.show_slopes {
                out.text(ctx, P { x: mid.c.x - my * up, y: mid.c.y + mx * up }, LABEL_SLOPE, (next[1] - z).abs() / (next[0] - at), mid_angle, main);
            }
            if ctx.show_slopes && ctx.arrow && next[1] != z {
                // along the line, its head at the low end
                let way = if next[1] < z { 1.0 } else { -1.0 };
                let half = text_height * 1.5;
                let from = P { x: mid.c.x - mx * way * half + my * up, y: mid.c.y - my * way * half - mx * up };
                let to = P { x: mid.c.x + mx * way * half + my * up, y: mid.c.y + my * way * half - mx * up };
                let head = text_height * 0.6;
                out.pen(line(from, to), main, 5.0, 2.0);
                let barb = polygon(
                    pts_value(&[
                        to,
                        P { x: to.x - mx * way * head - my * head * 0.4, y: to.y - my * way * head + mx * head * 0.4 },
                        P { x: to.x - mx * way * head + my * head * 0.4, y: to.y - my * way * head - mx * head * 0.4 },
                    ]),
                    true,
                );
                out.solid(barb, main);
            }
        }
    }
    let selected = ctx.selected;
    for (n, c) in ctx.crosses.iter().enumerate() {
        let here = section_at(sections, c.at)?;
        let n_f = n as f64;
        let is_selected = n_f == selected;
        let look = if is_selected { ctx.highlight } else { main };
        out.pen(line(here.left, here.right), look, if is_selected { 10.0 } else { 5.0 }, 2.0);
        let (dx, dy) = (here.left.x - here.right.x, here.left.y - here.right.y);
        let len = or1(js::hypot(&[dx, dy]));
        let (ux, uy) = (dx / len, dy / len);
        let angle = js::atan2(uy, ux) * 180.0 / std::f64::consts::PI;
        if ctx.show_names {
            out.text(ctx, P { x: here.left.x + ux * text_height, y: here.left.y + uy * text_height }, LABEL_NAME, n_f, angle, look);
        }
        let mut sorted = c.points.clone();
        js::sort_by(&mut sorted, |a, b| a[0] - b[0]);
        let z = profile_height(&ctx.profile, c.at);
        if ctx.show_elevation {
            for q in &sorted {
                let at = P { x: here.c.x + ux * q[0] - uy * text_height * 0.9, y: here.c.y + uy * q[0] + ux * text_height * 0.9 };
                out.text(ctx, at, LABEL_ELEVATION, z + q[1], angle, look);
            }
        }
        if ctx.show_slopes {
            for k in 0..sorted.len().saturating_sub(1) {
                let (a, b) = (sorted[k], sorted[k + 1]);
                if b[0] <= a[0] {
                    continue;
                }
                let off = (a[0] + b[0]) / 2.0;
                let at = P { x: here.c.x + ux * off + uy * text_height * 0.9, y: here.c.y + uy * off - ux * text_height * 0.9 };
                out.text(ctx, at, LABEL_SLOPE, (b[1] - a[1]).abs() / (b[0] - a[0]), angle, look);
            }
        }
    }
    Ok(())
}

/// The whole redraw (op 415). Input: sections, profile, transverse profiles, options (see the module's note).
pub fn redraw(input: &Value) -> Result<Value, String> {
    let sections = sections_in(input.at(0))?;
    let profile = pairs_in(input.at(1))?;
    let crosses = match input.at(2) {
        Value::Arr(list) => {
            let mut out = Vec::with_capacity(list.len());
            for c in list {
                let n = nums_of(c)?;
                if n.len() % 2 != 1 {
                    return hand_off("a transverse profile is its station and off and rise pairs");
                }
                finite_or_hand_off(&n)?;
                out.push(Cross { at: n[0], points: n[1..].chunks_exact(2).map(|q| [q[0], q[1]]).collect() });
            }
            out
        }
        _ => return hand_off("the transverse profiles are a list"),
    };
    let o = nums_of(input.at(3))?;
    if o.len() != 14 {
        return hand_off("the redraw's options are fourteen numbers");
    }
    finite_or_hand_off(&o)?;
    let flat: Vec<f64> = sections.iter().flat_map(|s| [s.at, s.c.x, s.c.y, s.left.x, s.left.y, s.right.x, s.right.y]).collect();
    finite_or_hand_off(&flat)?;
    finite_or_hand_off(&profile.iter().flatten().copied().collect::<Vec<f64>>())?;
    finite_or_hand_off(&crosses.iter().flat_map(|c| std::iter::once(c.at).chain(c.points.iter().flatten().copied())).collect::<Vec<f64>>())?;

    let length = sections_length(&sections);
    let (start, end, slope, has) = match (profile.first(), profile.last()) {
        (Some(first), Some(last)) => {
            let slope = if length > 0.0 { js::round((last[1] - first[1]) / length * 100000.0) / 1000.0 } else { 0.0 };
            (first[1], last[1], slope, 1.0)
        }
        _ => (0.0, 0.0, 0.0, 0.0),
    };
    let last_cross = crosses.len() as f64 - 1.0;
    let index = js::max(0.0, js::min(last_cross, js::max(0.0, o[11])));
    let fig = Value::F64s(vec![has, start, end, slope, index, crosses.len() as f64]);

    let ctx = Ctx {
        sections,
        profile,
        crosses,
        text_height: o[0] * (25.4 / 72.0) * o[1],
        turned: o[2],
        main: o[3],
        highlight: o[4],
        dashed: o[5],
        show_line: o[6] == 1.0,
        show_elevation: o[7] == 1.0,
        show_names: o[8] == 1.0,
        show_slopes: o[9] == 1.0,
        arrow: o[10] == 1.0,
        selected: index,
    };
    let show3d = o[12] == 1.0;
    let layer_elevation = o[13];

    let mut out = Out::default();
    let mut faces = Value::Null;
    if ctx.sections.len() >= 2 {
        plan(&ctx, &mut out)?;
        if show3d {
            let lift = js::max(length / 500.0, 10.0) - layer_elevation;
            let grid = path_grid(&ctx.sections, &ctx.profile, &ctx.crosses)?;
            faces = Value::F64s(grid_faces(&grid, lift)?);
        }
    }
    Ok(Value::from(
        Obj::new()
            .set("fig", fig)
            .set("shapes", Value::Arr(out.shapes))
            .set("looks", Value::F64s(out.looks))
            .set("labels", Value::F64s(out.labels))
            .set("faces", faces),
    ))
}
