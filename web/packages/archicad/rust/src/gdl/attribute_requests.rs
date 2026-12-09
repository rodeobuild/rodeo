//! attributeRequests.ts in Rust, step for step (slice F2a): the REQUESTs a part makes of the project's attributes, answered
//! from the file's own attributes (as attributes.rs reads them, here as the tree of Values the crate gives them): a complex
//! profile's components, box and outline, and a building material's surface. contour_points divides a contour's arcs; an
//! arc turns at most once (one past a full turn, or not a number, is drawn as its chord: the TypeScript's fix for a junk angle).

use super::functions::{RequestHost, RequestIo};
use super::runtime::{new_array, num, str_of, Value};
use crate::jsx;
use rodeo_format::js;
use rodeo_format::Value as Tree;
use std::collections::HashMap;

/// The step of an arc's division: 10 degrees (GDL's default resolution of 36).
const ARC_STEP: f64 = std::f64::consts::PI / 18.0;

/// A point of a contour.
#[derive(Clone, Copy)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

/// An arc of a contour: it runs from points[from] to points[from + 1], with its signed central angle in radians.
#[derive(Clone, Copy)]
pub struct Arc {
    pub from: f64,
    pub angle: f64,
}

/// A contour: its points (closed: the last repeats the first) and its arcs.
pub struct Contour {
    pub points: Vec<Point>,
    pub arcs: Vec<Arc>,
}

pub struct ProfilePart {
    pub building_material: f64,
    pub fill: f64,
    pub fill_pen: f64,
    pub fill_background_pen: f64,
    /// the first is the outline, any others holes
    pub contours: Vec<Contour>,
}

pub struct Profile {
    pub index: f64,
    pub parts: Vec<ProfilePart>,
}

/// The attributes the REQUESTs read: the profiles, and each building material's index and surface.
pub struct Attributes {
    pub profiles: Vec<Profile>,
    pub building_materials: Vec<(f64, f64)>,
}

fn number_of(v: &Tree, key: &str) -> f64 {
    v.get(key).as_f64().unwrap_or(f64::NAN)
}

fn items_of(v: &Tree, key: &str) -> Vec<Tree> {
    match v.get(key) {
        Tree::Arr(items) => items.clone(),
        _ => Vec::new(),
    }
}

impl Attributes {
    /// The attributes as the attribute reader gives them: the object with `profiles` and `buildingMaterials` (the Value of
    /// read_attributes), each item read by its keys.
    pub fn from_tree(v: &Tree) -> Attributes {
        let profiles = items_of(v, "profiles").iter().map(profile_of).collect();
        let building_materials = items_of(v, "buildingMaterials").iter().map(|b| (number_of(b, "index"), number_of(b, "surface"))).collect();
        Attributes { profiles, building_materials }
    }
}

fn profile_of(p: &Tree) -> Profile {
    Profile { index: number_of(p, "index"), parts: items_of(p, "parts").iter().map(part_of).collect() }
}

fn part_of(p: &Tree) -> ProfilePart {
    ProfilePart {
        building_material: number_of(p, "buildingMaterial"),
        fill: number_of(p, "fill"),
        fill_pen: number_of(p, "fillPen"),
        fill_background_pen: number_of(p, "fillBackgroundPen"),
        contours: items_of(p, "contours").iter().map(contour_of).collect(),
    }
}

fn contour_of(c: &Tree) -> Contour {
    Contour {
        points: items_of(c, "points").iter().map(|p| Point { x: number_of(p, "x"), y: number_of(p, "y") }).collect(),
        arcs: items_of(c, "arcs").iter().map(|a| Arc { from: number_of(a, "from"), angle: number_of(a, "angle") }).collect(),
    }
}

/// A contour's points with its arcs divided, closed as it is stored (the last repeats the first).
pub fn contour_points(c: &Contour) -> Vec<Point> {
    // Map(arcs by from): a key set twice keeps its place and takes the later value
    let mut angles: HashMap<u64, f64> = HashMap::new();
    for a in &c.arcs {
        angles.insert(js::map_key(a.from), a.angle);
    }
    let mut out = Vec::with_capacity(c.points.len());
    for (i, &p) in c.points.iter().enumerate() {
        out.push(p);
        let Some(&q) = c.points.get(i + 1) else { continue };
        let Some(&angle) = angles.get(&js::map_key(i as f64)) else { continue };
        // an arc turns at most once: one past a full turn (or not a number) is drawn as its chord
        if !(angle.abs() >= 1e-9 && angle.abs() <= 2.0 * std::f64::consts::PI) {
            continue;
        }
        let dx = q.x - p.x;
        let dy = q.y - p.y;
        if js::hypot2(dx, dy) < 1e-12 {
            continue;
        }
        // the centre lies off the chord's middle, to the left for a counter-clockwise arc under a half turn
        let k = 0.5 / js::tan(angle / 2.0);
        let cx = (p.x + q.x) / 2.0 - dy * k;
        let cy = (p.y + q.y) / 2.0 + dx * k;
        let r = js::hypot2(p.x - cx, p.y - cy);
        let a0 = js::atan2(p.y - cy, p.x - cx);
        let n = js::max(1.0, (angle.abs() / ARC_STEP).ceil());
        let mut j = 1.0;
        while j < n {
            let t = a0 + (angle * j) / n;
            out.push(Point { x: cx + r * js::cos(t), y: cy + r * js::sin(t) });
            j += 1.0;
        }
    }
    out
}

/// A profile part's rows for Profile_default_geometry: x, y, 1, 1, status for each point; a contour's last point has status -1.
fn part_rows(contours: &[Contour]) -> Vec<f64> {
    let mut rows = Vec::new();
    for c in contours {
        let pts = contour_points(c);
        for (i, p) in pts.iter().enumerate() {
            let status = if i + 1 == pts.len() { -1.0 } else { 0.0 };
            rows.extend_from_slice(&[p.x, p.y, 1.0, 1.0, status]);
        }
    }
    rows
}

fn rows_of(p: &Profile) -> Vec<Vec<f64>> {
    p.parts.iter().map(|part| part_rows(&part.contours)).collect()
}

fn list_of_nums(data: Vec<f64>) -> Value {
    new_array(data.into_iter().map(Value::Num).collect(), true)
}

/// The attribute REQUESTs over one file's attributes: the host the interpreter asks first.
pub struct AttributeRequests {
    profiles: Vec<Profile>,
    /// the profile's position by its index (the last with that index wins, as a Map does)
    profile_at: HashMap<u64, usize>,
    /// the surface of each building material by its index (the last wins)
    surface_of: HashMap<u64, f64>,
}

/// attributeRequests(at): the host over the attributes.
pub fn attribute_requests(at: Attributes) -> AttributeRequests {
    let mut profile_at = HashMap::new();
    for (i, p) in at.profiles.iter().enumerate() {
        profile_at.insert(js::map_key(p.index), i);
    }
    let mut surface_of = HashMap::new();
    for (index, surface) in &at.building_materials {
        surface_of.insert(js::map_key(*index), *surface);
    }
    AttributeRequests { profiles: at.profiles, profile_at, surface_of }
}

impl AttributeRequests {
    /// profiles.get(Math.round(num(arg)))
    fn profile(&self, arg: &Value) -> Option<&Profile> {
        self.profile_at.get(&js::map_key(js::round(num(arg)))).map(|&i| &self.profiles[i])
    }
}

impl RequestHost for AttributeRequests {
    fn answer(&self, name: &[u16], arg: &Value, io: &mut dyn RequestIo) -> Option<f64> {
        let key = String::from_utf16(&jsx::to_upper(name)).unwrap_or_default();
        match key.as_str() {
            "PROFILE_COMPONENTS" => {
                let p = self.profile(arg)?;
                let types = list_of_nums(p.parts.iter().map(|_| 0.0).collect());
                io.outs(&[Some(Value::Num(p.parts.len() as f64)), Some(types)]);
                Some(2.0)
            }
            "PROFILE_DEFAULT_BOUNDINGBOX" => {
                let p = self.profile(arg)?;
                let mut xs = Vec::new();
                let mut ys = Vec::new();
                for r in rows_of(p) {
                    for i in (0..r.len()).step_by(5) {
                        xs.push(r[i]);
                        ys.push(r[i + 1]);
                    }
                }
                if xs.is_empty() {
                    return None;
                }
                io.outs(&[
                    Some(Value::Num(js::min_of(&xs))),
                    Some(Value::Num(js::min_of(&ys))),
                    Some(Value::Num(js::max_of(&xs))),
                    Some(Value::Num(js::max_of(&ys))),
                ]);
                Some(4.0)
            }
            "PROFILE_DEFAULT_GEOMETRY" => {
                let p = self.profile(arg)?;
                let r = rows_of(p);
                // each part's point count (its length / 5), then the rows of every part in order
                let mut data: Vec<f64> = r.iter().map(|x| (x.len() / 5) as f64).collect();
                for x in &r {
                    data.extend_from_slice(x);
                }
                io.outs(&[Some(list_of_nums(data))]);
                Some(1.0)
            }
            "PROFILE_COMPONENT_INFO" => {
                // the profile is looked up, then the part number is read (the TypeScript reads it before it checks the profile)
                let p = self.profile(arg);
                let k = js::round(num(&io.input(0)));
                let (p, part) = match p {
                    Some(p) => (p, js::index_of(k - 1.0, p.parts.len()).map(|i| &p.parts[i])?),
                    None => return None,
                };
                let field = String::from_utf16(&jsx::to_lower(&jsx::trim(&str_of(&io.input(1))))).unwrap_or_default();
                let surface = self.surface_of.get(&js::map_key(part.building_material)).copied().unwrap_or(0.0);
                let value = match field.as_str() {
                    "gs_profile_bmat" => Value::Num(part.building_material),
                    "gs_profile_surface" => Value::Num(surface),
                    "gs_profile_comp_surfaces" => {
                        let n = rows_of(p)[k as usize - 1].len() / 5;
                        list_of_nums(vec![surface; n])
                    }
                    "gs_profile_fill" => Value::Num(part.fill),
                    "gs_profile_fillpen" => Value::Num(part.fill_pen),
                    "gs_profile_bkgpen" => Value::Num(part.fill_background_pen),
                    _ => return None,
                };
                io.outs(&[None, None, Some(value)]);
                Some(1.0)
            }
            "BUILDING_MATERIAL_INFO" => {
                let surface = *self.surface_of.get(&js::map_key(js::round(num(arg))))?;
                let field = String::from_utf16(&jsx::to_lower(&jsx::trim(&str_of(&io.input(0))))).unwrap_or_default();
                if field != "gs_bmat_surface" {
                    return None;
                }
                io.outs(&[None, Some(Value::Num(surface))]);
                Some(1.0)
            }
            _ => None,
        }
    }
}
