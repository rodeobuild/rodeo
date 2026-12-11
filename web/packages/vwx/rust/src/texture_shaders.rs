//! textureShaders.ts: readShaderRecord, the one reader in the file. It reads a shader record (type 48) through its
//! format with params' readValues and takes the first three integer fields as the family, prototype and version.
//! The rest of the file (shaderKind, fallbackFieldName, sameLayout, textureShaders) builds the editor's objects from
//! those values and has no bytes to read: it stays in the TypeScript.

use crate::params::{read_values, FormatDef, Kind, RecVal};
use rodeo_format::Obj;
use rodeo_format::Value;

/// readShaderRecord: the record's values through its format, or None when the format does not begin with three
/// integer fields or the values do not fit it.
pub fn read_shader_record(d: &[u8], fmt: &FormatDef) -> Result<Option<Value>, String> {
    if fmt.fields.len() < 3 || fmt.fields[..3].iter().any(|f| f.kind != Some(Kind::Integer)) {
        return Ok(None);
    }
    let values = match read_values(d, fmt)? {
        Some(v) => v,
        None => return Ok(None),
    };
    let num = |i: usize| match values[i].value {
        RecVal::Num(n) => Value::Num(n),
        _ => Value::Undefined,
    };
    let fields: Vec<Value> = values
        .iter()
        .map(|f| {
            Obj::new()
                .set("name", f.name.as_str())
                .set("kind", f.kind.name())
                .set("value", f.value.to_value())
                .into()
        })
        .collect();
    Ok(Some(
        Obj::new()
            .set("family", num(0))
            .set("prototype", num(1))
            .set("version", num(2))
            .set("values", Value::Arr(fields))
            .set("layout", Value::Nums(fmt.fields.iter().map(|f| f.ty as f64).collect()))
            .into(),
    ))
}
