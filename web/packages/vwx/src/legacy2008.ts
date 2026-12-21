// Vectorworks 2008 (VW13) records: the 2010 record stream (legacyOld.ts's bodies, legacy.ts's narrow
// layout: u32 sizes, a 0x28-byte header, the 2013 mark) with a 628-byte layer and no dash table read.
// Measured 2026-12-21 on ten public saves (the VectorScriptTools set, kludge.vwx and an export of
// the kludge drawing); FORMAT.md §1.1b holds the bytes.
//
//   every file's narrow records walk exactly to its end, the last one a terminator (type 0)
//   layer (31): 628 bytes (2010: 692). Its fields up to the kind byte are 2010's: name length at +0x94
//     (Mac Roman from +0x95), visibility i16 at +0xd4, scale f64 at +0xf4, kind u8 at +0x22e (1 on
//     every design layer seen); what follows the kind is not read (64 bytes fewer than 2010's)
//   class (94): 108 bytes, the 2010 size; its attribute block and visibility as legacyOld.ts reads them
//   line (2) 92 bytes, arc, polygon, rectangle and polyline bodies as 2010's; one-line texts (10) as 2010's
//   dash table (30): 688-byte entries (12 in the largest file), not measured; no drawn object in the
//     ten names a dash style (every drawable's style is solid), so no line type is made from them
//
// Not read here, and left out with what they hold, as 2010 leaves them: symbol definitions (16) and
// plug-in objects (86). In the file copy group to another, 33 lines sit in symbol definitions and 76 in
// plug-in objects; the drawn objects on its layers are rectangles, texts and groups.
//
// Read in the 2010 path (legacy.ts's legacyOld) with this layer size and no line types: the narrow
// records of a 2008 body must have layers of LAYER_2008 and classes of 108 bytes, else the file is
// refused with the sizes found (legacy.ts legacy2008).

/** a 2008 layer record: 64 bytes shorter than 2010's, with 2010's fields up to the kind byte */
export const LAYER_2008 = 0x274;
