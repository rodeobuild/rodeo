//! ifcPredefined.ts's lookups in Rust: predefinedSlotOf and shapeTypeOf over the tables in predefined_data.rs (generated
//! from the TypeScript tables). A name that is not an own key of the table gives None, as Object.hasOwn does in the TypeScript.

use crate::predefined_data::{PREDEFINED, SHAPES};

/// A class's PredefinedType in one schema: the attribute's place, the enumeration's name and its items.
#[derive(Clone, Copy, Debug)]
pub struct Slot {
    pub at: usize,
    pub enumeration: &'static str,
    pub values: &'static [&'static str],
}

/// The PredefinedType slot of an IFC class in a schema ("2x3", "4" or "4x3"), or None when the class has none there.
pub fn predefined_slot_of(entity: &str, version: &str) -> Option<Slot> {
    PREDEFINED.iter().find(|(e, v, _, _, _)| *e == entity && *v == version).map(|(_, _, at, enumeration, values)| Slot {
        at: *at,
        enumeration,
        values,
    })
}

/// The enumerated ShapeType of an IFC2X3 roof, stair or ramp: its enumeration's name and items; None for any other class.
pub fn shape_type_of(entity: &str) -> Option<(&'static str, &'static [&'static str])> {
    SHAPES.iter().find(|(e, _, _)| *e == entity).map(|(_, enumeration, values)| (*enumeration, *values))
}
