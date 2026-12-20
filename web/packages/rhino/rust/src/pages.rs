//! rhinoPages.ts in Rust (readRhinoPages): the model viewports, the layouts' pages, the named views, the details and the
//! settings the file keeps for them. The same steps as the TypeScript, with the same values: a view's camera, its
//! page, its plane, and the document's grid, linetype scale, fonts and named planes. A file that does not read is null.

use crate::settings::{construction_plane, font_record, grid_defaults, page_settings, viewport_locks};
use crate::walk::{f64_at, guarded, opt, u8_at, Chunk, Walk, R};
use rodeo_format::{js, Obj, Value};

const OBJECT_TABLE: u32 = 0x10000013;
const SETTINGS_TABLE: u32 = 0x10000015;
const FONT_TABLE: u32 = 0x10000019;
const VIEW_LIST: u32 = 0x20008037;
const NAMED_VIEW_LIST: u32 = 0x20008036;
const GRID_DEFAULTS: u32 = 0x2000803f;
const FONT_RECORD: u32 = 0x20008074;
const VIEW_CPLANE: u32 = 0x2000813b;
const VIEW_VIEWPORT: u32 = 0x2000823b;
const VIEW_SHOWCONGRID: u32 = 0xa000033b;
const VIEW_SHOWCONAXES: u32 = 0xa000043b;
const VIEW_SHOWWORLDAXES: u32 = 0xa000053b;
const VIEW_TARGET: u32 = 0x2000883b;
const VIEW_NAME: u32 = 0x20008a3b;
const VIEW_ATTRIBUTES: u32 = 0x20008c3b;
/// TCODE_SETTINGS_ATTRIBUTES: a version byte, then the linetype display scale
const SETTINGS_ATTRIBUTES: u32 = 0x20008134;
/// TCODE_SETTINGS_NAMED_CPLANE_LIST: a count, then a TCODE_VIEW_CPLANE chunk per named plane
const NAMED_CPLANE_LIST: u32 = 0x20008035;
const OBJECT_RECORD_TYPE: u32 = 0x82000071;
const OPENNURBS_CLASS: u32 = 0x00027ffa;
const CLASS_DATA: u32 = 0x0002fffc;
/// ObjectType::Detail, the value of a detail's record type chunk
const DETAIL_TYPE: f64 = 32768.0;

/// ON_Viewport's camera, as the TypeScript's RhinoCamera: its target (set from the view when the viewport has none) and
/// its locks (an object, or null in older files).
struct Camera {
    persp: bool,
    location: [f64; 3],
    direction: [f64; 3],
    up: [f64; 3],
    right: [f64; 3],
    frustum: [f64; 6],
    target: Option<[f64; 3]>,
    locks: Value,
}

impl Camera {
    fn value(&self) -> Value {
        let frustum = Obj::new()
            .set("left", self.frustum[0])
            .set("right", self.frustum[1])
            .set("bottom", self.frustum[2])
            .set("top", self.frustum[3])
            .set("near", self.frustum[4])
            .set("far", self.frustum[5]);
        let target = match self.target {
            Some(t) => Value::Nums(t.to_vec()),
            None => Value::Null,
        };
        Obj::new()
            .set("projection", if self.persp { "perspective" } else { "parallel" })
            .set("location", Value::Nums(self.location.to_vec()))
            .set("direction", Value::Nums(self.direction.to_vec()))
            .set("up", Value::Nums(self.up.to_vec()))
            .set("right", Value::Nums(self.right.to_vec()))
            .set("frustum", frustum)
            .set("target", target)
            .set("locks", self.locks.clone())
            .into()
    }
}

/// A view as the TypeScript's RhinoView: a model viewport, a layout's page or a detail.
struct View {
    name: Value,
    camera: Option<Camera>,
    id: Option<String>,
    kind: &'static str,
    /// width, height and page number, for a layout's page
    page: Option<(f64, f64, f64)>,
    setup: Value,
    plane: Value,
    show_grid: Option<bool>,
    show_grid_axes: Option<bool>,
    show_world_axes: Option<bool>,
}

impl View {
    fn value(&self) -> Value {
        let page = match self.page {
            Some((w, h, n)) => Obj::new().set("width", w).set("height", h).set("number", n).into(),
            None => Value::Null,
        };
        Obj::new()
            .set("name", self.name.clone())
            .set("camera", match &self.camera {
                Some(c) => c.value(),
                None => Value::Null,
            })
            .set("id", opt(self.id.clone()))
            .set("kind", self.kind)
            .set("page", page)
            .set("setup", self.setup.clone())
            .set("plane", self.plane.clone())
            .set("showGrid", opt(self.show_grid))
            .set("showGridAxes", opt(self.show_grid_axes))
            .set("showWorldAxes", opt(self.show_world_axes))
            .into()
    }
}

/// A unit vector: the components over `Math.hypot(...) || 1`.
fn unit(v: [f64; 3]) -> [f64; 3] {
    let l = js::hypot3(v[0], v[1], v[2]);
    let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
    [v[0] / l, v[1] / l, v[2] / l]
}

/// ON_Viewport: a camera, its id and, from version 1.2, its locks; the target point from minor 3.
fn viewport(w: &Walk, c: Chunk) -> R<(Option<Camera>, Option<String>)> {
    let mut r = w.reader(c.start, c.body);
    let minor = (r.u8()? & 15) as u32;
    let valid_camera = r.i32()?;
    let valid_frustum = r.i32()?;
    r.i32()?;
    let projection = r.i32()?;
    let location = r.v3()?;
    let direction = r.v3()?;
    r.v3()?; // the up it was given, which need not be square to the direction
    // the camera's own frame: the frustum's edges run along its x (right) and y (up)
    let right = r.v3()?;
    let up = r.v3()?;
    r.v3()?;
    let frustum = [r.f64()?, r.f64()?, r.f64()?, r.f64()?, r.f64()?, r.f64()?];
    for _ in 0..6 {
        r.i32()?;
    }
    let id = if minor >= 1 { Some(r.uuid()?) } else { None };
    // the locks and symmetries are version 1.2 fields, so they come from minor 2 on; the target point from minor 3
    let locks = if minor >= 2 { viewport_locks(&mut r)? } else { Value::Null };
    let target = if minor >= 3 { Some(r.v3()?) } else { None };
    let camera = if valid_camera != 0 && valid_frustum != 0 {
        Some(Camera {
            persp: projection == 2,
            location,
            direction: unit(direction),
            up: unit(up),
            right: unit(right),
            frustum,
            target,
            locks,
        })
    } else {
        None
    };
    Ok((camera, id))
}

/// ON_3dmView's attributes: whether it is a model view, a layout or a detail, a layout's paper, and its page settings.
/// Returns the kind, the page (width, height, number) and the setup (its number and object).
fn attributes(w: &Walk, c: Chunk) -> R<(&'static str, Option<(f64, f64, f64)>, Option<(f64, Value)>)> {
    let mut r = w.reader(c.start, c.body);
    let minor = (r.u8()? & 15) as u32;
    if minor < 1 {
        return Ok(("model", None, None));
    }
    let kind_code = r.i32()?;
    let width = r.f64()?;
    let height = r.f64()?;
    let kind = if kind_code == 1 {
        "page"
    } else if kind_code == 2 {
        "detail"
    } else {
        "model"
    };
    let mut number = 0.0;
    let mut setup: Option<(f64, Value)> = None;
    if minor >= 2 {
        r.uuid()?; // the view's id again
        r.v3()?; // its page's bounding box
        r.v3()?;
        r.uuid()?; // its display mode
        // the page settings are a chunk inside these attributes: none when the body ends here
        let settings = if r.at < c.body { Some(w.chunk(r.at, false)?) } else { None };
        if let Some(s) = settings {
            if s.end <= c.body {
                setup = guarded(page_settings(&mut w.reader(s.start, s.body)));
            }
        }
        number = setup.as_ref().map(|s| s.0).unwrap_or(0.0);
    }
    let page = if kind == "page" && width > 0.0 && height > 0.0 { Some((width, height, number)) } else { None };
    Ok((kind, page, setup))
}

/// ON_3dmView: its chunks up to the end of its table.
fn view(w: &Walk, start: f64, end: f64) -> R<View> {
    let mut name = Value::Str(String::new());
    let mut camera: Option<Camera> = None;
    let mut id: Option<String> = None;
    let mut target: Option<[f64; 3]> = None;
    let mut kind: &'static str = "model";
    let mut page: Option<(f64, f64, f64)> = None;
    let mut setup = Value::Null;
    let mut plane = Value::Null;
    let mut show_grid: Option<bool> = None;
    let mut show_grid_axes: Option<bool> = None;
    let mut show_world_axes: Option<bool> = None;
    for c in w.kids(start, end, false) {
        let c = c?;
        if c.code == VIEW_VIEWPORT {
            if let Ok((cam, ident)) = viewport(w, c) {
                camera = cam;
                id = ident;
            }
        } else if c.code == VIEW_NAME {
            name = match w.reader(c.start, c.body).wide_text() {
                Ok(v) => v,
                Err(_) => Value::Str(String::new()),
            };
        } else if c.code == VIEW_TARGET {
            target = w.reader(c.start, c.body).v3().ok();
        } else if c.code == VIEW_ATTRIBUTES {
            if let Ok((k, p, s)) = attributes(w, c) {
                kind = k;
                page = p;
                setup = match s {
                    Some((_, v)) => v,
                    None => Value::Null,
                };
            }
        } else if c.code == VIEW_CPLANE {
            plane = guarded(construction_plane(&mut w.reader(c.start, c.body))).unwrap_or(Value::Null);
        } else if c.code == VIEW_SHOWCONGRID {
            show_grid = Some(c.value != 0.0);
        } else if c.code == VIEW_SHOWCONAXES {
            show_grid_axes = Some(c.value != 0.0);
        } else if c.code == VIEW_SHOWWORLDAXES {
            show_world_axes = Some(c.value != 0.0);
        }
    }
    // files before Rhino 6 keep the target point in the view rather than its viewport
    if let Some(cam) = camera.as_mut() {
        if cam.target.is_none() {
            if let Some(t) = target {
                cam.target = Some(t);
            }
        }
    }
    Ok(View { name, camera, id, kind, page, setup, plane, show_grid, show_grid_axes, show_world_axes })
}

/// The layouts, details and views of a .3dm file, as the TypeScript's RhinoPages, or null when its chunks don't read.
pub fn read_rhino_pages(b: &[u8], with_details: bool) -> Value {
    read(b, with_details).unwrap_or(Value::Null)
}

fn read(b: &[u8], with_details: bool) -> R<Value> {
    if b.len() < 40 || &b[..24] != b"3D Geometry File Format " {
        return Ok(Value::Null);
    }
    let version = js::parse_int(js::trim(&js::latin1(&b[24..32])), 10);
    if !version.is_finite() {
        return Ok(Value::Null);
    }
    let w = Walk::new(b, version >= 50.0);

    let mut views: Vec<Value> = Vec::new();
    let mut named: Vec<Value> = Vec::new();
    let mut details: Vec<Value> = Vec::new();
    let mut fonts: Vec<Value> = Vec::new();
    let mut named_planes: Vec<Value> = Vec::new();
    let mut linetype_scale: Option<f64> = None;
    let mut grid: Option<Value> = None;
    for table in w.kids(32.0, w.len(), false) {
        let table = table?;
        if table.code == SETTINGS_TABLE {
            for c in w.kids(table.start, table.body, false) {
                let c = c?;
                if c.code == SETTINGS_ATTRIBUTES && c.body - c.start >= 9.0 && u8_at(b, c.start)? >> 4 == 1 {
                    let scale = f64_at(b, c.start + 1.0)?;
                    if scale.is_finite() && scale > 0.0 {
                        linetype_scale = Some(scale);
                    }
                }
                if c.code == GRID_DEFAULTS {
                    grid = guarded(grid_defaults(&mut w.reader(c.start, c.body)));
                }
                if c.code == NAMED_CPLANE_LIST {
                    // a count, then a plane chunk for each named plane (the same body as a view's plane)
                    let count = w.reader(c.start, c.body).i32().unwrap_or(0) as f64;
                    let mut n = 0.0;
                    for plane in w.kids(c.start + 4.0, c.body, false) {
                        let plane = plane?;
                        let old = n;
                        n += 1.0;
                        if old >= count {
                            break;
                        }
                        if let Some(p) = guarded(construction_plane(&mut w.reader(plane.start, plane.body))) {
                            named_planes.push(p);
                        }
                    }
                }
                if c.code != VIEW_LIST && c.code != NAMED_VIEW_LIST {
                    continue;
                }
                // the list's count, then a record per view
                let into = if c.code == VIEW_LIST { &mut views } else { &mut named };
                for record in w.kids(c.start + 4.0, c.body, false) {
                    let record = record?;
                    into.push(view(&w, record.start, record.body)?.value());
                }
            }
        } else if table.code == FONT_TABLE {
            for record in w.kids(table.start, table.body, false) {
                let record = record?;
                if record.code != FONT_RECORD {
                    continue;
                }
                // the record holds the font as a class: its class data is ON_Font::WriteV5
                let cls = collect(w.kids(record.start, record.body, false))?.into_iter().find(|x| x.code == OPENNURBS_CLASS);
                let data = match cls {
                    Some(cls) => collect(w.kids(cls.start, cls.body, false))?.into_iter().find(|x| x.code == CLASS_DATA),
                    None => None,
                };
                let font = match data {
                    Some(d) => guarded(font_record(&mut w.reader(d.start, d.body))),
                    None => None,
                };
                if let Some(f) = font {
                    fonts.push(f);
                }
            }
        } else if table.code == OBJECT_TABLE && with_details {
            for record in w.kids(table.start, table.body, false) {
                let record = record?;
                let parts = collect(w.kids(record.start, record.body, false))?;
                // parts.find(type)?.value !== DETAIL_TYPE: a record that is not a detail is passed over
                let is_detail = parts.iter().find(|x| x.code == OBJECT_RECORD_TYPE).map(|x| x.value) == Some(DETAIL_TYPE);
                if !is_detail {
                    continue;
                }
                let cls = parts.iter().find(|x| x.code == OPENNURBS_CLASS).copied();
                let data = match cls {
                    Some(cls) => collect(w.kids(cls.start, cls.body, false))?.into_iter().find(|x| x.code == CLASS_DATA),
                    None => None,
                };
                let data = match data {
                    Some(d) => d,
                    None => continue,
                };
                // ON_DetailView: { major, minor, { its ON_3dmView }, { its boundary curve }, minor >= 1: page per model ratio }
                let found = guarded(detail(&w, data).map(Some));
                if let Some((detail_view, ratio)) = found {
                    let ratio = match ratio {
                        Some(r) if r.is_finite() && r > 0.0 => Value::Num(r),
                        _ => Value::Null,
                    };
                    details.push(Obj::new().set("view", detail_view.value()).set("pagePerModel", ratio).into());
                }
            }
        }
    }
    let grid_value = grid.unwrap_or(Value::Null);
    let scale = opt(linetype_scale);
    Ok(Obj::new()
        .set("views", Value::Arr(views))
        .set("named", Value::Arr(named))
        .set("details", Value::Arr(details))
        .set("linetypeScale", scale)
        .set("grid", grid_value)
        .set("fonts", Value::Arr(fonts))
        .set("namedPlanes", Value::Arr(named_planes))
        .into())
}

/// The detail in its class data: its view, and the page-per-model ratio the file keeps from minor 1.
fn detail(w: &Walk, data: Chunk) -> R<(View, Option<f64>)> {
    let outer = w.chunk(data.start, false)?;
    let mut r = w.reader(outer.start, outer.body);
    r.i32()?;
    let minor = r.i32()?;
    let inner = w.chunk(r.at, false)?;
    let mut v = w.reader(inner.start, inner.body);
    v.i32()?;
    v.i32()?;
    let detail_view = view(w, v.at, inner.body)?;
    let boundary = w.chunk(inner.end, false)?;
    let ratio = if minor >= 1 { Some(f64_at(w.b, boundary.end)?) } else { None };
    Ok((detail_view, ratio))
}

/// Every item of a chunk walk, in order, or the first error: the TypeScript's `[...kids(...)]`.
fn collect(it: impl Iterator<Item = R<Chunk>>) -> R<Vec<Chunk>> {
    it.collect()
}
