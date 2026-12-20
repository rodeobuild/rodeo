//! @rodeo.build/mcad in Rust: the sniff before a CAD format's module is loaded (sniff.rs, ../src/sniff.ts), the CATIA and
//! Solid Edge byte probes (catia.rs, solid_edge.rs, ../src/catiaProbe.ts and ../src/solidEdgeProbe.ts) and the Solid Edge
//! Parasolid transmit stream scan (transmit.rs, ../src/read.ts). Built to WebAssembly as ../mcad.wasm (`npx tsx
//! scripts/rust.ts build mcad`): operation 0 sniffs (format, bytes), 1 probes CATIA, 2 probes Solid Edge, 3 gives a Solid
//! Edge file's transmit streams.

pub mod catia;
pub mod sniff;
pub mod solid_edge;
pub mod transmit;

use rodeo_format::{wasm::to_typescript, Value};

/// The module's operations, for @rodeo.build/format's wasm.ts (see the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let bytes = |i: usize| input.at(i).as_bytes().ok_or_else(|| to_typescript("the input is not bytes"));
    match op {
        0 => {
            let format = input.at(0).as_str().ok_or_else(|| to_typescript("the format is not text"))?;
            Ok(match sniff::sniff_of(format, bytes(1)?)? {
                Some(reason) => Value::Str(reason),
                None => Value::Null,
            })
        }
        1 => catia::probe_catia(bytes(0)?),
        2 => solid_edge::probe_solid_edge(bytes(0)?),
        3 => Ok(Value::Arr(transmit::transmit_streams(bytes(0)?)?.into_iter().map(Value::Bytes).collect())),
        // catiaDescriptors(bytes, base, start, end) (catiaProbe.ts): whole byte offsets; anything else is handed to the TypeScript
        4 => {
            let n = |i: usize| input.at(i).as_f64().filter(|x| x.fract() == 0.0 && x.abs() < 9.0e15);
            match (n(1), n(2), n(3)) {
                (Some(base), Some(start), Some(end)) => Ok(catia::descriptors_value(bytes(0)?, base as i64, start as i64, end as i64)),
                _ => Err(to_typescript("a CATIA directory offset that is not a whole number")),
            }
        }
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
