//! The classes section, the object map and the CRC checks (read.ts's classesOf, objectMap, crc16Of and crcFailuresOf),
//! step for step.

use crate::bits::Bits;
use crate::bytes::{at, i32, u32, R};
use crate::file::File;
use crate::header::string_stream;
use rodeo_format::js;

/// One class (read.ts's DwgClass): its DXF name in upper case, and whether it is an entity class.
#[derive(Clone, Debug, PartialEq)]
pub struct DwgClass {
    pub name: String,
    pub entity: bool,
}

/// classesOf(f, sec): the classes by number (a Map: a number set twice keeps its place). A damaged section gives
/// what was read before the damage.
pub fn classes_of(f: &File, sec: &[u8]) -> Vec<(f64, DwgClass)> {
    let mut out: Vec<(f64, DwgClass)> = Vec::new();
    let _ = classes_into(f, sec, &mut out);
    out
}

fn classes_into(f: &File, sec: &[u8], out: &mut Vec<(f64, DwgClass)>) -> R<()> {
    let v = f.v;
    let mut r = Bits::new(sec, 16 * 8, v, f.text);
    let mut end = (20.0 + r.rl()) * 8.0;
    if (v >= 1024 && f.maint > 3) || v > 1027 {
        r.rl();
    }
    let mut t: Option<Bits> = None;
    if v >= 1021 {
        // the flag's position counts from where the reader stands before the size is read
        let p0 = r.pos as f64;
        let flag_pos = p0 + r.rl() - 1.0;
        t = string_stream(sec, flag_pos, v, f.text);
        end = match &t {
            Some(s) => s.pos as f64,
            None => flag_pos,
        };
    }
    if v >= 1018 {
        r.bs(); // the highest class number
        r.byte();
        r.byte();
        r.bit();
    }
    let read = |r: &mut Bits, t: &mut Option<Bits>| -> R<String> {
        if v >= 1021 {
            match t.as_mut() {
                Some(s) => s.tu(),
                None => Ok(String::new()),
            }
        } else {
            r.tv()
        }
    };
    while (r.pos as f64) + 32.0 < end {
        let number = r.bs();
        r.bs(); // proxy flags
        read(&mut r, &mut t)?; // application
        read(&mut r, &mut t)?; // C++ class
        let name = read(&mut r, &mut t)?;
        r.bit(); // was a zombie
        let item = r.bs();
        // from R2004: the instance count, versions and two unknowns
        if v >= 1018 {
            for _ in 0..5 {
                r.bl();
            }
        }
        let class = DwgClass { name: name.to_uppercase(), entity: item == 498.0 };
        let key = number + 0.0;
        if let Some(e) = out.iter_mut().find(|(k, _)| *k == key) {
            e.1 = class;
        } else {
            out.push((key, class));
        }
    }
    Ok(())
}

/// objectMap(sec): each object's handle and where it starts, in handle order (pairs of handle and place). It comes in
/// runs of at most 2032 bytes, each a big-endian size, pairs of offsets from the previous handle and place, and a CRC.
pub fn object_map(sec: &[u8]) -> Vec<(f64, f64)> {
    let mut out: Vec<(f64, f64)> = Vec::new();
    let mut p: usize = 0;
    while p + 2 <= sec.len() {
        let size = ((sec[p] as usize) << 8) | sec[p + 1] as usize;
        if size <= 2 {
            break;
        }
        let end = sec.len().min(p + size);
        let mut q = p + 2;
        let mut handle = 0.0f64;
        let mut place = 0.0f64;
        while q < end {
            // the handle step is unsigned; the place step's last byte carries a sign in its 0x40 bit
            let mut step = 0.0f64;
            let mut shift: i32 = 0;
            while q < end {
                let b = sec[q] as u32;
                q += 1;
                step += (b & 0x7f) as f64 * 2f64.powi(shift);
                if b & 0x80 == 0 {
                    break;
                }
                shift += 7;
            }
            let mut mv = 0.0f64;
            shift = 0;
            while q < end {
                let b = sec[q] as u32;
                q += 1;
                if b & 0x80 != 0 {
                    mv += (b & 0x7f) as f64 * 2f64.powi(shift);
                    shift += 7;
                    continue;
                }
                mv += (b & 0x3f) as f64 * 2f64.powi(shift);
                if b & 0x40 != 0 {
                    mv = -mv;
                }
                break;
            }
            handle += step;
            place += mv;
            if step > 0.0 {
                out.push((handle, place));
            }
        }
        p += size + 2;
    }
    out
}

/// crc16Of: the CRC-16 an R2000 file keeps (the reflected polynomial 0xA001 from the seed 0xC0C1).
pub fn crc16_of(bytes: &[u8]) -> u32 {
    let mut c: u32 = 0xc0c1;
    for &x in bytes {
        let mut t = (c ^ x as u32) & 0xff;
        for _ in 0..8 {
            t = if t & 1 != 0 { (t >> 1) ^ 0xa001 } else { t >> 1 };
        }
        c = ((c >> 8) ^ t) & 0xffff;
    }
    c
}

/// crcFailuresOf(bytes): the checksums of an AC1015 file that do not match, each named. A file shorter than its
/// header's locator count gives the DataView's RangeError, as the TypeScript does.
pub fn crc_failures_of(bytes: &[u8]) -> R<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    if bytes.len() < 6 || &bytes[..6] != b"AC1015" {
        return Ok(out);
    }
    if bytes.len() < 0x19 {
        return Err("Offset is outside the bounds of the DataView".to_string());
    }
    let count = i32(bytes, 0x15);
    if count < 0 || count > 16 {
        return Ok(vec!["the file header has a bad locator count".to_string()]);
    }
    let count = count as i64;
    let crc_at = 0x19 + count * 9;
    if (bytes.len() as i64) < crc_at + 18 {
        return Ok(vec!["the file header is cut short".to_string()]);
    }
    let stored_header = at(bytes, crc_at) | (at(bytes, crc_at + 1) << 8);
    if crc16_of(&bytes[..crc_at as usize]) != stored_header {
        out.push("file header".to_string());
    }
    let mut locators: Vec<(u32, f64, f64)> = Vec::new();
    for k in 0..count {
        let p = 0x19 + k * 9;
        let kind = bytes[p as usize] as u32;
        let loc = (u32(bytes, p + 1) as f64, u32(bytes, p + 5) as f64);
        if let Some(e) = locators.iter_mut().find(|(n, _, _)| *n == kind) {
            e.1 = loc.0;
            e.2 = loc.1;
        } else {
            locators.push((kind, loc.0, loc.1));
        }
    }
    let loc_of = |n: u32| locators.iter().find(|(k, _, _)| *k == n).map(|(_, a, s)| (*a, *s));
    for (n, name) in [(0u32, "header section"), (1, "classes section")] {
        let Some((s_at, s_size)) = loc_of(n) else { continue };
        if s_size < 38.0 || s_at + s_size > bytes.len() as f64 {
            out.push(format!("{name} (outside the file)"));
            continue;
        }
        let s = s_at as i64;
        let size = s_size as i64;
        let stored = at(bytes, s + size - 18) | (at(bytes, s + size - 17) << 8);
        if crc16_of(js::subarray(bytes, (s + 16) as f64, (s + size - 18) as f64)) != stored {
            out.push(name.to_string());
        }
    }
    if let Some((m_at, m_size)) = loc_of(2) {
        if m_at + m_size <= bytes.len() as f64 {
            let mut p = m_at as usize;
            let end = (m_at + m_size) as usize;
            while p + 2 <= end {
                let size = ((bytes[p] as usize) << 8) | bytes[p + 1] as usize;
                if size <= 2 {
                    break;
                }
                if p + size > end {
                    out.push("object map run (outside its section)".to_string());
                    break;
                }
                // the run's size counts its own two size bytes and its steps; its big-endian CRC follows them
                let stored = (at(bytes, (p + size) as i64) << 8) | at(bytes, (p + size + 1) as i64);
                if p + size + 2 > end || crc16_of(&bytes[p..p + size]) != stored {
                    out.push("object map run".to_string());
                }
                p += size + 2;
            }
        }
    }
    // each object: its size (MS: two bytes, or four when the second has its top bit set), then its data, then its CRC
    if let Some((m_at, m_size)) = loc_of(2) {
        if m_at + m_size <= bytes.len() as f64 {
            let map = object_map(js::subarray(bytes, m_at, m_at + m_size));
            for (_, a) in map {
                let a = a as i64;
                if a + 2 > bytes.len() as i64 {
                    out.push("object (outside the file)".to_string());
                    continue;
                }
                let wide = at(bytes, a + 1) & 0x80 != 0;
                let size_bytes: i64 = if wide { 4 } else { 2 };
                let size: i64 = if wide {
                    (at(bytes, a) | ((at(bytes, a + 1) & 0x7f) << 8) | (at(bytes, a + 2) << 15) | (at(bytes, a + 3) << 23)) as i64
                } else {
                    (at(bytes, a) | (at(bytes, a + 1) << 8)) as i64
                };
                let stored = at(bytes, a + size_bytes + size) | (at(bytes, a + size_bytes + size + 1) << 8);
                let covered = js::subarray(bytes, a as f64, (a + size_bytes + size) as f64);
                if a + size_bytes + size + 2 > bytes.len() as i64 || crc16_of(covered) != stored {
                    out.push(format!("object at {a}"));
                }
            }
        }
    }
    Ok(out)
}
