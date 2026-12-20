//! ../src/stepViews.ts in Rust: a STEP file's saved views, read from its text. A saved view is a MODEL_GEOMETRIC_VIEW joining a
//! DRAUGHTING_MODEL and a CAMERA_MODEL_D3, followed by its camera's frame, view volume and window (CAx-IF PMI RP 4.1, section
//! 9.4.2 and 9.4.2.6); the views' annotation classes are put on each occurrence by the models that show it (shownInOf and
//! pmiClassesOf). The arithmetic is the TypeScript's, step for step.

use crate::layers::{is, refs_of, strings_of, Ents, Layers, Stmt};
use crate::pmi::{is_occurrence, parts_of, Skipped};
use crate::tess::{subs_of, values_of, Arg};
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use std::collections::{HashMap, HashSet};

/// The class of the annotations no saved view shows, in a file whose views show some.
pub const PMI_IN_NO_VIEW: &str = "PMI-Not in a view";

type V3 = [f64; 3];

/// A camera's view frustum in millimetres: the window's edges on the view plane, and the near distance.
#[derive(Clone, Debug, PartialEq)]
pub struct Frustum {
    pub left: f64,
    pub right: f64,
    pub bottom: f64,
    pub top: f64,
    pub near: f64,
}

/// A camera as a view (MeshView without its name).
#[derive(Clone, Debug, PartialEq)]
pub struct CameraView {
    pub projection: &'static str,
    pub location: V3,
    pub direction: V3,
    pub up: V3,
    pub right: V3,
    pub frustum: Frustum,
    pub target: V3,
}

/// A view as the reader gives it: the name, the camera, the draughting model it shows (its entity number and its name) when it
/// names one, and the annotation classes it shows and hides once the classes are made (pmiClassesOf).
#[derive(Clone, Debug, PartialEq)]
pub struct MeshViewOut {
    pub name: String,
    pub view: CameraView,
    pub model: Option<(f64, String)>,
    pub classes: Option<Vec<(String, &'static str)>>,
}

/// An orthonormal frame: an AXIS2_PLACEMENT_3D's origin and axes.
#[derive(Clone, Copy, Debug)]
struct Frame {
    o: V3,
    x: V3,
    y: V3,
    z: V3,
}

/// A window's edges on the view plane.
#[derive(Clone, Copy, Debug)]
struct Window {
    left: f64,
    right: f64,
    bottom: f64,
    top: f64,
}

fn unit(v: V3) -> V3 {
    let n = js::hypot3(v[0], v[1], v[2]);
    if n == 0.0 {
        [0.0, 0.0, 0.0]
    } else {
        [v[0] / n, v[1] / n, v[2] / n]
    }
}

fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn ends_with(b: &[u8], s: &str) -> bool {
    b.ends_with(s.as_bytes())
}

fn ref_at(v: &[Arg], i: usize) -> Option<f64> {
    match v.get(i) {
        Some(Arg::Ref(r)) => Some(*r),
        _ => None,
    }
}

fn first_string(args: &[u8]) -> String {
    strings_of(args).first().map(|s| js::latin1(s)).unwrap_or_default()
}

/// `s.trim()` of a JavaScript string.
fn trim_str(s: &str) -> String {
    js::trim(s).to_string()
}

/// A draughting model's own attributes: the entity itself, or for a complex instance that is a DRAUGHTING_MODEL among other types,
/// its REPRESENTATION part (draughtingModelOf).
fn draughting_model_of(e: Option<Stmt>) -> Option<Stmt> {
    let e = e?;
    if !e.ty.is_empty() {
        return if ends_with(e.ty, "DRAUGHTING_MODEL") { Some(e) } else { None };
    }
    let parts = subs_of(e.args);
    if parts.iter().any(|p| ends_with(p.ty, "DRAUGHTING_MODEL")) {
        parts.into_iter().find(|p| is(p.ty, "REPRESENTATION"))
    } else {
        None
    }
}

/// The three numbers of a CARTESIAN_POINT or DIRECTION, or None (tripleOf); two numbers get a zero third.
fn triple_of(e: Option<&Stmt>) -> Option<V3> {
    let e = e?;
    if !(is(e.ty, "CARTESIAN_POINT") || is(e.ty, "DIRECTION")) {
        return None;
    }
    let list = match values_of(e.args).into_iter().nth(1) {
        Some(Arg::List(items)) => items,
        _ => return None,
    };
    let mut n: Vec<f64> = list
        .iter()
        .map(|x| match x {
            Arg::Num(v) => *v,
            _ => f64::NAN,
        })
        .collect();
    if n.len() == 2 {
        n.push(0.0);
    }
    if n.len() == 3 && n.iter().all(|c| c.is_finite()) {
        Some([n[0], n[1], n[2]])
    } else {
        None
    }
}

/// An AXIS2_PLACEMENT_3D's origin and axes, an omitted axis taken as z and an omitted reference direction as x (frameOf).
fn frame_of(ents: &Ents, id: f64) -> Option<Frame> {
    let e = ents.get(id).copied()?;
    if !is(e.ty, "AXIS2_PLACEMENT_3D") {
        return None;
    }
    let v = values_of(e.args);
    let o = triple_of(ents.get(ref_at(&v, 1)?))?;
    let z = unit(ref_at(&v, 2).and_then(|a| triple_of(ents.get(a))).unwrap_or([0.0, 0.0, 1.0]));
    let mut r = ref_at(&v, 3).and_then(|a| triple_of(ents.get(a))).unwrap_or([1.0, 0.0, 0.0]);
    // the reference direction made square to the axis (ISO 10303-42's first_proj_axis); one along the axis gives another
    let along = r[0] * z[0] + r[1] * z[1] + r[2] * z[2];
    r = [r[0] - along * z[0], r[1] - along * z[1], r[2] - along * z[2]];
    if js::hypot3(r[0], r[1], r[2]) < 1e-12 {
        r = if z[0].abs() < 0.9 { cross([0.0, 1.0, 0.0], z) } else { cross(z, [0.0, 0.0, 1.0]) };
    }
    let x = unit(r);
    Some(Frame { o, x, y: cross(z, x), z })
}

/// The view window's edges, from a PLANAR_BOX: its placement's location is its lower left corner (windowOf).
fn window_of(ents: &Ents, id: f64) -> Option<Window> {
    let e = ents.get(id).copied()?;
    if !is(e.ty, "PLANAR_BOX") {
        return None;
    }
    let v = values_of(e.args);
    let (sx, sy) = match (v.get(1), v.get(2)) {
        (Some(Arg::Num(a)), Some(Arg::Num(b))) => (*a, *b),
        _ => return None,
    };
    if sx <= 0.0 || sy <= 0.0 {
        return None;
    }
    // a 2D or 3D placement: its location is the corner (a rotated window is read unturned)
    let place = ref_at(&v, 3).and_then(|p| ents.get(p).copied());
    let at = match place {
        Some(p) if is(p.ty, "AXIS2_PLACEMENT_2D") || is(p.ty, "AXIS2_PLACEMENT_3D") => {
            triple_of(ents.get(refs_of(p.args).first().copied().unwrap_or(-1.0)))
        }
        _ => None,
    };
    let (x0, y0) = match at {
        Some(a) => (a[0], a[1]),
        None => (-sx / 2.0, -sy / 2.0),
    };
    Some(Window { left: x0, right: x0 + sx, bottom: y0, top: y0 + sy })
}

/// A CAMERA_MODEL_D3 (or a subtype) as a view in millimetres, with the camera's own name (cameraOf).
fn camera_of(ents: &Ents, id: f64, mm: f64) -> Option<(String, CameraView)> {
    let parts = match ents.get(id).copied() {
        Some(e) => parts_of(e),
        None => Vec::new(),
    };
    let cam = parts.into_iter().find(|p| p.ty.starts_with(b"CAMERA_MODEL_D3"))?;
    let v = values_of(cam.args);
    let frame = ref_at(&v, 1).and_then(|s| frame_of(ents, s));
    let vol = ref_at(&v, 2).and_then(|r| ents.get(r).copied());
    let frame = frame?;
    let vol = vol.filter(|x| is(x.ty, "VIEW_VOLUME"))?;
    // VIEW_VOLUME(projection_type, projection_point, view_plane_distance, front_plane_distance, front_plane_clipping,
    // back_plane_distance, back_plane_clipping, view_volume_sides_clipping, view_window)
    let vv = values_of(vol.args);
    let kind = match vv.first() {
        Some(Arg::Enum(k)) => k.clone(),
        _ => return None,
    };
    let distance = match vv.get(2) {
        Some(Arg::Num(d)) => *d,
        _ => return None,
    };
    if !(distance > 0.0) {
        return None;
    }
    let window = ref_at(&vv, 8).and_then(|w| window_of(ents, w))?;
    // the eye: the projection point in the view reference system (its origin, by the practice)
    let pp = ref_at(&vv, 1).and_then(|p| triple_of(ents.get(p))).unwrap_or([0.0, 0.0, 0.0]);
    let world = |u: f64, v: f64, w: f64| -> V3 {
        let mut out = [0.0; 3];
        for (i, c) in out.iter_mut().enumerate() {
            *c = frame.o[i] + u * frame.x[i] + v * frame.y[i] + w * frame.z[i];
        }
        out
    };
    let eye = world(pp[0], pp[1], pp[2]);
    let location = [eye[0] * mm, eye[1] * mm, eye[2] * mm];
    let t = world(pp[0], pp[1], pp[2] + distance);
    let target = [t[0] * mm, t[1] * mm, t[2] * mm];
    // the view reference system's y is the view's up and its x points to the left (see stepViews.ts)
    let across = Frustum {
        left: -(window.right - pp[0]) * mm,
        right: -(window.left - pp[0]) * mm,
        bottom: (window.bottom - pp[1]) * mm,
        top: (window.top - pp[1]) * mm,
        near: distance * mm,
    };
    let name = match cam_name(&v) {
        Some(n) => trim_str(&js::latin1(n)),
        None => String::new(),
    };
    Some((
        name,
        CameraView {
            projection: if kind == "CENTRAL" { "perspective" } else { "parallel" },
            location,
            direction: frame.z,
            up: frame.y,
            right: [-frame.x[0], -frame.x[1], -frame.x[2]],
            frustum: across,
            target,
        },
    ))
}

/// The camera's name, when its first argument is a string.
fn cam_name(v: &[Arg]) -> Option<&[u8]> {
    match v.first() {
        Some(Arg::Str(s)) => Some(s.as_slice()),
        _ => None,
    }
}

/// A saved view and its draughting model, the view's own name first; the names are made unique (savedViewsOf).
struct Found {
    name: String,
    model: String,
    id: Option<f64>,
    view: CameraView,
}

/// The file's saved views, in millimetres, z up, each named as the practice says (savedViewsOf). `skipped` counts the views that
/// could not be read.
pub fn saved_views_of(layers: &Layers, skipped: &mut Skipped) -> Vec<MeshViewOut> {
    let ents = &layers.ents;
    let mm = layers.mm_per_unit.unwrap_or(1.0);
    let mut found: Vec<Found> = Vec::new();
    let mut taken: HashSet<String> = HashSet::new();
    let mut taken_cameras: HashSet<u64> = HashSet::new();

    // MODEL_GEOMETRIC_VIEW (and DEFAULT_MODEL_GEOMETRIC_VIEW, a complex instance with a shape aspect): name, description, item, representation
    for (_, e) in ents.iter() {
        let parts = parts_of(*e);
        if !parts.iter().any(|p| ends_with(p.ty, "MODEL_GEOMETRIC_VIEW")) {
            continue;
        }
        // the attributes are on the simple instance, or on a complex instance's CHARACTERIZED_ITEM_WITHIN_REPRESENTATION part
        let mgv = if !e.ty.is_empty() { Some(*e) } else { parts.iter().find(|p| is(p.ty, "CHARACTERIZED_ITEM_WITHIN_REPRESENTATION")).copied() };
        let Some(mgv) = mgv else { continue };
        let v = values_of(mgv.args);
        let Some(item) = ref_at(&v, 2) else { continue };
        let rep = ref_at(&v, 3);
        let given = trim_str(&first_string(mgv.args));
        add_view(ents, mm, item, rep, &given, &mut taken, &mut taken_cameras, &mut found, skipped);
    }
    // a camera among a draughting model's items that no MODEL_GEOMETRIC_VIEW names (an older file) is a view too
    let named = taken_cameras.clone();
    for (id, e) in ents.iter() {
        let Some(dm) = draughting_model_of(Some(*e)) else { continue };
        for item in refs_of(dm.args) {
            if named.contains(&js::map_key(item)) || !parts_of_opt(ents.get(item).copied()).iter().any(|p| p.ty.starts_with(b"CAMERA_MODEL_D3")) {
                continue;
            }
            add_view(ents, mm, item, Some(id), "", &mut taken, &mut taken_cameras, &mut found, skipped);
        }
    }

    // names: repeats take their draughting model's name, then a letter; an unnamed view its model's name, or "View n"
    let mut count: HashMap<String, usize> = HashMap::new();
    for f in &found {
        *count.entry(f.name.clone()).or_insert(0) += 1;
    }
    let mut used: HashSet<String> = HashSet::new();
    let mut out = Vec::with_capacity(found.len());
    for (i, f) in found.iter().enumerate() {
        let mut name = if f.name.is_empty() {
            f.model.clone()
        } else if count.get(&f.name).copied().unwrap_or(0) > 1 && !f.model.is_empty() && f.model != f.name {
            format!("{} {}", f.name, f.model)
        } else {
            f.name.clone()
        };
        if name.is_empty() {
            name = format!("View {}", i + 1);
        }
        let mut unique = name.clone();
        let mut n: u64 = 0;
        while used.contains(&unique) {
            let letter = char::from(b'A' + (n % 26) as u8);
            let tail = if n >= 26 { (n / 26).to_string() } else { String::new() };
            unique = format!("{name}_{letter}{tail}");
            n += 1;
        }
        used.insert(unique.clone());
        out.push(MeshViewOut { name: unique, view: f.view.clone(), model: f.id.map(|id| (id, f.model.clone())), classes: None });
    }
    out
}

fn parts_of_opt(e: Option<Stmt>) -> Vec<Stmt> {
    e.map_or_else(Vec::new, parts_of)
}

/// add(camera, model, given): a view, unless its key was taken; a camera that cannot be read is counted.
#[allow(clippy::too_many_arguments)]
fn add_view(
    ents: &Ents,
    mm: f64,
    camera: f64,
    model: Option<f64>,
    given: &str,
    taken: &mut HashSet<String>,
    taken_cameras: &mut HashSet<u64>,
    found: &mut Vec<Found>,
    skipped: &mut Skipped,
) {
    let key = format!("{}/{}", js::num_to_string(camera), model.map(js::num_to_string).unwrap_or_default());
    if !taken.insert(key) {
        return;
    }
    taken_cameras.insert(js::map_key(camera));
    let Some((cam_name, view)) = camera_of(ents, camera, mm) else {
        skipped.count("saved view not read");
        return;
    };
    let dm = model.and_then(|m| draughting_model_of(ents.get(m).copied()));
    let model_name = dm.map(|d| trim_str(&first_string(d.args))).unwrap_or_default();
    let name = if given.is_empty() { cam_name } else { given.to_string() };
    found.push(Found { name, model: model_name, id: if dm.is_some() { model } else { None }, view });
}

/// A draughting callout (DRAUGHTING_CALLOUT or one of its subtypes, the dimensions among them) or an annotation plane.
fn holds_annotations(ty: &[u8]) -> bool {
    if ty == b"ANNOTATION_PLANE" || ty == b"LEADER_DIRECTED_DIMENSION" {
        return true;
    }
    if ty.len() >= 7 && ty.iter().all(|&c| c.is_ascii_uppercase() || c == b'_') && ends_with(ty, "CALLOUT") {
        return true;
    }
    matches!(
        ty,
        b"ANGULAR_DIMENSION" | b"CURVE_DIMENSION" | b"DIAMETER_DIMENSION" | b"LINEAR_DIMENSION" | b"ORDINATE_DIMENSION" | b"RADIUS_DIMENSION"
    )
}

/// The draughting models of `models` each annotation occurrence is shown in, by the occurrence's entity number (shownInOf): each
/// occurrence with the models in the order they were met. A saved view's model lists the annotation planes and callouts the view shows,
/// a plane lists its callouts or occurrences, and a callout its occurrences.
pub fn shown_in_of(layers: &Layers, models: &[f64]) -> Vec<(f64, Vec<f64>)> {
    let ents = &layers.ents;
    let mut out: Vec<(f64, Vec<f64>)> = Vec::new();
    let mut index: HashMap<u64, usize> = HashMap::new();
    for &m in models {
        let Some(dm) = draughting_model_of(ents.get(m).copied()) else { continue };
        let mut seen: HashSet<u64> = HashSet::new();
        for item in refs_of(dm.args) {
            visit_shown(ents, item, 0, m, &mut seen, &mut out, &mut index);
        }
    }
    out
}

#[allow(clippy::too_many_arguments)]
fn visit_shown(ents: &Ents, id: f64, depth: u32, model: f64, seen: &mut HashSet<u64>, out: &mut Vec<(f64, Vec<f64>)>, index: &mut HashMap<u64, usize>) {
    if depth > 4 || !seen.insert(js::map_key(id)) {
        return;
    }
    let Some(e) = ents.get(id).copied() else { return };
    if is_occurrence(e.ty) {
        let i = *index.entry(js::map_key(id)).or_insert_with(|| {
            out.push((id, Vec::new()));
            out.len() - 1
        });
        if !out[i].1.contains(&model) {
            out[i].1.push(model);
        }
        return;
    }
    if !parts_of(e).iter().any(|p| holds_annotations(p.ty)) {
        return;
    }
    for r in refs_of(e.args) {
        visit_shown(ents, r, depth + 1, model, seen, out, index);
    }
}

/// Puts each annotation occurrence on a class by the saved views that show it, and gives each view the classes it shows and hides
/// (pmiClassesOf). Returns the class of each occurrence (in the order given, each once) and the views.
pub fn pmi_classes_of(views: &[MeshViewOut], shown_in: &[(f64, Vec<f64>)], occurrences: &[f64]) -> (Vec<(f64, String)>, Vec<MeshViewOut>) {
    let plain = |v: &MeshViewOut| MeshViewOut { name: v.name.clone(), view: v.view.clone(), model: None, classes: None };
    let view_models: HashSet<u64> = views.iter().filter_map(|v| v.model.as_ref().map(|(m, _)| js::map_key(*m))).collect();
    let shown: HashMap<u64, &Vec<f64>> = shown_in.iter().map(|(o, ms)| (js::map_key(*o), ms)).collect();
    let signature_of = |o: f64| -> Vec<f64> {
        let mut s: Vec<f64> = shown.get(&js::map_key(o)).map(|ms| ms.iter().copied().filter(|m| view_models.contains(&js::map_key(*m))).collect()).unwrap_or_default();
        s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        s
    };
    let mut seen_occ: HashSet<u64> = HashSet::new();
    let all: Vec<f64> = occurrences.iter().copied().filter(|o| seen_occ.insert(js::map_key(*o))).collect();
    if !all.iter().any(|&o| !signature_of(o).is_empty()) {
        return (Vec::new(), views.iter().map(plain).collect());
    }
    // a model's name: its own, else the first view's that shows it, else its entity number
    let mut name_of: HashMap<u64, String> = HashMap::new();
    for v in views {
        if let Some((dm, model_name)) = &v.model {
            name_of.entry(js::map_key(*dm)).or_insert_with(|| {
                if !model_name.is_empty() {
                    model_name.clone()
                } else if !v.name.is_empty() {
                    v.name.clone()
                } else {
                    format!("#{}", js::num_to_string(*dm))
                }
            });
        }
    }
    let mut taken: HashSet<String> = HashSet::from(["PMI".to_string(), PMI_IN_NO_VIEW.to_string()]);
    // each signature's class, in the order the signatures are met: (the key, the class, the models)
    let mut by_signature: Vec<(String, String, Vec<f64>)> = Vec::new();
    let mut sig_index: HashMap<String, usize> = HashMap::new();
    let mut class_of: Vec<(f64, String)> = Vec::with_capacity(all.len());
    for &o in &all {
        let sig = signature_of(o);
        let key = sig.iter().map(|m| js::num_to_string(*m)).collect::<Vec<_>>().join(",");
        let idx = match sig_index.get(&key) {
            Some(&i) => i,
            None => {
                let cls = if sig.is_empty() {
                    PMI_IN_NO_VIEW.to_string()
                } else {
                    let mut names: Vec<String> = Vec::new();
                    for m in &sig {
                        let n = name_of.get(&js::map_key(*m)).cloned().unwrap_or_else(|| format!("#{}", js::num_to_string(*m)));
                        if !names.contains(&n) {
                            names.push(n);
                        }
                    }
                    let base = if names.len() <= 3 {
                        format!("PMI-{}", names.join("+"))
                    } else {
                        format!("PMI-{}+{} more", names[..2].join("+"), names.len() - 2)
                    };
                    let mut cls = base.clone();
                    let mut n = 2;
                    while taken.contains(&cls) {
                        cls = format!("{base} {n}");
                        n += 1;
                    }
                    taken.insert(cls.clone());
                    cls
                };
                by_signature.push((key.clone(), cls, sig));
                sig_index.insert(key, by_signature.len() - 1);
                by_signature.len() - 1
            }
        };
        class_of.push((o, by_signature[idx].1.clone()));
    }
    let shows: Vec<(&str, &Vec<f64>)> = by_signature.iter().map(|(_, cls, models)| (cls.as_str(), models)).collect();
    let views_out = views
        .iter()
        .map(|v| {
            let view = plain(v);
            let Some((dm, _)) = &v.model else { return view };
            let mut classes: Vec<(String, &'static str)> = vec![("PMI".to_string(), "visible")];
            for (cls, models) in &shows {
                let shown_here = models.contains(dm);
                let state = if shown_here { "visible" } else { "hidden" };
                match classes.iter_mut().find(|(c, _)| c.as_str() == *cls) {
                    Some(entry) => entry.1 = state,
                    None => classes.push((cls.to_string(), state)),
                }
            }
            MeshViewOut { classes: Some(classes), ..view }
        })
        .collect();
    (class_of, views_out)
}

// ---- the probe operations (47 to 49) ----

fn frustum_value(f: &Frustum) -> Value {
    Value::from(Obj::new().set("left", f.left).set("right", f.right).set("bottom", f.bottom).set("top", f.top).set("near", f.near))
}

/// A view as the TypeScript's object: name, the camera's fields in their order, draughtingModel and modelName when it names one,
/// then classes when they are made.
pub fn view_value(v: &MeshViewOut) -> Value {
    let c = &v.view;
    let mut o = Obj::new()
        .set("name", v.name.clone())
        .set("projection", c.projection)
        .set("location", Value::Nums(c.location.to_vec()))
        .set("direction", Value::Nums(c.direction.to_vec()))
        .set("up", Value::Nums(c.up.to_vec()))
        .set("right", Value::Nums(c.right.to_vec()))
        .set("frustum", frustum_value(&c.frustum))
        .set("target", Value::Nums(c.target.to_vec()));
    if let Some((m, name)) = &v.model {
        o = o.set("draughtingModel", *m).set("modelName", name.clone());
    }
    if let Some(classes) = &v.classes {
        let mut cl = Obj::new();
        for (k, state) in classes {
            cl = cl.set(k.clone(), *state);
        }
        o = o.set("classes", cl);
    }
    Value::from(o)
}

fn text_of(v: &Value) -> &[u8] {
    v.as_bytes().unwrap_or(&[])
}

/// The probe operations of this module: 47 savedViewsOf, 48 shownInOf (every statement as a model), 49 pmiClassesOf.
pub fn probe(op: u32, input: &Value) -> Result<Value, String> {
    use crate::layers::layers_of_step;
    let layers = layers_of_step(text_of(input.at(0)));
    match op {
        47 => {
            let mut skipped = Skipped::default();
            let views = saved_views_of(&layers, &mut skipped);
            Ok(Value::from(
                Obj::new()
                    .set("views", Value::Arr(views.iter().map(view_value).collect()))
                    .set("skipped", Value::Arr(skipped.0.iter().map(|(r, n)| Value::Arr(vec![Value::Str(r.clone()), Value::Num(*n)])).collect())),
            ))
        }
        48 => {
            let models: Vec<f64> = layers.ents.iter().map(|(id, _)| id).collect();
            let shown = shown_in_of(&layers, &models);
            Ok(Value::Arr(
                shown.iter().map(|(o, ms)| Value::Arr(vec![Value::Num(*o), Value::Nums(ms.clone())])).collect(),
            ))
        }
        49 => {
            let mut skipped = Skipped::default();
            let views = saved_views_of(&layers, &mut skipped);
            let models: Vec<f64> = layers.ents.iter().map(|(id, _)| id).collect();
            let shown = shown_in_of(&layers, &models);
            let occurrences: Vec<f64> = layers.ents.iter().filter(|(_, e)| is_occurrence(e.ty)).map(|(id, _)| id).collect();
            let (class_of, out_views) = pmi_classes_of(&views, &shown, &occurrences);
            Ok(Value::from(
                Obj::new()
                    .set("classOf", Value::Arr(class_of.iter().map(|(o, c)| Value::Arr(vec![Value::Num(*o), Value::Str(c.clone())])).collect()))
                    .set("views", Value::Arr(out_views.iter().map(view_value).collect())),
            ))
        }
        _ => Err(format!("no views operation {op}")),
    }
}
