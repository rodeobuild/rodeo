// A solid's plan lines (ObjectInfo.planLines): the edges of its body as they are seen from above. A NURBS surface (113), and
// a solid addition or subtraction (84) that keeps only its result, has no outline of its own for Top/Plan to draw; the
// edges Vectorworks draws it with are kept in its body record (bodyWire.ts), and Vectorworks' own previews show them all.
// A surface with no body gives its sides (nurbsMesh.ts).
// solid_plan_lines.rs is the same in Rust, number for number.

import { bodyWire } from "./bodyWire.ts";

/** A coordinate's place: thousandths of a mm, with -0 as 0. */
const place = (v: number): number => Math.round(v * 1000) + 0;

/** The places of the lines kept so far, in open addressing: a line met again, either way round, is one line. */
class Lines {
  private slots = new Int32Array(64);
  private keys: number[] = [];

  /** Whether the line between the two places is new; it is kept when it is. */
  add(ax: number, ay: number, bx: number, by: number): boolean {
    const turn = ax > bx || (ax === bx && ay > by);
    const [x0, y0, x1, y1] = turn ? [bx, by, ax, ay] : [ax, ay, bx, by];
    const n = this.keys.length / 4;
    if (2 * n >= this.slots.length) this.grow();
    for (let at = this.at(x0, y0, x1, y1); ; at = (at + 1) & (this.slots.length - 1)) {
      const k = this.slots[at];
      if (k === 0) {
        this.keys.push(x0, y0, x1, y1);
        this.slots[at] = n + 1;
        return true;
      }
      const o = 4 * (k - 1);
      if (this.keys[o] === x0 && this.keys[o + 1] === y0 && this.keys[o + 2] === x1 && this.keys[o + 3] === y1) return false;
    }
  }

  private at(x0: number, y0: number, x1: number, y1: number): number {
    let h = Math.imul(x0 | 0, 73856093) ^ Math.imul(y0 | 0, 19349663);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) ^ Math.imul(x1 | 0, 83492791) ^ Math.imul(y1 | 0, 0x9e3779b1);
    return (h ^ (h >>> 13)) & (this.slots.length - 1);
  }

  private grow(): void {
    this.slots = new Int32Array(2 * this.slots.length);
    for (let i = 0; 4 * i < this.keys.length; i++) {
      let at = this.at(this.keys[4 * i], this.keys[4 * i + 1], this.keys[4 * i + 2], this.keys[4 * i + 3]);
      while (this.slots[at] !== 0) at = (at + 1) & (this.slots.length - 1);
      this.slots[at] = i + 1;
    }
  }
}

/**
 * The edges of a solid's `bodies` (their records' bytes) from above, four numbers a line, with their points placed by `to`
 * first (12 numbers, a placement's axes and origin; none: as stored). An edge seen end on is no line, and edges over one
 * another are one. Null when no body has edges to read.
 */
export function solidPlanLines(bodies: readonly Uint8Array[], to: readonly number[] | null): Float64Array | null {
  return wirePlanLines(bodies.map(bodyWire), to);
}

/** solidPlanLines of edges already read, each list as bodyWire gives it (null: none to read). */
export function wirePlanLines(wires: readonly (Float64Array | null)[], to: readonly number[] | null): Float64Array | null {
  const out: number[] = [];
  const met = new Lines();
  let read = false;
  for (const wire of wires) {
    if (!wire) continue;
    read = true;
    for (let i = 0; i < wire.length; i += 1 + 3 * wire[i]) {
      let [px, py] = [NaN, NaN];
      for (let k = 0; k < wire[i]; k++) {
        const o = i + 1 + 3 * k;
        const [x, y, z] = [wire[o], wire[o + 1], wire[o + 2]];
        const qx = to ? x * to[0] + y * to[3] + z * to[6] + to[9] : x;
        const qy = to ? x * to[1] + y * to[4] + z * to[7] + to[10] : y;
        const [ax, ay, bx, by] = [place(px), place(py), place(qx), place(qy)];
        // (a point that isn't a number, as the one before the first, ends no line)
        if (Number.isFinite(ax + ay + bx + by) && (ax !== bx || ay !== by) && met.add(ax, ay, bx, by)) out.push(px, py, qx, qy);
        [px, py] = [qx, qy];
      }
    }
  }
  return read ? Float64Array.from(out) : null;
}
