//! mepShapes.ts's indicators, step for step (the same float operations in the same order as the TypeScript), module 13:
//! op 1301 receptacle(o, k), op 1302 wallSwitch(o, k), op 1303 commDevice(o, k), op 1304 fixture(o, k). Each is one call
//! returning the whole indicator, scaled by k as the TypeScript's scaled() does: the rings and filled and shaded shapes as
//! counts with one flat list of (x, y) pairs each, the circles as flat (x, y, radius) triples, the texts as objects, and the
//! label (when there is one) as an object. The TypeScript rebuilds the arrays of points. A label that is not a string (the
//! TypeScript's trim throws), a scale that is not a number, and a flag that is not a boolean are handed to the TypeScript.
//! An unknown type, configuration or location matches no branch, as the TypeScript's comparisons do: it reads as "".

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

/** an indicator's circle radius, its stem from the wall, and its label's height, paper mm */
const R: f64 = 2.0;
const STEM: f64 = 4.0;
const LABEL: f64 = 2.0;
/** a label's gap from the symbol, paper mm */
const LABEL_GAP: f64 = 1.0;
/** points round a full circle, for filled discs and halves */
pub(crate) const DISC_STEPS: f64 = 32.0;
const LETTER_BOX: f64 = 5.4;
const SMALL_BOX: f64 = 3.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct P {
    pub(crate) x: f64,
    pub(crate) y: f64,
}

pub(crate) fn at(x: f64, y: f64) -> P {
    P { x, y }
}

#[derive(Clone)]
pub(crate) struct Text {
    pub(crate) at: P,
    pub(crate) text: String,
    pub(crate) height: f64,
    pub(crate) justify: &'static str,
}

#[derive(Default)]
struct Draft {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    /** centre and radius */
    circles: Vec<(P, f64)>,
    filled: Vec<Vec<P>>,
    shaded: Vec<Vec<P>>,
    texts: Vec<Text>,
    label: Option<Text>,
}

/** arc(c, r, from, to): the points round a circle's arc from `from` to `to` degrees, anticlockwise */
pub(crate) fn arc(c: P, r: f64, from: f64, to: f64) -> Vec<P> {
    let steps = js::max(2.0, ((to - from).abs() / 360.0 * DISC_STEPS).ceil());
    let n = steps as usize;
    (0..=n)
        .map(|i| {
            let a = ((from + ((to - from) * (i as f64)) / steps) * PI) / 180.0;
            at(c.x + r * js::cos(a), c.y + r * js::sin(a))
        })
        .collect()
}

/** square(c, h): a square of half-side h round c */
fn square(c: P, h: f64) -> Vec<P> {
    vec![at(c.x - h, c.y - h), at(c.x + h, c.y - h), at(c.x + h, c.y + h), at(c.x - h, c.y + h)]
}

/** label(d, text, right, y): left-justified LABEL_GAP right of `right`, level with y; none when the text is blank */
fn label(d: &mut Draft, text: &str, right: f64, y: f64) {
    let t = js::trim(text);
    if !t.is_empty() {
        d.label = Some(Text { at: at(right + LABEL_GAP, y), text: t.to_string(), height: LABEL, justify: "left" });
    }
}

// ---- receptacle

/** receptacle(o, k)'s drawing, before the scale */
fn receptacle(ty: &str, cfg: &str, loc: &str, label_text: &str) -> Draft {
    let mut d = Draft::default();
    let wall = loc == "wall";
    let r = if ty == "junction" { 1.5 * R } else { R };
    let c = at(0.0, if wall { STEM + r } else { 0.0 });
    d.circles.push((c, r));
    if ty == "junction" {
        d.texts.push(Text { at: c, text: "J".into(), height: 1.1 * r, justify: "centre" });
        if wall {
            d.lines.push(vec![at(0.0, 0.0), at(0.0, c.y - r)]);
        }
    } else if ty == "special" {
        d.outlines.push(vec![at(c.x - 0.45 * r, c.y + 0.6 * r), at(c.x - 0.45 * r, c.y - 0.6 * r), at(c.x + 0.75 * r, c.y)]);
        if wall {
            d.lines.push(vec![at(0.0, 0.0), at(0.0, c.y - r)]);
        }
    } else {
        let xs: Vec<f64> = if ty == "range" {
            vec![-0.35 * r, 0.0, 0.35 * r]
        } else if cfg == "simplex" {
            vec![0.0]
        } else {
            vec![-0.25 * r, 0.25 * r]
        };
        for x in xs {
            d.lines.push(vec![at(x, c.y + r), at(x, if wall { 0.0 } else { c.y - r })]);
        }
        if ty != "range" {
            let across: Vec<f64> = if cfg == "triplex" {
                vec![0.0]
            } else if cfg == "quad" {
                vec![0.35 * r, -0.35 * r]
            } else {
                vec![]
            };
            for dy in across {
                let half = (r * r - dy * dy).sqrt();
                d.lines.push(vec![at(c.x - half, c.y + dy), at(c.x + half, c.y + dy)]);
            }
        }
        if ty == "split" {
            d.filled.push(arc(c, r, 90.0, 270.0));
        }
    }
    if loc == "floor" {
        d.outlines.push(square(c, 1.6 * r));
    }
    label(&mut d, label_text, if loc == "floor" { 1.6 * r } else { r }, c.y);
    d
}

// ---- wall switch

fn wall_switch(cfg: &str, label_text: &str) -> Draft {
    let mut d = Draft::default();
    if cfg == "regular" {
        let h = 2.0 * R;
        d.texts.push(Text { at: at(0.0, STEM - 0.5), text: "$".into(), height: h, justify: "centre" });
        label(&mut d, label_text, 0.35 * h, STEM - 0.5 - 0.35 * h);
    } else if cfg == "ceilingPull" {
        d.circles.push((at(0.0, 0.0), R));
        label(&mut d, label_text, R, 0.0);
    } else {
        let c = at(0.0, STEM + R);
        d.circles.push((c, R));
        let xs: Vec<f64> = if cfg == "singleRecep" { vec![0.0] } else { vec![-0.25 * R, 0.25 * R] };
        for x in xs {
            d.lines.push(vec![at(x, c.y + R), at(x, 0.0)]);
        }
        label(&mut d, label_text, R, c.y);
    }
    d
}

// ---- comm device

fn comm_device(cfg: &str, label_text: &str) -> Draft {
    let mut d = Draft::default();
    let letters = match cfg {
        "tv" => Some("TV"),
        "bellTransformer" => Some("BT"),
        "chime" => Some("CH"),
        "doorOpener" => Some("D"),
        _ => None,
    };
    // the shape's right edge and its middle's height, for the label
    let mut right = R;
    let mut mid = STEM + R;
    if let Some(letters) = letters {
        let h = LETTER_BOX / 2.0;
        mid = STEM + h;
        right = h;
        d.outlines.push(square(at(0.0, mid), h));
        let height = if letters.len() > 1 { 0.48 * LETTER_BOX } else { 0.6 * LETTER_BOX };
        d.texts.push(Text { at: at(0.0, mid), text: letters.to_string(), height, justify: "centre" });
    } else {
        match cfg {
            "telephone" | "data" | "dataVoice" => {
                let top = STEM + 1.7 * R;
                let tri = vec![at(-R, top), at(R, top), at(0.0, STEM)];
                mid = STEM + 0.85 * R;
                d.outlines.push(tri.clone());
                if cfg == "data" {
                    d.filled.push(tri);
                }
                if cfg == "dataVoice" {
                    d.filled.push(vec![at(0.0, top), at(R, top), at(0.0, STEM)]);
                }
            }
            "watchman" => {
                let h = 1.2;
                mid = STEM + h;
                d.outlines.push(vec![at(-R, STEM), at(0.4 * R, STEM), at(R, mid), at(0.4 * R, STEM + 2.0 * h), at(-R, STEM + 2.0 * h)]);
            }
            "sound" => {
                mid = STEM + 1.2;
                d.outlines.push(vec![at(-0.6 * R, STEM), at(0.6 * R, STEM), at(1.1 * R, STEM + 2.4), at(-1.1 * R, STEM + 2.4)]);
                right = 1.1 * R;
            }
            "staff" | "paging" => {
                let h = 1.1 * R;
                mid = STEM + h;
                d.outlines.push(vec![at(0.0, STEM), at(h, mid), at(0.0, mid + h), at(-h, mid)]);
                if cfg == "staff" {
                    d.circles.push((at(0.0, mid), 0.8 * R));
                }
                right = h;
            }
            "fireAlarm" => {
                mid = STEM + SMALL_BOX / 2.0;
                right = SMALL_BOX / 2.0;
                d.outlines.push(square(at(0.0, mid), SMALL_BOX / 2.0));
            }
            "clock" => {
                mid = STEM + R;
                let hex: Vec<P> = (0..6)
                    .map(|i| {
                        let a = ((-90.0 + 60.0 * (i as f64)) * PI) / 180.0;
                        at(R * js::cos(a), mid + R * js::sin(a))
                    })
                    .collect();
                d.outlines.push(hex);
                right = R * js::cos(PI / 6.0);
            }
            "nurseCall" => {
                d.circles.push((at(0.0, mid), R));
            }
            "pushbutton" => {
                d.outlines.push(square(at(0.0, mid), R));
                d.circles.push((at(0.0, mid), 0.3 * R));
            }
            "bell" => {
                let h = 0.7 * R;
                mid = STEM + h;
                d.outlines.push(square(at(0.0, mid), h));
                d.lines.push(arc(at(-h, mid), h, 90.0, 270.0));
                d.lines.push(vec![at(h, STEM), at(h + 0.6 * R, STEM + 2.0 * h)]);
                right = h + 0.6 * R;
            }
            _ => {}
        }
    }
    d.lines.push(vec![at(0.0, 0.0), at(0.0, STEM)]);
    label(&mut d, label_text, right, mid);
    d
}

// ---- fixture

fn fixture(mounting: &str, loc: &str, ty: &str, emergency: bool, label_text: &str) -> Draft {
    let mut d = Draft::default();
    let wall = loc == "wall";
    let c = at(0.0, if wall { STEM + R } else { 0.0 });
    d.circles.push((c, R));
    if wall {
        d.lines.push(vec![at(0.0, 0.0), at(0.0, STEM)]);
    }
    if mounting == "recessed" {
        d.texts.push(Text { at: c, text: "R".into(), height: 1.1 * R, justify: "centre" });
    }
    if mounting == "pendant" {
        let mut ring = arc(c, 0.3 * R, 0.0, 360.0);
        ring.pop();
        d.filled.push(ring);
    }
    if ty == "downLight" {
        d.lines.push(vec![arc(c, R, 135.0, 135.0)[0], arc(c, R, -45.0, -45.0)[0]]);
    }
    if ty == "wallWash" {
        d.shaded.push(arc(c, R, -90.0, 90.0));
    }
    if emergency {
        d.shaded.push(arc(c, R, -150.0, 30.0));
    }
    label(&mut d, label_text, R, c.y);
    d
}

// ---- the wire

/** The scale k: a number, or handed to the TypeScript. */
fn scale_of(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("an indicator's scale is not a number")),
    }
}

/** The label: a string (trimmed in the TypeScript), or handed over where the TypeScript's trim would throw. */
fn label_of(v: &Value) -> Result<&str, String> {
    v.as_str().ok_or_else(|| to_typescript("an indicator's label is not a string"))
}

fn flag(v: &Value) -> Result<bool, String> {
    v.as_bool().ok_or_else(|| to_typescript("an indicator's flag is not a boolean"))
}

/** A string field as the TypeScript compares it: a value that is not a string matches none of the branches. */
fn name(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}

/** The drawing scaled by k (the TypeScript's scaled()) as the flat lists the TypeScript rebuilds. */
fn encode(d: &Draft, k: f64) -> Value {
    let scale = |pts: &[P]| -> Vec<P> { pts.iter().map(|p| at(p.x * k, p.y * k)).collect() };
    let rings = |rs: &[Vec<P>]| -> (Vec<f64>, Vec<f64>) {
        let mut counts: Vec<f64> = Vec::with_capacity(rs.len());
        let mut flat: Vec<f64> = Vec::new();
        for r in rs {
            let s = scale(r);
            counts.push(s.len() as f64);
            for q in &s {
                flat.push(q.x);
                flat.push(q.y);
            }
        }
        (counts, flat)
    };
    let (oc, op) = rings(&d.outlines);
    let (lc, lp) = rings(&d.lines);
    let (fc, fp) = rings(&d.filled);
    let (sc, sp) = rings(&d.shaded);
    let mut circles: Vec<f64> = Vec::with_capacity(3 * d.circles.len());
    for (c, r) in &d.circles {
        circles.push(c.x * k);
        circles.push(c.y * k);
        circles.push(r * k);
    }
    let text_value = |t: &Text| -> Value {
        Value::from(
            Obj::new()
                .set("at", Value::from(Obj::new().set("x", t.at.x * k).set("y", t.at.y * k)))
                .set("text", t.text.as_str())
                .set("height", t.height * k)
                .set("justify", t.justify),
        )
    };
    let texts: Vec<Value> = d.texts.iter().map(text_value).collect();
    let mut obj = Obj::new()
        .set("outlines", Value::Nums(oc))
        .set("outlinePts", Value::Nums(op))
        .set("lines", Value::Nums(lc))
        .set("linePts", Value::Nums(lp))
        .set("filled", Value::Nums(fc))
        .set("filledPts", Value::Nums(fp))
        .set("shaded", Value::Nums(sc))
        .set("shadedPts", Value::Nums(sp))
        .set("circles", Value::Nums(circles))
        .set("texts", Value::Arr(texts));
    if let Some(l) = &d.label {
        obj = obj.set("label", text_value(l));
    }
    Value::from(obj)
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // receptacle(o, k)
        1 => {
            let o = input.at(0);
            let k = scale_of(input.at(1))?;
            let text = label_of(o.get("label"))?;
            let d = receptacle(name(o.get("type")), name(o.get("config")), name(o.get("location")), text);
            Ok(encode(&d, k))
        }
        // wallSwitch(o, k)
        2 => {
            let o = input.at(0);
            let k = scale_of(input.at(1))?;
            let text = label_of(o.get("label"))?;
            Ok(encode(&wall_switch(name(o.get("config")), text), k))
        }
        // commDevice(o, k)
        3 => {
            let o = input.at(0);
            let k = scale_of(input.at(1))?;
            let text = label_of(o.get("label"))?;
            Ok(encode(&comm_device(name(o.get("config")), text), k))
        }
        // fixture(o, k)
        4 => {
            let o = input.at(0);
            let k = scale_of(input.at(1))?;
            let emergency = flag(o.get("emergency"))?;
            let text = label_of(o.get("label"))?;
            let d = fixture(name(o.get("mounting")), name(o.get("location")), name(o.get("type")), emergency, text);
            Ok(encode(&d, k))
        }
        // speaker(s) and speakerArray(a): the problem as a string, or the plan (speaker.rs)
        5 => crate::speaker::speaker(input.at(0)),
        6 => crate::speaker::speaker_array(input.at(0)),
        _ => Err(format!("no operation {own}")),
    }
}
