//! @rodeo.build/machine in Rust: each module ports one of ../src's modules step for step (packages/RUST.md), so it gives
//! the TypeScript's values exactly. Built to WebAssembly as ../machine.wasm.
//!
//! Operations: op / 100 names the module, op % 100 its own operation. Module 0 is machineShapes (ops 1 to 99, in
//! machine_shapes.rs): drilledHole 1, tappedHole 2, holeReach 3, slotOutline 4, holePattern 5, screwThread 6, keyway 7.

pub mod bearing_shapes;
pub mod bevel_shapes;
pub mod chain_shapes;
pub mod gear_shapes;
pub mod key_shapes;
pub mod machine_shapes;
pub mod rivet_shapes;
pub mod pin_shapes;
pub mod nut_shapes;
pub mod fastener_shapes;
pub mod ring_shapes;
pub mod wing_shapes;
pub mod pulley_shapes;
pub mod shaft_shapes;
pub mod spring_shapes;
pub mod torsion_shapes;
pub mod bolt_shapes;
pub mod screw_shapes;
pub mod mounted_bearing_shapes;
pub mod worm_shapes;
pub mod solid_paths;
pub mod fastener_step;

use rodeo_format::Value;

/// The module's operations: op / 100 is the module, op % 100 its own operation.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let own = op % 100;
    match op / 100 {
        0 => machine_shapes::call(own, &input),
        10 => rivet_shapes::call(own, &input),
        11 => pin_shapes::call(own, &input),
        12 => nut_shapes::call(own, &input),
        21 => nut_shapes::call_step(own, &input),
        14 => fastener_shapes::call(own, &input),
        16 => ring_shapes::call(own, &input),
        17 => wing_shapes::call(own, &input),
        1 => gear_shapes::call(own, &input),
        2 => pulley_shapes::call(own, &input),
        3 => key_shapes::call(own, &input),
        4 => chain_shapes::call(own, &input),
        5 => bevel_shapes::call(own, &input),
        6 => bearing_shapes::call(own, &input),
        9 => shaft_shapes::call(own, &input),
        18 => spring_shapes::call(own, &input),
        19 => torsion_shapes::call(own, &input),
        13 => bolt_shapes::call(own, &input),
        23 => bolt_shapes::call_step(own, &input),
        15 => screw_shapes::call(own, &input),
        7 => mounted_bearing_shapes::call(own, &input),
        8 => worm_shapes::call(own, &input),
        20 => solid_paths::call(own, &input),
        22 => fastener_step::call(own, &input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
