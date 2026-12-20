//! effects.ts for the reader: which effects a layer has and whether each is on ('lfx2', the current block, and the legacy
//! 'lrFX'). Each effect is { name, enabled, shown } as the TypeScript returns it.

use crate::descriptor::{descriptor, get, is_true, Desc, DV};
use crate::reader::Rd;
use rodeo_format::{Obj, Value};

const EFFECT_KEYS: &[(&str, &str)] = &[
    ("DrSh", "Drop Shadow"),
    ("dropShadowMulti", "Drop Shadow"),
    ("IrSh", "Inner Shadow"),
    ("innerShadowMulti", "Inner Shadow"),
    ("OrGl", "Outer Glow"),
    ("IrGl", "Inner Glow"),
    ("ebbl", "Bevel and Emboss"),
    ("SoFi", "Color Overlay"),
    ("solidFillMulti", "Color Overlay"),
    ("GrFl", "Gradient Overlay"),
    ("gradientFillMulti", "Gradient Overlay"),
    ("patternFill", "Pattern Overlay"),
    ("ChFX", "Satin"),
    ("FrFX", "Stroke"),
    ("frameFXMulti", "Stroke"),
];

const LEGACY_EFFECTS: &[(&str, &str, usize)] = &[
    ("dsdw", "Drop Shadow", 38),
    ("isdw", "Inner Shadow", 38),
    ("oglw", "Outer Glow", 30),
    ("iglw", "Inner Glow", 30),
    ("bevl", "Bevel and Emboss", 55),
    ("sofi", "Color Overlay", 23),
];

fn effect(name: &str, enabled: bool, shown: bool) -> Value {
    Obj::new().set("name", name).set("enabled", enabled).set("shown", shown).into()
}

fn effects_inner(data: &[u8]) -> Result<Vec<Value>, String> {
    let mut r = Rd::new(data);
    r.u32("effects version")?;
    r.u32("effects descriptor version")?;
    let d: Desc = descriptor(&mut r)?;
    let master = !matches!(get(&d, "masterFXSwitch"), Some(DV::Bool(false)));
    let mut out = Vec::new();
    for (key, value) in &d {
        let name = match EFFECT_KEYS.iter().find(|(k, _)| k == key) {
            Some((_, n)) => *n,
            None => continue,
        };
        let items: Vec<&DV> = match value {
            DV::List(l) => l.iter().collect(),
            v => vec![v],
        };
        for item in items {
            let m = match item {
                DV::Map(m) => m,
                _ => continue,
            };
            if !matches!(get(m, "present"), Some(DV::Bool(true))) {
                continue;
            }
            let enabled = is_true(get(m, "enab"));
            out.push(effect(name, enabled, enabled && master));
        }
    }
    Ok(out)
}

/// The effects of a layer's 'lfx2' block, in the file's order (effectsOf). An unreadable block gives none.
pub fn effects_of(data: &[u8]) -> Vec<Value> {
    effects_inner(data).unwrap_or_default()
}

/// The effects of a legacy 'lrFX' block (legacyEffectsOf): each effect whose switch is on, drawn when the layer's master
/// switch (the 'cmnS' block's visible byte) is on. An unreadable block gives the effects read before it.
pub fn legacy_effects_of(data: &[u8]) -> Vec<Value> {
    let mut names: Vec<&'static str> = Vec::new();
    let mut master = true;
    let _ = (|| -> Result<(), String> {
        let mut r = Rd::new(data);
        r.u16("legacy effects version")?;
        let count = r.u16("legacy effects count")?;
        for _ in 0..count {
            r.sig("a legacy effect signature")?;
            let ty = r.sig("a legacy effect type")?;
            let n = r.u32("a legacy effect length")?;
            let body = r.take(n as f64, "a legacy effect")?;
            if ty == "cmnS" {
                master = body.len() > 4 && body[4] != 0;
                continue;
            }
            let found = LEGACY_EFFECTS.iter().find(|(k, _, _)| *k == ty);
            if let Some((_, name, at)) = found {
                if !(body.len() <= *at || body[*at] == 0) {
                    names.push(name);
                }
            }
        }
        Ok(())
    })();
    names.into_iter().map(|n| effect(n, true, master)).collect()
}
