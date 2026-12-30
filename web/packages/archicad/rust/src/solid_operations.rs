//! solidOperations.ts's reader, step for step: the Solid Element Operations of the file's objects (class 238ba247…, 144 bytes in 23
//! to 29), each one's target, operator, kind (subtract or intersect) and sweep (1 up, -1 down, 0 none). A record of another length,
//! link or kind is counted in `problems`. The elements trimmed to roofs (class 67a3ba1d…, 124 bytes) are read with them, and the roofs joined to roofs (c910879173…). The stage
//! that makes the cuts is building_solid.rs. Operation 506 answers the reader on a
//! file's bytes (archicadSolidOperationsWasm.check.ts compares it with the TypeScript's readSolidOperations).

use crate::objects::{f64, guid_text, hex, u32, Object, Objects};
use rodeo_format::{Obj, Value};

/// The class GUID (hex as stored, the payload's first 16 bytes) of a Solid Element Operation.
pub const SOLID_OPERATION_CLASS: &str = "238ba24755f6fa49b2191511ca52c49a";
/// The link type that names an operation's target and operator.
const SOLID_OPERATION_LINK: &str = "2068236876e18c4ebe39d5d56a7a71c0";

/// One operation: the target, the operator, and what is done with them.
#[derive(Clone, Debug)]
pub struct SolidOperation {
    pub guid: String,
    /// the element cut
    pub target: String,
    /// the element it is cut by
    pub operator: String,
    /// true: the operator taken away from the target; false: only what the target shares with it kept (intersect)
    pub subtract: bool,
    /// the operator swept up to the model's top (1) or down to its foot (-1) first, or used as it is (0)
    pub sweep: i32,
}

/// The class GUID of an element trimmed to a roof.
pub const ROOF_TRIM_CLASS: &str = "67a3ba1d3d55e64c947c8c24a18df8da";
/// The link type that names a trim's element and roof.
const ROOF_TRIM_LINK: &str = "5247399d89aa96438c3d82238d47921e";

/// The class GUID of a roof joined to a roof.
pub const ROOF_JOIN_CLASS: &str = "c910879173f1ac4aa1d662aa7e7fab80";
/// The link type that names the two roofs of a join.
const ROOF_JOIN_LINK: &str = "c1d22f7d93890b4ca924d5ec68ec5248";

/// An element trimmed to a roof, and what is kept of it: the part under the roof, or all of it.
#[derive(Clone, Debug)]
pub struct RoofTrim {
    pub guid: String,
    /// the element trimmed
    pub target: String,
    pub roof: String,
    /// true: the part under the roof is kept; false: all of it
    pub under: bool,
}

impl SolidOperations {
    /// Whether nothing is cut: no operation, no trim that keeps only the part under the roof, and no wall cropped to a roof.
    pub fn cuts_nothing(&self) -> bool {
        self.operations.is_empty() && !self.trims.iter().any(cuts) && !self.crops
    }
}

/// Whether a trim cuts its element (building.ts's filter of the trims).
pub fn cuts(t: &RoofTrim) -> bool {
    t.under && t.target != t.roof
}

/// The file's operations and roof trims, in stored order, and how many records of either couldn't be read.
pub struct SolidOperations {
    pub operations: Vec<SolidOperation>,
    pub trims: Vec<RoofTrim>,
    /// the pairs of roofs joined to each other
    pub joins: Vec<(String, String)>,
    /// whether some wall is cropped to a roof (Wall::crops): not of these records, set once the walls are read
    pub crops: bool,
    pub problems: usize,
}

/// The Solid Element Operations of the file's objects (none when the class is absent).
pub fn read_solid_operations(objects: &Objects) -> Result<SolidOperations, String> {
    let mut operations = Vec::new();
    let mut problems = 0usize;
    for o in objects.get(SOLID_OPERATION_CLASS) {
        match operation_of(objects, o)? {
            Some(op) => operations.push(op),
            None => problems += 1,
        }
    }
    let mut trims = Vec::new();
    for o in objects.get(ROOF_TRIM_CLASS) {
        match trim_of(objects, o)? {
            Some(trim) => trims.push(trim),
            None => problems += 1,
        }
    }
    let mut joins = Vec::new();
    for o in objects.get(ROOF_JOIN_CLASS) {
        match join_of(objects, o)? {
            Some(join) => joins.push(join),
            None => problems += 1,
        }
    }
    Ok(SolidOperations { operations, trims, joins, crops: false, problems })
}

fn join_of(objects: &Objects, o: &Object) -> Result<Option<(String, String)>, String> {
    let payload = objects.payload(ROOF_JOIN_CLASS, o)?;
    let d: &[u8] = &payload;
    let sec: i64 = 64;
    if sec + 59 > d.len() as i64 || u32(d, sec) < 55 || d[(sec + 4) as usize] != 1 || d[(sec + 5) as usize] != 0 || d[(sec + 6) as usize] != 0x04 {
        return Ok(None);
    }
    if hex(d, sec + 7, 16) != ROOF_JOIN_LINK || u32(d, sec + 23) != 2 {
        return Ok(None);
    }
    Ok(Some((hex(d, sec + 27, 16), hex(d, sec + 43, 16))))
}

fn trim_of(objects: &Objects, o: &Object) -> Result<Option<RoofTrim>, String> {
    let payload = objects.payload(ROOF_TRIM_CLASS, o)?;
    let d: &[u8] = &payload;
    if d.len() < 39 || u32(d, 35) != 25 {
        return Ok(None);
    }
    let sec: i64 = 64;
    if sec + 59 > d.len() as i64 || u32(d, sec) < 55 || d[(sec + 4) as usize] != 1 || d[(sec + 5) as usize] != 0 || d[(sec + 6) as usize] != 0x04 {
        return Ok(None);
    }
    if hex(d, sec + 7, 16) != ROOF_TRIM_LINK || u32(d, sec + 23) != 2 {
        return Ok(None);
    }
    let keep = u32(d, 46);
    if (keep != 0 && keep != 2) || u32(d, 50) != 2 {
        return Ok(None);
    }
    Ok(Some(RoofTrim { guid: guid_text(&o.guid), target: hex(d, sec + 27, 16), roof: hex(d, sec + 43, 16), under: keep == 0 }))
}

fn operation_of(objects: &Objects, o: &Object) -> Result<Option<SolidOperation>, String> {
    let payload = objects.payload(SOLID_OPERATION_CLASS, o)?;
    let d: &[u8] = &payload;
    if d.len() < 39 || u32(d, 35) != 45 {
        return Ok(None);
    }
    let sec: i64 = 84;
    if sec + 59 > d.len() as i64 || u32(d, sec) < 55 || d[(sec + 4) as usize] != 1 || d[(sec + 5) as usize] != 0 || d[(sec + 6) as usize] != 0x04 {
        return Ok(None);
    }
    if hex(d, sec + 7, 16) != SOLID_OPERATION_LINK || u32(d, sec + 23) != 2 {
        return Ok(None);
    }
    let swept = u32(d, 52);
    let kind = u32(d, 56);
    if (swept != 1 && swept != 3) || (kind != 1 && kind != 2) {
        return Ok(None);
    }
    let dir = f64(d, 76)?;
    if swept == 3 && dir != 1.0 && dir != -1.0 {
        return Ok(None);
    }
    Ok(Some(SolidOperation {
        guid: guid_text(&o.guid),
        target: hex(d, sec + 27, 16),
        operator: hex(d, sec + 43, 16),
        subtract: kind == 1,
        sweep: if swept == 3 { dir as i32 } else { 0 },
    }))
}

/// Operation 506: the reader on a file's bytes and the classes to gather (`wanted`, as readArchicad's list): the operations as
/// { guid, target, operator, kind ("subtract" | "intersect"), sweep } in stored order, the trims as { guid, target, roof, keep
/// ("under" | "all") }, the roof joins as pairs of GUIDs, and `problems`.
pub fn read_value(input: &Value) -> Result<Value, String> {
    let file = input.get("file").as_bytes().ok_or("the file is not bytes")?;
    let wanted = crate::objects::wanted_of(input.get("wanted"));
    let gathered = crate::objects::objects_in_file(file, wanted.as_ref())?;
    let objects = Objects::from_gathered(&gathered);
    let read = read_solid_operations(&objects)?;
    let ops: Vec<Value> = read
        .operations
        .iter()
        .map(|op| {
            Value::Obj(
                Obj::new()
                    .set("guid", Value::Str(op.guid.clone()))
                    .set("target", Value::Str(op.target.clone()))
                    .set("operator", Value::Str(op.operator.clone()))
                    .set("kind", Value::Str(if op.subtract { "subtract" } else { "intersect" }.to_string()))
                    .set("sweep", op.sweep as f64)
                    .0,
            )
        })
        .collect();
    let trims: Vec<Value> = read
        .trims
        .iter()
        .map(|t| {
            Value::Obj(
                Obj::new()
                    .set("guid", Value::Str(t.guid.clone()))
                    .set("target", Value::Str(t.target.clone()))
                    .set("roof", Value::Str(t.roof.clone()))
                    .set("keep", Value::Str(if t.under { "under" } else { "all" }.to_string()))
                    .0,
            )
        })
        .collect();
    let joins: Vec<Value> = read.joins.iter().map(|(a, b)| Value::Arr(vec![Value::Str(a.clone()), Value::Str(b.clone())])).collect();
    Ok(Value::Obj(Obj::new().set("operations", Value::Arr(ops)).set("trims", Value::Arr(trims)).set("joins", Value::Arr(joins)).set("problems", read.problems as f64).0))
}
