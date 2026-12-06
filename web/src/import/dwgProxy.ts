// DWG proxy graphics: the drawing a proxy entity (an object of a class this reader does not know) carries
// for the program that wrote the class to show it. The stream is a list of records: a 4-byte size that
// counts its own 8 header bytes, a 4-byte command number, then its data. The command numbers are those of
// ezdxf's ProxyGraphicTypes (MIT licence), read for the numbering only. The data layouts follow the same
// description: a circle is centre, radius and normal; a circular arc is centre, radius, normal, start
// vector and sweep in radians; a polyline is a count and its vertices, all doubles little-endian.
// Only circles, arcs in the plane of the drawing and polylines are decoded. A graphic that moves what
// follows with a matrix is refused whole, since those shapes would be placed wrong, and any other command
// (text, meshes, shells, attributes) is counted as unsupported and left out.

import type { Pair } from "./dxf.ts";

/** One shape of a proxy's drawing, as the DXF group codes import/dxf.ts reads for that entity type. */
export interface ProxyShape {
  readonly type: "CIRCLE" | "ARC" | "LWPOLYLINE";
  readonly pairs: Pair[];
}

export interface ProxyGraphic {
  readonly shapes: readonly ProxyShape[];
  /** the commands left out, by command number */
  readonly unsupported: Readonly<Record<string, number>>;
  /** true when the graphic could not be read at all (a matrix, or a record that runs past its end) */
  readonly refused: boolean;
}

const CIRCLE = 2;
const CIRCULAR_ARC = 4;
const POLYLINE = 6;
const POLYGON = 7;
const PUSH_MATRIX = 29;
const PUSH_MATRIX2 = 30;
const POP_MATRIX = 31;

const UP = (x: number, y: number, z: number): boolean => x === 0 && y === 0 && z > 0;

export function proxyGraphic(bytes: Uint8Array): ProxyGraphic {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const shapes: ProxyShape[] = [];
  const unsupported: Record<string, number> = {};
  const refuse = (): ProxyGraphic => ({ shapes: [], unsupported: {}, refused: true });
  let index = 0;
  while (index < bytes.length) {
    if (index + 8 > bytes.length) return refuse();
    const size = view.getUint32(index, true);
    const type = view.getUint32(index + 4, true);
    if (size < 8 || index + size > bytes.length) return refuse();
    const at = index + 8;
    const end = index + size;
    // a double read from the record's data, or null when the record is too short for it
    const dbl = (offset: number): number | null => (at + offset + 8 <= end ? view.getFloat64(at + offset, true) : null);
    const vec = (offset: number): [number, number, number] | null => {
      const x = dbl(offset);
      const y = dbl(offset + 8);
      const z = dbl(offset + 16);
      return x === null || y === null || z === null ? null : [x, y, z];
    };
    if (type === PUSH_MATRIX || type === PUSH_MATRIX2 || type === POP_MATRIX) return refuse();
    if (type === CIRCLE) {
      const c = vec(0);
      const r = dbl(24);
      const n = vec(32);
      if (c && r !== null && n && UP(...n)) {
        shapes.push({ type: "CIRCLE", pairs: [pair(10, c[0]), pair(20, c[1]), pair(30, c[2]), pair(40, r)] });
      } else unsupported[String(type)] = (unsupported[String(type)] ?? 0) + 1;
    } else if (type === CIRCULAR_ARC) {
      const c = vec(0);
      const r = dbl(24);
      const n = vec(32);
      const start = vec(56);
      const sweep = dbl(80);
      if (c && r !== null && n && UP(...n) && start && sweep !== null) {
        const a0 = (Math.atan2(start[1], start[0]) * 180) / Math.PI;
        const a1 = a0 + (sweep * 180) / Math.PI;
        shapes.push({ type: "ARC", pairs: [pair(10, c[0]), pair(20, c[1]), pair(30, c[2]), pair(40, r), pair(50, a0), pair(51, a1)] });
      } else unsupported[String(type)] = (unsupported[String(type)] ?? 0) + 1;
    } else if (type === POLYLINE || type === POLYGON) {
      const count = size >= 12 ? view.getUint32(at, true) : -1;
      if (count >= 0 && at + 4 + count * 24 <= end) {
        const pairs: Pair[] = [pair(90, count), pair(70, type === POLYGON ? 1 : 0)];
        for (let k = 0; k < count; k++) {
          const p = at + 4 + k * 24;
          pairs.push(pair(10, view.getFloat64(p, true)), pair(20, view.getFloat64(p + 8, true)));
        }
        shapes.push({ type: "LWPOLYLINE", pairs });
      } else unsupported[String(type)] = (unsupported[String(type)] ?? 0) + 1;
    } else {
      unsupported[String(type)] = (unsupported[String(type)] ?? 0) + 1;
    }
    index += size;
  }
  return { shapes, unsupported, refused: false };
}

function pair(code: number, value: number): Pair {
  return { code, value: String(value) };
}
