// The Python script's 3D host answers (features/python/vs/threeDSteps.ts: Bounds3D and Solid3D), in geom.wasm (module 45,
// rust/src/python_solids.rs: ops 4501 box3 and 4502 solidVolumeArea) once the program hands the module over, and in
// TypeScript (...Ts) until then. The editor reads the drawing's triangles and points and passes them flat.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

const SOLID_OP = 4502;
const BOX_ROOM_OP = 4503;

/**
 * The box of the points, flat x, y, z triples: x0, y0, z0, x1, y1, z1 (boxOf). An empty list gives infinite corners. The
 * points are written once into a room of the module's memory (box3Room, op 4503) and read there, not copied through a call's
 * message (the room is 8-byte aligned; no room, the message takes the points).
 */
export function boxOfPoints3(xyz: Float64Array): Float64Array {
  const n = xyz.length;
  const room = wasm.room(n * 8 + 8);
  if (!room) return boxOfPoints3Ts(xyz);
  const base = (8 - (room.at % 8)) % 8;
  new Float64Array(room.view.buffer, room.view.byteOffset + base, n).set(xyz);
  const out = wasm.call(BOX_ROOM_OP, [room.at + base, n]);
  room.free();
  return out !== NO_WASM ? (out as Float64Array) : boxOfPoints3Ts(xyz);
}

export function boxOfPoints3Ts(xyz: Float64Array): Float64Array {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < xyz.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k] as number, xyz[i + k] as number);
      hi[k] = Math.max(hi[k] as number, xyz[i + k] as number);
    }
  }
  return Float64Array.of(...lo, ...hi);
}

/** A solid's [volume, area] from its triangles (nine numbers each: the corners a, b, c): the volume is |sum| and the area is the sum of half the cross products' lengths. */
export function solidVolumeArea(tri: Float64Array): Float64Array {
  const out = wasm.call(SOLID_OP, tri);
  return out !== NO_WASM ? (out as Float64Array) : solidVolumeAreaTs(tri);
}

export function solidVolumeAreaTs(tri: Float64Array): Float64Array {
  let volume = 0;
  let area = 0;
  for (let i = 0; i + 8 < tri.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => tri[i + k] as number);
    volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return Float64Array.of(Math.abs(volume), area);
}
