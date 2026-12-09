//! read.ts's class Painter, the shadings and patterns (slice 2e, part 3), in Rust: shadingColour, shadingPatternFor,
//! shadingGradient, shadingPaths, meshPieces, patternFor and patternColour (read.ts from line 3020 to 3437), step for
//! step, on the crate's own helpers (shading.rs, mesh.rs, function.rs, colour.rs, geometry.rs). A tiling pattern's cell
//! runs through the `draw` the later slice provides (DrawFn), which the caller passes in.
//!
//! Where read.ts names a shading by its dictionary (a Map, or a stream's dict), the Rust names it by `identity_of`: the
//! address of its object, which is what the TypeScript's Map key is. The pattern name a `scn` operator reads is passed
//! as `name` (the first name among its operands, read.ts's `ops.find`), so the caller owns the operand list.

use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use rodeo_format::js;

use crate::colour::{colour_space, ColorSpace};
use crate::file::{Dict, Obj, Reader, Stream};
use crate::function::{function_outputs, numbers_of, prepare_function_outputs, Prepared};
use crate::geometry::{mul, BBox, Pt, IDENTITY, M6};
use crate::mesh::{mesh_patches, mesh_triangles, read_mesh_patches, read_mesh_triangles, MeshLayout, MeshPiece};
use crate::painter::{gray, start_state, GState, PdfColor, PdfGradient, PdfPath, PdfSubpath, Painter, StopFit, Type3State};
use crate::shading::{axial_strip, band_count, box_of_points, boxes_meet, clip_to_convex, disc_polygon, fit_stops, map_points, mesh_average, total_variation, STRIP_REACH};

/// read.ts's MAX_FORM_DEPTH: how deep a tiling pattern's cell may nest another.
pub const MAX_FORM_DEPTH: u32 = 12;
/// read.ts's FUNCTION_CELLS and FUNCTION_SAMPLES: most cells across one axis of a function-based shading, and the
/// samples its colour run is measured at.
const FUNCTION_CELLS: usize = 32;
const FUNCTION_SAMPLES: usize = 32;
/// read.ts's SHADING_SAMPLES: the samples an axial or radial shading's colour run is measured at.
const SHADING_SAMPLES: usize = 128;
/// pdfShading.ts's FIT_SAMPLES: the samples a gradient's colour run is fitted from (an even number).
const FIT_SAMPLES: usize = 1024;

/// The content stream painter a tiling pattern's cell runs through (read.ts's `draw`, which a later slice ports): it
/// paints `data` with the resources `res` (None when there are none) from the state `st` at nesting `depth`, into the
/// Painter it is called on.
pub type DrawFn = fn(&mut Painter<'_>, &[u8], Option<&Dict>, GState, u32) -> Result<(), String>;

/// Which geometry a shading's colour runs along: an axial shading's Coords (x0, y0, x1, y1), or a radial one's
/// (x0, y0, r0, x1, y1, r1), in its own space.
enum Geo {
    Axial([f64; 4]),
    Radial([f64; 6]),
}

/// A number of a list, or NaN past its end (JavaScript's undefined in arithmetic).
fn at_nan(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

/// A matrix applied to a point (read.ts's `apply`).
pub fn apply(m: &M6, x: f64, y: f64) -> Pt {
    Pt { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }
}

/// The dictionary of an object: a dictionary, or a stream's (read.ts's `x instanceof Stream ? x.dict : x`, then isDict).
pub fn dict_of(o: &Obj) -> Option<Dict> {
    match o {
        Obj::Dict(d) => Some((**d).clone()),
        Obj::Stream(s) => Some(s.dict.clone()),
        _ => None,
    }
}

/// The identity of a shading or pattern object: its address, which the TypeScript's Map keys by the dictionary object.
pub fn identity_of(o: &Obj) -> usize {
    match o {
        Obj::Dict(d) => Rc::as_ptr(d) as usize,
        Obj::Stream(s) => Rc::as_ptr(s) as usize,
        _ => 0,
    }
}

fn colour_of(rgb: [f64; 3]) -> PdfColor {
    PdfColor { r: rgb[0], g: rgb[1], b: rgb[2] }
}

/// The two Extend flags of a shading: whether the colour runs on past its start, and past its end (read.ts's extendsOf).
fn extends_of(r: &mut Reader, dict: &Dict) -> Result<(bool, bool), String> {
    match r.field(dict, "Extend")? {
        Obj::Arr(a) => {
            let e0 = match a.first() {
                Some(x) => r.get(x)?,
                None => Obj::Null,
            };
            let e1 = match a.get(1) {
                Some(x) => r.get(x)?,
                None => Obj::Null,
            };
            Ok((matches!(e0, Obj::Bool(true)), matches!(e1, Obj::Bool(true))))
        }
        _ => Ok((false, false)),
    }
}

/// read.ts's colourAt: the colour the function gives at `xs`, through the colour space; None where it gives none.
fn colour_at(r: &mut Reader, cs: &mut ColorSpace, fo: &Obj, xs: &[f64]) -> Result<Option<PdfColor>, String> {
    let out = match function_outputs(r, fo, xs)? {
        Some(o) => o,
        None => return Ok(None),
    };
    if out.len() < cs.n {
        return Ok(None);
    }
    Ok(cs.rgb(r, &out[..cs.n])?.map(colour_of))
}

/// read.ts's `at(s)` inside a shading's colour run: the colour at place `s` (0 to 1) through the shading's Domain.
fn run_colour(r: &mut Reader, cs: &mut ColorSpace, fo: &Obj, dom: &[f64], s: f64) -> Result<Option<PdfColor>, String> {
    colour_at(r, cs, fo, &[dom[0] + s * (dom[1] - dom[0])])
}

/// read.ts's `band`: a convex outline (minus `inner`, a convex hole, when there is one) cut to each outline of the
/// region, painted in `colour`; None when it misses the region's box or leaves no outline.
fn band(region: &[Vec<Pt>], bx: &BBox, layer: &Option<Vec<u16>>, outer: &[Pt], inner: Option<&[Pt]>, colour: PdfColor) -> Option<PdfPath> {
    let ob = box_of_points(outer)?;
    if !boxes_meet(&ob, bx) {
        return None;
    }
    let mut subpaths: Vec<PdfSubpath> = Vec::new();
    for ring in region {
        let o = clip_to_convex(ring, outer);
        if o.len() >= 3 {
            subpaths.push(PdfSubpath { points: o, closed: true });
        }
        let i = match inner {
            Some(h) => clip_to_convex(ring, h),
            None => Vec::new(),
        };
        if i.len() >= 3 {
            subpaths.push(PdfSubpath { points: i, closed: true });
        }
    }
    if subpaths.is_empty() {
        return None;
    }
    Some(PdfPath {
        subpaths,
        stroke: None,
        fill: Some(colour),
        width: 0.0,
        dashes: Vec::new(),
        cap: 0.0,
        join: 0.0,
        miter: 10.0,
        layer: layer.clone(),
        fill_opacity: None,
        stroke_opacity: None,
        gradient: None,
    })
}

/// The disc (type 3) at place `s` along the run, in page space; None where its radius is 0 or less (read.ts's `disc`).
fn disc_at(geo: &Geo, ctm: &M6, s: f64) -> Option<Vec<Pt>> {
    match geo {
        Geo::Radial([x0, y0, r0, x1, y1, r1]) => {
            let rad = r0 + s * (r1 - r0);
            if rad > 0.0 {
                Some(map_points(&disc_polygon(x0 + s * (x1 - x0), y0 + s * (y1 - y0), rad), |x, y| apply(ctm, x, y)))
            } else {
                None
            }
        }
        Geo::Axial(_) => None,
    }
}

/// read.ts's RgbOf for one mesh: a colour's components through the function (when there is one) and the colour space,
/// as RGB. A failed read is kept and raised once the mesh is cut.
struct RgbOf<'b> {
    r: &'b mut Reader,
    cs: &'b mut ColorSpace,
    tint: Option<Prepared>,
    failure: Option<String>,
}

impl RgbOf<'_> {
    fn rgb(&mut self, c: &[f64]) -> Option<[f64; 3]> {
        let out: Vec<f64> = match self.tint.as_mut() {
            Some(t) => match t.eval(self.r, c) {
                Ok(Some(v)) => v,
                Ok(None) => return None,
                Err(e) => {
                    self.failure = Some(e);
                    return None;
                }
            },
            None => c.to_vec(),
        };
        if out.len() < self.cs.n {
            return None;
        }
        match self.cs.rgb(self.r, &out[..self.cs.n]) {
            Ok(Some(col)) => Some(col),
            Ok(None) => None,
            Err(e) => {
                self.failure = Some(e);
                None
            }
        }
    }
}

impl<'a> Painter<'a> {
    /// The colour a shading is painted as, one colour for the whole area: a function-based (type 1) or axial or radial
    /// (types 2 and 3) shading at the middle of its domain, a mesh (types 4 to 7) at the average of its vertex colours.
    /// None for a shading with no colour to read (read.ts's shadingColour).
    pub fn shading_colour(&mut self, sh_ref: &Obj, res: Option<&Dict>) -> Result<Option<PdfColor>, String> {
        let sh = self.r.get(sh_ref)?;
        let dict = match dict_of(&sh) {
            Some(d) => d,
            None => return Ok(None),
        };
        let typ = num_of(self.r, &dict, "ShadingType")?;
        let mut cs = colour_space(self.r, dict.get("ColorSpace"), res)?;
        if cs.n == 0 {
            return Ok(None);
        }
        let mut comps: Option<Vec<f64>> = None;
        if typ == 1.0 {
            let domain = numbers_of(self.r, dict.get("Domain"))?.unwrap_or_else(|| vec![0.0, 1.0, 0.0, 1.0]);
            let fo = self.r.field(&dict, "Function")?;
            comps = match fo {
                Obj::Null => None,
                _ => function_outputs(self.r, &fo, &[(at_nan(&domain, 0) + at_nan(&domain, 1)) / 2.0, (at_nan(&domain, 2) + at_nan(&domain, 3)) / 2.0])?,
            };
        } else if typ == 2.0 || typ == 3.0 {
            let domain = numbers_of(self.r, dict.get("Domain"))?.unwrap_or_else(|| vec![0.0, 1.0]);
            let t = (at_nan(&domain, 0) + at_nan(&domain, 1)) / 2.0;
            let fo = self.r.field(&dict, "Function")?;
            comps = match fo {
                Obj::Null => None,
                _ => function_outputs(self.r, &fo, &[t])?,
            };
        } else if (4.0..=7.0).contains(&typ) {
            if let Obj::Stream(s) = &sh {
                let fo = self.r.field(&dict, "Function")?;
                let f = if matches!(fo, Obj::Null) { None } else { Some(&fo) };
                comps = mesh_average(self.r, s, typ as u32, &cs, f)?;
            }
        }
        let comps = match comps {
            Some(c) if c.len() >= cs.n => c,
            _ => return Ok(None),
        };
        Ok(cs.rgb(self.r, &comps[..cs.n])?.map(colour_of))
    }

    /// The shading a `scn` names when it names a shading pattern (PatternType 2), with the matrix from the pattern's
    /// space to the page: the matrix applied to `base`, the default space the fill is in. None for any other fill
    /// (read.ts's shadingPatternFor). `is_pattern` is whether the fill's colour space is Pattern.
    pub fn shading_pattern_for(&mut self, is_pattern: bool, name: Option<&str>, res: Option<&Dict>, base: M6) -> Result<Option<(Obj, M6)>, String> {
        if !is_pattern {
            return Ok(None);
        }
        let name = match name {
            Some(n) => n,
            None => return Ok(None),
        };
        let pats = match res {
            Some(rd) => self.r.field(rd, "Pattern")?,
            None => Obj::Null,
        };
        let pats = match pats {
            Obj::Dict(d) => d,
            _ => return Ok(None),
        };
        let p = match pats.get(name) {
            Some(o) => self.r.get(o)?,
            None => Obj::Null,
        };
        let dict = match dict_of(&p) {
            Some(d) => d,
            None => return Ok(None),
        };
        if num_of(self.r, &dict, "PatternType")? != 2.0 {
            return Ok(None);
        }
        let shading = match dict.get("Shading") {
            Some(s) => s.clone(),
            None => return Ok(None),
        };
        let pm: M6 = match numbers_of(self.r, dict.get("Matrix"))? {
            Some(v) if v.len() == 6 => [v[0], v[1], v[2], v[3], v[4], v[5]],
            _ => IDENTITY,
        };
        Ok(Some((shading, mul(&pm, &base))))
    }

    /// The gradient an axial (type 2) or radial (type 3) shading comes in as, when Rodeo's gradient is exactly that
    /// shading (read.ts's shadingGradient): a similarity transform, both Extends on for an axial shading, a concentric
    /// radial one from radius 0 with its outer Extend on, and each region ring near enough its origin. The stops are
    /// fitted from the function once per shading, keyed by `key` (its identity). None when any of that fails.
    #[allow(clippy::too_many_arguments)]
    pub fn shading_gradient(&mut self, key: usize, dict: &Dict, typ: f64, cs: &mut ColorSpace, fo: &Obj, ctm: M6, region: &[Vec<Pt>]) -> Result<Option<(PdfGradient, PdfColor)>, String> {
        let [a, b, c, d, _, _] = ctm;
        let len2 = a * a + b * b;
        // the two axes of the transform are square and the same length: a similarity
        if !(len2 > 1e-12) || (a * c + b * d).abs() > 1e-9 * len2 || (c * c + d * d - len2).abs() > 1e-9 * len2 {
            return Ok(None);
        }
        let (ext0, ext1) = extends_of(self.r, dict)?;
        let coords = numbers_of(self.r, dict.get("Coords"))?;
        let origin: Pt;
        let u: Pt;
        if typ == 2.0 {
            let v = match &coords {
                Some(v) if v.len() >= 4 && ext0 && ext1 => v.clone(),
                _ => return Ok(None),
            };
            let (x0, y0, x1, y1) = (v[0], v[1], v[2], v[3]);
            if x0 == x1 && y0 == y1 {
                return Ok(None);
            }
            origin = apply(&ctm, x0, y0);
            u = apply(&ctm, x1, y1);
        } else {
            let v = match &coords {
                Some(v) if v.len() >= 6 && ext1 => v.clone(),
                _ => return Ok(None),
            };
            let (x0, y0, r0, x1, y1, r1) = (v[0], v[1], v[2], v[3], v[4], v[5]);
            if r0 != 0.0 || x0 != x1 || y0 != y1 || !(r1 > 0.0) {
                return Ok(None);
            }
            origin = apply(&ctm, x0, y0);
            u = apply(&ctm, x0 + r1, y0);
        }
        // the renderer lays a gradient from its origin only when the origin is near the shape (renderer.ts, mappingFits)
        for ring in region {
            let bx = match box_of_points(ring) {
                Some(bx) => bx,
                None => continue,
            };
            let size = js::max(bx.x1 - bx.x0, bx.y1 - bx.y0);
            let gap = js::max_of(&[bx.x0 - origin.x, origin.x - bx.x1, bx.y0 - origin.y, origin.y - bx.y1, 0.0]);
            if !(gap <= 2.0 * size) {
                return Ok(None);
            }
        }
        let cached = self.stop_cache.get(&key).cloned();
        let fitted: Option<StopFit> = match cached {
            Some(f) => f,
            None => {
                let domain = numbers_of(self.r, dict.get("Domain"))?.unwrap_or_else(|| vec![0.0, 1.0]);
                let t0 = at_nan(&domain, 0);
                let t1 = at_nan(&domain, 1);
                let mut samples: Vec<Vec<f64>> = Vec::new();
                let mut ok = domain.len() >= 2;
                let mut i = 0usize;
                while ok && i <= FIT_SAMPLES {
                    let x = t0 + ((t1 - t0) * i as f64) / FIT_SAMPLES as f64;
                    let col = match function_outputs(self.r, fo, &[x])? {
                        Some(out) if out.len() >= cs.n => cs.rgb(self.r, &out[..cs.n])?,
                        _ => None,
                    };
                    match col {
                        None => ok = false,
                        Some(rgb) => samples.push(vec![rgb[0], rgb[1], rgb[2]]),
                    }
                    i += 1;
                }
                let stops = if ok { fit_stops(&samples) } else { None };
                let fit = stops.map(|st| StopFit {
                    stops: st.iter().map(|s| (s.at, PdfColor { r: s.rgb[0], g: s.rgb[1], b: s.rgb[2] })).collect(),
                    mid: PdfColor { r: samples[FIT_SAMPLES / 2][0], g: samples[FIT_SAMPLES / 2][1], b: samples[FIT_SAMPLES / 2][2] },
                });
                self.stop_cache.insert(key, fit.clone());
                fit
            }
        };
        let f = match fitted {
            Some(f) => f,
            None => return Ok(None),
        };
        // the mapping's third point: u turned a quarter turn about the origin
        let v = Pt { x: origin.x - (u.y - origin.y), y: origin.y + (u.x - origin.x) };
        let shape: u8 = if typ == 2.0 { 1 } else { 2 };
        Ok(Some((PdfGradient { shape, origin, u, v, stops: f.stops }, f.mid)))
    }

    /// A function-based (type 1), axial (type 2) or radial (type 3) shading painted as bands of solid colour over
    /// `rings`, the page-space outlines of the region it fills; a mesh (types 4 to 7) as its pieces of solid colour.
    /// None for a shading with no colour to read, or one of a type Rodeo does not paint this way. An empty region
    /// gives no paths (read.ts's shadingPaths).
    pub fn shading_paths(&mut self, sh_ref: &Obj, res: Option<&Dict>, ctm: M6, rings: &[Vec<Pt>]) -> Result<Option<Vec<PdfPath>>, String> {
        let sh = self.r.get(sh_ref)?;
        let dict = match dict_of(&sh) {
            Some(d) => d,
            None => return Ok(None),
        };
        let typ = num_of(self.r, &dict, "ShadingType")?;
        if typ < 1.0 || typ > 7.0 {
            return Ok(None);
        }
        let mut cs = colour_space(self.r, dict.get("ColorSpace"), res)?;
        let fo = self.r.field(&dict, "Function")?;
        if cs.n == 0 {
            return Ok(None);
        }
        // the function-based, axial and radial types need a function; a mesh's is optional (its vertices may carry components)
        if typ <= 3.0 && matches!(fo, Obj::Null) {
            return Ok(None);
        }
        // the shading's /BBox, in its space, limits what it paints
        let limit: Option<Vec<Pt>> = match numbers_of(self.r, dict.get("BBox"))? {
            Some(b) if b.len() == 4 => Some(map_points(&[Pt { x: b[0], y: b[1] }, Pt { x: b[2], y: b[1] }, Pt { x: b[2], y: b[3] }, Pt { x: b[0], y: b[3] }], |x, y| apply(&ctm, x, y))),
            _ => None,
        };
        let region: Vec<Vec<Pt>> = rings
            .iter()
            .filter(|q| q.len() >= 3)
            .map(|q| match &limit {
                Some(l) => clip_to_convex(q, l),
                None => q.clone(),
            })
            .filter(|q| q.len() >= 3)
            .collect();
        let all: Vec<Pt> = region.iter().flatten().copied().collect();
        let bx = match box_of_points(&all) {
            Some(b) => b,
            None => return Ok(Some(Vec::new())),
        };
        let layer = self.layer_now();
        let mut out: Vec<PdfPath> = Vec::new();

        // an axial or concentric radial shading that Rodeo's gradient fits is one shape with a gradient fill, its rings the region
        if (typ == 2.0 || typ == 3.0) && self.as_gradients {
            if let Some((gradient, mid)) = self.shading_gradient(identity_of(&sh), &dict, typ, &mut cs, &fo, ctm, &region)? {
                self.gradients_filled += 1;
                let subpaths = region.iter().map(|q| PdfSubpath { points: q.clone(), closed: true }).collect();
                return Ok(Some(vec![PdfPath {
                    subpaths,
                    stroke: None,
                    fill: Some(mid),
                    width: 0.0,
                    dashes: Vec::new(),
                    cap: 0.0,
                    join: 0.0,
                    miter: 10.0,
                    layer: layer.clone(),
                    fill_opacity: None,
                    stroke_opacity: None,
                    gradient: Some(gradient),
                }]));
            }
        }

        if typ >= 4.0 {
            // a mesh is its pieces of solid colour, each cut to the region as a band is; None when it has no mesh Rodeo reads
            let pieces = match self.mesh_pieces(sh_ref, typ, &mut cs, &dict)? {
                Some(p) => p,
                None => return Ok(None),
            };
            // the pieces are in the shading's space, as the mesh gives them; they go to the page through its matrix
            for piece in &pieces {
                let pts = map_points(&piece.pts, |x, y| apply(&ctm, x, y));
                if let Some(p) = band(&region, &bx, &layer, &pts, None, colour_of(piece.rgb)) {
                    out.push(p);
                }
            }
        } else if typ == 1.0 {
            let dom = numbers_of(self.r, dict.get("Domain"))?.unwrap_or_else(|| vec![0.0, 1.0, 0.0, 1.0]);
            if dom.len() < 4 {
                return Ok(None);
            }
            let mx = numbers_of(self.r, dict.get("Matrix"))?;
            let m: M6 = match mx {
                Some(v) if v.len() == 6 => [v[0], v[1], v[2], v[3], v[4], v[5]],
                _ => IDENTITY,
            };
            let to = mul(&m, &ctm);
            let (d0, d1, e0, e1) = (dom[0], dom[1], dom[2], dom[3]);
            // the cells: across each axis as many as the colour run along it needs, at most FUNCTION_CELLS
            let mut along_x: Vec<Vec<f64>> = Vec::new();
            let mut along_y: Vec<Vec<f64>> = Vec::new();
            for i in 0..=FUNCTION_SAMPLES {
                let u = i as f64 / FUNCTION_SAMPLES as f64;
                let cx = colour_at(self.r, &mut cs, &fo, &[d0 + u * (d1 - d0), (e0 + e1) / 2.0])?;
                let cy = colour_at(self.r, &mut cs, &fo, &[(d0 + d1) / 2.0, e0 + u * (e1 - e0)])?;
                let (cx, cy) = match (cx, cy) {
                    (Some(x), Some(y)) => (x, y),
                    _ => return Ok(None),
                };
                along_x.push(vec![cx.r, cx.g, cx.b]);
                along_y.push(vec![cy.r, cy.g, cy.b]);
            }
            let nx = js::min(FUNCTION_CELLS as f64, band_count(total_variation(&along_x))) as usize;
            let ny = js::min(FUNCTION_CELLS as f64, band_count(total_variation(&along_y))) as usize;
            for i in 0..nx {
                for j in 0..ny {
                    let xa = d0 + ((d1 - d0) * i as f64) / nx as f64;
                    let xb = d0 + ((d1 - d0) * (i + 1) as f64) / nx as f64;
                    let ya = e0 + ((e1 - e0) * j as f64) / ny as f64;
                    let yb = e0 + ((e1 - e0) * (j + 1) as f64) / ny as f64;
                    // each cell takes the colour at its centre
                    let c = match colour_at(self.r, &mut cs, &fo, &[(xa + xb) / 2.0, (ya + yb) / 2.0])? {
                        Some(c) => c,
                        None => return Ok(None),
                    };
                    // each cell runs one cell into its neighbours to the right and above, which are painted after it
                    let xe = if i < nx - 1 { xb + (d1 - d0) / nx as f64 } else { xb };
                    let ye = if j < ny - 1 { yb + (e1 - e0) / ny as f64 } else { yb };
                    let quad = map_points(&[Pt { x: xa, y: ya }, Pt { x: xe, y: ya }, Pt { x: xe, y: ye }, Pt { x: xa, y: ye }], |x, y| apply(&to, x, y));
                    if let Some(p) = band(&region, &bx, &layer, &quad, None, c) {
                        out.push(p);
                    }
                }
            }
        } else {
            let dom = numbers_of(self.r, dict.get("Domain"))?.unwrap_or_else(|| vec![0.0, 1.0]);
            if dom.len() < 2 {
                return Ok(None);
            }
            let (ext0, ext1) = extends_of(self.r, &dict)?;
            let first = run_colour(self.r, &mut cs, &fo, &dom, 0.0)?;
            let last = run_colour(self.r, &mut cs, &fo, &dom, 1.0)?;
            let (first, last) = match (first, last) {
                (Some(a), Some(b)) => (a, b),
                _ => return Ok(None),
            };
            let c = numbers_of(self.r, dict.get("Coords"))?;
            // the part of the run (lo to hi) that the region reaches: its bands are cut across that part only
            let mut lo = 0.0f64;
            let mut hi = 0.0f64;
            let mut growing = false;
            let mut shrinking = false;
            let geo: Geo;
            if typ == 2.0 {
                let v = match &c {
                    Some(v) if v.len() >= 4 && !(v[0] == v[2] && v[1] == v[3]) => v.clone(),
                    _ => return Ok(None),
                };
                let (x0, y0, x1, y1) = (v[0], v[1], v[2], v[3]);
                // the box's corners project onto the axis, from 0 at its start to 1 at its end
                let pa = apply(&ctm, x0, y0);
                let pb = apply(&ctm, x1, y1);
                let ux = pb.x - pa.x;
                let uy = pb.y - pa.y;
                let len2 = ux * ux + uy * uy;
                if !(len2 > 0.0) {
                    return Ok(None);
                }
                let mut along: Vec<f64> = Vec::with_capacity(4);
                for x in [bx.x0, bx.x1] {
                    for y in [bx.y0, bx.y1] {
                        along.push(((x - pa.x) * ux + (y - pa.y) * uy) / len2);
                    }
                }
                lo = js::max(0.0, js::min_of(&along));
                hi = js::min(1.0, js::max_of(&along));
                geo = Geo::Axial([x0, y0, x1, y1]);
            } else {
                let v = match &c {
                    Some(v) if v.len() >= 6 && !(v[2] < 0.0) && !(v[5] < 0.0) => v.clone(),
                    _ => return Ok(None),
                };
                let (x0, y0, r0, x1, y1, r1) = (v[0], v[1], v[2], v[3], v[4], v[5]);
                let dr = r1 - r0;
                let nested = dr * dr >= js::pow(x1 - x0, 2.0) + js::pow(y1 - y0, 2.0);
                growing = nested && dr > 0.0;
                shrinking = nested && dr < 0.0;
                let g = Geo::Radial([x0, y0, r0, x1, y1, r1]);
                // the circles whose boxes meet the region's box, sampled along the run; the run is cut where they start and stop
                let mut fi: i64 = -1;
                let mut la: i64 = -1;
                for i in 0..=SHADING_SAMPLES {
                    let db = disc_at(&g, &ctm, i as f64 / SHADING_SAMPLES as f64).and_then(|d| box_of_points(&d));
                    if let Some(db) = db {
                        if boxes_meet(&db, &bx) {
                            if fi < 0 {
                                fi = i as i64;
                            }
                            la = i as i64;
                        }
                    }
                }
                if fi >= 0 {
                    lo = js::max(0.0, (fi as f64 - 1.0) / SHADING_SAMPLES as f64);
                    hi = js::min(1.0, (la as f64 + 1.0) / SHADING_SAMPLES as f64);
                }
                geo = g;
            }
            // the bands: as many as the colour run across the reached part needs
            let reached = hi > lo;
            let mut ramp: Vec<Vec<f64>> = Vec::new();
            if reached {
                for i in 0..=SHADING_SAMPLES {
                    let cc = match run_colour(self.r, &mut cs, &fo, &dom, lo + ((hi - lo) * i as f64) / SHADING_SAMPLES as f64)? {
                        Some(cc) => cc,
                        None => return Ok(None),
                    };
                    ramp.push(vec![cc.r, cc.g, cc.b]);
                }
            }
            let n = if reached { band_count(total_variation(&ramp)) as usize } else { 0 };
            match geo {
                Geo::Axial([x0, y0, x1, y1]) => {
                    // an extended end is one strip past the axis that takes the colour of its end
                    if ext0 {
                        let pts = map_points(&axial_strip(x0, y0, x1, y1, -STRIP_REACH, 0.0), |x, y| apply(&ctm, x, y));
                        if let Some(p) = band(&region, &bx, &layer, &pts, None, first) {
                            out.push(p);
                        }
                    }
                    for k in 0..n {
                        let colour = match run_colour(self.r, &mut cs, &fo, &dom, lo + ((hi - lo) * (k as f64 + 0.5)) / n as f64)? {
                            Some(c) => c,
                            None => return Ok(None),
                        };
                        // the band runs one band width into the next, which is painted after it, so no seam shows between them
                        let next = (k + 1 + if k < n - 1 { 1 } else { 0 }) as f64;
                        let sa = lo + ((hi - lo) * k as f64) / n as f64;
                        let sb = lo + ((hi - lo) * next) / n as f64;
                        let pts = map_points(&axial_strip(x0, y0, x1, y1, sa, sb), |x, y| apply(&ctm, x, y));
                        if let Some(p) = band(&region, &bx, &layer, &pts, None, colour) {
                            out.push(p);
                        }
                    }
                    if ext1 {
                        let pts = map_points(&axial_strip(x0, y0, x1, y1, 1.0, 1.0 + STRIP_REACH), |x, y| apply(&ctm, x, y));
                        if let Some(p) = band(&region, &bx, &layer, &pts, None, last) {
                            out.push(p);
                        }
                    }
                }
                Geo::Radial(_) => {
                    // A place takes the colour of the last circle through it. Circles that grow round the start circle pass once
                    // through each place, so their discs are painted from the outermost in, each place keeping the smallest disc
                    // that holds it; any other run (circles that shrink, or move faster than they grow) is painted from the start
                    // on, each disc over the one before. Each disc takes the colour at the middle of its band.
                    let whole = [Pt { x: bx.x0, y: bx.y0 }, Pt { x: bx.x1, y: bx.y0 }, Pt { x: bx.x1, y: bx.y1 }, Pt { x: bx.x0, y: bx.y1 }];
                    let mut colours: Vec<PdfColor> = Vec::with_capacity(n);
                    for k in 0..n {
                        let colour = match run_colour(self.r, &mut cs, &fo, &dom, lo + ((hi - lo) * (k as f64 + 0.5)) / n as f64)? {
                            Some(c) => c,
                            None => return Ok(None),
                        };
                        colours.push(colour);
                    }
                    let start = disc_at(&geo, &ctm, 0.0);
                    if growing {
                        // with no Extend at the start, nothing is painted inside the start circle: each disc has it as a hole
                        let hole: Option<Vec<Pt>> = if ext0 { None } else { start.clone() };
                        if ext1 {
                            if let Some(p) = band(&region, &bx, &layer, &whole, hole.as_deref(), last) {
                                out.push(p);
                            }
                        }
                        for k in (0..n).rev() {
                            if let Some(d) = disc_at(&geo, &ctm, lo + ((hi - lo) * (k as f64 + 1.0)) / n as f64) {
                                if let Some(p) = band(&region, &bx, &layer, &d, hole.as_deref(), colours[k]) {
                                    out.push(p);
                                }
                            }
                        }
                        if ext0 {
                            if let Some(st) = &start {
                                if let Some(p) = band(&region, &bx, &layer, st, None, first) {
                                    out.push(p);
                                }
                            }
                        }
                    } else {
                        // shrinking circles extended at the start grow past it, over the whole region
                        if ext0 && shrinking {
                            if let Some(p) = band(&region, &bx, &layer, &whole, None, first) {
                                out.push(p);
                            }
                        }
                        for k in 0..n {
                            if let Some(d) = disc_at(&geo, &ctm, lo + ((hi - lo) * k as f64) / n as f64) {
                                if let Some(p) = band(&region, &bx, &layer, &d, None, colours[k]) {
                                    out.push(p);
                                }
                            }
                        }
                        if let Some(end) = disc_at(&geo, &ctm, 1.0) {
                            if ext1 {
                                if let Some(p) = band(&region, &bx, &layer, &end, None, last) {
                                    out.push(p);
                                }
                            }
                        }
                    }
                }
            }
        }
        self.banded_gradients += 1;
        Ok(Some(out))
    }

    /// The pieces of a mesh shading (types 4 to 7) in its own space, each a convex outline and its solid colour: read
    /// from the stream, and cut as its type says. Its function, when it has one, takes the parameter a vertex or patch
    /// corner carries. None when the stream has no mesh Rodeo reads, or it has more elements than it takes (read.ts's
    /// meshPieces). `sh_ref` is the shading object; `dict` its dictionary.
    pub fn mesh_pieces(&mut self, sh_ref: &Obj, typ: f64, cs: &mut ColorSpace, dict: &Dict) -> Result<Option<Vec<MeshPiece>>, String> {
        let sh = self.r.get(sh_ref)?;
        let stream: Rc<Stream> = match sh {
            Obj::Stream(s) => s,
            _ => return Ok(None),
        };
        let bpcoord = num_of(self.r, dict, "BitsPerCoordinate")?;
        let bpcomp = num_of(self.r, dict, "BitsPerComponent")?;
        let bpflag = num_or(self.r, dict, "BitsPerFlag", 8.0)?;
        let ok = [1.0, 2.0, 4.0, 8.0, 12.0, 16.0, 24.0, 32.0].contains(&bpcoord) && [1.0, 2.0, 4.0, 8.0, 12.0, 16.0].contains(&bpcomp) && [2.0, 4.0, 8.0].contains(&bpflag);
        if !ok {
            return Ok(None);
        }
        let fn_raw = dict.get("Function").cloned().unwrap_or(Obj::Null);
        let has_function = !matches!(self.r.get(&fn_raw)?, Obj::Null);
        let tint = if has_function {
            match prepare_function_outputs(self.r, &fn_raw)? {
                Some(t) => Some(t),
                None => return Ok(None),
            }
        } else {
            None
        };
        let layout = MeshLayout {
            bpcoord: bpcoord as usize,
            bpcomp: bpcomp as usize,
            bpflag: bpflag as usize,
            decode: numbers_of(self.r, dict.get("Decode"))?.unwrap_or_default(),
            comps: if has_function { 1 } else { cs.n },
            vertices_per_row: num_of(self.r, dict, "VerticesPerRow")?,
        };
        let data = match self.r.decode(&stream) {
            Ok(d) => d,
            Err(_) => return Ok(None),
        };
        let mut ctx = RgbOf { r: &mut *self.r, cs, tint, failure: None };
        let pieces = if typ == 4.0 || typ == 5.0 {
            match read_mesh_triangles(data.as_slice(), typ as u32, &layout)? {
                Some(tris) => Some(mesh_triangles(&tris, &mut |c: &[f64]| ctx.rgb(c))),
                None => None,
            }
        } else {
            let typ_patch = if typ == 6.0 { 6 } else { 7 };
            match read_mesh_patches(data.as_slice(), typ_patch, &layout) {
                Some(patches) => Some(mesh_patches(&patches, &mut |c: &[f64]| ctx.rgb(c))),
                None => None,
            }
        };
        if let Some(e) = ctx.failure.take() {
            return Err(e);
        }
        Ok(pieces)
    }

    /// The colour of the named pattern a Pattern colour space paints with (`scn` with a name); None for any other space
    /// (read.ts's patternFor). `is_pattern` is whether the fill's colour space is Pattern; `draw` runs a tiling cell.
    pub fn pattern_for(&mut self, is_pattern: bool, name: Option<&str>, res: Option<&Dict>, depth: u32, draw: DrawFn) -> Result<Option<PdfColor>, String> {
        if !is_pattern {
            return Ok(None);
        }
        let name = match name {
            Some(n) => n,
            None => return Ok(None),
        };
        let pats = match res {
            Some(rd) => self.r.field(rd, "Pattern")?,
            None => Obj::Null,
        };
        let pats = match pats {
            Obj::Dict(d) => d,
            _ => return Ok(None),
        };
        let pat = match pats.get(name) {
            Some(o) => o.clone(),
            None => Obj::Null,
        };
        Ok(Some(self.pattern_colour(&pat, res, depth, draw)?.unwrap_or(gray(0.5))))
    }

    /// The colour a tiling pattern (type 1) is painted as: its cell's paths, each filled with its own colour and weighted
    /// by its box's area (a stroke weighs 1). A shading pattern (type 2) is its shading's colour. None when neither has a
    /// colour to read (read.ts's patternColour). The cell runs through `draw` on a Painter that shares this one's Type 3
    /// state, as the TypeScript's sub-painter shares it.
    pub fn pattern_colour(&mut self, pat: &Obj, res: Option<&Dict>, depth: u32, draw: DrawFn) -> Result<Option<PdfColor>, String> {
        let p = self.r.get(pat)?;
        let dict = match dict_of(&p) {
            Some(d) => d,
            None => return Ok(None),
        };
        let typ = num_of(self.r, &dict, "PatternType")?;
        if typ == 2.0 {
            let sh = self.r.field(&dict, "Shading")?;
            return self.shading_colour(&sh, res);
        }
        let stream: Rc<Stream> = match &p {
            Obj::Stream(s) if typ == 1.0 && depth < MAX_FORM_DEPTH => s.clone(),
            _ => return Ok(None),
        };
        let own = self.r.field(&dict, "Resources")?;
        let own_dict: Option<Dict> = match own {
            Obj::Dict(d) => Some((*d).clone()),
            _ => None,
        };
        let sub_res: Option<&Dict> = match &own_dict {
            Some(d) => Some(d),
            None => res,
        };
        let data = self.r.decode(&stream)?;
        // the sub-painter shares this one's Type 3 state (moved in for the cell, and back after it)
        let t3 = std::mem::replace(&mut self.t3, Type3State { glyphs: 0, active: HashSet::new(), bodies: HashMap::new(), skipped: Vec::new(), masked: false });
        let oc = self.oc.clone();
        let mut sub = Painter::new(&mut *self.r, oc, true);
        sub.t3 = t3;
        let drawn = draw(&mut sub, data.as_slice(), sub_res, start_state(IDENTITY), depth + 1);
        let paths = std::mem::take(&mut sub.paths);
        let t3_back = sub.t3;
        self.t3 = t3_back;
        drawn?;
        let mut w = 0.0f64;
        let mut acc = [0.0f64; 3];
        for path in &paths {
            let colour = match (path.fill, path.stroke) {
                (Some(f), _) => f,
                (None, Some(s)) => s,
                _ => continue,
            };
            let mut weight = 1.0f64;
            if path.fill.is_some() {
                let xs: Vec<f64> = path.subpaths.iter().flat_map(|q| q.points.iter().map(|pt| pt.x)).collect();
                let ys: Vec<f64> = path.subpaths.iter().flat_map(|q| q.points.iter().map(|pt| pt.y)).collect();
                weight = js::max(1e-9, (js::max_of(&xs) - js::min_of(&xs)) * (js::max_of(&ys) - js::min_of(&ys)));
            }
            acc[0] += colour.r * weight;
            acc[1] += colour.g * weight;
            acc[2] += colour.b * weight;
            w += weight;
        }
        Ok(if w > 0.0 { Some(PdfColor { r: acc[0] / w, g: acc[1] / w, b: acc[2] / w }) } else { None })
    }
}

/// A dictionary's number (read.ts's num(r.get(dict.get(key)))), 0 where it is missing or not a finite number.
fn num_of(r: &mut Reader, dict: &Dict, key: &str) -> Result<f64, String> {
    num_or(r, dict, key, 0.0)
}

/// A dictionary's number with its default (read.ts's num(r.get(dict.get(key)), dflt)).
fn num_or(r: &mut Reader, dict: &Dict, key: &str, dflt: f64) -> Result<f64, String> {
    let v = r.field(dict, key)?;
    Ok(crate::function::num(&v, dflt))
}
