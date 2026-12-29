//! text2021.ts in Rust: the texts (type 10) of a Vectorworks 2021 file as Rodeo keeps texts, and back. A style is 26 bytes up
//! to 2021 and 38 from 2022 on: its size in points, twice, is a u16 there and an f64 after; the rest is the same.
//! container.rs calls both ways: read_container for a file whose header says 210, write_container_with for one it writes.

use std::borrow::Cow;

const HEAD: usize = 0x50;
const TEXT: u8 = 10;
const TABS: usize = 0xa4;
const COUNT: usize = 0xf6;
const LINES: usize = 0x100;
const STYLES: usize = 0x102;
const RUNS: usize = 0x104;
const STARTS: usize = 0x108;
const RUN: usize = 4;
const TAB: usize = 10;
const PER_CHARACTER: usize = 10;
const STYLE: usize = 38;
const OLD_STYLE: usize = 26;
const FORMAT_AT: usize = 0x36;
const FORMAT_2021: u16 = 210;

/// is2021: whether a file with this header is in the 2021 layout.
pub fn is_2021(header: &[u8]) -> bool {
    header.len() >= FORMAT_AT + 2 && u16::from_be_bytes([header[FORMAT_AT], header[FORMAT_AT + 1]]) == FORMAT_2021
}

fn at16(d: &[u8], at: usize) -> usize {
    u16::from_le_bytes([d[at], d[at + 1]]) as usize
}

/// Whether a text's parts add up to its length with styles of `size` bytes.
fn fits(d: &[u8], size: usize) -> bool {
    if d.len() < STARTS || at16(d, COUNT) == 0 || at16(d, STYLES) == 0 || at16(d, LINES) == 0 {
        return false;
    }
    let parts = 2 * (at16(d, LINES) - 1) + size * at16(d, STYLES) + RUN * at16(d, RUNS) + PER_CHARACTER * at16(d, COUNT) + TAB * at16(d, TABS);
    d.len() - STARTS == parts
}

/// The record with its styles of `from` bytes made `to` bytes, each appended by `style`.
fn restyled(d: &[u8], from: usize, to: usize, style: impl Fn(&mut Vec<u8>, &[u8])) -> Vec<u8> {
    let at = STARTS + 2 * (at16(d, LINES) - 1);
    let styles = at16(d, STYLES);
    let len = d.len() + to * styles - from * styles;
    let mut out = Vec::with_capacity(len);
    out.extend_from_slice(&(len as u64).to_le_bytes());
    out.extend_from_slice(&d[8..at]);
    for i in 0..styles {
        style(&mut out, &d[at + from * i..at + from * (i + 1)]);
    }
    out.extend_from_slice(&d[at + from * styles..]);
    out
}

fn points(v: &[u8]) -> u16 {
    let v = f64::from_le_bytes([v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]]);
    // Math.round, for a size: a half goes up
    if v > 0.0 { (v + 0.5).floor().min(65535.0) as u16 } else { 0 }
}

/// opened2021: a record of a 2021 file as Rodeo keeps it.
fn opened(d: &[u8]) -> Cow<'_, [u8]> {
    if d[0x19] != TEXT || !fits(d, OLD_STYLE) || fits(d, STYLE) {
        return Cow::Borrowed(d);
    }
    Cow::Owned(restyled(d, OLD_STYLE, STYLE, |out, s| {
        out.extend_from_slice(&(at16(s, 0) as f64).to_le_bytes());
        out.extend_from_slice(&(at16(s, 2) as f64).to_le_bytes());
        out.extend_from_slice(&s[4..]);
    }))
}

/// saved2021: a record as a 2021 file has it.
fn saved(d: &[u8]) -> Cow<'_, [u8]> {
    if d[0x19] != TEXT || !fits(d, STYLE) {
        return Cow::Borrowed(d);
    }
    Cow::Owned(restyled(d, STYLE, OLD_STYLE, |out, s| {
        out.extend_from_slice(&points(&s[0..8]).to_le_bytes());
        out.extend_from_slice(&points(&s[8..16]).to_le_bytes());
        out.extend_from_slice(&s[16..]);
    }))
}

/// eachRecord: the stream with each record as `change` has it, None when none changes; as it is from where it stops reading
/// as records.
fn each_record(raw: &[u8], change: impl Fn(&[u8]) -> Cow<'_, [u8]>) -> Option<Vec<u8>> {
    let mut out: Vec<u8> = Vec::new();
    let mut kept = 0usize;
    let mut p = 0usize;
    while raw.len() - p >= HEAD {
        let size = u64::from_le_bytes([raw[p], raw[p + 1], raw[p + 2], raw[p + 3], raw[p + 4], raw[p + 5], raw[p + 6], raw[p + 7]]);
        if size > u32::MAX as u64 || (size as usize) < HEAD || size as usize > raw.len() - p {
            break;
        }
        let size = size as usize;
        if let Cow::Owned(now) = change(&raw[p..p + size]) {
            out.extend_from_slice(&raw[kept..p]);
            out.extend_from_slice(&now);
            kept = p + size;
        }
        p += size;
    }
    if kept == 0 {
        return None;
    }
    out.extend_from_slice(&raw[kept..]);
    Some(out)
}

pub fn stream_opened(raw: &[u8]) -> Option<Vec<u8>> {
    each_record(raw, opened)
}

pub fn stream_saved(raw: &[u8]) -> Option<Vec<u8>> {
    each_record(raw, saved)
}
