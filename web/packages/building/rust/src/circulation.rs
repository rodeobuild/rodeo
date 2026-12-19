//! circulationShapes.ts, step for step (the same float operations in the same order as the TypeScript), module 11. So far:
//! op 1101 elevator(e): the hoistway, the cab's walls with their door openings, the cross inside and the leaves standing
//! open, as outlines and lines. The elevator is one object in and one drawing out: the outlines and lines come back as
//! point counts with one flat list of (x, y) pairs each (the TypeScript rebuilds the arrays of points); a problem comes
//! back as null, as the TypeScript returns it. A field the TypeScript would read differently (a door type it does not
//! draw, a size that is not a number, a flag that is not a boolean) is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/** a door leaf's thickness, mm (LEAF) */
const LEAF: f64 = 25.0;

#[derive(Clone, Copy, Debug, PartialEq)]
struct P {
    x: f64,
    y: f64,
}

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** The rectangle from (x0, y0) to (x1, y1), anticlockwise (box in circulationShapes.ts). */
fn rect(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> {
    vec![at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]
}

/** Each side's leaves (the layers stacked behind each other) and how wide each leaf is, as a share of the opening. */
#[derive(Clone, Copy)]
struct DoorType {
    sides: &'static [f64],
    layers: usize,
    share: f64,
}

#[derive(Clone, Copy, PartialEq)]
enum Doors {
    None,
    Cab,
    Both,
}

#[derive(Clone, Copy)]
struct Elevator {
    hoistway_width: f64,
    hoistway_depth: f64,
    /** the front's doors are the cab's alone (false) or the cab's and the hoistway wall's (true) */
    front_both: bool,
    rear: Doors,
    door_type: DoorType,
    door_width: f64,
    door_offset: f64,
    cab: bool,
    cab_width: f64,
    cab_depth: f64,
    cab_wall: f64,
    cab_offset: f64,
    clearance: f64,
}

/** elevatorProblem: why an elevator can't be drawn, or None when it can. */
fn elevator_problem(e: &Elevator) -> Option<String> {
    let sizes = [e.hoistway_width, e.hoistway_depth, e.door_width, e.cab_width, e.cab_depth, e.cab_wall];
    if !sizes.iter().all(|v| *v > 0.0) || !(e.clearance >= 0.0) {
        return Some("The hoistway, cab and door need sizes more than 0.".into());
    }
    let w = e.hoistway_width / 2.0;
    if e.cab_offset.abs() + e.cab_width / 2.0 + e.cab_wall > w || e.clearance + e.cab_depth + 2.0 * e.cab_wall > e.hoistway_depth {
        return Some("The cab doesn't fit in the hoistway: make the hoistway larger or the cab smaller.".into());
    }
    if e.door_offset.abs() + e.door_width / 2.0 > e.cab_width / 2.0 {
        return Some("The door opening is wider than the cab's inside, or offset past it.".into());
    }
    let t = e.door_type;
    let c = e.cab_offset + e.door_offset;
    let leaf = t.share * e.door_width;
    let reach: Vec<f64> = t.sides.iter().map(|s| (c + s * (e.door_width / 2.0 + leaf)).abs()).collect();
    if js::max_of(&reach) > w {
        return Some("The doors open past the hoistway's side: make the hoistway wider, the door narrower or offset it.".into());
    }
    let leaves_mm = t.layers as f64 * LEAF;
    if e.cab && e.clearance < leaves_mm {
        return Some(format!("The front cab clearance must leave room for the cab door's leaves ({leaves_mm} mm)."));
    }
    if e.cab && e.rear != Doors::None && e.hoistway_depth - e.clearance - e.cab_depth - 2.0 * e.cab_wall < leaves_mm {
        return Some(format!("The space behind the cab must leave room for the rear cab door's leaves ({leaves_mm} mm)."));
    }
    None
}

/** elevator(e): the drawing's outlines and lines, or None when elevatorProblem finds a problem. */
fn elevator(e: &Elevator) -> Option<(Vec<Vec<P>>, Vec<Vec<P>>)> {
    if elevator_problem(e).is_some() {
        return None;
    }
    let w = e.hoistway_width / 2.0;
    let t = e.door_type;
    let c = e.cab_offset + e.door_offset;
    let half = e.door_width / 2.0;
    let leaf = t.share * e.door_width;
    let mut outlines: Vec<Vec<P>> = vec![rect(-w, -e.hoistway_depth, w, 0.0)];
    let mut lines: Vec<Vec<P>> = Vec::new();
    // the leaves standing open beside the opening, stacked from `face` toward `dir`
    let leaves = |face: f64, dir: f64| -> Vec<Vec<P>> {
        let mut out: Vec<Vec<P>> = Vec::new();
        for &s in t.sides {
            for k in 0..t.layers {
                let x0 = c + s * half;
                let y0 = face + dir * k as f64 * LEAF;
                out.push(rect(
                    js::min(x0, x0 + s * leaf),
                    js::min(y0, y0 + dir * LEAF),
                    js::max(x0, x0 + s * leaf),
                    js::max(y0, y0 + dir * LEAF),
                ));
            }
        }
        out
    };
    // the cab, its outside from xo0 to xo1 and yb (back) to yf (front), its inside xi0 to xi1, yib to yif
    let xi0 = e.cab_offset - e.cab_width / 2.0;
    let xi1 = e.cab_offset + e.cab_width / 2.0;
    let xo0 = xi0 - e.cab_wall;
    let xo1 = xi1 + e.cab_wall;
    let yf = -e.clearance;
    let yif = yf - e.cab_wall;
    let yib = yif - e.cab_depth;
    let yb = yib - e.cab_wall;
    if e.cab {
        let l = c - half;
        let r = c + half;
        if e.rear == Doors::None {
            outlines.push(vec![
                at(r, yf),
                at(xo1, yf),
                at(xo1, yb),
                at(xo0, yb),
                at(xo0, yf),
                at(l, yf),
                at(l, yif),
                at(xi0, yif),
                at(xi0, yib),
                at(xi1, yib),
                at(xi1, yif),
                at(r, yif),
            ]);
        } else {
            // openings front and back split the walls in two
            outlines.push(vec![at(r, yf), at(xo1, yf), at(xo1, yb), at(r, yb), at(r, yib), at(xi1, yib), at(xi1, yif), at(r, yif)]);
            outlines.push(vec![at(l, yf), at(l, yif), at(xi0, yif), at(xi0, yib), at(l, yib), at(l, yb), at(xo0, yb), at(xo0, yf)]);
        }
        lines.push(vec![at(xi0, yib), at(xi1, yif)]);
        lines.push(vec![at(xi0, yif), at(xi1, yib)]);
        outlines.extend(leaves(yf, 1.0));
        if e.rear != Doors::None {
            outlines.extend(leaves(yb, -1.0));
        }
    }
    if e.front_both {
        outlines.extend(leaves(0.0, 1.0));
    }
    if e.rear == Doors::Both {
        outlines.extend(leaves(-e.hoistway_depth, -1.0));
    }
    Some((outlines, lines))
}

// ---- the wire

/** A number field; anything else is handed to the TypeScript. */
fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("an elevator's number is not a number")),
    }
}

fn flag(v: &Value) -> Result<bool, String> {
    v.as_bool().ok_or_else(|| to_typescript("an elevator's flag is not a boolean"))
}

fn read_elevator(v: &Value) -> Result<Elevator, String> {
    let door_type = match v.get("doorType").as_str() {
        Some("single") => DoorType { sides: &[-1.0], layers: 1, share: 1.0 },
        Some("bipass") => DoorType { sides: &[-1.0], layers: 2, share: 1.0 / 2.0 },
        Some("bipart") => DoorType { sides: &[-1.0, 1.0], layers: 1, share: 1.0 / 2.0 },
        Some("bipart2") => DoorType { sides: &[-1.0, 1.0], layers: 2, share: 1.0 / 4.0 },
        _ => return Err(to_typescript("an elevator's door type is not one it draws")),
    };
    let rear = match v.get("rear").as_str() {
        Some("none") => Doors::None,
        Some("cab") => Doors::Cab,
        Some("both") => Doors::Both,
        // any other value reads as the TypeScript's `!== "none"` and `=== "both"` do: it is not "none" and not "both"
        _ => Doors::Cab,
    };
    Ok(Elevator {
        hoistway_width: num(v.get("hoistwayWidth"))?,
        hoistway_depth: num(v.get("hoistwayDepth"))?,
        front_both: v.get("front").as_str() == Some("both"),
        rear,
        door_type,
        door_width: num(v.get("doorWidth"))?,
        door_offset: num(v.get("doorOffset"))?,
        cab: flag(v.get("cab"))?,
        cab_width: num(v.get("cabWidth"))?,
        cab_depth: num(v.get("cabDepth"))?,
        cab_wall: num(v.get("cabWall"))?,
        cab_offset: num(v.get("cabOffset"))?,
        clearance: num(v.get("clearance"))?,
    })
}

/** Rings as flat lists: the point counts of the rings, then one flat list of (x, y) pairs for them all. */
fn rings_value(outlines: &[Vec<P>], lines: &[Vec<P>]) -> Value {
    let flat_of = |rings: &[Vec<P>]| -> (Vec<f64>, Vec<f64>) {
        let mut lens: Vec<f64> = Vec::with_capacity(rings.len());
        let mut pts: Vec<f64> = Vec::new();
        for r in rings {
            lens.push(r.len() as f64);
            for p in r {
                pts.push(p.x);
                pts.push(p.y);
            }
        }
        (lens, pts)
    };
    let (ol, op) = flat_of(outlines);
    let (ll, lp) = flat_of(lines);
    Value::from(
        Obj::new()
            .set("outlines", Value::Nums(ol))
            .set("outlinePts", Value::Nums(op))
            .set("lines", Value::Nums(ll))
            .set("linePts", Value::Nums(lp)),
    )
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // elevator(e)
        1 => {
            let e = read_elevator(input.at(0))?;
            match elevator(&e) {
                Some((outlines, lines)) => Ok(rings_value(&outlines, &lines)),
                None => Ok(Value::Null),
            }
        }
        _ => Err(format!("no operation {own}")),
    }
}
