//! @rodeo.build/vwx's drawing helpers in Rust: the pure functions the 2D writers (SVG, PDF, DXF) and the rest share,
//! ported step for step from ../../src so they give the TypeScript's values to the bit (packages/RUST.md). Built to
//! WebAssembly as ../vwx.wasm (`npx tsx scripts/rust.ts build vwx`). Nothing routes through it yet: the TypeScript keeps
//! calling its own helpers, and the probe operations below put each helper to the check (src/vwxHelpersWasm.check.ts).
//!
//! Probe operations (the input is an array, its items the helper's arguments in order):
//!   0  arcPoint(c, rx, ry, deg)                         bounds.ts          -> Pt
//!   1  shapeBounds(shape)                               bounds.ts          -> BBox | null
//!   2  shownBounds(shape, clip)                         bounds.ts          -> BBox | null
//!   3  unionBounds(boxes)                               bounds.ts          -> BBox | null
//!   4  applyAffine(m, p)                                encode.ts          -> Pt
//!   5  composeAffine(outer, inner)                      encode.ts          -> Affine
//!   6  drawsPen(attrs)                                  attrs.ts           -> boolean
//!   7  fillPatternBits(pattern)                         attrs.ts          -> number[] | null
//!   8  mixByBits(fore, back, bits)                      attrs.ts          -> string
//!   9  hatchFamilies(hatch, map, box, k)                hatchLines.ts      -> HatchFamily[]
//!  10  hatchStrokes(hatch, map, rings, k, max?)         hatchLines.ts      -> {family, segments, capped}[]
//!  11  markerPaths(shape, markers, k)                   markers.ts         -> MarkerPath[]
//!  12  textBaselines(shape)                             geometry.ts        -> {size, angle, hAlign, lines} | null
//!  13  textFillCorners(shape)                           vwxTextFill.ts     -> Pt[] | null
//!  14  textIsFilled(fillPattern, nested)                vwxTextFill.ts     -> boolean
//!  15  shadowOffset(shadow, k)                          shadow.ts          -> {x, y}
//!  16  placedPlanLines(obj)                             planLines.ts      -> Float64Array | undefined
//!  17  isNarrowFont(name)                               fonts.ts           -> boolean
//!  18  isHoleOf(obj, parent)                            holes.ts           -> boolean
//!  19  holesOf(parent, children)                        holes.ts           -> ObjectInfo[]
//!  20  childrenByParent(objects)                        holes.ts           -> Map<string, ObjectInfo[]>
//!  21  shape(shape)                                     types.ts           -> Shape (from_value, then to_value)

pub mod affine;
pub mod attrs;
pub mod bounds;
pub mod fonts;
pub mod hatch_lines;
pub mod holes;
pub mod markers;
pub mod plan_lines;
pub mod shadow;
pub mod text_fill;
pub mod text_lines;
pub mod types;

use affine::{apply_affine, compose_affine};
use attrs::{draws_pen, fill_pattern_bits, mix_by_bits};
use bounds::{arc_point, shape_bounds, shown_bounds, union_bounds};
use hatch_lines::{hatch_families, hatch_strokes, HatchFamily, HatchStroke, MAX_HATCH_SEGMENTS};
use markers::{marker_paths, MarkerPath};
use rodeo_format::{Obj, Value};
use text_fill::{text_fill_corners, text_is_filled};
use text_lines::text_baselines;
use types::{field, items, num, opt_num, Affine, Attributes, BBox, DropShadow, FillMapping, HatchFill, LineMarkers, Pt, Shape};

fn arg(input: &Value, i: usize) -> &Value {
    input.at(i)
}

fn opt_bbox(b: Option<BBox>) -> Value {
    match b {
        Some(b) => b.to_value(),
        None => Value::Null,
    }
}

fn opt_map(v: &Value) -> Option<FillMapping> {
    match v {
        Value::Undefined | Value::Null => None,
        _ => Some(FillMapping::from_value(v)),
    }
}

fn family_value(f: &HatchFamily) -> Value {
    Obj::new()
        .set("color", f.color)
        .set("weight", f.weight)
        .set("base", f.base.to_value())
        .set("offset", f.offset.to_value())
        .set("dir", f.dir.to_value())
        .set("period", f.period)
        .set("on", f.on)
        .into()
}

fn segments_value(segments: &[[Pt; 2]]) -> Value {
    Value::Arr(segments.iter().map(|[a, b]| Value::Arr(vec![a.to_value(), b.to_value()])).collect())
}

fn marker_value(p: &MarkerPath) -> Value {
    match p {
        MarkerPath::Polygon { points } => Obj::new().set("kind", "polygon").set("points", Value::Arr(points.iter().map(|q| q.to_value()).collect())).into(),
        MarkerPath::Circle { center, r } => Obj::new().set("kind", "circle").set("center", center.to_value()).set("r", *r).into(),
        MarkerPath::Segment { a, b } => Obj::new().set("kind", "segment").set("a", a.to_value()).set("b", b.to_value()).into(),
    }
}

fn rings_of(v: &Value) -> Vec<Vec<Pt>> {
    items(v).iter().map(|r| items(r).iter().map(Pt::from_value).collect()).collect()
}

/// The module's operations, for @rodeo.build/format's wasm.ts: see the list above.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let out = match op {
        0 => {
            let c = Pt::from_value(arg(&input, 0));
            arc_point(c, num(arg(&input, 1)), num(arg(&input, 2)), num(arg(&input, 3))).to_value()
        }
        1 => opt_bbox(shape_bounds(&Shape::from_value(arg(&input, 0)))),
        2 => {
            let shape = Shape::from_value(arg(&input, 0));
            let clip = match arg(&input, 1) {
                Value::Undefined | Value::Null => None,
                c => Some(BBox::from_value(c)),
            };
            opt_bbox(shown_bounds(&shape, clip))
        }
        3 => {
            let boxes: Vec<BBox> = items(arg(&input, 0)).iter().map(BBox::from_value).collect();
            opt_bbox(union_bounds(&boxes))
        }
        4 => apply_affine(&Affine::from_value(arg(&input, 0)), Pt::from_value(arg(&input, 1))).to_value(),
        5 => compose_affine(&Affine::from_value(arg(&input, 0)), &Affine::from_value(arg(&input, 1))).to_value(),
        6 => {
            let a = match arg(&input, 0) {
                Value::Undefined | Value::Null => None,
                v => Some(Attributes::from_value(v)),
            };
            Value::Bool(draws_pen(a.as_ref()))
        }
        7 => match fill_pattern_bits(num(arg(&input, 0))) {
            Some(bits) => Value::Nums(bits),
            None => Value::Null,
        },
        8 => {
            let bits = arg(&input, 2).nums().ok_or("mixByBits: bits are not numbers")?;
            Value::Str(mix_by_bits(arg(&input, 0).as_str().unwrap_or(""), arg(&input, 1).as_str().unwrap_or(""), &bits)?)
        }
        9 => {
            let hatch = HatchFill::from_value(arg(&input, 0));
            let map = opt_map(arg(&input, 1));
            let b = BBox::from_value(arg(&input, 2));
            Value::Arr(hatch_families(&hatch, map.as_ref(), &b, num(arg(&input, 3))).iter().map(family_value).collect())
        }
        10 => {
            let hatch = HatchFill::from_value(arg(&input, 0));
            let map = opt_map(arg(&input, 1));
            let rings = rings_of(arg(&input, 2));
            let refs: Vec<&[Pt]> = rings.iter().map(|r| r.as_slice()).collect();
            let max = opt_num(arg(&input, 4)).unwrap_or(MAX_HATCH_SEGMENTS);
            let strokes: Vec<HatchStroke> = hatch_strokes(&hatch, map.as_ref(), &refs, num(arg(&input, 3)), max);
            Value::Arr(
                strokes
                    .iter()
                    .map(|s| {
                        Obj::new()
                            .set("family", family_value(&s.family))
                            .set("segments", segments_value(&s.segments))
                            .set("capped", s.capped)
                            .into()
                    })
                    .collect(),
            )
        }
        11 => {
            let shape = Shape::from_value(arg(&input, 0));
            let markers = LineMarkers::from_value(arg(&input, 1));
            Value::Arr(marker_paths(&shape, &markers, num(arg(&input, 2))).iter().map(marker_value).collect())
        }
        12 => match text_baselines(&Shape::from_value(arg(&input, 0))) {
            Some(t) => Obj::new()
                .set("size", t.size)
                .set("angle", t.angle)
                .set("hAlign", t.h_align)
                .set(
                    "lines",
                    Value::Arr(t.lines.iter().map(|l| Obj::new().set("text", l.text.as_str()).set("at", l.at.to_value()).into()).collect()),
                )
                .into(),
            None => Value::Null,
        },
        13 => match text_fill_corners(&Shape::from_value(arg(&input, 0))) {
            Some(c) => Value::Arr(c.iter().map(|p| p.to_value()).collect()),
            None => Value::Null,
        },
        14 => {
            let nested = matches!(arg(&input, 1), Value::Bool(true));
            Value::Bool(text_is_filled(num(arg(&input, 0)), nested))
        }
        15 => shadow::shadow_offset(&DropShadow::from_value(arg(&input, 0)), num(arg(&input, 1))).to_value(),
        16 => {
            let obj = arg(&input, 0);
            let lines = match field(obj, "planLines") {
                Value::Undefined => None,
                v => Some(v.nums().ok_or("planLines are not numbers")?),
            };
            let place = match field(obj, "planPlace") {
                Value::Undefined | Value::Null => None,
                p => Some(Affine::from_value(p)),
            };
            match plan_lines::placed_plan_lines(lines.as_deref(), place.as_ref()) {
                Some(v) => Value::F64s(v),
                None => Value::Undefined,
            }
        }
        17 => {
            let name = match arg(&input, 0) {
                Value::Str(s) => Some(s.as_str()),
                _ => None,
            };
            Value::Bool(fonts::is_narrow_font(name))
        }
        18 => Value::Bool(holes::is_hole_of(arg(&input, 0), arg(&input, 1))),
        19 => Value::Arr(holes::holes_of(arg(&input, 0), arg(&input, 1))),
        20 => holes::children_by_parent(arg(&input, 0)),
        21 => Shape::from_value(arg(&input, 0)).to_value(),
        _ => return Err(format!("no operation {op}")),
    };
    Ok(out)
}

rodeo_format::exports!(call);
