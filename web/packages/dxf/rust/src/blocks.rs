//! The BLOCKS section (read.ts's blocksOf) and the HEADER's numbers (headerNum, insUnits).

use crate::entry::text_at;
use crate::entry::{num_of, point_of};
use crate::ordered::Ordered;
use crate::read::{Entry, Pair};
use crate::fast::trim;
use rodeo_format::js;
use rodeo_format::{Obj, Value};

/// read.ts's XrefDef: an xref block, kept by name (its objects are in its own file).
#[derive(Clone, Debug)]
pub struct Xref {
    pub name: String,
    pub path: String,
    pub overlay: bool,
    pub base: (f64, f64),
}

/// read.ts's Block: its base point and the entities in it, and its own name where the map keys it otherwise (the DWG
/// readers key blocks by handle or by order; a DXF block is keyed by its name and has none).
#[derive(Clone, Debug)]
pub struct Block {
    pub base: (f64, f64),
    pub base_z: f64,
    pub entries: Vec<Entry>,
    pub name: Option<String>,
}

/// read.ts's blocksOf: the blocks by upper-case name, and the xref blocks (a BLOCK whose flags (70) have 4 or 8, its
/// path in group 1). Entries before the first BLOCK belong to no block.
pub fn blocks_of(list: Vec<Entry>) -> (Ordered<Block>, Vec<Xref>) {
    let mut blocks: Ordered<Block> = Ordered::default();
    let mut xrefs: Vec<Xref> = Vec::new();
    let mut name = String::new();
    let mut base = (0.0, 0.0);
    let mut base_z = 0.0;
    let mut body: Option<Vec<Entry>> = None;
    let mut xref: Option<Xref> = None;
    for e in list {
        if e.kind == "BLOCK" {
            name = trim(&text_at(&e, 2.0)).to_uppercase();
            base = point_of(&e, 10.0).unwrap_or((0.0, 0.0));
            base_z = num_of(&e, 30.0, 0.0);
            body = Some(Vec::new());
            let flags = js::to_int32(num_of(&e, 70.0, 0.0));
            xref = if flags & 12 != 0 {
                Some(Xref {
                    name: trim(&text_at(&e, 2.0)).to_string(),
                    path: trim(&text_at(&e, 1.0)).to_string(),
                    overlay: flags & 8 != 0,
                    base,
                })
            } else {
                None
            };
        } else if e.kind == "ENDBLK" {
            if let Some(x) = xref.take() {
                xrefs.push(x);
            } else if let Some(entries) = body.take() {
                blocks.set(name.clone(), Block { base, base_z, entries, name: None });
            }
            body = None;
            xref = None;
        } else if let Some(entries) = body.as_mut() {
            entries.push(e);
        }
    }
    (blocks, xrefs)
}

/// read.ts's headerNum: a HEADER variable's number in group `code` (the first finite one after its name), or the
/// fallback when it is not set.
pub fn header_num(header: Option<&[Pair]>, name: &str, code: f64, fallback: f64) -> f64 {
    let Some(h) = header else { return fallback };
    for i in 0..h.len() {
        if h[i].code != 9.0 || trim(&h[i].value.text()).to_uppercase() != name {
            continue;
        }
        let mut j = i + 1;
        while j < h.len() && h[j].code != 9.0 {
            let n = h[j].value.parse();
            if h[j].code == code && n.is_finite() {
                return n;
            }
            j += 1;
        }
    }
    fallback
}

/// read.ts's insUnits: $INSUNITS, rounded; 0 when it is not set.
/// read.ts's headerText: a header variable's text (its group `code`), or None when the header has none.
pub fn header_text(header: Option<&[Pair]>, name: &str, code: f64) -> Option<String> {
    let h = header?;
    for i in 0..h.len() {
        if h[i].code != 9.0 || trim(&h[i].value.text()).to_uppercase() != name {
            continue;
        }
        let mut j = i + 1;
        while j < h.len() && h[j].code != 9.0 {
            if h[j].code == code {
                return Some(trim(&h[j].value.text()).to_string());
            }
            j += 1;
        }
    }
    None
}

pub fn ins_units(header: Option<&[Pair]>) -> f64 {
    js::round(header_num(header, "$INSUNITS", 70.0, 0.0))
}

/// An entry as a JavaScript object: its type and its pairs (code and value), for the checks.
pub fn entry_value(e: &Entry) -> Value {
    let pairs: Vec<Value> = e.pairs.iter().map(|p| Obj::new().set("code", p.code).set("value", &*p.value.text()).into()).collect();
    Obj::new().set("type", e.kind.as_str()).set("pairs", Value::Arr(pairs)).into()
}

fn xy(p: (f64, f64)) -> Value {
    Obj::new().set("x", p.0).set("y", p.1).into()
}

/// The blocks and xrefs as read.ts gives them: blocks as a Map by name, xrefs as an array.
pub fn blocks_value(blocks: &Ordered<Block>, xrefs: &[Xref]) -> Value {
    let map = Value::Map(
        blocks
            .iter()
            .map(|(k, b)| {
                let entries: Vec<Value> = b.entries.iter().map(entry_value).collect();
                let o = Obj::new().set("base", xy(b.base)).set("baseZ", b.base_z).set("entries", Value::Arr(entries));
                (Value::Str(k.clone()), o.into())
            })
            .collect(),
    );
    let xs: Vec<Value> = xrefs
        .iter()
        .map(|x| Obj::new().set("name", x.name.as_str()).set("path", x.path.as_str()).set("overlay", x.overlay).set("base", xy(x.base)).into())
        .collect();
    Obj::new().set("blocks", map).set("xrefs", Value::Arr(xs)).into()
}
