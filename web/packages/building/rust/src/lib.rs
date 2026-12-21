//! @rodeo.build/building in Rust: each module ports one of ../src's modules step for step (packages/RUST.md), so it gives
//! the TypeScript's values exactly. Built to WebAssembly as ../building.wasm.
//!
//! Operations: op / 100 names the module, op % 100 its own operation (each module's `call` lists them). Module 0 is
//! roofShapes (ops 1 to 99), module 1 roofFaceShapes (ops 101 to 199), module 2 roofFramerShapes (ops 201 to 299),
//! module 3 wallFramerShapes (ops 301 to 399), module 4 spaceWalls (ops 401 to 449: spaceWalls, controlOffset, meetLine) and wallPolys (ops 451 to 499: ringArea, withoutInLine, outlinesOf),
//! module 7 sheetBorderShapes (ops 701 to 799: sheetBorder), module 8 gridLineShapes (ops 801 to 899: gridLine),
//! module 9 railingShapes (ops 901 to 999: railing), module 10 joistShapes (ops 1001 to 1099: joistFraming), module 11
//! circulationShapes (ops 1101 to 1199), module 12 doorWindowShapes (ops 1201 to 1299: drawDoor, drawWindow), module 13
//! mepShapes indicators (ops 1301 to 1399: receptacle, wallSwitch, commDevice, fixture), module 14 hvacShapes plan drawings
//! (ops 1401 to 1499: straightDuct, elbow, verticalDuct, flexDuct, transition, splitter, damper, diffuser, outlet), module 15
//! adjacencyShapes matrix and stack (ops 1501 to 1599: matrixDrawing, stackDrawing), module 20 fixtureShapes focusPoint
//! (ops 2001 to 2099), module 21 framingShapes framingMember (ops 2101 to 2199), module 16 memberShapes linearMember and
//! columnSection (ops 1601 to 1699), module 17 structuralShapes bulbFlatOutline and shaftBreakLines (ops 1701 to 1799),
//! module 35 kit (ops 3501 to 3511: kit.ts's prism, slopedPrism, swept, turned, volume, boundsOf, pathLength, centroid,
//! offsetRing, cleanRing, ringArea; kit_ops.rs), module 34 pictureSvg (ops 3401 planSvg and 3402 solidsSvg: the SVG pictures, picture_svg.rs), module 23 stairShapes stairGeometry (op 2301: a whole stair in one call), module 24 furnitureShapes furniture (op 2401:
//! a whole piece of furniture in one call; kit.rs holds the solids it copies from kit.ts), module 25 kitchen (op 2501: a
//! whole run of units in one call), module 26 curtain wall (op 2601: a whole wall in one call), module 27 railing build (op 2701: a whole railing in one call), module 28 curved wall (op 2801: a whole curved wall in one call), module 29 spiral stair (op 2901: a whole stair in one call), module 30 ramp (op 3001: a whole ramp in one call), module 31 curved joins (ops 3101 to 3106: straightJoin, sideJoin, mitrePass, sidePass, doorRefresh, doorSpot; curved_joins.rs, curvedJoinsShapes.ts), module 32 dormers (ops 3201 to 3299: buildDormers 3201 the whole roof's dormers in one call, parseDormers 3202, siteOf 3203),
//! module 41 spaceFigures (ops 4101 roomFigures, 4102 labelPoint: space_figures.rs, spaceFigures.ts),
//! module 42 writeShapes (ops 4201 areas, 4202 boxUvs, 4203 firstAlike, 4204 openingHoles, 4205 framesOf, 4206 ownBodies: write_shapes.rs, writeShapes.ts).

pub mod massing;
pub mod member;
pub mod structural;
pub mod piping;
pub mod power;
pub mod roof_face;
pub mod roof_framer;
pub mod circulation;
pub mod door_window;
pub mod mep;
pub mod speaker;
pub mod hvac;
pub mod adjacency;
pub mod fixture;
pub mod framing;
pub mod grid_line;
pub mod joist;
pub mod railing;
pub mod roof_shape;
pub mod sheet_border;
pub mod space_label;
pub mod space_walls;
pub mod exterior_dims;
pub mod wall_polys;
pub mod wall_rooms;
pub mod wall_framer;
pub mod stair;
pub mod kit;
pub mod kit_ops;
pub mod sanitary;
pub mod column;
pub mod beam;
pub mod chimney;
pub mod furniture;
pub mod slab;
pub mod curtain_wall;
pub mod kitchen;
pub mod railing_build;
pub mod curved_wall;
pub mod spiral_stair;
pub mod ramp;
pub mod curved_joins;
pub mod dormer;
pub mod space_figures;
pub mod write_shapes;
pub mod picture_svg;

use rodeo_format::Value;

/// The module's operations: op / 100 is the module, op % 100 its own operation.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let own = op % 100;
    match op / 100 {
        0 => roof_shape::call(own, &input),
        2 => roof_framer::call(own, &input),
        1 => roof_face::call(own, &input),
        4 if own >= 50 => wall_polys::call(own, &input),
        22 => massing::call(own, &input),
        23 => stair::call(own, &input),
        24 => furniture::call(own, &input),
        25 => kitchen::call(own, &input),
        26 => curtain_wall::call(own, &input),
        27 => railing_build::call(own, &input),
        28 => curved_wall::call(own, &input),
        29 => spiral_stair::call(own, &input),
        30 => ramp::call(own, &input),
        31 => curved_joins::call(own, &input),
        32 => dormer::call(own, &input),
        33 => exterior_dims::call(own, &input),
        34 => picture_svg::call(own, &input),
        35 => kit_ops::call(own, &input),
        36 => sanitary::call(own, &input),
        37 => column::call(own, &input),
        38 => chimney::call(own, &input),
        39 => beam::call(own, &input),
        40 => slab::call(own, &input),
        41 => space_figures::call(own, &input),
        42 => write_shapes::call(own, &input),
        4 => space_walls::call(own, &input),
        5 => wall_rooms::call(own, &input),
        6 => space_label::call(own, &input),
        3 => wall_framer::call(own, &input),
        7 => sheet_border::call(own, &input),
        8 => grid_line::call(own, &input),
        9 => railing::call(own, &input),
        10 => joist::call(own, &input),
        11 => circulation::call(own, &input),
        12 => door_window::call(own, &input),
        13 => mep::call(own, &input),
        14 => hvac::call(own, &input),
        15 => adjacency::call(own, &input),
        16 => member::call(own, &input),
        17 => structural::call(own, &input),
        18 => piping::call(own, &input),
        19 => power::call(own, &input),
        20 => fixture::call(own, &input),
        21 => framing::call(own, &input),
        _ => Err(format!("no operation {op}")),
    }
}

/// The fast lane (rodeo_format::wasm::fast_call): the number-only operations, the same op numbers as `call`, the same
/// answers to the bit. false for an op with no fast form, which the TypeScript then reads through its general call or its body.
pub fn fast(op: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match op / 100 {
        8 => grid_line::fast(op % 100, input, out),
        41 => space_figures::fast(op % 100, input, out),
        35 => kit_ops::fast(op % 100, input, out),
        37 => column::fast(op % 100, input, out),
        39 => beam::fast(op % 100, input, out),
        42 => write_shapes::fast(op % 100, input, out),
        // doorParams (1204) and windowParams (1205): the record's fields as numbers, the parameters flat
        12 => door_window::fast(op % 100, input, out),
        _ => false,
    }
}

rodeo_format::exports!(call, fast);
