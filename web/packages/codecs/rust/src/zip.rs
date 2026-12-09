//! ../../src/zip.ts in Rust: zipFiles, step for step, so the archive's bytes are the TypeScript's to the bit. Each file
//! is deflated (or stored as it is), its name in UTF-8 with the flag saying so, and every header dated `time` and
//! `date` (MS-DOS format). The TypeScript takes those two from the clock; the module takes them as its input, so a
//! run is repeatable.
//!
//! Operations (op 400 + these): 0 zipFiles(files, stored, time, date) → bytes, where files is an array of [name, bytes].

use crate::bytes::{crc32, set_u16, set_u32};
use crate::flate::deflate;
use rodeo_format::{js, Value};

/// A zip archive of the files (name, bytes): each deflated, or stored as it is when `stored`, dated `time` and `date`.
pub fn zip_files(files: &[(&str, &[u8])], stored: bool, time: u16, date: u16) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    let mut central: Vec<u8> = Vec::new();
    for &(path, data) in files {
        let name = path.as_bytes();
        // a zlib stream less its two-byte header and four-byte checksum is the raw deflate zip wants
        let z = if stored { None } else { Some(deflate(data)) };
        let body: &[u8] = match &z {
            Some(z) => &z[2..z.len() - 4],
            None => data,
        };
        let method: u16 = if stored { 0 } else { 8 };
        let crc = crc32(data);
        let mut local = vec![0u8; 30 + name.len()];
        set_u32(&mut local, 0, 0x04034b50);
        set_u16(&mut local, 4, 20);
        set_u16(&mut local, 6, 0x0800); // names in UTF-8
        set_u16(&mut local, 8, method);
        set_u16(&mut local, 10, time);
        set_u16(&mut local, 12, date);
        set_u32(&mut local, 14, crc);
        set_u32(&mut local, 18, body.len() as u32);
        set_u32(&mut local, 22, data.len() as u32);
        set_u16(&mut local, 26, name.len() as u16);
        local[30..].copy_from_slice(name);
        let offset = out.len();
        let mut entry = vec![0u8; 46 + name.len()];
        set_u32(&mut entry, 0, 0x02014b50);
        set_u16(&mut entry, 4, 20);
        set_u16(&mut entry, 6, 20);
        set_u16(&mut entry, 8, 0x0800);
        set_u16(&mut entry, 10, method);
        set_u16(&mut entry, 12, time);
        set_u16(&mut entry, 14, date);
        set_u32(&mut entry, 16, crc);
        set_u32(&mut entry, 20, body.len() as u32);
        set_u32(&mut entry, 24, data.len() as u32);
        set_u16(&mut entry, 28, name.len() as u16);
        set_u32(&mut entry, 42, offset as u32);
        entry[46..].copy_from_slice(name);
        out.extend_from_slice(&local);
        out.extend_from_slice(body);
        central.extend_from_slice(&entry);
    }
    let size = central.len();
    let offset = out.len();
    let mut end = [0u8; 22];
    set_u32(&mut end, 0, 0x06054b50);
    set_u16(&mut end, 8, files.len() as u16);
    set_u16(&mut end, 10, files.len() as u16);
    set_u32(&mut end, 12, size as u32);
    set_u32(&mut end, 16, offset as u32);
    out.extend_from_slice(&central);
    out.extend_from_slice(&end);
    out
}

/// The module's operations, for @rodeo.build/codecs' index.ts (op 0 listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let mut pairs: Vec<(String, &[u8])> = Vec::new();
            for f in input.at(0).as_arr().expect("array") {
                let name = match f.at(0) {
                    Value::Str(s) => s.clone(),
                    Value::Str16(u) => String::from_utf16_lossy(u),
                    _ => String::new(),
                };
                pairs.push((name, f.at(1).as_bytes().expect("bytes")));
            }
            let refs: Vec<(&str, &[u8])> = pairs.iter().map(|(n, d)| (n.as_str(), *d)).collect();
            let stored = input.at(1).as_bool().unwrap_or(false);
            let time = js::to_uint32(input.at(2).as_f64().unwrap_or(0.0)) as u16;
            let date = js::to_uint32(input.at(3).as_f64().unwrap_or(0.0)) as u16;
            Ok(Value::Bytes(zip_files(&refs, stored, time, date)))
        }
        _ => Err(format!("no operation {}", 400 + op)),
    }
}
