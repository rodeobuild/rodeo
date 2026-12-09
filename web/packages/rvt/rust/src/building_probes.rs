//! Probes 72 to 99 of rvtBuilding.ts's exported helpers, each called with its arguments as the TypeScript takes them (the
//! check compares each with the TypeScript function). Each returns what the TypeScript function returns, in the same shape.

use crate::building::{self, jn, list, nz, pt_of, pt_value, property, reading_note, str_or, Build};
use crate::building_stand as stand;
use crate::building_voids as voids;
use crate::openings;
use rodeo_format::{js, Obj, Value};

fn pair_list(v: &Value) -> Vec<(f64, f64)> {
    list(v).iter().map(|p| (jn(&building::pair_item(p, 0)), jn(&building::pair_item(p, 1)))).collect()
}

fn faces_value(faces: Vec<Vec<f64>>) -> Value {
    Value::from(faces)
}

/// The output of op 72 .. 99 for `op`, or None for an op this file does not answer.
pub fn probe(op: u32, input: &Value) -> Option<Result<Value, String>> {
    let a = |i: usize| input.at(i);
    Some(Ok(match op {
        // gridDrawing(grids, categories): { drawing, notes, categories }
        72 => {
            let mut categories = list(a(1));
            let mut notes = Vec::new();
            let drawing = building::grid_drawing(a(0), &mut categories, &mut notes);
            Obj::new().set("drawing", Value::Arr(drawing)).set("notes", Value::Arr(notes.into_iter().map(Value::Str).collect())).set("categories", Value::Arr(categories)).into()
        }
        // storeysOf(model, levels): [{ name, elevation_feet }]
        73 => Value::Arr(
            building::storeys_of(a(0), a(1))
                .into_iter()
                .map(|(name, elev)| Obj::new().set("name", name).set("elevation_feet", elev).into())
                .collect(),
        ),
        // entourage(name, ex): "tree" | "person" | "vehicle" | null
        74 => {
            let ex = if building::truthy(a(1)) { Some([jn(a(1).get("width_feet")), jn(a(1).get("depth_feet")), jn(a(1).get("height_feet"))]) } else { None };
            match building::entourage(&str_or(a(0), ""), ex) {
                Some(k) => Value::Str(k.into()),
                None => Value::Null,
            }
        }
        // voidRays(bodies, ring, shrink): { rays, hits }
        75 => {
            let ring = pair_list(a(1));
            let (rays, hits) = voids::void_rays(&list(a(0)), &ring, jn(a(2)));
            Obj::new().set("rays", rays as f64).set("hits", hits as f64).into()
        }
        // cutVoids(...): { voids, slabs, objects }
        76 => {
            let ents = list(a(0));
            let mut slabs: Vec<Obj> = list(a(1)).iter().map(obj_of).collect();
            let mut objects: Vec<Obj> = list(a(2)).iter().map(obj_of).collect();
            let slab_of = map_of(a(3));
            let object_of = map_of(a(4));
            let wall_of = map_of(a(5));
            let max = jn(a(6));
            let mut b = Build::bare(&ents, &UNDEF_VALUE, max);
            b.slabs = std::mem::take(&mut slabs);
            b.objects = std::mem::take(&mut objects);
            b.slab_of = slab_of;
            b.object_of = object_of;
            b.wall_of = wall_of;
            let out = voids::cut_voids(&ents, &mut b);
            Obj::new()
                .set("voids", Value::Arr(out.iter().map(|r| r.to_value()).collect()))
                .set("slabs", Value::Arr(b.slabs.drain(..).map(Value::from).collect()))
                .set("objects", Value::Arr(b.objects.drain(..).map(Value::from).collect()))
                .into()
        }
        // prismTriangles(ring, z0, z1): numbers
        77 => Value::Nums(voids::prism_triangles(&pair_list(a(0)), jn(a(1)), jn(a(2)))),
        // standInPerson(w, d, h): [{ faces, color }]
        78 => bodies_value(stand::person(jn(a(0)), jn(a(1)), jn(a(2)))),
        // standInCar(l, w, h)
        79 => bodies_value(stand::car(jn(a(0)), jn(a(1)), jn(a(2)))),
        // standInTree(bodies): [{ faces, color }] or null
        80 => match stand::tree(&list(a(0))) {
            Some(b) => Value::Arr(b),
            None => Value::Null,
        },
        // panelIn(o, wall): [body]
        81 => Value::Arr(vec![building::panel_in(&obj_of(a(0)), &obj_of(a(1)))]),
        // splitName(name): [family, type, id]
        82 => {
            let [f, t, i] = building::split_name(&str_or(a(0), ""));
            Value::Arr(vec![Value::Str(f), Value::Str(t), Value::Str(i)])
        }
        // elementId(e)
        83 => Value::Str(building::element_id(a(0))),
        // imperial(ents)
        84 => Value::Bool(building::imperial(&list(a(0)))),
        // packed(c)
        85 => building::packed(jn(a(0))),
        // property(name, v) | null
        86 => property(&str_or(a(0), "undefined"), a(1)).unwrap_or(Value::Null),
        // profileOutline(p, w, d): points | null
        87 => match building::profile_outline(a(0), jn(a(1)), jn(a(2))) {
            Some(pts) => Value::Arr(pts.into_iter().map(|(x, y)| Value::Nums(vec![x, y])).collect()),
            None => Value::Null,
        },
        // componentsOf(e, sets, thickness): { components } or {}
        88 => match building::components_of(a(0), a(1), jn(a(2))) {
            Some(c) => Obj::new().set("components", c).into(),
            None => Obj::new().into(),
        },
        // planBox(bodies): { x0, y0, x1, y1 } | null
        89 => match building::plan_box(&list(a(0))) {
            Some((x0, y0, x1, y1)) => Obj::new().set("x0", x0).set("y0", y0).set("x1", x1).set("y1", y1).into(),
            None => Value::Null,
        },
        // roomNames(e, sets): { number, name }
        90 => {
            let owned = list(a(1));
            let sets: Vec<&Value> = owned.iter().collect();
            let sets_ref: Option<&[&Value]> = if owned.is_empty() && matches!(a(1), Value::Undefined) { None } else { Some(sets.as_slice()) };
            let (number, name) = building::room_names(a(0), sets_ref);
            Obj::new().set("number", number.as_str()).set("name", name.as_str()).into()
        }
        // coveredInPlan(tris, p)
        91 => Value::Bool(voids::covered_in_plan(&openings::nums_of(a(0)), pt_of(a(1)))),
        // inRing(p, ring)
        92 => Value::Bool(voids::in_ring(pt_of(a(0)), &pair_pts(a(1)))),
        // ringInside(ring, outer)
        93 => Value::Bool(voids::ring_inside(&pair_pts(a(0)), &pair_pts(a(1)))),
        // voidOutline(host, outline): [{ x, y }]
        94 => Value::Arr(voids::void_outline(a(0), &list(a(1))).into_iter().map(|(x, y)| pt_value(x, y)).collect()),
        // levelsClash(levels)
        95 => Value::Bool(building::levels_clash(&list(a(0)))),
        // title(s)
        96 => match building::title(&str_or(a(0), "")) {
            Ok(t) => Value::Str(t),
            Err(_) => return Some(Err(rodeo_format::wasm::to_typescript("a class name that is not ASCII"))),
        },
        // prism(ring, z0, z1): faces
        97 => faces_value(stand::prism(&pair_list(a(0)), jn(a(1)), jn(a(2)))),
        // ellipse(cx, cy, rx, ry, n): [[x, y]]
        98 => Value::Arr(stand::ellipse(jn(a(0)), jn(a(1)), jn(a(2)), jn(a(3)), nz(a(4)) as usize).into_iter().map(|(x, y)| Value::Nums(vec![x, y])).collect()),
        // READING_NOTE.test(name)
        99 => Value::Bool(reading_note(&str_or(a(0), "undefined"))),
        _ => return None,
    }))
}

static UNDEF_VALUE: Value = Value::Undefined;

/// An object's keys and values as an Obj (a record of the Value list).
fn obj_of(v: &Value) -> Obj {
    match v {
        Value::Obj(kv) => Obj(kv.clone()),
        _ => Obj::new(),
    }
}

/// A Map of number keys to numbers (a slab or object index by entity).
fn map_of(v: &Value) -> std::collections::HashMap<u64, usize> {
    let mut out = std::collections::HashMap::new();
    for (k, val) in v.entries() {
        if let (Value::Num(k), Value::Num(val)) = (k, val) {
            out.insert(js::map_key(*k), *val as usize);
        }
    }
    out
}

fn pair_pts(v: &Value) -> Vec<(f64, f64)> {
    pair_list(v)
}

/// `[{ faces, color }]` for a stand-in's bodies.
fn bodies_value(parts: Vec<(Vec<Vec<f64>>, Value)>) -> Value {
    Value::Arr(parts.into_iter().map(|(f, c)| Obj::new().set("faces", Value::from(f)).set("color", c).into()).collect())
}
