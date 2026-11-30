// The pure part of asks.ts: which of Rodeo's objects a Rhino object-type filter takes. No imports, so
// a Node check can use it without the browser's modules.
//
// Rhino's filter is a sum of ObjectType bits (rs.GetObject's filter argument). A Rodeo object takes the
// bits of its kind here; the filter takes an object when the two share a bit. Filter 0 takes everything.

/** Rhino's ObjectType bits this file uses (the values scripts pass as filters). */
export const RHINO_BITS = {
  point: 1,
  curve: 4,
  surface: 8,
  polysurface: 16,
  mesh: 32,
  light: 256,
  annotation: 512,
  instance: 4096,
} as const;

/** The bits of each Rodeo object type name (the names the drawing's objects carry). */
const TYPE_BITS: Readonly<Record<string, number>> = {
  line: RHINO_BITS.curve,
  arc: RHINO_BITS.curve,
  polyline: RHINO_BITS.curve,
  polygon: RHINO_BITS.curve,
  rectangle: RHINO_BITS.curve,
  "rounded-rectangle": RHINO_BITS.curve,
  locus: RHINO_BITS.point,
  "3d-locus": RHINO_BITS.point,
  text: RHINO_BITS.annotation,
  symbol: RHINO_BITS.instance,
  mesh: RHINO_BITS.mesh,
  light: RHINO_BITS.light,
  extrude: RHINO_BITS.polysurface,
  "multiple-extrude": RHINO_BITS.polysurface,
  solid: RHINO_BITS.polysurface,
  "generic-solid": RHINO_BITS.polysurface,
  sweep: RHINO_BITS.polysurface,
  wall: RHINO_BITS.polysurface,
  slab: RHINO_BITS.polysurface,
};

/**
 * The Rhino ObjectType bits of a Rodeo object: a 3D polygon is a curve when open and a surface when
 * closed; an object type not listed has none (so only the filter 0 takes it).
 */
export function rhinoTypeBits(typeName: string, closed = false): number {
  if (typeName === "3d-polygon") return closed ? RHINO_BITS.surface : RHINO_BITS.curve;
  return TYPE_BITS[typeName] ?? 0;
}

/** True when an object with these bits passes a Rhino filter (0 passes everything). */
export function filterAccepts(bits: number, filter: number): boolean {
  return filter === 0 || (bits & filter) !== 0;
}
