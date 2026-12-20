//! ConnectCAD's circuit text (../../src/circuitText.ts), step for step: module 15, ops 1509 to 1513 (dispatched from
//! ccad_shapes.rs). It writes a circuit's Path text (pointsText) and Corners text (cornersText), reads them back
//! (pointsOf, and cornersOf for the corners, nodes and hops at once), and works out automatic hopover for the circuit at
//! an index in a layer's list (autoHopChanges, which uses ccad_shapes.rs's crossings). The text is JSON as JavaScript
//! writes it (json.rs), numbers rounded to a ten-thousandth as Math.round(x * 1e4) / 1e4.
//! Anything the TypeScript would read differently is handed to it: a non-number where a number is read, a hop whose
//! radius is an array or an object, a non-finite radius or index, a run with a non-finite point.
//!
//! Inputs (Obj): pointsText {pts: flat numbers}; cornersText {corners, nodes: flat numbers, hops: [id, radius, down 1/0]};
//! pointsOf and cornersOf {text}; autoHopChanges {radius, index, circuits: [{id, corners, run: flat numbers}]}.
//! Outputs: a string (the two texts); flat numbers (pointsOf); {corners, nodes: flat numbers, hops: [[id, radius, down]]};
//! and [{id, corners}] in the order the changes are made.

use crate::ccad_shapes::crossings_pts;
use rodeo_format::js;
use rodeo_format::json::{self, J};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Key, Value};

type P = (f64, f64);

fn hand(why: &str) -> String {
    to_typescript(why)
}

/// Math.round(x * 1e4) / 1e4
fn round4(x: f64) -> f64 {
    js::round(x * 1e4) / 1e4
}

fn units(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// A text value as its UTF-16 units (a string with an unpaired surrogate comes as Str16).
fn text_units(v: &Value, why: &str) -> Result<Vec<u16>, String> {
    match v {
        Value::Str(s) => Ok(units(s)),
        Value::Str16(u) => Ok(u.clone()),
        _ => Err(hand(why)),
    }
}

/// flat numbers, an even count, as points
fn flat(v: &Value, why: &str) -> Result<Vec<P>, String> {
    let n = v.nums().ok_or_else(|| hand(why))?;
    if n.len() % 2 != 0 {
        return Err(hand(why));
    }
    Ok(n.chunks_exact(2).map(|c| (c[0], c[1])).collect())
}

fn flat_out(ps: &[P]) -> Value {
    Value::Nums(ps.iter().flat_map(|p| [p.0, p.1]).collect())
}

fn eq_str(k: &[u16], s: &str) -> bool {
    k.iter().copied().eq(s.encode_utf16())
}

fn pt_json(p: P) -> J {
    J::Arr(vec![J::Num(round4(p.0)), J::Num(round4(p.1))])
}

/// JSON.stringify of a value, as a string value (a lone surrogate keeps its units).
fn json_value(j: &J) -> Value {
    let mut out: Vec<u16> = Vec::new();
    json::stringify(j, &mut out);
    js::string_from_utf16(&out)
}

/// A circuit it hops, as the TypeScript reads it: the id's units, the radius (a number, as Number() gives it), down.
#[derive(Clone)]
struct Hop {
    id: Vec<u16>,
    radius: f64,
    down: bool,
}

/// The Corners text as JavaScript's cornersText writes it from its corners, nodes and hops.
fn corners_json(corners: &[P], nodes: &[P], hops: &[Hop]) -> Vec<u16> {
    let mut list: Vec<J> = corners.iter().map(|&p| pt_json(p)).collect();
    for &p in nodes {
        list.push(J::Arr(vec![J::Str(units("node")), J::Num(round4(p.0)), J::Num(round4(p.1))]));
    }
    for h in hops {
        list.push(J::Arr(vec![J::Str(units("hop")), J::Str(h.id.clone()), J::Num(round4(h.radius)), J::Num(if h.down { 1.0 } else { 0.0 })]));
    }
    let mut out: Vec<u16> = Vec::new();
    json::stringify(&J::Arr(list), &mut out);
    out
}

/// pointsOf's reading: the finite [x, y] entries of a parsed text (a text that isn't a JSON array reads as none).
fn top_items(text: &[u16]) -> Vec<J> {
    match json::parse(text) {
        Some(J::Arr(items)) => items,
        _ => Vec::new(),
    }
}

fn points_of_items(items: &[J]) -> Vec<P> {
    items
        .iter()
        .filter_map(|p| match p {
            J::Arr(v) => match (v.first(), v.get(1)) {
                (Some(J::Num(x)), Some(J::Num(y))) if x.is_finite() && y.is_finite() => Some((*x, *y)),
                _ => None,
            },
            _ => None,
        })
        .collect()
}

fn nodes_of_items(items: &[J]) -> Vec<P> {
    items
        .iter()
        .filter_map(|p| match p {
            J::Arr(v) => match (v.first(), v.get(1), v.get(2)) {
                (Some(J::Str(k)), Some(J::Num(x)), Some(J::Num(y))) if eq_str(k, "node") && x.is_finite() && y.is_finite() => Some((*x, *y)),
                _ => None,
            },
            _ => None,
        })
        .collect()
}

/// hopsOf's reading. `Number(p[2]) > 0` as JavaScript gives it: a number, null (0), a boolean, or a string (as Number reads
/// it); an array or an object is handed to the TypeScript.
fn hops_of_items(items: &[J]) -> Result<Vec<Hop>, String> {
    let mut out = Vec::new();
    for p in items {
        let J::Arr(v) = p else { continue };
        let (Some(J::Str(k)), Some(J::Str(id))) = (v.first(), v.get(1)) else { continue };
        if !eq_str(k, "hop") {
            continue;
        }
        let radius = match v.get(2) {
            None => continue,
            Some(J::Num(x)) => *x,
            Some(J::Null) => 0.0,
            Some(J::Bool(b)) => {
                if *b {
                    1.0
                } else {
                    0.0
                }
            }
            Some(J::Str(s)) => js::to_number(&String::from_utf16_lossy(s)),
            Some(_) => return Err(hand("a hop's radius is a number, null, a boolean or text")),
        };
        if !(radius > 0.0) {
            continue;
        }
        let down = matches!(v.get(3), Some(J::Num(x)) if *x == 1.0);
        out.push(Hop { id: id.clone(), radius, down });
    }
    Ok(out)
}

fn hops_of_text(text: &[u16]) -> Result<Vec<Hop>, String> {
    hops_of_items(&top_items(text))
}

fn points_text_op(input: &Value) -> Result<Value, String> {
    let ps = flat(input.get("pts"), "the points are pairs of numbers")?;
    Ok(json_value(&J::Arr(ps.iter().map(|&p| pt_json(p)).collect())))
}

fn corners_text_op(input: &Value) -> Result<Value, String> {
    let corners = flat(input.get("corners"), "the corners are pairs of numbers")?;
    let nodes = flat(input.get("nodes"), "the nodes are pairs of numbers")?;
    let mut hops = Vec::new();
    if let Some(list) = input.get("hops").as_arr() {
        for h in list {
            let a = h.as_arr().ok_or_else(|| hand("a hop is a list"))?;
            let Some(first) = a.first() else { return Err(hand("a hop is a list")) };
            let id = text_units(first, "a hop's id is text")?;
            let radius = a.get(1).and_then(|r| r.as_f64()).ok_or_else(|| hand("a hop's radius is a number"))?;
            let down = a.get(2).and_then(|d| d.as_f64()) == Some(1.0);
            hops.push(Hop { id, radius, down });
        }
    }
    Ok(js::string_from_utf16(&corners_json(&corners, &nodes, &hops)))
}

fn points_of_op(input: &Value) -> Result<Value, String> {
    let text = text_units(input.get("text"), "the text is text")?;
    Ok(flat_out(&points_of_items(&top_items(&text))))
}

fn corners_of_op(input: &Value) -> Result<Value, String> {
    let text = text_units(input.get("text"), "the text is text")?;
    let items = top_items(&text);
    let corners = points_of_items(&items);
    let nodes = nodes_of_items(&items);
    let hops = hops_of_items(&items)?;
    let hops_out = hops.iter().map(|h| Value::Arr(vec![js::string_from_utf16(&h.id), Value::Num(h.radius), Value::Num(if h.down { 1.0 } else { 0.0 })])).collect();
    Ok(Value::Obj(vec![
        (Key::from("corners"), flat_out(&corners)),
        (Key::from("nodes"), flat_out(&nodes)),
        (Key::from("hops"), Value::Arr(hops_out)),
    ]))
}

/// One circuit on the layer, for autoHop: its id, its Corners text and its run.
struct Circ {
    id: Vec<u16>,
    corners: Vec<u16>,
    run: Vec<P>,
}

fn auto_hop_op(input: &Value) -> Result<Value, String> {
    let radius = input.get("radius").as_f64().filter(|x| x.is_finite()).ok_or_else(|| hand("the radius is a number"))?;
    let index = input.get("index").as_f64().filter(|x| x.is_finite()).ok_or_else(|| hand("the index is a number"))?;
    let list: &[Value] = input.get("circuits").as_arr().unwrap_or(&[]);
    if !(index >= 0.0 && index < list.len() as f64) {
        return Ok(Value::Arr(Vec::new()));
    }
    let at = index as usize;
    let mut circs = Vec::with_capacity(list.len());
    for c in list {
        let id = text_units(c.get("id"), "a circuit's id is text")?;
        let corners = text_units(c.get("corners"), "a circuit's corners are text")?;
        let run = flat(c.get("run"), "a run is pairs of numbers")?;
        if run.iter().any(|p| !p.0.is_finite() || !p.1.is_finite()) {
            return Err(hand("a run's points are finite"));
        }
        circs.push(Circ { id, corners, run });
    }
    let me = &circs[at];
    let own = hops_of_text(&me.corners)?;
    let mut changed: Vec<(Vec<u16>, Vec<u16>)> = Vec::new();
    // setHops: the corners text rewritten with these hops, when it changes
    let set_hops = |c: &Circ, hops: &[Hop], changed: &mut Vec<(Vec<u16>, Vec<u16>)>| -> Result<(), String> {
        let items = top_items(&c.corners);
        let now = corners_json(&points_of_items(&items), &nodes_of_items(&items), hops);
        if now != c.corners {
            changed.push((c.id.clone(), now));
        }
        Ok(())
    };
    let mut mine: Vec<Hop> = Vec::new();
    for (i, o) in circs.iter().enumerate() {
        if i == at {
            continue;
        }
        let cross = !crossings_pts(&me.run, &o.run).is_empty();
        let theirs = hops_of_text(&o.corners)?;
        let hops_me = theirs.iter().any(|h| h.id == me.id);
        if i < at {
            if cross {
                mine.push(own.iter().find(|h| h.id == o.id).cloned().unwrap_or(Hop { id: o.id.clone(), radius, down: false }));
            }
            if hops_me {
                let kept: Vec<Hop> = theirs.iter().filter(|h| h.id != me.id).cloned().collect();
                set_hops(o, &kept, &mut changed)?;
            }
        } else if cross && !hops_me {
            let mut with = theirs.clone();
            with.push(Hop { id: me.id.clone(), radius, down: false });
            set_hops(o, &with, &mut changed)?;
        } else if !cross && hops_me {
            let kept: Vec<Hop> = theirs.iter().filter(|h| h.id != me.id).cloned().collect();
            set_hops(o, &kept, &mut changed)?;
        }
    }
    // hops of circuits off the list stay with the circuit
    mine.extend(own.iter().filter(|h| !circs.iter().any(|o| o.id == h.id)).cloned());
    let me_items = top_items(&me.corners);
    let now = corners_json(&points_of_items(&me_items), &nodes_of_items(&me_items), &mine);
    if now != me.corners {
        changed.push((me.id.clone(), now));
    }
    Ok(Value::Arr(
        changed
            .into_iter()
            .map(|(id, text)| Value::Obj(vec![(Key::from("id"), js::string_from_utf16(&id)), (Key::from("corners"), js::string_from_utf16(&text))]))
            .collect(),
    ))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // pointsText: (the points flat)
        9 => points_text_op(input),
        // cornersText: (corners, nodes flat; hops as id, radius, down)
        10 => corners_text_op(input),
        // pointsOf: (the text)
        11 => points_of_op(input),
        // cornersOf: (the text)
        12 => corners_of_op(input),
        // autoHopChanges: (radius; index; the circuits on the layer, each its id, corners text and run)
        13 => auto_hop_op(input),
        _ => Err(format!("no operation {own} in circuit_text")),
    }
}
