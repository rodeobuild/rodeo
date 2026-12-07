// Reads a Revit grid's name and its line from the grid's record body in a model partition (Partitions/n,
// inflated). rvt-rs gives no grids, and the census (rvtRecords.ts) says only that a grid is there, so this
// finds the record from the census's ids. The layout, measured on Autodesk's rst_basic 2024 sample and
// read the same on 2016 (the same 16 grids at the same places):
//   - the name is a counted UTF-16 string, 1 to 3 characters ("2", "A", ...), and the grid's own ElementId
//     stands at a fixed distance from it (71 bytes before it on 2024, 39 before it on 2016; the distance
//     differs by file, so it is searched for, not assumed);
//   - a datum frame stands after the name: the plane's X axis (a unit vector, horizontal) at some offset
//     from the name, then its Y axis (0, 0, 1: the grid's plane is vertical), then the plane's origin 24
//     bytes before X, and four doubles 57 bytes before X: the line's extent in the plane, read as
//     (u0, v0, u1, v1), where u runs along X from the origin and v up Y (the z axis). Lines in plan are
//     the points origin + u0 X and origin + u1 X; the v pair is the grid's vertical extent.
// The frame's offset from the name also differs by file (408 bytes on 2024, 380 on 2016), so it is
// searched for too. A frame must be orthonormal with Y exactly vertical, or nothing is read: random bytes
// do not make one.
//
// Measured on rst 2024 and 2016: the sixteen grids are the same, with the same lines (numbered grids 2 to
// 8 at 3000 mm spacing from x = -16.201 ft, lettered grids A to H at 3000 mm spacing from y = 9.182 ft; the
// UB columns of the building stand at the numbered lines' x and the lettered lines' y, see docs/formats/rvt.md).

/** How far from the census id a name's first character may be, in bytes, either way. */
const NAME_SEARCH = 400;
/** Where the frame's X axis may sit from the name's first character, in bytes. */
const FRAME_MIN = -100;
const FRAME_MAX = 1000;
/** Where a grid's second copy of its block may start, in bytes after the block (see copyAgrees). */
const COPY_MIN_SHIFT = 150;
const COPY_MAX_SHIFT = 160;
/** The longest name a grid record is read with, in characters. */
const MAX_NAME_CHARACTERS = 3;
/** Doubles beyond this, in feet, are not read (a stray double, not a grid). */
const MAX_FEET = 1_000_000;

/** How far the search looks from a census id: the name's distance either way, and the frame's range after the name. */
export interface GridSearch {
  name: number;
  frameMin: number;
  frameMax: number;
}
const DEFAULT_SEARCH: GridSearch = { name: NAME_SEARCH, frameMin: FRAME_MIN, frameMax: FRAME_MAX };

/** One grid read from its record body. Lengths are feet, as the record holds them, in plan (x, y). */
export interface GridLine {
  /** the grid's ElementId, as the census gives it */
  id: number;
  /** the grid's name, as the record holds it ("2", "A", ...) */
  name: string;
  /** where the name's first character is, in the partition's bytes */
  offset: number;
  /** the line's two ends in plan (x, y), in feet */
  start: [number, number];
  end: [number, number];
  /** the grid's vertical extent, in feet, from the datum's origin (the z of its origin plus the frame's v pair) */
  z_feet: [number, number];
  /** the datum's direction in plan, a unit vector along the line */
  direction: [number, number];
}

/** Whether the frame at `at` is a vertical datum: X a unit horizontal vector, Y = (0, 0, 1). */
function frameAt(dv: DataView, at: number): boolean {
  if (at < 0 || at + 48 > dv.byteLength) return false;
  const x0 = dv.getFloat64(at, true);
  const x1 = dv.getFloat64(at + 8, true);
  const x2 = dv.getFloat64(at + 16, true);
  const y0 = dv.getFloat64(at + 24, true);
  const y1 = dv.getFloat64(at + 32, true);
  const y2 = dv.getFloat64(at + 40, true);
  const lenX = Math.hypot(x0, x1, x2);
  return Math.abs(lenX - 1) < 1e-9 && Math.abs(x2) < 1e-9 && Math.abs(y0) < 1e-9 && Math.abs(y1) < 1e-9 && Math.abs(y2 - 1) < 1e-9;
}

/**
 * Whether the block's four values (57 bytes before the frame's X axis) come again, as a copy, 150 to 160
 * bytes after the block's start (96 to 104 bytes after the frame; 2024 and 2016 hold the copy 153 bytes on,
 * 2025 157). A lone unit frame is not taken as a grid without it: other records hold frames too.
 */
function copyAgrees(dv: DataView, frame: number): boolean {
  const block = frame - 57;
  for (let shift = COPY_MIN_SHIFT; shift <= COPY_MAX_SHIFT; shift++) {
    const copy = block + shift;
    if (copy < 0 || copy + 32 > dv.byteLength) continue;
    if ([0, 1, 2, 3].every((i) => dv.getFloat64(copy + 8 * i, true) === dv.getFloat64(block + 8 * i, true))) return true;
  }
  return false;
}

/** The name at `p` (its first character), or null when the bytes there are not a short ASCII name. */
function nameAt(dv: DataView, p: number): string | null {
  if (p < 4 || p + 2 > dv.byteLength) return null;
  const count = dv.getUint32(p - 4, true);
  if (count < 1 || count > MAX_NAME_CHARACTERS || p + 2 * count > dv.byteLength) return null;
  let name = "";
  for (let i = 0; i < count; i++) {
    const unit = dv.getUint16(p + 2 * i, true);
    if (unit < 0x21 || unit > 0x7e) return null;
    name += String.fromCharCode(unit);
  }
  return name;
}

/** The grid read from the frame at `frame`, a name at `p`, or null when its doubles are not finite and small. */
function readFrame(dv: DataView, id: number, p: number, name: string, frame: number): GridLine | null {
  const u0 = dv.getFloat64(frame - 57, true);
  const v0 = dv.getFloat64(frame - 49, true);
  const u1 = dv.getFloat64(frame - 41, true);
  const v1 = dv.getFloat64(frame - 33, true);
  const ox = dv.getFloat64(frame - 24, true);
  const oy = dv.getFloat64(frame - 16, true);
  const oz = dv.getFloat64(frame - 8, true);
  const xs = [dv.getFloat64(frame, true), dv.getFloat64(frame + 8, true)];
  const values = [u0, v0, u1, v1, ox, oy, oz];
  if (!values.every((v) => Number.isFinite(v) && Math.abs(v) < MAX_FEET)) return null;
  const start: [number, number] = [ox + u0 * xs[0], oy + u0 * xs[1]];
  const end: [number, number] = [ox + u1 * xs[0], oy + u1 * xs[1]];
  return {
    id,
    name,
    offset: p,
    start,
    end,
    z_feet: [oz + v0, oz + v1],
    direction: [xs[0], xs[1]],
  };
}

/** A name with a frame after it, found next to one of the census ids. */
interface GridCandidate {
  id: number;
  /** the name's place minus the id's place, in bytes */
  delta: number;
  /** where the name's first character is */
  p: number;
  name: string;
  frame: number;
}

/**
 * The frame that follows the name at `p` (the nearest one, within the search), or, when none follows, the
 * nearest frame before it; null when neither has a copy. A frame before the name is taken only when no
 * frame follows: in 2026 the frames of two grids lie 183 bytes before a name, and the name's own frame 400 after.
 */
function nearestFrame(dv: DataView, p: number, search: GridSearch): number | null {
  for (let f = 0; f <= search.frameMax; f++) {
    if (frameAt(dv, p + f) && copyAgrees(dv, p + f)) return p + f;
  }
  for (let f = 1; f <= -search.frameMin; f++) {
    if (frameAt(dv, p - f) && copyAgrees(dv, p - f)) return p - f;
  }
  return null;
}

/**
 * Every grid in `part` whose ElementId is one of `ids`. Each id is searched for; each place it sits with a
 * short name and a vertical frame after the name is a candidate. Other records hold the same bytes, so a
 * candidate is kept only when its distance from the id (the delta) is the one most of the grids share in
 * this file: the delta that the most distinct ids give is taken, then any other delta that gives at least
 * three more grids. Each grid is kept once, at its first place. Sorted by id, then by offset. Throws nothing.
 */
export function findGridLines(part: Uint8Array, ids: ReadonlySet<number>, search: GridSearch = DEFAULT_SEARCH): GridLine[] {
  const dv = new DataView(part.buffer, part.byteOffset, part.byteLength);
  const candidates: GridCandidate[] = [];
  const needle = new Uint8Array(4);
  const needleView = new DataView(needle.buffer);
  for (const id of ids) {
    needleView.setUint32(0, id, true);
    let at = indexOf(part, needle, 0);
    while (at >= 0) {
      for (let d = -search.name; d <= search.name; d++) {
        const p = at + d;
        const name = nameAt(dv, p);
        if (name === null) continue;
        // the nearest frame whose copy agrees, after the name first: the frame belongs to the name it follows
        const frame = nearestFrame(dv, p, search);
        if (frame !== null) candidates.push({ id, delta: d, p, name, frame });
      }
      at = indexOf(part, needle, at + 1);
    }
  }
  // the deltas, most grids first; a delta is used when it gives the most grids, or three or more besides
  const idsByDelta = new Map<number, Set<number>>();
  for (const c of candidates) (idsByDelta.get(c.delta) ?? idsByDelta.set(c.delta, new Set()).get(c.delta)!).add(c.id);
  const deltas = [...idsByDelta.entries()].sort((a, b) => b[1].size - a[1].size || Math.abs(a[0]) - Math.abs(b[0]));
  const used = new Set<number>();
  const found = new Map<number, GridLine>();
  for (const [delta, set] of deltas) {
    if (used.size && set.size < 3) break;
    for (const c of candidates) {
      if (c.delta !== delta || found.has(c.id) || used.has(c.p)) continue;
      const grid = readFrame(dv, c.id, c.p, c.name, c.frame);
      if (!grid) continue;
      found.set(c.id, grid);
      used.add(c.p);
    }
  }
  return [...found.values()].sort((a, b) => a.id - b.id || a.offset - b.offset);
}

/** The first index of `needle` in `hay` at or after `from`, or -1. */
function indexOf(hay: Uint8Array, needle: Uint8Array, from: number): number {
  const first = needle[0];
  const last = hay.length - needle.length;
  for (let i = from; i <= last; i++) {
    if (hay[i] !== first) continue;
    let k = 1;
    while (k < needle.length && hay[i + k] === needle[k]) k++;
    if (k === needle.length) return i;
  }
  return -1;
}
