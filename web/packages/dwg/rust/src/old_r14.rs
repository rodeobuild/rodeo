//! dwgOld.ts's readR14: AutoCAD 1.4 (AC1.40), a drawing with no header table and no size on a record. From 0x202 each
//! object is its type (u16), its layer (u16) and a body whose length its type fixes; a BLOCK carries its name and base
//! point, the entities after it belong to it until its ENDBLK, and an INSERT names its block. A word of FFFF is counted
//! as "FFFF RECORD"; the walk stops at a zero word, at a type it does not list (counted as TYPE<n>) or at the end.

use rodeo_dxf::read::PairValue;
use rodeo_dxf::read::{Entry, Extra, Pair};

use crate::old::{bump, old_block_key, tables_of_parts, type_name, OldBlock, OldParts, Rd, R};
use rodeo_dxf::ordered::Ordered;

/// Where the walk's entities go: model space, or the block with this index.
#[derive(Clone, Copy)]
enum Target {
    Model,
    Block(usize),
}

/// The state of one AC1.40 walk.
struct State {
    model: Vec<Entry>,
    block_names: Vec<String>,
    block_entries: Vec<Vec<Entry>>,
    bases: Vec<(f64, f64)>,
    skipped: Ordered<f64>,
    unreadable: Ordered<f64>,
    target: Target,
}

/// The layer every object is drawn on: the layer names are not in the records.
fn layer0() -> Pair {
    Pair { code: 8.0, value: PairValue::Text(rodeo_dxf::read::Text::from("0".to_string())) }
}

fn nm(code: f64, v: f64) -> Pair {
    Pair { code, value: PairValue::Num(v) }
}

/// `pt(p, code)`: x at code, y at code + 10.
fn pt(p: (f64, f64), code: f64) -> Vec<Pair> {
    vec![nm(code, p.0), nm(code + 10.0, p.1)]
}

fn entry(kind: &str, pairs: Vec<Pair>) -> Entry {
    Entry { kind: kind.to_string(), pairs, extra: Extra::default() }
}

/// The deg of the TypeScript: 180 / Math.PI.
fn deg() -> f64 {
    180.0 / std::f64::consts::PI
}

impl State {
    fn push(&mut self, e: Entry) {
        match self.target {
            Target::Model => self.model.push(e),
            Target::Block(i) => self.block_entries[i].push(e),
        }
    }

    /// One record at `at` (its type is not zero): Ok(Some(next position)), Ok(None) for the walk's end at an unlisted type,
    /// or Err where the record runs past the end of the file.
    fn record(&mut self, bytes: &[u8], at: u64) -> R<Option<u64>> {
        let mut r = Rd::new(bytes, at);
        let ty = r.u16()?;
        if ty == 0xffff {
            r.u16()?;
            r.skip(32)?;
            bump(&mut self.skipped, "FFFF RECORD");
            return Ok(Some(r.p));
        }
        r.u16()?; // the layer: every object is drawn on layer "0", as the layer names are not in the records
        match ty {
            1 => {
                let a = r.pt2()?;
                let b = r.pt2()?;
                let mut pairs = vec![layer0()];
                pairs.extend(pt(a, 10.0));
                pairs.extend(pt(b, 11.0));
                self.push(entry("LINE", pairs));
            }
            2 => {
                let p = r.pt2()?;
                let mut pairs = vec![layer0()];
                pairs.extend(pt(p, 10.0));
                self.push(entry("POINT", pairs));
            }
            3 => {
                let p = r.pt2()?;
                let radius = r.f64()?;
                let mut pairs = vec![layer0()];
                pairs.extend(pt(p, 10.0));
                pairs.push(nm(40.0, radius));
                self.push(entry("CIRCLE", pairs));
            }
            4 => {
                // SHAPE: a point, a size, a rotation in radians and the index of a shape file, which Rodeo does not read
                r.pt2()?;
                r.f64()?;
                r.f64()?;
                r.u16()?;
                bump(&mut self.skipped, "SHAPE");
            }
            5 => bump(&mut self.skipped, "REPEAT"),
            6 => {
                // ENDREP: two counts, then two doubles
                r.u16()?;
                r.u16()?;
                r.f64()?;
                r.f64()?;
                bump(&mut self.skipped, "ENDREP");
            }
            7 => {
                let ins = r.pt2()?;
                let height = r.f64()?;
                let rotation = r.f64()?;
                let text = r.tv()?;
                let mut pairs = vec![layer0()];
                pairs.extend(pt(ins, 10.0));
                pairs.push(nm(40.0, height));
                pairs.push(nm(50.0, rotation * deg()));
                pairs.push(Pair { code: 1.0, value: PairValue::Text(rodeo_dxf::read::Text::from(text)) });
                self.push(entry("TEXT", pairs));
            }
            8 => {
                let p = r.pt2()?;
                let radius = r.f64()?;
                let start = r.f64()?;
                let end = r.f64()?;
                let mut pairs = vec![layer0()];
                pairs.extend(pt(p, 10.0));
                pairs.push(nm(40.0, radius));
                pairs.push(nm(50.0, start * deg()));
                pairs.push(nm(51.0, end * deg()));
                self.push(entry("ARC", pairs));
            }
            9 | 11 => {
                let mut corners = Vec::with_capacity(4);
                for _ in 0..4 {
                    corners.push(r.pt2()?);
                }
                let mut pairs = vec![layer0()];
                for (k, p) in corners.iter().enumerate() {
                    pairs.extend(pt(*p, 10.0 + k as f64));
                }
                self.push(entry(if ty == 9 { "TRACE" } else { "SOLID" }, pairs));
            }
            10 => {
                r.tv()?;
                bump(&mut self.skipped, "LOAD");
            }
            12 => {
                // BLOCK: the block's name and base point; its entities follow until ENDBLK
                let name = r.tv()?;
                let base = r.pt2()?;
                self.block_names.push(name);
                self.bases.push(base);
                self.block_entries.push(Vec::new());
                self.target = Target::Block(self.block_entries.len() - 1);
            }
            13 => self.target = Target::Model,
            14 => {
                let name = r.tv()?;
                let ins = r.pt2()?;
                let sx = r.f64()?;
                let sy = r.f64()?;
                let rotation = r.f64()?;
                match self.block_names.iter().position(|n| *n == name) {
                    None => bump(&mut self.skipped, "INSERT"),
                    Some(index) => {
                        let mut pairs = vec![layer0(), Pair { code: 2.0, value: PairValue::Text(rodeo_dxf::read::Text::from(old_block_key(index))) }];
                        pairs.extend(pt(ins, 10.0));
                        pairs.push(nm(41.0, sx));
                        pairs.push(nm(42.0, sy));
                        pairs.push(nm(43.0, 1.0));
                        pairs.push(nm(50.0, rotation * deg()));
                        self.push(entry("INSERT", pairs));
                    }
                }
            }
            _ => {
                // a type this walk does not know: the rest cannot be located, so the walk stops here and the rest is counted
                bump(&mut self.unreadable, &format!("TYPE{ty}"));
                return Ok(None);
            }
        }
        Ok(Some(r.p))
    }

    /// finishR14: the parts (one model space, the blocks by their BLOCK order, and no tables).
    fn finish(self) -> OldParts {
        let blocks: Vec<OldBlock> = self
            .block_names
            .into_iter()
            .zip(self.bases)
            .zip(self.block_entries)
            .map(|((name, base), entries)| OldBlock { name, base, entries })
            .collect();
        let tables = tables_of_parts(Ordered::default(), Ordered::default(), Ordered::default(), 1.0);
        let names: Vec<String> = blocks.iter().map(|b| b.name.clone()).collect();
        OldParts { block_names: names, model: self.model, paper: Vec::new(), blocks, tables, skipped: self.skipped, unreadable: self.unreadable }
    }
}

/// readR14: reads an AutoCAD 1.4 drawing (AC1.40). Err where the TypeScript throws (never: its walk counts what fails).
pub fn read_r14(bytes: &[u8]) -> R<OldParts> {
    const START: u64 = 0x202;
    let mut st = State {
        model: Vec::new(),
        block_names: Vec::new(),
        block_entries: Vec::new(),
        bases: Vec::new(),
        skipped: Ordered::default(),
        unreadable: Ordered::default(),
        target: Target::Model,
    };
    let len = bytes.len() as u64;
    let mut at = START;
    while at + 4 <= len {
        let ty = Rd::new(bytes, at).u16()?;
        if ty == 0 {
            break; // padding after the last object
        }
        match st.record(bytes, at) {
            Ok(Some(next)) => at = next,
            Ok(None) => return Ok(st.finish()),
            Err(_) => {
                bump(&mut st.unreadable, &type_name(ty));
                break;
            }
        }
    }
    Ok(st.finish())
}
