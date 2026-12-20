//! resources.ts for the reader: the guides (image resource 1032) and the slices (1050, version 6). Unreadable data gives none.

use crate::descriptor::trim_nuls;
use crate::reader::{unicode_chars, Rd};
use rodeo_format::{Obj, Value};

/// guidesOf: the guides of a 'grid and guides' resource, as the TypeScript's { vertical, position } values.
pub fn guides_of(data: &[u8]) -> Value {
    let inner = (|| -> Result<Vec<Value>, String> {
        let mut r = Rd::new(data);
        r.u32("guides version")?;
        r.u32("grid horizontal")?;
        r.u32("grid vertical")?;
        let n = r.u32("guide count")?;
        let mut out = Vec::new();
        for _ in 0..n {
            let loc = r.u32("a guide")?;
            let dir = r.u8("a guide")?;
            out.push(Obj::new().set("vertical", dir == 0).set("position", loc as f64 / 32.0).into());
        }
        Ok(out)
    })();
    Value::Arr(inner.unwrap_or_default())
}

fn uni(r: &mut Rd) -> Result<String, String> {
    let n = r.u32("a string")?;
    let s = unicode_chars(r, n as f64, "a string")?;
    Ok(trim_nuls(&s).to_string())
}

/// slicesOf: the slices of a 'slices' resource (version 6: the set's box and name, then each slice's id, origin, name, type
/// and box; the rest is read past). Unreadable data, or another version, gives none.
pub fn slices_of(data: &[u8]) -> Value {
    let inner = (|| -> Result<Vec<Value>, String> {
        let mut r = Rd::new(data);
        let version = r.u32("slices version")?;
        if version != 6 {
            return Ok(Vec::new());
        }
        r.skip(16.0, "slices bounds")?;
        uni(&mut r)?;
        let n = r.u32("slice count")?;
        let mut out = Vec::new();
        for _ in 0..n {
            r.u32("slice id")?;
            r.u32("slice group id")?;
            let origin = r.u32("slice origin")?;
            if origin == 1 {
                r.u32("slice associated id")?;
            }
            let name = uni(&mut r)?;
            r.u32("slice type")?;
            let top = r.u32("slice box")?;
            let left = r.u32("slice box")?;
            let bottom = r.u32("slice box")?;
            let right = r.u32("slice box")?;
            out.push(Obj::new().set("name", name).set("top", top as f64).set("left", left as f64).set("bottom", bottom as f64).set("right", right as f64).into());
            uni(&mut r)?;
            uni(&mut r)?;
            uni(&mut r)?;
            uni(&mut r)?;
            r.u8("cell flag")?;
            uni(&mut r)?;
            r.skip(12.0, "slice alignment and alpha")?;
        }
        Ok(out)
    })();
    Value::Arr(inner.unwrap_or_default())
}
