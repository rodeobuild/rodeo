//! The B-rep model as the TypeScript packs it for the module (../src/brepStep.ts's packBrep): one flat list of numbers,
//! read in order here. The layout, every item a number:
//!
//!   edgeCount, then each unique edge once (so an edge two coedges share is one entry, as the TypeScript's identity
//!     keeps it): curveCode (0 no curve, 1 line, 2 ellipse, 3 nurbs, 4 kind "unknown", 5 any other kind), reversed
//!     (0 or 1), start (3), end (3), then the curve's numbers: a line origin (3) dir (3); an ellipse center (3) normal (3)
//!     major (3) ratio; a nurbs degree, knot count and knots, point count and points (3 each), hasWeights (0 or 1) and,
//!     when 1, the weight count and weights
//!   bodyCount, then per body: shellCount, per shell: faceCount, per face: surfaceCode (0 other or unknown, 1 plane,
//!     2 cone, 3 sphere, 4 torus, 5 nurbs), reversed, the surface's numbers (a plane origin normal uDir; a cone origin
//!     axis major ratio sinHalf cosHalf, its major a vector; a sphere center radius uDir pole; a torus center axis major
//!     minor uDir; a nurbs degreeU degreeV countU countV, knotsU and knotsV as counts then knots, point count and points,
//!     hasWeights and the weights as in an edge), loopCount, then per loop: coedgeCount and each coedge's code, the
//!     edge's index times two plus one when the coedge runs backwards.
//!
//! Anything the TypeScript would read differently (a number missing, a value of another type, a code out of range)
//! is handed back to the TypeScript rather than guessed at.

pub type V3 = [f64; 3];
pub type R<T> = Result<T, String>;

/// The hand-off: the input is one the module does not read as the TypeScript does, so the TypeScript reads it.
pub fn handed<T>() -> R<T> {
    Err(rodeo_format::wasm::to_typescript("a B-rep field the module does not read as the TypeScript does"))
}

pub enum Curve {
    /// no curve (the TypeScript's `curve: null`): the edge is a vertex
    None,
    Line { origin: V3, dir: V3 },
    Ellipse { center: V3, normal: V3, major: V3, ratio: f64 },
    Nurbs { degree: f64, knots: Vec<f64>, points: Vec<V3>, weights: Option<Vec<f64>> },
    /// kind "unknown": a straight line between the edge's ends
    Unknown,
    /// a kind curveOf does not know: no STEP curve
    Other,
}

pub struct Edge {
    pub start: V3,
    pub end: V3,
    pub curve: Curve,
    pub reversed: bool,
}

pub enum Surface {
    Plane { origin: V3, normal: V3, u_dir: V3 },
    Cone { origin: V3, axis: V3, major: V3, ratio: f64, sin_half: f64, cos_half: f64 },
    Sphere { center: V3, radius: f64, u_dir: V3, pole: V3 },
    Torus { center: V3, axis: V3, major: f64, minor: f64, u_dir: V3 },
    Nurbs { degree_u: f64, degree_v: f64, count_u: f64, count_v: f64, knots_u: Vec<f64>, knots_v: Vec<f64>, points: Vec<V3>, weights: Option<Vec<f64>> },
    /// a kind surfaceOf does not know (or "unknown"): no STEP surface
    Other,
}

impl Surface {
    /// the TypeScript's `kind === "sphere" || kind === "torus"`
    pub fn is_sphere_or_torus(&self) -> bool {
        matches!(self, Surface::Sphere { .. } | Surface::Torus { .. })
    }
}

pub struct Face {
    pub surface: Surface,
    pub reversed: bool,
    /// each loop's coedge codes
    pub loops: Vec<Vec<usize>>,
}

pub struct Model {
    pub stamp: String,
    pub edges: Vec<Edge>,
    /// bodies → shells → faces
    pub bodies: Vec<Vec<Vec<Face>>>,
}

/// Reads the numbers in order.
struct Reader<'a> {
    a: &'a [f64],
    at: usize,
}

impl Reader<'_> {
    fn next(&mut self) -> R<f64> {
        match self.a.get(self.at) {
            Some(&x) => {
                self.at += 1;
                Ok(x)
            }
            None => handed(),
        }
    }

    /// A count of the items that follow: a whole number no bigger than what is left, so no reservation runs past the data.
    fn count(&mut self) -> R<usize> {
        let x = self.next()?;
        let left = self.a.len() - self.at;
        if x >= 0.0 && x.fract() == 0.0 && x <= left as f64 {
            Ok(x as usize)
        } else {
            handed()
        }
    }

    /// 0 or 1
    fn flag(&mut self) -> R<bool> {
        match self.next()? {
            x if x == 0.0 => Ok(false),
            x if x == 1.0 => Ok(true),
            _ => handed(),
        }
    }

    fn v3(&mut self) -> R<V3> {
        Ok([self.next()?, self.next()?, self.next()?])
    }

    fn v3s(&mut self) -> R<Vec<V3>> {
        let n = self.count()?;
        if n * 3 > self.a.len() - self.at {
            return handed();
        }
        let mut out = Vec::new();
        for _ in 0..n {
            out.push(self.v3()?);
        }
        Ok(out)
    }

    fn nums(&mut self) -> R<Vec<f64>> {
        let n = self.count()?;
        let mut out = Vec::new();
        for _ in 0..n {
            out.push(self.next()?);
        }
        Ok(out)
    }

    /// hasWeights, then the weights when there are some (a null or missing weights is no weights, as the TypeScript's `!weights`)
    fn weights(&mut self) -> R<Option<Vec<f64>>> {
        if self.flag()? {
            Ok(Some(self.nums()?))
        } else {
            Ok(None)
        }
    }
}

fn edge(r: &mut Reader) -> R<Edge> {
    let curve_code = r.next()?;
    let reversed = r.flag()?;
    let start = r.v3()?;
    let end = r.v3()?;
    let curve = match curve_code {
        x if x == 0.0 => Curve::None,
        x if x == 1.0 => Curve::Line { origin: r.v3()?, dir: r.v3()? },
        x if x == 2.0 => Curve::Ellipse { center: r.v3()?, normal: r.v3()?, major: r.v3()?, ratio: r.next()? },
        x if x == 3.0 => {
            let degree = r.next()?;
            let knots = r.nums()?;
            let points = r.v3s()?;
            Curve::Nurbs { degree, knots, points, weights: r.weights()? }
        }
        x if x == 4.0 => Curve::Unknown,
        x if x == 5.0 => Curve::Other,
        _ => return handed(),
    };
    Ok(Edge { start, end, curve, reversed })
}

/// A surface's numbers, after its code and `reversed`.
fn surface(r: &mut Reader, code: f64) -> R<Surface> {
    Ok(match code {
        x if x == 0.0 => Surface::Other,
        x if x == 1.0 => Surface::Plane { origin: r.v3()?, normal: r.v3()?, u_dir: r.v3()? },
        x if x == 2.0 => Surface::Cone { origin: r.v3()?, axis: r.v3()?, major: r.v3()?, ratio: r.next()?, sin_half: r.next()?, cos_half: r.next()? },
        x if x == 3.0 => Surface::Sphere { center: r.v3()?, radius: r.next()?, u_dir: r.v3()?, pole: r.v3()? },
        x if x == 4.0 => Surface::Torus { center: r.v3()?, axis: r.v3()?, major: r.next()?, minor: r.next()?, u_dir: r.v3()? },
        x if x == 5.0 => {
            let degree_u = r.next()?;
            let degree_v = r.next()?;
            let count_u = r.next()?;
            let count_v = r.next()?;
            let knots_u = r.nums()?;
            let knots_v = r.nums()?;
            let points = r.v3s()?;
            Surface::Nurbs { degree_u, degree_v, count_u, count_v, knots_u, knots_v, points, weights: r.weights()? }
        }
        _ => return handed(),
    })
}

/// The packed input: the stamp and the numbers (`nums`, a Float64Array), read as the layout above says.
pub fn model(stamp: &str, nums: &[f64]) -> R<Model> {
    let mut r = Reader { a: nums, at: 0 };
    let edge_count = r.count()?;
    let mut edges = Vec::new();
    for _ in 0..edge_count {
        edges.push(edge(&mut r)?);
    }
    let body_count = r.count()?;
    let mut bodies = Vec::new();
    for _ in 0..body_count {
        let shell_count = r.count()?;
        let mut shells = Vec::new();
        for _ in 0..shell_count {
            let face_count = r.count()?;
            let mut faces = Vec::new();
            for _ in 0..face_count {
                let code = r.next()?;
                let reversed = r.flag()?;
                let surface = surface(&mut r, code)?;
                let loop_count = r.count()?;
                let mut loops = Vec::new();
                for _ in 0..loop_count {
                    let coedge_count = r.count()?;
                    let mut codes = Vec::new();
                    for _ in 0..coedge_count {
                        let code = r.next()?;
                        if code < 0.0 || code.fract() != 0.0 || code >= (2 * edges.len()) as f64 {
                            return handed();
                        }
                        codes.push(code as usize);
                    }
                    loops.push(codes);
                }
                faces.push(Face { surface, reversed, loops });
            }
            shells.push(faces);
        }
        bodies.push(shells);
    }
    if r.at != nums.len() {
        return handed();
    }
    Ok(Model { stamp: stamp.to_string(), edges, bodies })
}
