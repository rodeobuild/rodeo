//! The colour table of an animation.cfg (../src/allplanColours.ts): colour number to RGB, in the order the file's
//! entries first name each number. The TypeScript's Map is a lookup here, keyed as a Map keys its numbers.

use rodeo_format::js;
use rodeo_format::Value;
use std::collections::{HashMap, HashSet};

/// A colour table as a lookup: js::map_key of the colour number to its RGB (0..255 each).
pub struct Colours {
    map: HashMap<u64, [f64; 3]>,
}

impl Colours {
    /// The lookup of a Map value (a ColourTable from the TypeScript), keys as a JavaScript Map keys them.
    pub fn from_value(v: &Value) -> Colours {
        let mut map = HashMap::new();
        for (k, val) in v.entries() {
            let Some(n) = k.as_f64() else { continue };
            let nums: Vec<f64> = match val {
                Value::Nums(a) => a.clone(),
                Value::Arr(a) => a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect(),
                _ => continue,
            };
            let rgb = [0, 1, 2].map(|i| nums.get(i).copied().unwrap_or(f64::NAN));
            // a Map keeps the first of equal keys
            map.entry(js::map_key(n)).or_insert(rgb);
        }
        Colours { map }
    }

    /// The RGB of a colour number, when the table has it.
    pub fn get(&self, number: u16) -> Option<[f64; 3]> {
        self.map.get(&js::map_key(number as f64)).copied()
    }
}

fn u16_at(data: &[u8], at: usize) -> Option<usize> {
    (at + 2 <= data.len()).then(|| data[at] as usize | ((data[at + 1] as usize) << 8))
}

fn u32_at(data: &[u8], at: usize) -> Option<u64> {
    (at + 4 <= data.len()).then(|| (data[at] as u64 | ((data[at + 1] as u64) << 8) | ((data[at + 2] as u64) << 16)) + data[at + 3] as u64 * 0x100_0000)
}

/// readColourTable: each name `*N` in UTF-16 (its byte length first, 4 to 14, even), then a gap of 2 or 4 bytes
/// (whichever matches more names), the u32 N and R, G, B. The first entry for a number wins.
pub fn read_colour_table(data: &[u8]) -> Vec<(u32, [f64; 3])> {
    let len = data.len();
    let digit = |at: usize| at + 2 <= len && (0x30..=0x39).contains(&data[at]) && data[at + 1] == 0;
    // each name: its end and its number
    let mut names: Vec<(usize, u64)> = Vec::new();
    for name in 2..len.saturating_sub(3) {
        if data[name] != 0x2a || data[name + 1] != 0 || !digit(name + 2) {
            continue;
        }
        let Some(n) = u16_at(data, name - 2) else { continue };
        if n < 4 || n % 2 != 0 || n > 14 {
            continue;
        }
        let end = name + n;
        let mut all_digits = true;
        let mut number = 0u64;
        let mut at = name + 2;
        while at < end {
            if !digit(at) {
                all_digits = false;
                break;
            }
            number = number * 10 + (data[at] - 0x30) as u64;
            at += 2;
        }
        if all_digits {
            names.push((end, number));
        }
    }
    let matches = |gap: usize| names.iter().filter(|&&(end, number)| u32_at(data, end + gap) == Some(number)).count();
    let gaps = if matches(4) > matches(2) { [4, 2] } else { [2, 4] };
    let mut out: Vec<(u32, [f64; 3])> = Vec::new();
    let mut seen: HashSet<u64> = HashSet::new();
    for &(end, number) in &names {
        if number > 0xffff {
            continue;
        }
        for gap in gaps {
            if u32_at(data, end + gap) == Some(number) {
                let at = end + gap + 4;
                if at + 3 <= len && seen.insert(number) {
                    out.push((number as u32, [data[at] as f64, data[at + 1] as f64, data[at + 2] as f64]));
                }
                break;
            }
        }
    }
    out
}
