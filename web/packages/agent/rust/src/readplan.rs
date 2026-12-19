//! readPlan whole (plan operation 22): plan.ts's readPlan with read()'s head and notes, in one call. The head runs the
//! routed helpers' Rust bodies directly (hint, doors, families, merge, grid, ladders, dimensions, solid fills, sweep),
//! the stages are read::stages on the same wire the TypeScript sends, and the notes are made here as read() makes them.
//! Any input the TypeScript would reject or read differently (a non-string id, a number where a string is expected)
//! hands back an error, so the TypeScript answers.

use crate::grid::Grid;
use crate::plan::{
    extent_of, find_dimensions, find_doors, find_families, find_ladders, hint_of, inside, merge_collinear, signed_area, sweep_bands, Arc, Family, Item, Lad, Ln,
    DoorOut, Line, Piece, Sw, SwPiece,
};
use crate::read::stages;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::collections::HashSet;

pub(crate) type Pt = (f64, f64);

const DEG: f64 = std::f64::consts::PI / 180.0;
const FAMILY_DEG: f64 = 3.0;

/// One line of the head as read() keeps it: the geometry, the source objects, the class hint and the use.
#[derive(Clone)]
struct Rec {
    a: Pt,
    b: Pt,
    len: f64,
    src: Vec<f64>,
    hint: String,
    fam: f64,
    x0: f64,
    x1: f64,
    y0: f64,
    y1: f64,
    usage: String,
}

/// A segment read from the input (or an edge of a filled shape).
struct Seg {
    a: Pt,
    b: Pt,
    id: String,
    cls: String,
}

pub(crate) fn fail(msg: &str) -> String {
    to_typescript(msg)
}

/// A number, which must be one.
pub(crate) fn num_of(v: &Value) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| fail("a number is expected"))
}

/// A point of two numbers (x and y), not checked for being finite.
pub(crate) fn pt_of_num(v: &Value) -> Result<Pt, String> {
    Ok((num_of(v.get("x"))?, num_of(v.get("y"))?))
}

fn dist(a: Pt, b: Pt) -> f64 {
    js::hypot2(a.0 - b.0, a.1 - b.1)
}

fn lerp(a: Pt, b: Pt, t: f64) -> Pt {
    (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t)
}

fn pt_value(p: Pt) -> Value {
    Obj::new().set("x", p.0).set("y", p.1).into()
}

/// plan.ts's fine: a point whose x and y are both finite numbers.
fn fine(v: &Value) -> Option<Pt> {
    let x = v.get("x").as_f64().filter(|x| x.is_finite())?;
    let y = v.get("y").as_f64().filter(|y| y.is_finite())?;
    Some((x, y))
}

/// A list as `x ?? []` reads it: undefined and null have no items, a list has them, anything else is not read here.
pub(crate) fn list(v: &Value) -> Result<&[Value], String> {
    match v {
        Value::Undefined | Value::Null => Ok(&[]),
        _ => v.as_arr().ok_or_else(|| fail("a list is expected")),
    }
}

/// The fine points of a list of points (`(points ?? []).filter(fine)`).
fn points_of(v: &Value) -> Result<Vec<Pt>, String> {
    Ok(list(v)?.iter().filter_map(fine).collect())
}

/// An object's id, which must be text.
fn id_of(v: &Value) -> Result<String, String> {
    v.as_str().map(|s| s.to_string()).ok_or_else(|| fail("an object has no id"))
}

/// A class name (`className ?? ""`), which must be text when there is one.
fn cls_of(v: &Value) -> Result<String, String> {
    match v {
        Value::Undefined | Value::Null => Ok(String::new()),
        _ => v.as_str().map(|s| s.to_string()).ok_or_else(|| fail("a class name is not text")),
    }
}

/// An option in thickness, undefined and null as absent. Other non-numbers are not read here.
fn opt_num(opts: &Value, key: &str) -> Result<Option<f64>, String> {
    match opts.get(key) {
        Value::Undefined | Value::Null => Ok(None),
        v => v.as_f64().map(Some).ok_or_else(|| fail("a thickness is not a number")),
    }
}

fn plural(n: usize, one: &str, many: &str) -> String {
    format!("{} {}", js::num_to_string(n as f64), if n == 1 { one } else { many })
}

/// read()'s `nothing`: no walls, the extent as the bounds, and the one note.
fn nothing(bx: [f64; 4], why: &str) -> Value {
    Obj::new()
        .set("walls", Value::Arr(vec![]))
        .set("openings", Value::Arr(vec![]))
        .set("rooms", Value::Arr(vec![]))
        .set("bounds", bounds_value(bx))
        .set("notes", Value::Arr(vec![Value::Str(why.to_string())]))
        .into()
}

fn bounds_value(b: [f64; 4]) -> Value {
    Obj::new().set("x0", b[0]).set("y0", b[1]).set("x1", b[2]).set("y1", b[3]).into()
}

/// The stage a wire of read::stages has to carry: the lines, pieces, doors and texts as the TypeScript sends them.
fn stage_wire(bx: [f64; 4], cell: f64, max_t: f64, seg_ids: Vec<Value>, lines: &[Rec], fams: &[Family], pieces: &[SwPiece], doors: &[DoorOut], kept_at: &[Option<usize>], raw: &[Rec], texts: &[(Pt, String)]) -> Value {
    let lines_v: Vec<Value> = lines
        .iter()
        .map(|l| {
            Obj::new()
                .set("a", pt_value(l.a))
                .set("b", pt_value(l.b))
                .set("len", l.len)
                .set("src", Value::Nums(l.src.clone()))
                .set("hint", Value::Str(l.hint.clone()))
                .set("x0", l.x0)
                .set("x1", l.x1)
                .set("y0", l.y0)
                .set("y1", l.y1)
                .set("use", Value::Str(l.usage.clone()))
                .into()
        })
        .collect();
    let fams_v: Vec<Value> = fams.iter().map(|f| Obj::new().set("u", pt_value(f.u)).set("n", pt_value(f.n)).into()).collect();
    let pieces_v: Vec<Value> = pieces
        .iter()
        .map(|p| {
            Obj::new()
                .set("f", p.f as f64)
                .set("x0", p.x0)
                .set("x1", p.x1)
                .set("lo0", p.lo0)
                .set("hi0", p.hi0)
                .set("lo1", p.lo1)
                .set("hi1", p.hi1)
                .set("lines", Value::Nums(p.lines.iter().map(|&k| k as f64).collect()))
                .into()
        })
        .collect();
    let doors_v: Vec<Value> = doors
        .iter()
        .map(|d| {
            let leaf: Vec<Value> = d
                .leaf
                .iter()
                .map(|&r| {
                    let line = kept_at[r].map(|k| k as f64).unwrap_or(-1.0);
                    Obj::new().set("src", Value::Nums(raw[r].src.clone())).set("line", line).into()
                })
                .collect();
            Obj::new()
                .set("id", Value::Str(d.id.clone()))
                .set("c", pt_value(d.c))
                .set("r", d.r)
                .set("ends", Value::Arr(vec![pt_value(d.ends[0]), pt_value(d.ends[1])]))
                .set("open", d.open as f64)
                .set("leaf", Value::Arr(leaf))
                .into()
        })
        .collect();
    let texts_v: Vec<Value> = texts.iter().map(|(at, t)| Obj::new().set("at", pt_value(*at)).set("text", Value::Str(t.clone())).into()).collect();
    let box_v: Value = bounds_value(bx);
    Obj::new()
        .set("box", box_v)
        .set("cell", cell)
        .set("maxT", max_t)
        .set("parallel", js::sin(FAMILY_DEG * DEG))
        .set("segIds", Value::Arr(seg_ids))
        .set("lines", Value::Arr(lines_v))
        .set("fams", Value::Arr(fams_v))
        .set("pieces", Value::Arr(pieces_v))
        .set("doors", Value::Arr(doors_v))
        .set("texts", Value::Arr(texts_v))
        .into()
}

/// A grid over the segments of the given lines, as gridOf in plan.ts builds it.
fn grid_of<'a>(bx: [f64; 4], cell: f64, ls: impl Iterator<Item = (&'a Pt, &'a Pt)> + Clone) -> Grid {
    let n = ls.clone().count();
    let mut g = Grid::new(bx[0], bx[1], cell, n);
    for (k, (a, b)) in ls.enumerate() {
        g.segment(k, *a, *b, 0.0);
    }
    g
}

/// The number of a grid's cells is as the TypeScript's, so the grid's own origin and size are the only inputs here.
pub fn read_plan(input: &Value, opts: &Value) -> Result<Value, String> {
    if !matches!(input, Value::Obj(_)) {
        return Err(fail("the plan is not an object"));
    }
    let min_t = match opt_num(opts, "minThickness")? {
        Some(x) if x > 0.0 => x,
        _ => 50.0,
    };
    let max_t = match opt_num(opts, "maxThickness")? {
        Some(x) if x > min_t => x,
        _ => 700.0f64.max(2.0 * min_t),
    };
    let bx = extent_of(input);

    // ---- the input, with hints from class names ----
    let segments = list(input.get("segments"))?;
    let fills = list(input.get("fills"))?;
    let mut seg_ids: HashSet<String> = HashSet::new();
    for s in segments {
        seg_ids.insert(id_of(s.get("id"))?);
    }
    let mut fill_ids: HashSet<String> = HashSet::new();
    for f in fills {
        fill_ids.insert(id_of(f.get("id"))?);
    }
    let mut segs: Vec<Seg> = Vec::new();
    for s in segments {
        if let (Some(a), Some(b)) = (fine(s.get("a")), fine(s.get("b"))) {
            if dist(a, b) > 0.5 {
                segs.push(Seg { a, b, id: id_of(s.get("id"))?, cls: cls_of(s.get("className"))? });
            }
        }
    }
    // filled shapes not also given as lines bring their sides
    for f in fills {
        let id = id_of(f.get("id"))?;
        if seg_ids.contains(&id) {
            continue;
        }
        let pts = points_of(f.get("points"))?;
        let n = pts.len();
        for i in 0..n {
            if n < 3 {
                break;
            }
            let (a, b) = (pts[i], pts[(i + 1) % n]);
            if dist(a, b) > 0.5 {
                segs.push(Seg { a, b, id: id.clone(), cls: cls_of(f.get("className"))? });
            }
        }
    }
    let mut arcs: Vec<Arc> = Vec::new();
    for a in list(input.get("arcs"))? {
        let Some(center) = fine(a.get("center")) else { continue };
        let finite = |k: &str| a.get(k).as_f64().filter(|x| x.is_finite());
        let (Some(radius), Some(start), Some(sweep)) = (finite("radius"), finite("start"), finite("sweep")) else { continue };
        if !(radius > 0.0) {
            continue;
        }
        let class = a.get("className").as_str().map(|s| s.to_string()).ok_or_else(|| fail("an arc has no text"))?;
        arcs.push(Arc { c: center, radius, start, sweep, id: id_of(a.get("id"))?, class });
    }
    let mut texts: Vec<(Pt, String)> = Vec::new();
    for t in list(input.get("texts"))? {
        if let (Some(at), Some(text)) = (fine(t.get("at")), t.get("text").as_str()) {
            if !js::trim(text).is_empty() {
                texts.push((at, text.to_string()));
            }
        }
    }
    if segs.is_empty() {
        return Ok(nothing(bx, "There are no lines to read walls from."));
    }

    let mut raw: Vec<Rec> = segs
        .iter()
        .enumerate()
        .map(|(i, s)| {
            let fill = fill_ids.contains(&s.id);
            let hint = hint_of(&s.cls, fill).to_string();
            let usage = if matches!(hint.as_str(), "dim" | "hatch" | "stair" | "grid" | "furniture") { hint.clone() } else { String::new() };
            Rec { a: s.a, b: s.b, len: dist(s.a, s.b), src: vec![i as f64], hint, fam: -1.0, x0: 0.0, x1: 0.0, y0: 0.0, y1: 0.0, usage }
        })
        .collect();
    let extent = (bx[2] - bx[0]).max(bx[3] - bx[1]).max(1.0);
    let cell = 250.0f64.max(extent / 300.0);

    // door swings and their leaves come out before the lines are joined up
    let mut ln: Vec<Ln> = raw.iter().map(|r| Ln { a: r.a, b: r.b, len: r.len, hint: r.hint.clone(), usage: r.usage.clone() }).collect();
    let mut g_raw = grid_of(bx, cell, raw.iter().map(|r| (&r.a, &r.b)));
    let doors = find_doors(&arcs, &mut ln, &mut g_raw);
    for (r, l) in raw.iter_mut().zip(ln.iter()) {
        r.usage = l.usage.clone();
    }
    let mut fl: Vec<Line> = raw
        .iter()
        .map(|r| Line { a: r.a, b: r.b, len: r.len, used: !r.usage.is_empty(), fam: r.fam, x0: r.x0, x1: r.x1, y0: r.y0, y1: r.y1 })
        .collect();
    let (fams, _swaps) = find_families(&mut fl);
    for (r, l) in raw.iter_mut().zip(fl.iter()) {
        r.a = l.a;
        r.b = l.b;
        r.fam = l.fam;
        r.x0 = l.x0;
        r.x1 = l.x1;
        r.y0 = l.y0;
        r.y1 = l.y1;
    }
    let pieces_in: Vec<Piece> = raw
        .iter()
        .enumerate()
        .map(|(base, r)| Piece {
            base,
            a: r.a,
            b: r.b,
            len: r.len,
            src: r.src.clone(),
            hint: r.hint.clone(),
            fam: r.fam,
            x0: r.x0,
            x1: r.x1,
            y0: r.y0,
            y1: r.y1,
            used: !r.usage.is_empty(),
        })
        .collect();
    let mut lines: Vec<Rec> = Vec::new();
    let mut kept_at: Vec<Option<usize>> = vec![None; raw.len()];
    for it in merge_collinear(&pieces_in, &fams) {
        match it {
            Item::Keep(base) => {
                kept_at[base] = Some(lines.len());
                lines.push(raw[base].clone());
            }
            Item::Made(p) => {
                let base = &raw[p.base];
                lines.push(Rec {
                    a: p.a,
                    b: p.b,
                    len: p.len,
                    src: p.src.clone(),
                    hint: p.hint.clone(),
                    fam: base.fam,
                    x0: p.x0,
                    x1: p.x1,
                    y0: p.y0,
                    y1: p.y1,
                    usage: base.usage.clone(),
                });
            }
        }
    }
    let grid = grid_of(bx, cell, lines.iter().map(|l| (&l.a, &l.b)));

    // ladders: stair treads and hatching
    let lad: Vec<Lad> = lines
        .iter()
        .map(|l| Lad { x0: l.x0, x1: l.x1, y0: l.y0, y1: l.y1, len: l.len, fam: l.fam, hint: l.hint.clone(), usage: l.usage.clone() })
        .collect();
    let ladders = find_ladders(&lad, fams.len());
    for (k, u) in &ladders.set {
        lines[*k].usage = u.to_string();
    }
    // dimension lines
    let mut ln2: Vec<Ln> = lines.iter().map(|l| Ln { a: l.a, b: l.b, len: l.len, hint: l.hint.clone(), usage: l.usage.clone() }).collect();
    let mut grid = grid;
    let (dim_lines, dim_changed) = find_dimensions(&mut ln2, &mut grid);
    for k in dim_changed {
        lines[k].usage = "dim".to_string();
    }

    // fills shaped like walls (thin for their size) say the space between their lines is solid
    let mut solid: Vec<Vec<Pt>> = Vec::new();
    for f in fills {
        let pts = points_of(f.get("points"))?;
        let hint = hint_of(&cls_of(f.get("className"))?, true).to_string();
        if pts.len() < 3 || hint == "furniture" {
            continue;
        }
        let n = pts.len();
        let mut perim = 0.0;
        for i in 0..n {
            perim += dist(pts[i], pts[(i + 1) % n]);
        }
        if hint == "wall" || signed_area(&pts).abs() / perim.max(1.0) <= 0.3 * max_t {
            solid.push(pts);
        }
    }

    // ---- bands of parallel lines ----
    let sw: Vec<Sw> = lines.iter().map(|l| Sw { x0: l.x0, x1: l.x1, y0: l.y0, y1: l.y1 }).collect();
    let mut pieces: Vec<SwPiece> = Vec::new();
    for f in 0..fams.len() {
        let idx: Vec<usize> = (0..lines.len())
            .filter(|&k| lines[k].fam == f as f64 && lines[k].usage.is_empty() && lines[k].hint != "door" && lines[k].hint != "window")
            .collect();
        pieces.extend(sweep_bands(&sw, f, &idx, min_t, max_t, &fams, &solid));
    }
    if pieces.is_empty() {
        let why = format!(
            "No parallel lines {}–{} mm apart were found, so no walls could be read from {}.",
            js::num_to_string(min_t),
            js::num_to_string(max_t),
            plural(segs.len(), "line", "lines")
        );
        return Ok(nothing(bx, &why));
    }

    // ---- the stages (read::stages), on the wire the TypeScript sends ----
    let seg_id_list: Vec<Value> = segs.iter().map(|s| Value::Str(s.id.clone())).collect();
    let wire = stage_wire(bx, cell, max_t, seg_id_list, &lines, &fams, &pieces, &doors, &kept_at, &raw, &texts);
    let st = stages(&wire)?;
    let none = st.get("none").as_f64().unwrap_or(0.0);
    if none == 1.0 {
        let why = format!(
            "No walls were found among {}: the parallel lines found don't run far enough to be walls.",
            plural(segs.len(), "line", "lines")
        );
        return Ok(nothing(bx, &why));
    }
    if none == 2.0 {
        let why = format!(
            "No walls were found among {}: the only parallel lines a wall's thickness apart are short pieces standing alone (furniture, fixtures).",
            plural(segs.len(), "line", "lines")
        );
        return Ok(nothing(bx, &why));
    }
    let uses = st.get("uses").as_arr().unwrap_or(&[]);
    for (k, l) in lines.iter_mut().enumerate() {
        l.usage = uses.get(k).and_then(|v| v.as_str()).unwrap_or("").to_string();
    }
    let used_flags: Vec<bool> = st.get("doorsUsed").as_arr().unwrap_or(&[]).iter().map(|v| v.as_bool().unwrap_or(false)).collect();
    let doors_used: Vec<bool> = (0..doors.len()).map(|k| used_flags.get(k).copied().unwrap_or(false)).collect();

    // ---- what was left out (read()'s notes) ----
    let num = |k: &str| st.get(k).as_f64().unwrap_or(0.0);
    let walls = st.get("walls").clone();
    let openings = st.get("openings").clone();
    let rooms = st.get("rooms").clone();
    let bounds = st.get("bounds").clone();
    let walls_n = walls.as_arr().map(|a| a.len()).unwrap_or(0);
    let rooms_n = rooms.as_arr().map(|a| a.len()).unwrap_or(0);
    let total = num("total");
    let thick: Vec<f64> = match st.get("thick").nums() {
        Some(v) => v,
        None => st.get("thick").as_arr().unwrap_or(&[]).iter().map(|v| v.as_f64().unwrap_or(f64::NAN)).collect(),
    };
    let (cavity, doubles, overlapping, through_doors, alone, stubs) = (num("cavity") as usize, num("doubles") as usize, num("overlapping") as usize, num("throughDoors") as usize, num("alone") as usize, num("stubs") as usize);
    let has_outer = st.get("hasOuter").as_bool().unwrap_or(false);
    let around = num("around") as usize;
    let outer_area = num("outerArea");
    let free = num("free") as usize;

    let mut notes: Vec<String> = Vec::new();
    let kinds = |t: &str| openings.as_arr().unwrap_or(&[]).iter().filter(|o| o.get("type").as_str() == Some(t)).count();
    let (mn, mx) = thick.iter().fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), &x| (lo.min(x), hi.max(x)));
    let thick_text = if mn == mx { format!("{} mm", js::num_to_string(thick[0])) } else { format!("{}–{} mm", js::num_to_string(mn), js::num_to_string(mx)) };
    notes.push(format!(
        "Read {} ({} m of centre line, {} thick), {}, {}, {} and {}.",
        plural(walls_n, "wall", "walls"),
        js::to_fixed(total / 1000.0, 1),
        thick_text,
        plural(kinds("door"), "door", "doors"),
        plural(kinds("window"), "window", "windows"),
        plural(kinds("opening"), "plain opening", "plain openings"),
        plural(rooms_n, "room", "rooms"),
    ));
    if has_outer {
        notes.push(format!(
            "The external walls form a closed loop ({}, {} m² to their centre lines).",
            plural(around, "wall", "walls"),
            js::to_fixed(-outer_area / 1e6, 1)
        ));
    } else {
        notes.push(format!("The walls don't close into a loop, so no rooms were found ({} free).", plural(free, "wall end is", "wall ends are")));
    }
    if rooms_n > 0 {
        notes.push("Room areas are measured to the wall centre lines.".to_string());
    }
    if cavity > 0 {
        notes.push(format!("{} drawn with three or more lines (cavity walls, linings) and read as one wall to its outer lines.", plural(cavity, "wall is", "walls are")));
    }
    if through_doors > 0 {
        notes.push(format!("{} extended through a door or window to the wall across it.", plural(through_doors, "wall end was", "wall ends were")));
    }
    if doubles > 0 {
        notes.push(format!("{} of leaves, so no single hinge is given.", plural(doubles, "door is a pair", "doors are pairs")));
    }
    let unused_swings = doors_used.iter().filter(|u| !**u).count();
    if unused_swings > 0 {
        notes.push(format!(
            "{} no gap in a wall to sit in and {} left out.",
            plural(unused_swings, "door swing has", "door swings have"),
            if unused_swings == 1 { "was" } else { "were" }
        ));
    }

    // what each segment was used as, and the furniture and outside lines
    let mut seg_use: Vec<String> = vec![String::new(); segs.len()];
    for l in &lines {
        for &s in &l.src {
            seg_use[s as usize] = l.usage.clone();
        }
    }
    let room_polys: Vec<Vec<Pt>> = rooms
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|r| r.get("outline").as_arr().unwrap_or(&[]).iter().filter_map(fine).collect())
        .collect();
    let mut furniture = 0usize;
    let mut outside = 0usize;
    let mut furniture_ids: HashSet<String> = HashSet::new();
    for (i, s) in segs.iter().enumerate() {
        if seg_use[i] == "furniture" {
            furniture += 1;
            furniture_ids.insert(s.id.clone());
            continue;
        }
        if !seg_use[i].is_empty() {
            continue;
        }
        let m = lerp(s.a, s.b, 0.5);
        if room_polys.iter().any(|poly| inside(m, poly)) {
            furniture += 1;
            furniture_ids.insert(s.id.clone());
        } else {
            outside += 1;
        }
    }
    let count = |u: &str| seg_use.iter().filter(|x| x.as_str() == u).count();
    let dims = count("dim");
    if dims > 0 {
        notes.push(format!(
            "{} left out{}.",
            plural(dims, "dimension line, tick or extension line was", "dimension lines, ticks and extension lines were"),
            if dim_lines > 0 { format!(" ({} found by their ticks)", plural(dim_lines, "dimension line", "dimension lines")) } else { String::new() }
        ));
    }
    if ladders.treads > 0 || count("stair") > 0 {
        notes.push(format!(
            "{} left out{}: stairs aren't walls and aren't modelled here.",
            plural(count("stair"), "stair line was", "stair lines were"),
            if ladders.flights > 0 { format!(" ({} in {})", plural(ladders.treads, "tread", "treads"), plural(ladders.flights, "flight", "flights")) } else { String::new() }
        ));
    }
    let hatching = count("hatch") + count("inside");
    if hatching > 0 {
        notes.push(format!("{} (inside walls, or evenly spaced runs) left out.", plural(hatching, "hatch line", "hatch lines")));
    }
    if count("grid") > 0 {
        notes.push(format!("{} left out.", plural(count("grid"), "grid line", "grid lines")));
    }
    if furniture > 0 {
        notes.push(format!(
            "{} inside rooms or classed as furniture ({}) taken as furniture and fixtures and left out.",
            plural(furniture, "line", "lines"),
            plural(furniture_ids.len(), "object", "objects")
        ));
    }
    if alone > 0 {
        notes.push(format!("{} of parallel lines standing apart from the walls (furniture, fixtures) left out.", plural(alone, "short pair", "short pairs")));
    }
    if stubs > 0 {
        notes.push(format!("{} standing out from walls (cupboards, worktops) left out.", plural(stubs, "short thick stub", "short thick stubs")));
    }
    if overlapping > 0 {
        notes.push(format!("{} of lines inside or alongside walls (window lines, jambs, things against walls) not taken as walls.", plural(overlapping, "pairing", "pairings")));
    }
    if outside > 0 {
        notes.push(format!("{} outside the rooms left out.", plural(outside, "line", "lines")));
    }
    let used_doors = doors_used.iter().filter(|u| **u).count();
    let loose = arcs.len() as i64 - used_doors as i64;
    if loose > 0 {
        notes.push(format!("{} not read as door swings left out.", plural(loose as usize, "arc or circle", "arcs and circles")));
    }

    Ok(Obj::new()
        .set("walls", walls)
        .set("openings", openings)
        .set("rooms", rooms)
        .set("bounds", bounds)
        .set("notes", Value::Arr(notes.into_iter().map(Value::Str).collect()))
        .into())
}
