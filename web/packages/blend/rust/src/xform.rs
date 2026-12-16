//! Object transforms and surface objects (read.ts's world, local, surfaceObject, surfaceGrid and surfaceKey), with the
//! matrix helpers (fromColumns, mul, rotAbout, eulerMat, quatMat, axisAngleMat).

use crate::curve::{CU_NURBS, CU_NURB_CYCLIC};
use crate::object::{Item, Mat, IDENT};
use crate::read::{Reader, Ref, R};
use crate::scene::*;
use rodeo_format::js;

pub const PAROBJECT: i32 = 0;
pub const PARTYPE_MASK: i32 = 0x0f;
pub const ROT_AXIS_ANGLE: f64 = -1.0;
pub const CU_NURB_ENDPOINT: i32 = 2;
pub const CU_NURB_BEZIER: i32 = 4;

/// The axes of each Euler order (XYZ, XZY, YXZ, YZX, ZXY, ZYX), in the order they turn (read.ts's EULER_ORDER).
const EULER_ORDER: [[usize; 3]; 6] = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

/// Blender's matrices are stored column by column; this reads one row by row (read.ts's fromColumns).
pub fn from_columns(a: &[f64]) -> Mat {
    let mut m = [0.0f64; 16];
    for r in 0..4 {
        for c in 0..4 {
            m[r * 4 + c] = a[c * 4 + r];
        }
    }
    m
}

/// a times b (read.ts's mul): each sum starts at 0 and adds its products in order.
pub fn mul(a: &Mat, b: &Mat) -> Mat {
    let mut m = [0.0f64; 16];
    for r in 0..4 {
        for c in 0..4 {
            let mut s = 0.0f64;
            for k in 0..4 {
                s += a[r * 4 + k] * b[k * 4 + c];
            }
            m[r * 4 + c] = s;
        }
    }
    m
}

/// A rotation about the x (0), y (1) or z (2) axis, by an angle in radians.
fn rot_about(axis: usize, angle: f64) -> Mat {
    let c = js::cos(angle);
    let s = js::sin(angle);
    match axis {
        0 => [1.0, 0.0, 0.0, 0.0, 0.0, c, -s, 0.0, 0.0, s, c, 0.0, 0.0, 0.0, 0.0, 1.0],
        1 => [c, 0.0, s, 0.0, 0.0, 1.0, 0.0, 0.0, -s, 0.0, c, 0.0, 0.0, 0.0, 0.0, 1.0],
        _ => [c, -s, 0.0, 0.0, s, c, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0],
    }
}

/// Euler angles in a mode (1 to 6): the first axis turns first (read.ts's eulerMat).
pub fn euler_mat(e: &[f64], mode: f64) -> Mat {
    let idx = js::rem(mode - 1.0, 6.0) as usize;
    let [a, b, c] = EULER_ORDER[idx];
    mul(&rot_about(c, e[c]), &mul(&rot_about(b, e[b]), &rot_about(a, e[a])))
}

/// A quaternion (w, x, y, z) as a matrix; zero is taken as no rotation (read.ts's quatMat).
pub fn quat_mat(q: &[f64]) -> Mat {
    let n = js::hypot(&[q[0], q[1], q[2], q[3]]);
    let (w, x, y, z) = if n > 0.0 { (q[0] / n, q[1] / n, q[2] / n, q[3] / n) } else { (1.0, 0.0, 0.0, 0.0) };
    [
        1.0 - 2.0 * (y * y + z * z),
        2.0 * (x * y - w * z),
        2.0 * (x * z + w * y),
        0.0,
        2.0 * (x * y + w * z),
        1.0 - 2.0 * (x * x + z * z),
        2.0 * (y * z - w * x),
        0.0,
        2.0 * (x * z - w * y),
        2.0 * (y * z + w * x),
        1.0 - 2.0 * (x * x + y * y),
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
    ]
}

/// An axis and an angle (radians) as a matrix; a zero axis is no rotation (read.ts's axisAngleMat).
pub fn axis_angle_mat(ax: &[f64], angle: f64) -> Mat {
    let n = js::hypot3(ax[0], ax[1], ax[2]);
    if n == 0.0 {
        return IDENT;
    }
    let (x, y, z) = (ax[0] / n, ax[1] / n, ax[2] / n);
    let c = js::cos(angle);
    let s = js::sin(angle);
    let t = 1.0 - c;
    [
        t * x * x + c,
        t * x * y - s * z,
        t * x * z + s * y,
        0.0,
        t * x * y + s * z,
        t * y * y + c,
        t * y * z - s * x,
        0.0,
        t * x * z - s * y,
        t * y * z + s * x,
        t * z * z + c,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
    ]
}

impl Reader<'_> {
    /// An object's world matrix: the file's own where it keeps one, else its parent's times its parent inverse times its
    /// own (read.ts's world). Cached by the object's position.
    pub fn world(&mut self, ob: Ref, depth: usize) -> R<Mat> {
        if let Some(known) = self.worlds.get(&ob.at) {
            return Ok(to_mat(known));
        }
        let m: Mat = if self.has(ob, &["obmat", "object_to_world"]) {
            let f = self.floats(ob, &["obmat", "object_to_world"], 16)?;
            from_columns(&f)
        } else {
            let mut m = self.local(ob)?;
            let addr = self.opt_ptr(ob, &["parent"])?;
            if let Some(parent) = self.ref_of(addr, "Object")? {
                if depth < MAX_DEPTH && (js::to_int32(self.num(ob, &["partype"])?) & PARTYPE_MASK) == PAROBJECT {
                    let pw = self.world(parent, depth + 1)?;
                    let inv = from_columns(&self.floats(ob, &["parentinv"], 16)?);
                    m = mul(&mul(&pw, &inv), &m);
                }
            }
            m
        };
        self.worlds.insert(ob.at, m.to_vec());
        Ok(m)
    }

    /// An object's own transform: its location and deltas, then rotation, then scale and delta scale (read.ts's local).
    pub fn local(&self, ob: Ref) -> R<Mat> {
        let loc = self.floats(ob, &["loc"], 3)?;
        let dloc = self.floats(ob, &["dloc"], 3)?;
        let size = self.floats(ob, &["size"], 3)?;
        let dscale = self.floats(ob, &["dscale"], 3)?;
        let mode = self.num(ob, &["rotmode"])?;
        let rot: Mat = if mode > 0.0 {
            let d = euler_mat(&self.floats(ob, &["drot"], 3)?, mode);
            let r = euler_mat(&self.floats(ob, &["rot"], 3)?, mode);
            mul(&d, &r)
        } else if mode == ROT_AXIS_ANGLE {
            let ax = self.floats(ob, &["rotAxis"], 3)?;
            let dax = self.floats(ob, &["drotAxis"], 3)?;
            let da = axis_angle_mat(&dax, self.num(ob, &["drotAngle"])?);
            let a = axis_angle_mat(&ax, self.num(ob, &["rotAngle"])?);
            mul(&da, &a)
        } else {
            let q = self.floats(ob, &["quat"], 4)?;
            let dq = self.floats(ob, &["dquat"], 4)?;
            mul(&quat_mat(&dq), &quat_mat(&q))
        };
        let mut m = rot;
        for r in 0..3 {
            for c in 0..3 {
                m[r * 4 + c] *= size[c] * dscale[c];
            }
        }
        m[3] = loc[0] + dloc[0];
        m[7] = loc[1] + dloc[1];
        m[11] = loc[2] + dloc[2];
        Ok(m)
    }

    /// A surface object's NURBS surfaces, each evaluated to its grid and drawn as quads (read.ts's surfaceObject).
    pub fn surface_object(&mut self, ob: Ref, holder: &str, out: &mut Vec<Item>, hidden: bool) -> R<()> {
        let addr = self.ptr(ob, &["data"])?;
        let cu = match self.ref_of(addr, "Curve")? {
            Some(cu) => cu,
            None => return Ok(()),
        };
        let mut grids: Vec<Grid> = Vec::new();
        for nu in self.list(cu, &["nurb"], "Nurb")? {
            // a direction with Bezier knots and no endpoint evaluates to no points in Blender
            let flagu = js::to_int32(self.num(nu, &["flagu"])?);
            let flagv = js::to_int32(self.num(nu, &["flagv"])?);
            let bezier_open = ((flagu & CU_NURB_BEZIER) != 0 && (flagu & CU_NURB_ENDPOINT) == 0) || ((flagv & CU_NURB_BEZIER) != 0 && (flagv & CU_NURB_ENDPOINT) == 0);
            if bezier_open {
                self.leave("empty surface");
                return Ok(());
            }
            let grid = if self.num(nu, &["type"])? == CU_NURBS { self.surface_grid(nu)? } else { None };
            match grid {
                Some(g) => grids.push(g),
                None => {
                    self.leave("curve or surface");
                    return Ok(());
                }
            }
        }
        if grids.is_empty() {
            return Ok(());
        }
        let world = self.world(ob, 0)?;
        let name = self.name_of(ob)?;
        let key = self.surface_key(ob, cu)?;
        let mut part = self.part_of(&name, key, &mut |_s| Ok(false), None)?;
        for g in &grids {
            // a grid point's index: U is the outer run, V the inner one; a wrapped direction closes its last row or column on the first
            let at = |a: usize, b: usize| -> usize { (a * g.rows + b) * 3 };
            let na = if g.wrap_u { g.cols } else { g.cols - 1 };
            let nb = if g.wrap_v { g.rows } else { g.rows - 1 };
            for a in 0..na {
                let a1 = (a + 1) % g.cols;
                for b in 0..nb {
                    let b1 = (b + 1) % g.rows;
                    let mut corners: Vec<f64> = Vec::new();
                    for (i, j) in [(a, b), (a1, b), (a1, b1), (a, b1)] {
                        let p = at(i, j);
                        let (x, y, z) = (g.xyz[p], g.xyz[p + 1], g.xyz[p + 2]);
                        for r in 0..3 {
                            corners.push(world[r * 4] * x + world[r * 4 + 1] * y + world[r * 4 + 2] * z + world[r * 4 + 3]);
                        }
                    }
                    part.faces.push(&corners);
                }
            }
        }
        if part.faces.is_empty() {
            return Ok(());
        }
        if hidden {
            part.tag = Some(HIDDEN_TAG.to_string());
            self.hidden_count += 1;
        }
        out.push(Item { holder: holder.to_string(), parts: vec![part] });
        Ok(())
    }

    /// One NURBS surface's grid from its control net, or None when the net can't be read (read.ts's surfaceGrid).
    pub fn surface_grid(&self, nu: Ref) -> R<Option<Grid>> {
        let pu = self.num(nu, &["pntsu"])?;
        let pv = self.num(nu, &["pntsv"])?;
        let bp = self.ptr(nu, &["bp"])?;
        if pv < 2.0 || pu < 2.0 || bp == 0 {
            return Ok(None);
        }
        let mut flat: Vec<f64> = Vec::new();
        let mut i = 0usize;
        while (i as f64) < pu * pv {
            let r = match self.array_at(bp, "BPoint", i)? {
                Some(r) => r,
                None => return Ok(None),
            };
            flat.extend(self.floats(r, &["vec"], 4)?);
            i += 1;
        }
        let resolu = js::max(1.0, self.num(nu, &["resolu"])?);
        let resolv = js::max(1.0, self.num(nu, &["resolv"])?);
        let flagu = self.num(nu, &["flagu"])?;
        let flagv = self.num(nu, &["flagv"])?;
        let flagu_i = js::to_int32(flagu);
        let flagv_i = js::to_int32(flagv);
        // Blender's grid runs its first direction over the V fields, and the net's points vary U fastest
        let xyz = match crate::nurb::nurb_surface_points(&flat, pv, pu, self.num(nu, &["orderv"])?, self.num(nu, &["orderu"])?, flagv, flagu, resolv, resolu) {
            Some(x) => x,
            None => return Ok(None),
        };
        Ok(Some(Grid {
            cols: (resolv * pv) as usize,
            rows: (resolu * pu) as usize,
            xyz,
            wrap_u: (flagv_i & CU_NURB_CYCLIC) != 0,
            wrap_v: (flagu_i & CU_NURB_CYCLIC) != 0,
        }))
    }

    /// A surface object's material: its first slot, from the object when its matbits link the slot there, else the curve (read.ts's surfaceKey).
    pub fn surface_key(&self, ob: Ref, cu: Ref) -> R<u64> {
        let addr = self.opt_ptr(ob, &["matbits"])?;
        let bits = self.raw(addr);
        let linked = match bits {
            Some(b) => b.len > 0 && self.b[b.at] != 0,
            None => false,
        };
        let owner = if linked { ob } else { cu };
        if self.num(owner, &["totcol"])? < 1.0 {
            return Ok(0);
        }
        let la = self.opt_ptr(owner, &["mat"])?;
        match self.raw(la) {
            Some(list) if list.len >= self.ptr_size => self.read_ptr(list.at),
            _ => Ok(0),
        }
    }
}

/// A surface's grid (read.ts's grid record).
pub struct Grid {
    pub cols: usize,
    pub rows: usize,
    pub xyz: Vec<f64>,
    pub wrap_u: bool,
    pub wrap_v: bool,
}

fn to_mat(v: &[f64]) -> Mat {
    let mut m = [0.0f64; 16];
    m.copy_from_slice(&v[..16]);
    m
}

