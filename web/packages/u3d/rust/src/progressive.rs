//! u3dProgressive.ts step for step: the resolution updates of a CLOD mesh's progressive continuation, grown on the base mesh.
//! Counts and indices are whole numbers from the arithmetic decoder (below 2^32), kept as u64.

use crate::bits::{Bits, Decoder, C_SHADING};
use std::collections::BTreeSet;

/// The adaptive contexts of the update's fields (u3dProgressive.ts's CTX); their ids are below the static range.
const CTX_ZERO: u64 = 0x40;
const CTX_FACE_COUNT: u64 = 0x41;
const CTX_FACE_ORIENT: u64 = 0x42;
const CTX_THIRD_TYPE: u64 = 0x43;
const CTX_LOCAL_3RD: u64 = 0x44;
const CTX_STAY_MOVE: u64 = 0x45;
const CTX_POS_SIGN: u64 = 0x4a;
const CTX_POS_X: u64 = 0x4b;
const CTX_POS_Y: u64 = 0x4c;
const CTX_POS_Z: u64 = 0x4d;
const CTX_NORMAL_COUNT: u64 = 0x4e;
const CTX_NORMAL_SIGN: u64 = 0x4f;
const CTX_NORMAL_X: u64 = 0x50;
const CTX_NORMAL_Y: u64 = 0x51;
const CTX_NORMAL_Z: u64 = 0x52;
const CTX_NORMAL_INDEX: u64 = 0x53;
const CTX_DIFFUSE_COUNT: u64 = 0x54;
const CTX_SPECULAR_COUNT: u64 = 0x55;
const CTX_TEXCOORD_COUNT: u64 = 0x56;

/// The static range context of n values (ralovich/u3d's rangeContext).
fn range_ctx(n: u64) -> u64 {
    0x0400 + n
}

const MAX_NEW_FACES: u64 = 1 << 20;

/// A face: its shading (the material index) and the three corners' indices into the positions, in winding order.
#[derive(Clone, Debug)]
pub struct GrownFace {
    pub material: u64,
    pub pos: [u64; 3],
}

/// A mesh being grown: its positions (the base's, then each update's) and its faces.
#[derive(Clone, Debug)]
pub struct GrownMesh {
    pub positions: Vec<[f64; 3]>,
    pub faces: Vec<GrownFace>,
}

pub struct GrowConfig {
    /// the position inverse quantisation factor (the first of the declaration's five)
    pub position_iqf: f64,
    pub exclude_normals: bool,
    pub shading_count: u64,
}

/// Two faces share an edge when they have two corners in common (counted over the first face's corners, as the TypeScript does).
fn shares_edge(a: &[u64; 3], b: &[u64; 3]) -> bool {
    let common = a.iter().filter(|c| b.contains(c)).count();
    common >= 2
}

/// The local third positions: the other corners of the faces using the split position, once each, larger indices first.
fn local_of(set: &BTreeSet<u64>) -> Vec<u64> {
    set.iter().rev().copied().collect()
}

struct Added {
    shading: u64,
    orient: u64,
    third: u64,
}

/// One resolution update, read in the order of the spec's diagram (9.6.1.3.4).
fn grow_once(b: &mut Bits, dec: &mut Decoder, mesh: &mut GrownMesh, cfg: &GrowConfig) -> Result<(), String> {
    let count = mesh.positions.len() as u64;

    // Split Position Index: the split position is the zero vector while there are no positions (cZero)
    let split = dec.read_compressed_u32(b, if count == 0 { CTX_ZERO } else { range_ctx(count) })?;
    if count > 0 && split >= count {
        return Err("a progressive split position is out of range".to_string());
    }
    let sp = if count > 0 { mesh.positions[split as usize] } else { [0.0, 0.0, 0.0] };
    let new_index = count;

    // New Diffuse, Specular and Texture Coord Info: always present, each opening with its count
    let colours = [
        dec.read_compressed_u16(b, CTX_DIFFUSE_COUNT)?,
        dec.read_compressed_u16(b, CTX_SPECULAR_COUNT)?,
        dec.read_compressed_u16(b, CTX_TEXCOORD_COUNT)?,
    ];
    if colours.iter().any(|&c| c > 0) {
        return Err("a progressive update that adds colours or texture coordinates is not read".to_string());
    }

    // the faces that use the split position, and the local third positions: the other corners of those faces, once each
    let mut using: Vec<usize> = Vec::new();
    if count > 0 {
        for (i, f) in mesh.faces.iter().enumerate() {
            if f.pos.contains(&split) {
                using.push(i);
            }
        }
    }
    let mut local_set: BTreeSet<u64> = BTreeSet::new();
    for &i in &using {
        for &c in &mesh.faces[i].pos {
            if c != split {
                local_set.insert(c);
            }
        }
    }

    // New Face Count, then New Face Position Info for each new face
    let face_count = dec.read_compressed_u32(b, CTX_FACE_COUNT)?;
    if face_count > MAX_NEW_FACES {
        return Err("a progressive update with too many faces".to_string());
    }
    let mut added: Vec<Added> = Vec::new();
    for _ in 0..face_count {
        let shading = dec.read_compressed_u32(b, C_SHADING)?;
        if shading >= cfg.shading_count {
            return Err("a progressive face with a shading the declaration does not have".to_string());
        }
        let orient = dec.read_compressed_u8(b, CTX_FACE_ORIENT)?;
        if orient != 1 && orient != 2 {
            return Err("a progressive face with an unknown orientation".to_string());
        }
        let third_type = dec.read_compressed_u8(b, CTX_THIRD_TYPE)?;
        let third = if third_type == 1 {
            let local = local_of(&local_set);
            let li = dec.read_compressed_u32(b, CTX_LOCAL_3RD)?;
            if li >= local.len() as u64 {
                return Err("a progressive local third position is out of range".to_string());
            }
            local[li as usize]
        } else if third_type == 2 {
            let t = dec.read_compressed_u32(b, range_ctx(count))?;
            if t >= count {
                return Err("a progressive global third position is out of range".to_string());
            }
            t
        } else {
            return Err("a progressive face with an unknown third position type".to_string());
        };
        added.push(Added { shading, orient, third });
        // a new face's other corners join the local list for the faces after it in this update
        if third != split {
            local_set.insert(third);
        }
    }

    // Stay Or Move: the prediction of each face that uses the split position (0 when none)
    let mut by_third = vec![0u8; mesh.faces.len()];
    for &i in &using {
        let corners = mesh.faces[i].pos;
        let k = corners.iter().position(|&c| c == split).unwrap_or(0);
        for a in &added {
            if !corners.contains(&a.third) {
                continue;
            }
            let split_before_third = corners[(k + 1) % 3] == a.third;
            let right = a.orient == 2;
            let stay = if split_before_third { right } else { !right };
            by_third[i] = if stay { 2 } else { 1 };
            break;
        }
    }
    let mut pred = by_third.clone();
    for &i in &using {
        if by_third[i] != 0 {
            continue;
        }
        let mut stay = false;
        let mut movef = false;
        for &j in &using {
            if j == i || by_third[j] == 0 || !shares_edge(&mesh.faces[i].pos, &mesh.faces[j].pos) {
                continue;
            }
            if by_third[j] == 2 {
                stay = true;
            } else {
                movef = true;
            }
        }
        if stay != movef {
            pred[i] = if stay { 4 } else { 3 };
        }
    }
    let mut desc = using.clone();
    desc.sort_by(|x, y| y.cmp(x));
    let mut moves: Vec<usize> = Vec::new();
    for i in desc {
        let v = dec.read_compressed_u8(b, CTX_STAY_MOVE + pred[i] as u64)?;
        if v > 1 {
            return Err("a progressive stay-or-move value is not 0 or 1".to_string());
        }
        if v == 1 {
            moves.push(i);
        }
    }

    // New Position Info: the predicted split position, corrected by the signed differences
    let sign = dec.read_compressed_u8(b, CTX_POS_SIGN)?;
    let d = [dec.read_compressed_u32(b, CTX_POS_X)? as f64, dec.read_compressed_u32(b, CTX_POS_Y)? as f64, dec.read_compressed_u32(b, CTX_POS_Z)? as f64];
    let sign32 = sign as u32 as i32;
    let mut np = [0.0f64; 3];
    for k in 0..3 {
        let bit = ((sign32 >> k) & 1) as f64;
        np[k] = sp[k] + (1.0 - 2.0 * bit) * d[k] * cfg.position_iqf;
    }
    mesh.positions.push(np);

    for &i in &moves {
        let f = &mut mesh.faces[i];
        for c in f.pos.iter_mut() {
            if *c == split {
                *c = new_index;
            }
        }
    }
    for a in &added {
        let pos = if a.orient == 1 { [split, new_index, a.third] } else { [new_index, split, a.third] };
        mesh.faces.push(GrownFace { material: a.shading, pos });
    }

    // New Normal Info: for the new position and each position of the faces around it, the new normals and the normal
    // index of each face using it (read for the bit count; the normal values are not kept)
    if !cfg.exclude_normals {
        let mut hood: BTreeSet<u64> = BTreeSet::new();
        for f in &mesh.faces {
            if f.pos.contains(&new_index) {
                for &c in &f.pos {
                    hood.insert(c);
                }
            }
        }
        for &p in hood.iter().rev() {
            let normals = dec.read_compressed_u32(b, CTX_NORMAL_COUNT)?;
            if normals > MAX_NEW_FACES {
                return Err("a progressive update with too many normals".to_string());
            }
            for _ in 0..normals {
                dec.read_compressed_u8(b, CTX_NORMAL_SIGN)?;
                dec.read_compressed_u32(b, CTX_NORMAL_X)?;
                dec.read_compressed_u32(b, CTX_NORMAL_Y)?;
                dec.read_compressed_u32(b, CTX_NORMAL_Z)?;
            }
            let users = mesh.faces.iter().filter(|f| f.pos.contains(&p)).count();
            for _ in 0..users {
                dec.read_compressed_u32(b, CTX_NORMAL_INDEX)?;
            }
        }
    }
    Ok(())
}

/// Reads a progressive continuation's resolution updates (the block's data after its name, chain index and range, from the
/// bit position b) and grows the mesh by them. The decoder must be fresh for the block (reset()).
pub fn read_growth(b: &mut Bits, dec: &mut Decoder, mesh: &mut GrownMesh, cfg: &GrowConfig, updates: u64) -> Result<(), String> {
    for _ in 0..updates {
        grow_once(b, dec, mesh, cfg)?;
    }
    Ok(())
}
