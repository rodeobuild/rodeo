//! building.ts's gridMarkerShapes and sectionMarkShapes (archicadObjects' plan marks, slice G6c3 step 1): a grid line's marker
//! and a section's or elevation's markers, drawn plainly from their parameters, step for step as the TypeScript makes them.
//! The pens come from setup's penOf: the probe is given that table (every pen the marks read, as [pen, attrs] pairs), and a
//! pen it lacks, a value of a type the TypeScript would stringify differently, or a field the TypeScript would throw on hands
//! the call over (the module answers NO_WASM and the TypeScript makes the marks).
//! Probe operation 434 (`probe`): input { mode: "grid", scale, objects, pens } answers one entry per object (null where the
//! TypeScript gives null); { mode: "section", scale, groups, pens } answers one list of shapes per group.

use crate::bodies::P;
use crate::libparts_read::PartTable;
use crate::building_geom::{pt_value, truthy, M};
use crate::geometry::FONT_SIZE;
use rodeo_format::{js, wasm::to_typescript, Obj, Value};

type R<T> = Result<T, String>;

/// The plan's grid-marker subtype (building.ts's GRID_MARKER).
const GRID_MARKER: &str = "31759AEF-8A25-4BAC-A237-48E1094B43E7";

fn handover(why: &str) -> String {
    to_typescript(why)
}

/// A number the TypeScript reads as `x * M`-style arithmetic: a number, undefined (NaN), null (0) or a boolean (0 or 1).
fn num_of(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        Value::Null => Ok(0.0),
        Value::Bool(b) => Ok(if *b { 1.0 } else { 0.0 }),
        _ => Err(handover("a number field of another type")),
    }
}

/// `o.position.x` or `.y` (the TypeScript throws when the position is missing).
fn position_of(o: &Value) -> R<(f64, f64)> {
    let p = o.get("position");
    if matches!(p, Value::Undefined | Value::Null) {
        return Err(handover("a position the file lacks"));
    }
    Ok((num_of(p.get("x"))?, num_of(p.get("y"))?))
}

/// `Number.isFinite(v)` of a parameter's value, or `or` (`typeof v === "number" && Number.isFinite(v) ? v : or`).
fn finite_or(v: &Value, or: f64) -> f64 {
    match v {
        Value::Num(n) if n.is_finite() => *n,
        _ => or,
    }
}


/// The text of a field the TypeScript reads with `?? ""`: nothing for undefined or null, a string otherwise; anything else hands over.
fn text_or_empty(v: &Value) -> R<String> {
    match v {
        Value::Undefined | Value::Null => Ok(String::new()),
        Value::Str(s) => Ok(s.clone()),
        _ => Err(handover("a text field of another type")),
    }
}

/// `o.libPart?.<field>`: the library part's field, or nothing when there is no library part.
fn libpart_field<'a>(o: &'a Value, table: &'a PartTable, field: &str) -> &'a Value {
    let lp = table.lib_part(o);
    if matches!(lp, Value::Undefined | Value::Null) {
        &UNDEFINED
    } else {
        lp.get(field)
    }
}

/// `String(x ?? "")` of a parameter's value: a string, a number, a boolean; anything else hands over.
fn string_of(v: &Value) -> R<String> {
    Ok(match v {
        Value::Undefined | Value::Null => String::new(),
        Value::Str(s) => s.clone(),
        Value::Num(n) => js::num_to_string(*n),
        Value::Bool(b) => (if *b { "true" } else { "false" }).to_string(),
        _ => return Err(handover("a marker text of another type")),
    })
}

/// `o.params.find(q => q.name.toLowerCase() === name.toLowerCase())?.value` (gridMarkerShapes' lookup). `hit` is given each
/// parameter's name (None for a name of another type, which the lookup throws on; exact lookups skip it).
/// A compact list is searched by its names: only the hit's Value is built, not the list's.
fn value_of_first<'a>(o: &'a Value, table: &'a PartTable, hit: impl Fn(Option<&str>) -> R<bool>) -> R<std::borrow::Cow<'a, Value>> {
    if let Some(list) = table.param_list(o) {
        for i in 0..list.len() {
            if hit(Some(list.name(i)))? {
                return Ok(std::borrow::Cow::Owned(list.value(i)));
            }
        }
        return Ok(std::borrow::Cow::Borrowed(&UNDEFINED));
    }
    match table.params(o) {
        std::borrow::Cow::Borrowed(b) => {
            let items = b.as_arr().ok_or_else(|| handover("parameters the object lacks"))?;
            for q in items {
                if hit(q.get("name").as_str())? {
                    return Ok(std::borrow::Cow::Borrowed(q.get("value")));
                }
            }
            Ok(std::borrow::Cow::Borrowed(&UNDEFINED))
        }
        std::borrow::Cow::Owned(_) => Err(handover("parameters the object lacks")),
    }
}

fn param_ci<'a>(o: &'a Value, table: &'a PartTable, name: &str) -> R<std::borrow::Cow<'a, Value>> {
    let want = crate::jsx::lower_str(&name);
    value_of_first(o, table, |n| match n {
        Some(n) => Ok(lower_eq(n, &want)),
        None => Err(handover("a parameter name of another type")),
    })
}

/// `s.toLowerCase() === want` for a `want` already lowered: an ASCII name is folded in place (its lower case is its ASCII
/// lower case), so the parameters of a part are not each copied for a lookup; any other name goes through jsx's toLowerCase.
fn lower_eq(s: &str, want: &str) -> bool {
    if s.is_ascii() {
        s.eq_ignore_ascii_case(want)
    } else {
        crate::jsx::lower_str(s) == want
    }
}

/// `o.params.find(q => q.name === name)?.value` (sectionMarkShapes' lookup, which is exact).
fn param_exact<'a>(o: &'a Value, table: &'a PartTable, name: &str) -> R<std::borrow::Cow<'a, Value>> {
    value_of_first(o, table, |n| Ok(n == Some(name)))
}

/// The number a marker parameter gives, or the default when it is missing or not a finite number, by the lookup `find`.
fn num_ci(o: &Value, table: &PartTable, name: &str, or: f64) -> R<f64> {
    Ok(finite_or(&*param_ci(o, table, name)?, or))
}

fn num_exact(o: &Value, table: &PartTable, name: &str, or: f64) -> R<f64> {
    Ok(finite_or(&*param_exact(o, table, name)?, or))
}

/// A pen's attributes from the pen table, then `fillPattern: 0` (`{ ...penOf(pen), fillPattern: 0 }`).
fn pen_fill0(pen: &dyn Fn(f64) -> R<Value>, n: f64) -> R<Value> {
    let mut attrs = match pen(n)? {
        Value::Obj(entries) => Obj(entries),
        _ => return Err(handover("a pen's attributes that aren't an object")),
    };
    attrs.put("fillPattern", 0.0);
    Ok(Value::Obj(attrs.0))
}

fn pen_plain(pen: &dyn Fn(f64) -> R<Value>, n: f64) -> R<Value> {
    pen(n)
}

/// The value of a missing field, as a reference that lives for the program.
static UNDEFINED: Value = Value::Undefined;

fn shape_item(shape: Obj, attrs: Value) -> Value {
    Value::Obj(Obj::new().set("shape", Value::Obj(shape.0)).set("attrs", attrs).0)
}

fn arc(center: P, radius: f64) -> Obj {
    Obj::new().set("kind", "arc").set("center", pt_value(center)).set("radius", radius).set("startAngle", 0.0).set("sweepAngle", 360.0)
}

fn text_shape(at: P, text: &str, height: f64, h_align: f64, v_align: f64) -> Obj {
    Obj::new().set("kind", "text").set("at", pt_value(at)).set("text", text).set("height", height).set("hAlign", h_align).set("vAlign", v_align)
}

/// Whether the part is a grid line's marker: its library part's name, or its subtype (both ?.-read, the TypeScript's order).
fn is_grid_marker(o: &Value, table: &PartTable) -> R<bool> {
    let file = text_or_empty(libpart_field(o, table, "fileName"))?;
    if crate::jsx::contains_ascii_ci(&file, "grid marker") {
        return Ok(true);
    }
    Ok(match libpart_field(o, table, "subtype") {
        Value::Undefined | Value::Null => false,
        Value::Str(s) => crate::jsx::upper_str(&s) == GRID_MARKER,
        _ => return Err(handover("a subtype that isn't text")),
    })
}

/// gridMarkerShapes (building.ts): the grid line's line and, at each end asked for, a marker bubble with its text. None for any other part.
pub fn grid_marker(o: &Value, table: &PartTable, scale: f64, pen: &dyn Fn(f64) -> R<Value>) -> R<Option<Vec<Value>>> {
    if !is_grid_marker(o, table)? {
        return Ok(None);
    }
    let length = num_ci(o, table, "AC_Length", 0.0)? * M;
    if !(length > 0.0) {
        return Ok(None);
    }
    let (px, py) = position_of(o)?;
    let start = P { x: px * M, y: py * M };
    let angle = num_of(o.get("angle"))?;
    let dir = P { x: js::cos(angle), y: js::sin(angle) };
    let end = P { x: start.x + dir.x * length, y: start.y + dir.y * length };
    let mut out = vec![shape_item(Obj::new().set("kind", "line").set("a", pt_value(start)).set("b", pt_value(end)), pen_plain(pen, num_ci(o, table, "AC_LinePen", 1.0)?)?)];
    let r = (num_ci(o, table, "AC_MarkerSize", 6.0)? * scale) / 2.0;
    let label = string_of(&*param_ci(o, table, "AC_MarkerText_1")?)?;
    let text = num_ci(o, table, "AC_TextSize_1", 2.5)? * scale * FONT_SIZE;
    for (at, away, wanted) in [(start, -1.0, param_ci(o, table, "AC_MarkerStart")?), (end, 1.0, param_ci(o, table, "AC_MarkerEnd")?)] {
        if matches!(&*wanted, Value::Bool(false)) || matches!(&*wanted, Value::Num(n) if *n == 0.0) {
            continue;
        }
        let c = P { x: at.x + dir.x * r * away, y: at.y + dir.y * r * away };
        out.push(shape_item(arc(c, r), pen_fill0(pen, num_ci(o, table, "AC_MarkerPen", 1.0)?)?));
        if !label.is_empty() {
            out.push(shape_item(text_shape(c, &label, text, 2.0, 3.0), pen_plain(pen, num_ci(o, table, "AC_TextPen_1", 1.0)?)?));
        }
    }
    Ok(Some(out))
}

/// sectionMarkShapes (building.ts): a section's markers along its line (the line through them, sorted by place along it,
/// with a bubble at each end) and an elevation's bubble on its own, for one group of markers.
pub fn section_marks(group: &[Value], table: &PartTable, scale: f64, pen: &dyn Fn(f64) -> R<Value>) -> R<Vec<Value>> {
    let at = |o: &Value| -> R<P> {
        let (x, y) = position_of(o)?;
        Ok(P { x: x * M, y: y * M })
    };
    let bubble = |o: &Value, c: P, out: &mut Vec<Value>| -> R<()> {
        let r = (num_exact(o, table, "AC_MarkerSize", 6.0)? * scale) / 2.0;
        out.push(shape_item(arc(c, r), pen_fill0(pen, num_exact(o, table, "AC_MarkerPen", 1.0)?)?));
        let label = string_of(&*param_exact(o, table, "AC_MarkerText_1")?)?;
        if !label.is_empty() {
            out.push(shape_item(text_shape(c, &label, num_exact(o, table, "AC_TextSize_1", 2.5)? * scale * FONT_SIZE, 2.0, 3.0), pen(num_exact(o, table, "AC_TextPen_1", 1.0)?)?));
        }
        Ok(())
    };
    let mut is_section = Vec::with_capacity(group.len());
    for o in group {
        is_section.push(crate::jsx::contains_ascii_ci(&text_or_empty(libpart_field(o, table, "name"))?, "section"));
    }
    let mut out: Vec<Value> = Vec::new();
    for (k, o) in group.iter().enumerate() {
        if !is_section[k] {
            bubble(o, at(o)?, &mut out)?;
        }
    }
    let sections: Vec<usize> = (0..group.len()).filter(|&k| is_section[k]).collect();
    if sections.len() >= 2 {
        let start = sections.iter().copied().find(|&k| !truthy(group[k].get("mirrored"))).unwrap_or(sections[0]);
        let end = sections
            .iter()
            .rev()
            .copied()
            .find(|&k| truthy(group[k].get("mirrored")) && k != start)
            .or_else(|| sections.iter().copied().find(|&k| k != start))
            .ok_or_else(|| handover("a section with no other section"))?;
        let a = at(&group[start])?;
        let b = at(&group[end])?;
        let u = P { x: b.x - a.x, y: b.y - a.y };
        let len2 = u.x * u.x + u.y * u.y;
        if len2 > 0.0 {
            let mut keyed: Vec<(f64, P)> = Vec::with_capacity(sections.len());
            for &k in &sections {
                let p = at(&group[k])?;
                let key = ((p.x - a.x) * u.x + (p.y - a.y) * u.y) / len2;
                if !key.is_finite() {
                    // the TypeScript's comparator would give NaN there, which sorts as equal: not reproduced here
                    return Err(handover("a section marker off the line's scale"));
                }
                keyed.push((key, p));
            }
            keyed.sort_by(|x, y| x.0.partial_cmp(&y.0).unwrap_or(std::cmp::Ordering::Equal));
            let line: Vec<Value> = keyed.iter().map(|(_, p)| pt_value(*p)).collect();
            let line_pen = num_exact(&group[start], table, "AC_LinePen", num_exact(&group[start], table, "AC_MarkerPen", 1.0)?)?;
            out.push(shape_item(Obj::new().set("kind", "polyline").set("points", Value::Arr(line)).set("closed", false), pen_fill0(pen, line_pen)?));
            bubble(&group[start], a, &mut out)?;
            bubble(&group[end], b, &mut out)?;
        }
    }
    Ok(out)
}

/// The pen table of the probe: [pen, attrs] pairs, looked up by the pen's number.
fn pen_table(input: &Value) -> R<Vec<(f64, Value)>> {
    let list = input.get("pens").as_arr().ok_or_else(|| handover("no pen table"))?;
    let mut out = Vec::with_capacity(list.len());
    for e in list {
        let pair = e.as_arr().ok_or_else(|| handover("a pen entry that isn't a pair"))?;
        let n = pair.first().and_then(|v| v.as_f64()).ok_or_else(|| handover("a pen number that isn't a number"))?;
        out.push((n, pair.get(1).cloned().unwrap_or(Value::Undefined)));
    }
    Ok(out)
}

/// Probe operation 434 (see the module comment).
pub fn probe(input: &Value) -> R<Value> {
    let table = pen_table(input)?;
    let pen = |n: f64| -> R<Value> {
        table.iter().find(|(k, _)| *k == n).map(|(_, v)| v.clone()).ok_or_else(|| handover("a pen the table lacks"))
    };
    let scale = input.get("scale").as_f64().ok_or_else(|| handover("no scale"))?;
    match input.get("mode").as_str() {
        Some("grid") => {
            let objects = input.get("objects").as_arr().ok_or_else(|| handover("no objects"))?;
            let mut out = Vec::with_capacity(objects.len());
            for o in objects {
                out.push(match grid_marker(o, &PartTable::default(), scale, &pen)? {
                    Some(items) => Value::Arr(items),
                    None => Value::Null,
                });
            }
            Ok(Value::Arr(out))
        }
        Some("section") => {
            let groups = input.get("groups").as_arr().ok_or_else(|| handover("no groups"))?;
            let mut out = Vec::with_capacity(groups.len());
            for g in groups {
                let members = g.as_arr().ok_or_else(|| handover("a group that isn't a list"))?;
                out.push(Value::Arr(section_marks(members, &PartTable::default(), scale, &pen)?));
            }
            Ok(Value::Arr(out))
        }
        _ => Err(handover("no mode")),
    }
}
