// The fills of objects, classes and wall layers as Vectorworks keeps them.
//
// A fill is a 32-bit number: 0 none, 1 solid, 2 and up a pattern of the application's, −n the hatch, tile, gradient or
// picture named n. Every one below zero in 190 files Vectorworks 2018 to 2027 saved has its upper half set too. Rodeo wrote
// the lower half alone, and Vectorworks 2026 drew such a hatch solid black (reported 2026-12-30): the numbers are made
// whole here, as they are saved.

import { i16, setU16, u16 } from "./bytes.ts";
import { type Form, type FormNode, typeOf } from "./formTree.ts";

const CLASS = 94;
/** where an object's fill is, and a class's */
const OBJECT_FILL = 0x64;
const CLASS_FILL = 0x60;
/** the drawn objects: line, rectangle, oval, polygon, arc, text, group, symbol, mesh, polyline, solids, 3D polygons, viewports, walls, plug-ins… */
const DRAWN: ReadonlySet<number> = new Set([2, 3, 4, 5, 6, 8, 10, 11, 13, 15, 21, 24, 25, 38, 40, 63, 68, 71, 84, 86, 95, 111, 113]);
/** a name index is never this high, so what is below it is no fill */
const LOWEST = -30000;

const fillAt = (type: number): number | null => (type === CLASS ? CLASS_FILL : DRAWN.has(type) ? OBJECT_FILL : null);

/** Where a record holds only the lower half of a fill below zero, or null. */
function halfFill(d: Uint8Array): number | null {
  const at = fillAt(typeOf(d));
  if (at === null || d.length < at + 4) return null;
  const v = i16(d, at);
  return v < 0 && v > LOWEST && u16(d, at + 2) === 0 ? at : null;
}

function* all(nodes: readonly FormNode[]): Iterable<FormNode> {
  for (const n of nodes) {
    yield n;
    yield* all(n.aux);
    yield* all(n.members);
  }
}

/** Makes every fill a whole number, as Vectorworks reads it. */
export function settleFills(form: Form): void {
  for (const list of [form.document, form.layers])
    for (const n of all(list)) {
      const at = halfFill(n.data);
      if (at === null) continue;
      n.data = n.data.slice();
      setU16(n.data, at + 2, 0xffff);
    }
}

/** What Vectorworks would draw solid black. */
export function fillFaults(form: Form): string[] {
  const out: string[] = [];
  for (const list of [form.document, form.layers]) for (const n of all(list)) if (halfFill(n.data) !== null) out.push(`half a fill's number on a record of type ${typeOf(n.data)}`);
  return out;
}
