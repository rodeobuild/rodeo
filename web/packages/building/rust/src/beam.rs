//! beamShapes.ts's piecesTs, step for step (the same float operations in the same order as the TypeScript): op 3901
//! beam(numbers). The numbers are one flat Float64Array in the order beamNumbers writes them: the length, the shape's code
//! (its index in BEAM_SHAPES, -1 for one it does not know), the width, depth, flange, web, bottom, slope, and end plates
//! (1 or 0). The beam comes back in one call: its pieces (role code from BEAM_ROLES, material code 0 the beam's or 1
//! "Steel", and face count), the faces, the total volume and the weight in kg. The plan is TypeScript.
//!
//! The pieces are kit_ops' sloped prisms, and volume is kit_ops' volume.

use crate::kit::{rect_ring, Face, P};
use crate::kit_ops::{sloped_prism_h, volume, HP};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

const DENSITY_TIMBER: f64 = 500.0;
const DENSITY_GLULAM: f64 = 480.0;
const DENSITY_STEEL: f64 = 7850.0;
const DENSITY_CONCRETE: f64 = 2400.0;

// the shape codes: its index in BEAM_SHAPES; anything else is -1 and builds as the plain beam does
const TIMBER: i64 = 0;
const GLULAM: i64 = 1;
const ISEC: i64 = 2;
const CHAN: i64 = 3;
const BOX: i64 = 4;
const CONC: i64 = 5;
const LINTEL: i64 = 6;
const FLITCH: i64 = 7;

// the role codes: its index in BEAM_ROLES
const R_FLANGE: u8 = 0;
const R_WEB: u8 = 1;
const R_WALL: u8 = 2;
const R_TIMBER: u8 = 3;
const R_STEEL_PLATE: u8 = 4;
const R_BEAM: u8 = 5;
const R_END_PLATE: u8 = 6;

/// A piece: its role code, its material code (0 the beam's, 1 "Steel"), its density in kg per m cubed and its faces.
pub struct Piece {
    pub role: u8,
    pub mat: u8,
    pub density: f64,
    pub faces: Vec<Face>,
}

/// beamShapes.ts's bar: a rectangle of the section (y from y0 to y1, z from z0 to z1 above the underside), run the length
/// of the beam, its underside and top following the slope; kept only when it has faces.
#[allow(clippy::too_many_arguments)]
fn bar(pieces: &mut Vec<Piece>, l: f64, b: f64, t: f64, y0: f64, y1: f64, z0: f64, z1: f64, role: u8, mat: u8, density: f64) {
    let ring: Vec<HP> = rect_ring(0.0, y0, l, y1).into_iter().map(|p: P| HP { p, b: b + p.x * t + z0, t: b + p.x * t + z1 }).collect();
    let faces = sloped_prism_h(&ring, &[]);
    if !faces.is_empty() {
        pieces.push(Piece { role, mat, density, faces });
    }
}

/// The beam's pieces, in the order the TypeScript builds them.
#[allow(clippy::too_many_arguments)]
pub fn build(l: f64, shape: i64, w: f64, d: f64, f: f64, web: f64, b: f64, slope: f64, end_plates: bool) -> Vec<Piece> {
    let t = (slope * std::f64::consts::PI / 180.0).tan();
    let steel = shape == ISEC || shape == CHAN || shape == BOX;
    let timber_density = if shape == GLULAM { DENSITY_GLULAM } else { DENSITY_TIMBER };
    let mut pieces: Vec<Piece> = Vec::new();

    if shape == ISEC {
        bar(&mut pieces, l, b, t, -w / 2.0, w / 2.0, d - f, d, R_FLANGE, 0, DENSITY_STEEL);
        bar(&mut pieces, l, b, t, -w / 2.0, w / 2.0, 0.0, f, R_FLANGE, 0, DENSITY_STEEL);
        bar(&mut pieces, l, b, t, -web / 2.0, web / 2.0, f, d - f, R_WEB, 0, DENSITY_STEEL);
    } else if shape == CHAN {
        bar(&mut pieces, l, b, t, -w / 2.0, -w / 2.0 + web, 0.0, d, R_WEB, 0, DENSITY_STEEL);
        bar(&mut pieces, l, b, t, -w / 2.0, w / 2.0, d - f, d, R_FLANGE, 0, DENSITY_STEEL);
        bar(&mut pieces, l, b, t, -w / 2.0, w / 2.0, 0.0, f, R_FLANGE, 0, DENSITY_STEEL);
    } else if shape == BOX {
        bar(&mut pieces, l, b, t, -w / 2.0, w / 2.0, 0.0, web, R_WALL, 0, DENSITY_STEEL);
        bar(&mut pieces, l, b, t, -w / 2.0, w / 2.0, d - web, d, R_WALL, 0, DENSITY_STEEL);
        bar(&mut pieces, l, b, t, -w / 2.0, -w / 2.0 + web, web, d - web, R_WALL, 0, DENSITY_STEEL);
        bar(&mut pieces, l, b, t, w / 2.0 - web, w / 2.0, web, d - web, R_WALL, 0, DENSITY_STEEL);
    } else if shape == FLITCH {
        let timber = (w - 10.0) / 2.0;
        bar(&mut pieces, l, b, t, -w / 2.0, -w / 2.0 + timber, 0.0, d, R_TIMBER, 0, timber_density);
        bar(&mut pieces, l, b, t, w / 2.0 - timber, w / 2.0, 0.0, d, R_TIMBER, 0, timber_density);
        bar(&mut pieces, l, b, t, -5.0, 5.0, 0.0, d, R_STEEL_PLATE, 1, DENSITY_STEEL);
    } else {
        let density = if shape == GLULAM {
            DENSITY_GLULAM
        } else if shape == CONC || shape == LINTEL {
            DENSITY_CONCRETE
        } else {
            DENSITY_TIMBER
        };
        bar(&mut pieces, l, b, t, -w / 2.0, w / 2.0, 0.0, d, R_BEAM, 0, density);
    }

    // end plates on steel: 10 mm, 20 larger than the section all round, just beyond each end
    if steel && end_plates {
        for x0 in [-10.0, l] {
            let ring: Vec<HP> = rect_ring(x0, -w / 2.0 - 10.0, x0 + 10.0, w / 2.0 + 10.0)
                .into_iter()
                .map(|p: P| HP { p, b: b + p.x * t - 10.0, t: b + p.x * t + d + 10.0 })
                .collect();
            let faces = sloped_prism_h(&ring, &[]);
            pieces.push(Piece { role: R_END_PLATE, mat: 0, density: DENSITY_STEEL, faces });
        }
    }
    pieces
}

fn read_in_nums(a: &[f64]) -> Result<(), String> {
    if a.len() != 9 || a.iter().any(|x| !x.is_finite()) {
        return Err(to_typescript("the beam's numbers are not all finite"));
    }
    Ok(())
}

fn read_in(input: &Value) -> Result<Vec<f64>, String> {
    let a = input.at(0).nums().ok_or_else(|| to_typescript("the beam's numbers are a list of numbers"))?.to_vec();
    read_in_nums(&a)?;
    Ok(a)
}

fn pieces_obj(pieces: &[Piece]) -> Obj {
    let mut parts: Vec<f64> = Vec::new();
    let mut lens: Vec<f64> = Vec::new();
    let mut coords: Vec<f64> = Vec::new();
    for p in pieces {
        parts.extend([p.role as f64, p.mat as f64, p.faces.len() as f64]);
        for f in &p.faces {
            lens.push(f.len() as f64);
            coords.extend_from_slice(f);
        }
    }
    Obj::new().set("parts", Value::Nums(parts)).set("faceLens", Value::Nums(lens)).set("coords", Value::F64s(coords))
}

/// beam(numbers): the beam's pieces, total volume and weight, in one call.
fn beam(a: &[f64]) -> Value {
    let shape = a[1] as i64;
    let pieces = build(a[0], shape, a[2], a[3], a[4], a[5], a[6], a[7], a[8] != 0.0);
    // the volume and the weight add in the order the pieces are built, from 0, as the TypeScript's reduce does
    let mut total = 0.0;
    let mut kg = 0.0;
    for p in &pieces {
        let v = volume(&p.faces);
        total = total + v;
        kg = kg + (v / 1e9) * p.density;
    }
    Value::from(pieces_obj(&pieces).set("volume", total).set("kg", kg))
}

/// The fast lane (lib.rs `fast`), beam (op 1) on its numbers, the answer flat (beamGeometry's beamFromFlat reads it): the
/// total volume, the weight, the piece count; each piece's role, material and face count; every face's corner count; every
/// coordinate. false where the general call would refuse the numbers.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    if own != 1 || read_in_nums(input).is_err() {
        return false;
    }
    let pieces = build(input[0], input[1] as i64, input[2], input[3], input[4], input[5], input[6], input[7], input[8] != 0.0);
    let mut total = 0.0;
    let mut kg = 0.0;
    for p in &pieces {
        let v = volume(&p.faces);
        total = total + v;
        kg = kg + (v / 1e9) * p.density;
    }
    out.extend_from_slice(&[total, kg, pieces.len() as f64]);
    for p in &pieces {
        out.extend_from_slice(&[p.role as f64, p.mat as f64, p.faces.len() as f64]);
    }
    for p in &pieces {
        for f in &p.faces {
            out.push(f.len() as f64);
        }
    }
    for p in &pieces {
        for f in &p.faces {
            out.extend_from_slice(f);
        }
    }
    true
}

/// The module's operations: op 1 is beam(numbers).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => Ok(beam(&read_in(input)?)),
        _ => Err(format!("no operation {own}")),
    }
}
