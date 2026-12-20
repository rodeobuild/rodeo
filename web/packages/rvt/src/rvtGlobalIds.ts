// The IFC GlobalIds Revit gave its elements, read from the IFC text rvt-rs writes for a Revit model
// (modelToIfcStep). rvt-rs builds Revit's own GlobalIds from the file (its Global/History episodes
// and Global/ElemTable), and writes each entity's as the first field, with the ElementId as the tag
// (the last quoted field, e.g. IFCWALL('0NWsey…',#5,'Basic Wall:…',$,'Basic Wall:…',#762,#769,'493612',
// .NOTDEFINED.)). The model's own data does not carry these ids (rvt-rs's global_ids.elements is empty
// on the public samples), so the IFC text is where they are.
//
// Used by rvtRecords.check.ts; the import doesn't read it yet. Both readers go through rvt.wasm once it is in use
// (../rust/src/global_ids.rs); the TypeScript below is the fallback and what the module is checked against.

/** The IFC GlobalId alphabet: 64 characters, in the order IFC's compressed GUIDs use. */
const IFC64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

/** An IFC GlobalId: 22 characters of that alphabet. */
const GLOBAL_ID = /^[0-9A-Za-z_$]{22}$/;

/** An entity's IFC GlobalId, and the IFC entity it is written as (IFCWALL, IFCWALLTYPE, …). */
export interface IfcGlobalId {
  globalId: string;
  entity: string;
}

/**
 * The GlobalId of each entity in an IFC STEP text that carries an ElementId, keyed by that id. A line
 * counts when it is an entity whose first field is a GlobalId and whose last quoted field is a whole
 * number (the tag). Elements and their types both carry one (an IFCWALLTYPE's tag is its type's id);
 * a project, site, building or storey has no such tag and is left out. The text is read line by line,
 * so the export's own line breaks must be kept (modelToIfcStep keeps them).
 */
export function ifcGlobalIds(ifc: string): Map<string, IfcGlobalId> {
  // not routed: the module (probe op 30) is slower than this on the largest IFC text, so the TypeScript reads it
  return ifcGlobalIdsTs(ifc);
}

/** ifcGlobalIds in TypeScript (the module's fallback, and what it is checked against). */
export function ifcGlobalIdsTs(ifc: string): Map<string, IfcGlobalId> {
  const ids = new Map<string, IfcGlobalId>();
  for (const line of ifc.split("\n")) {
    const m = /^#\d+=(IFC[A-Z0-9]+)\('([^']*)',/.exec(line);
    if (!m || !GLOBAL_ID.test(m[2])) continue;
    const tag = /'(\d+)'[^']*$/.exec(line.replace(/\);\s*$/, ""));
    if (!tag) continue;
    ids.set(tag[1], { globalId: m[2], entity: m[1] });
  }
  return ids;
}

/**
 * A GlobalId as the 128-bit number it compresses, in lower case hex (32 digits). IFC packs the 128 bits
 * into 22 characters of six bits each, the first character holding only the top two; the bits above the
 * 128th are zero.
 */
export function globalIdHex(id: string): string {
  // not routed: a small helper, probe op 31 only (checked, never routed)
  return globalIdHexTs(id);
}

/** globalIdHex in TypeScript (the module's fallback, and what it is checked against). */
export function globalIdHexTs(id: string): string {
  if (!GLOBAL_ID.test(id)) throw new Error(`not an IFC GlobalId: ${id}`);
  let bits = 0n;
  for (const ch of id) bits = (bits << 6n) | BigInt(IFC64.indexOf(ch));
  return (bits & ((1n << 128n) - 1n)).toString(16).padStart(32, "0");
}
