//! read.ts's readCMap: a ToUnicode CMap's code-to-text map (bfchar and bfrange, in every form they take). Texts are UTF-16
//! units (glyphs::Text), so a lone surrogate keeps its unit, as in the TypeScript's strings.

use crate::file::{Got, Lexer, NumMap, Obj};
use crate::glyphs::{glyph_char, Text};
use rodeo_format::js;

/// A byte string as a number, big-endian: `b.reduce((v, x) => v * 256 + x, 0)`.
fn value(b: &[u8]) -> f64 {
    b.iter().fold(0.0f64, |v, &x| v * 256.0 + x as f64)
}

/// utf16(b) in read.ts: the units of big-endian pairs; a single byte is its own unit; a trailing odd byte is dropped.
fn utf16(b: &[u8]) -> Text {
    if b.len() == 1 {
        return vec![b[0] as u16];
    }
    let mut out = Text::new();
    let mut i = 0;
    while i + 1 < b.len() {
        out.push(((b[i] as u16) << 8) | b[i + 1] as u16);
        i += 2;
    }
    out
}

/// The map a ToUnicode CMap gives: each code to its text, keys in the order they were first set.
pub fn read_cmap(data: &[u8]) -> Result<NumMap<Text>, String> {
    let mut map: NumMap<Text> = NumMap::default();
    let mut lex = Lexer::new(data, 0);
    loop {
        let op = match lex.object() {
            Got::End => break,
            Got::Op(s) => s,
            Got::Obj(_) => continue,
        };
        if op == "beginbfchar" {
            loop {
                let src = match lex.object() {
                    Got::Obj(Obj::Str(b)) => b,
                    _ => break,
                };
                match lex.object() {
                    Got::Obj(Obj::Str(dst)) => map.set(value(&src), utf16(&dst)),
                    Got::Obj(Obj::Name(n)) => map.set(value(&src), glyph_char(&n)?),
                    _ => {}
                }
            }
        } else if op == "beginbfrange" {
            loop {
                let lo = match lex.object() {
                    Got::Obj(Obj::Str(b)) => b,
                    _ => break,
                };
                let hi = lex.object();
                let dst = lex.object();
                let hi = match hi {
                    Got::Obj(Obj::Str(b)) => b,
                    _ => break,
                };
                let a = value(&lo);
                let z = js::min(value(&hi), a + 0xffff as f64);
                match dst {
                    Got::Obj(Obj::Str(d)) => {
                        // the last unit is counted up for each code; an empty text gives NUL (charCodeAt past its end is NaN)
                        let base = utf16(&d);
                        // z - a counts the codes after a (at most 0xffff): an offset past it never comes, so a range whose
                        // start is too big to step (2^53 and up) ends after its first code, rather than looping forever
                        let n = js::min(z - a, 0xffff as f64);
                        if z >= a {
                            let mut i = 0.0f64;
                            while i <= n {
                                let c = a + i;
                                let text: Text = match base.split_last() {
                                    None => vec![0],
                                    Some((&last, head)) => {
                                        let mut t = head.to_vec();
                                        t.push(((last as u32 + i as u32) & 0xffff) as u16);
                                        t
                                    }
                                };
                                map.set(c, text);
                                i += 1.0;
                            }
                        }
                    }
                    Got::Obj(Obj::Arr(items)) => {
                        for (i, d) in items.iter().enumerate() {
                            if let Obj::Str(bytes) = d {
                                if a + i as f64 <= z {
                                    map.set(a + i as f64, utf16(bytes));
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    Ok(map)
}
