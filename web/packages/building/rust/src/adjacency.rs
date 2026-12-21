//! adjacencyShapes.ts's matrixDrawing and stackDrawing, step for step (the same float operations in the same order as the
//! TypeScript), module 15: op 1501 matrixDrawing(names, cells, textHeight, heightScale, widthScale) and op 1502
//! stackDrawing(titles, grandTitle, floors, textHeight, heightScale, widthScale, gapScale, showTotals). Each is one call
//! returning the whole drawing. The stack is generic over its fill (F): the TypeScript passes each space's fill as its index
//! in the list it keeps, and maps the indexes back to the fills. The areaText callback runs in the TypeScript, which passes
//! the titles (floors already in the order the stack draws them) and the grand total's title. Names and departments are
//! read as strings and their lengths are UTF-16 lengths, as the TypeScript's text.length counts them; anything that is not a
//! string, or a number where a number goes, is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

const CHAR_WIDTH: f64 = 0.62;
const H_LEFT: f64 = 1.0;
const H_CENTRE: f64 = 2.0;
const H_RIGHT: f64 = 3.0;

#[derive(Clone, Copy, Debug, PartialEq)]
struct P {
    x: f64,
    y: f64,
}

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** textWidth(text, height) = text.length * CHAR_WIDTH * height, with text.length in UTF-16 units */
fn text_width(text: &str, height: f64) -> f64 {
    (js::utf16_len(text) as f64) * CHAR_WIDTH * height
}

#[derive(Clone)]
struct Text {
    at: P,
    text: String,
    height: f64,
    h_align: f64,
}

fn text_value(t: &Text) -> Value {
    Value::from(
        Obj::new()
            .set("at", Value::from(Obj::new().set("x", t.at.x).set("y", t.at.y)))
            .set("text", t.text.as_str())
            .set("height", t.height)
            .set("hAlign", t.h_align),
    )
}

/** rings as counts with one flat list of (x, y) pairs */
fn rings(rs: &[Vec<P>]) -> (Vec<f64>, Vec<f64>) {
    let mut counts: Vec<f64> = Vec::with_capacity(rs.len());
    let mut flat: Vec<f64> = Vec::new();
    for r in rs {
        counts.push(r.len() as f64);
        for q in r {
            flat.push(q.x);
            flat.push(q.y);
        }
    }
    (counts, flat)
}

/** pairs of points as flat (x, y, x, y) quadruples */
fn pairs(ps: &[[P; 2]]) -> Vec<f64> {
    let mut flat: Vec<f64> = Vec::with_capacity(4 * ps.len());
    for [a, b] in ps {
        flat.extend_from_slice(&[a.x, a.y, b.x, b.y]);
    }
    flat
}

// ---- matrix

pub struct Cell {
    pub i: f64,
    pub j: f64,
    pub strength: f64,
}

/** matrixDrawing: a box per name and, to the right, a triangle of diamonds holding each link's strength */
fn matrix(names: &[String], cells: &[Cell], text_height: f64, height_scale: f64, width_scale: f64) -> Value {
    let n = names.len() as f64;
    let row_height = text_height * 2.0 * height_scale;
    let pad = text_height * 0.5;
    let mut widths: Vec<f64> = names.iter().map(|name| text_width(name, text_height)).collect();
    widths.push(text_height * 6.0);
    let name_width = (js::max_of(&widths) + 2.0 * pad) * width_scale;
    let half_cell = (row_height / 2.0) * width_scale;
    let row_top = |k: f64| -> f64 { -k * row_height };
    let mut boxes: Vec<Vec<P>> = Vec::new();
    let mut texts: Vec<Text> = Vec::new();
    for (i, name) in names.iter().enumerate() {
        let fi = i as f64;
        boxes.push(vec![at(0.0, row_top(fi)), at(name_width, row_top(fi)), at(name_width, row_top(fi + 1.0)), at(0.0, row_top(fi + 1.0))]);
        texts.push(Text { at: at(pad, row_top(fi) - row_height / 2.0), text: name.clone(), height: text_height, h_align: H_LEFT });
    }
    let mut lines: Vec<[P; 2]> = Vec::new();
    let mut k = 0.0;
    while k <= n {
        let start = at(name_width, row_top(k));
        if k < n {
            lines.push([start, at(name_width + (n - k) * half_cell, row_top(k) - ((n - k) * row_height) / 2.0)]);
        }
        if k > 0.0 {
            lines.push([start, at(name_width + k * half_cell, row_top(k) + (k * row_height) / 2.0)]);
        }
        k += 1.0;
    }
    for c in cells {
        texts.push(Text {
            at: at(name_width + (c.j - c.i) * half_cell, -((c.i + c.j) / 2.0 + 0.5) * row_height),
            text: js::num_to_string(c.strength),
            height: text_height,
            h_align: H_CENTRE,
        });
    }
    let (bc, bp) = rings(&boxes);
    Value::from(
        Obj::new()
            .set("boxCounts", Value::Nums(bc))
            .set("boxPts", Value::Nums(bp))
            .set("lines", Value::Nums(pairs(&lines)))
            .set("texts", Value::Arr(texts.iter().map(text_value).collect()))
            .set("width", name_width + n * half_cell)
            .set("height", n * row_height),
    )
}

// ---- stack

pub struct Space {
    pub name: String,
    pub department: String,
    pub area: f64,
    /** the space's fill as the TypeScript numbers it */
    pub fill: f64,
}

pub struct StackOpts {
    pub text_height: f64,
    pub height_scale: f64,
    pub width_scale: f64,
    pub gap_scale: f64,
    pub show_totals: bool,
}

/** byDepartment: the spaces with a department together, in the order each department is first met; the rest in order */
fn by_department(spaces: &[Space]) -> Vec<usize> {
    let mut order: HashMap<&str, usize> = HashMap::new();
    for s in spaces {
        let next = order.len();
        order.entry(s.department.as_str()).or_insert(next);
    }
    let mut idx: Vec<usize> = (0..spaces.len()).collect();
    idx.sort_by_key(|&i| (order[spaces[i].department.as_str()], i));
    idx
}

/** stackDrawing: a row for each floor (highest first, as given), its title to the left and its spaces across it */
fn stack(titles: &[String], grand_title: &str, floors: &[Vec<Space>], o: &StackOpts) -> Value {
    let th = o.text_height;
    let totals: Vec<f64> = floors.iter().map(|spaces| spaces.iter().fold(0.0, |sum, s| sum + s.area)).collect();
    let mut tw: Vec<f64> = titles.iter().map(|t| text_width(t, th)).collect();
    tw.push(if o.show_totals { text_width(grand_title, th) } else { 0.0 });
    tw.push(0.0);
    let title_width = js::max_of(&tw);
    let row_height = th * 3.0 * o.height_scale;
    let gap = th * 4.0 * o.gap_scale;
    let left = title_width + th * 2.0;
    let across = th * 60.0 * o.width_scale;
    let mut most_in: Vec<f64> = totals.clone();
    most_in.push(0.0);
    let most = js::max_of(&most_in);
    let per_area = if most > 0.0 { across / most } else { 0.0 };
    let mut seg_pts: Vec<Vec<P>> = Vec::new();
    let mut seg_fill: Vec<f64> = Vec::new();
    let mut outlines: Vec<Vec<P>> = Vec::new();
    let mut heavy: Vec<[P; 2]> = Vec::new();
    let mut thin: Vec<[P; 2]> = Vec::new();
    let mut texts: Vec<Text> = Vec::new();
    let mut top = -th * 2.0 * o.gap_scale;
    for (r, spaces) in floors.iter().enumerate() {
        let bottom = top - row_height;
        let right = left + totals[r] * per_area;
        outlines.push(vec![at(left, top), at(right, top), at(right, bottom), at(left, bottom)]);
        texts.push(Text { at: at(title_width, (top + bottom) / 2.0), text: titles[r].clone(), height: th, h_align: H_RIGHT });
        let mut x = left;
        let mut above = true;
        let mut before: Option<usize> = None;
        for si in by_department(spaces) {
            let s = &spaces[si];
            let next = x + s.area * per_area;
            seg_pts.push(vec![at(x, top), at(next, top), at(next, bottom), at(x, bottom)]);
            seg_fill.push(s.fill);
            if let Some(b) = before {
                let b = &spaces[b];
                let same = !b.department.is_empty() && b.department == s.department;
                if same {
                    thin.push([at(x, top), at(x, bottom)]);
                } else {
                    heavy.push([at(x, top), at(x, bottom)]);
                }
            }
            if text_width(&s.name, th) <= next - x {
                texts.push(Text { at: at((x + next) / 2.0, (top + bottom) / 2.0), text: s.name.clone(), height: th, h_align: H_CENTRE });
            } else {
                let y = if above { top + th } else { bottom - th };
                texts.push(Text { at: at((x + next) / 2.0, y), text: s.name.clone(), height: th, h_align: H_CENTRE });
                above = !above;
            }
            before = Some(si);
            x = next;
        }
        top = bottom - gap;
    }
    let mut height = -top - gap;
    if o.show_totals {
        texts.push(Text { at: at(title_width, -height - th * 2.0), text: grand_title.to_string(), height: th, h_align: H_RIGHT });
        height += th * 3.0;
    }
    let (oc, op) = rings(&outlines);
    let (_, sp) = rings(&seg_pts);
    Value::from(
        Obj::new()
            .set("segPts", Value::Nums(sp))
            .set("segFill", Value::Nums(seg_fill))
            .set("outlineCounts", Value::Nums(oc))
            .set("outlinePts", Value::Nums(op))
            .set("heavy", Value::Nums(pairs(&heavy)))
            .set("thin", Value::Nums(pairs(&thin)))
            .set("texts", Value::Arr(texts.iter().map(text_value).collect()))
            .set("width", left + across)
            .set("height", height),
    )
}

// ---- the wire

fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("an adjacency drawing's number is not a number")),
    }
}

fn flag(v: &Value) -> Result<bool, String> {
    v.as_bool().ok_or_else(|| to_typescript("an adjacency drawing's flag is not a boolean"))
}

fn string(v: &Value) -> Result<String, String> {
    v.as_str().map(str::to_string).ok_or_else(|| to_typescript("an adjacency drawing's text is not a string"))
}

fn strings(v: &Value) -> Result<Vec<String>, String> {
    match v {
        Value::Arr(items) => items.iter().map(string).collect(),
        _ => Err(to_typescript("an adjacency drawing's names are not a list")),
    }
}

fn items(v: &Value) -> Result<&[Value], String> {
    match v {
        Value::Arr(items) => Ok(items),
        _ => Err(to_typescript("an adjacency drawing's list is not a list")),
    }
}

/// bubbleGrid(areas, origin) in the TypeScript: each area's square ring (eight numbers each, four points), then the grid's
/// width and height. Math.max over the sides is js::max_of (NaN passes through, as in JavaScript).
fn bubble_grid(areas: &[f64], ox: f64, oy: f64) -> Value {
    let sides: Vec<f64> = areas.iter().map(|a| a.sqrt()).collect();
    let mut with_zero = sides.clone();
    with_zero.push(0.0);
    let cell = js::max_of(&with_zero) * 1.5;
    let across = (areas.len() as f64).sqrt().ceil();
    let mut rings: Vec<f64> = Vec::with_capacity(sides.len() * 8);
    for (i, &side) in sides.iter().enumerate() {
        let fi = i as f64;
        let x = ox + (fi % across) * cell + (cell - side) / 2.0;
        let y = oy - (fi / across).floor() * cell - (cell - side) / 2.0;
        rings.extend([x, y, x, y - side, x + side, y - side, x + side, y]);
    }
    Value::from(
        Obj::new()
            .set("rings", Value::Nums(rings))
            .set("width", across * cell)
            .set("height", (areas.len() as f64 / across).ceil() * cell),
    )
}

/// adjacencyShapes.ts's crossings: where the line from a to b crosses the ring's edges, as fractions along it.
fn crossings(a: P, b: P, ring: &[P]) -> Vec<f64> {
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let n = ring.len();
    let mut out = Vec::new();
    for i in 0..n {
        let (p, q) = (ring[i], ring[(i + 1) % n]);
        let (ex, ey) = (q.x - p.x, q.y - p.y);
        let under = dx * ey - dy * ex;
        if under.abs() < 1e-9 {
            continue;
        }
        let t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / under;
        let u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / under;
        if t >= 0.0 && t <= 1.0 && u >= 0.0 && u <= 1.0 {
            out.push(t);
        }
    }
    out
}

/// adjacencyShapes.ts's linkEnds: the part of a link drawn between its spaces, from where the centre line leaves the first
/// boundary to where it reaches the second; the centres themselves when the spaces overlap.
fn link_ends(a: P, ring_a: &[P], b: P, ring_b: &[P]) -> (P, P) {
    let from = crossings(a, b, ring_a).iter().fold(0.0, |m, &t| js::max(m, t));
    let to = crossings(a, b, ring_b).iter().fold(1.0, |m, &t| js::min(m, t));
    if from >= to {
        return (a, b);
    }
    let at = |t: f64| P { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    (at(from), at(to))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // matrixDrawing(names, cells, textHeight, heightScale, widthScale)
        1 => {
            let names = strings(input.at(0))?;
            let cells: Vec<Cell> = items(input.at(1))?
                .iter()
                .map(|c| -> Result<Cell, String> { Ok(Cell { i: num(c.get("i"))?, j: num(c.get("j"))?, strength: num(c.get("strength"))? }) })
                .collect::<Result<Vec<Cell>, String>>()?;
            let text_height = num(input.at(2))?;
            let height_scale = num(input.at(3))?;
            let width_scale = num(input.at(4))?;
            Ok(matrix(&names, &cells, text_height, height_scale, width_scale))
        }
        // stackDrawing(titles, grandTitle, floors, textHeight, heightScale, widthScale, gapScale, showTotals)
        2 => {
            let titles = strings(input.at(0))?;
            let grand_title = string(input.at(1))?;
            let floors: Vec<Vec<Space>> = items(input.at(2))?
                .iter()
                .map(|f| -> Result<Vec<Space>, String> {
                    items(f)?
                        .iter()
                        .map(|s| -> Result<Space, String> {
                            Ok(Space {
                                name: string(s.get("name"))?,
                                department: string(s.get("department"))?,
                                area: num(s.get("area"))?,
                                fill: num(s.get("fill"))?,
                            })
                        })
                        .collect()
                })
                .collect::<Result<Vec<Vec<Space>>, String>>()?;
            if titles.len() != floors.len() {
                return Err(to_typescript("a stack's titles and floors differ in number"));
            }
            let opts = StackOpts {
                text_height: num(input.at(3))?,
                height_scale: num(input.at(4))?,
                width_scale: num(input.at(5))?,
                gap_scale: num(input.at(6))?,
                show_totals: flag(input.at(7))?,
            };
            Ok(stack(&titles, &grand_title, &floors, &opts))
        }
        // linkEnds for every link (1504): the numbers per link (a.x, a.y, b.x, b.y, the corners of a's ring, of b's ring), then
        // every a's ring's corners and every b's, flat; the ends per link as four numbers
        4 => {
            let meta = input.at(0).nums().ok_or_else(|| to_typescript("the links are a list of numbers"))?;
            let ra = input.at(1).nums().ok_or_else(|| to_typescript("the rings are a list of numbers"))?;
            let rb = input.at(2).nums().ok_or_else(|| to_typescript("the rings are a list of numbers"))?;
            if meta.len() % 6 != 0 {
                return Err(to_typescript("each link has six numbers"));
            }
            let (mut oa, mut ob) = (0usize, 0usize);
            let mut out: Vec<f64> = Vec::with_capacity(meta.len() / 6 * 4);
            for m in meta.chunks_exact(6) {
                let a = P { x: m[0], y: m[1] };
                let b = P { x: m[2], y: m[3] };
                let (na, nb) = (m[4] as usize, m[5] as usize);
                if oa + 2 * na > ra.len() || ob + 2 * nb > rb.len() {
                    return Err(to_typescript("a link's rings run past their corners"));
                }
                let ring_a: Vec<P> = ra[oa..oa + 2 * na].chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
                let ring_b: Vec<P> = rb[ob..ob + 2 * nb].chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
                oa += 2 * na;
                ob += 2 * nb;
                let (p, q) = link_ends(a, &ring_a, b, &ring_b);
                out.extend([p.x, p.y, q.x, q.y]);
            }
            Ok(Value::Nums(out))
        }
        // bubbleGrid(areas, origin.x, origin.y)
        3 => {
            let areas = input.at(0).nums().ok_or_else(|| to_typescript("the areas are a list of numbers"))?;
            let ox = num(input.at(1))?;
            let oy = num(input.at(2))?;
            Ok(bubble_grid(&areas, ox, oy))
        }
        _ => Err(format!("no operation {own}")),
    }
}
