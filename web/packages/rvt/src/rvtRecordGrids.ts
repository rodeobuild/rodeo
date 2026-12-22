import { inflateRaw } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import { type ClassIdsReader, classIdsOfFile, type RecordClassIds } from "./rvtClassIds.ts";
import { wasm } from "./wasm.ts";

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
  // a frame under 57 bytes in has no block before it: no copy (the DataView read there threw, and the grids of the file went with it)
  if (block < 0) return false;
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
  const out = wasm.call(3, search === DEFAULT_SEARCH ? [part, [...ids]] : [part, [...ids], search]);
  return out === NO_WASM ? findGridLinesTs(part, ids, search) : (out as GridLine[]);
}

/** findGridLines in TypeScript (the module's fallback, and what it is checked against). */
export function findGridLinesTs(part: Uint8Array, ids: ReadonlySet<number>, search: GridSearch = DEFAULT_SEARCH): GridLine[] {
  const dv = new DataView(part.buffer, part.byteOffset, part.byteLength);
  const candidates: GridCandidate[] = [];
  const places = placesOf(part, dv, ids);
  for (const id of ids) {
    for (const at of places.get(id) ?? []) {
      for (let d = -search.name; d <= search.name; d++) {
        const p = at + d;
        const name = nameAt(dv, p);
        if (name === null) continue;
        // the nearest frame whose copy agrees, after the name first: the frame belongs to the name it follows
        const frame = nearestFrame(dv, p, search);
        if (frame !== null) candidates.push({ id, delta: d, p, name, frame });
      }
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

/**
 * Every place each id sits in `hay` as a little-endian 32-bit number, in order, found in one pass: a byte is only
 * read as an id when it is the low byte of one of them.
 */
function placesOf(hay: Uint8Array, dv: DataView, ids: ReadonlySet<number>): Map<number, number[]> {
  const places = new Map<number, number[]>();
  const low = new Uint8Array(256);
  for (const id of ids) low[id & 0xff] = 1;
  const last = hay.length - 4;
  for (let i = 0; i <= last; i++) {
    if (!low[hay[i]]) continue;
    const v = dv.getUint32(i, true);
    if (!ids.has(v)) continue;
    const at = places.get(v);
    if (at) at.push(i);
    else places.set(v, [i]);
  }
  return places;
}

/** The pieces laid end to end, in one new buffer. */
function concat(pieces: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(pieces.reduce((n, piece) => n + piece.length, 0));
  let at = 0;
  for (const piece of pieces) {
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}

/**
 * The inflated members of a Partitions stream. Each member is a gzip member (1F 8B 08) whose deflate data
 * may refer back to the output before it, so each is inflated with the previous 32 KiB as its dictionary.
 * A member that does not inflate is counted and left out, so one bad member does not lose the rest.
 */
export function inflatePartition(stream: Uint8Array): { bytes: Uint8Array; members: number; failed: number } {
  const out = wasm.call(2, [stream]);
  return out === NO_WASM ? inflatePartitionTs(stream) : (out as { bytes: Uint8Array; members: number; failed: number });
}

/** The position after the zero that ends a member's header field at `p`, or -1 when no zero follows (the member is left out). */
function afterZero(stream: Uint8Array, p: number): number {
  const z = stream.indexOf(0, p);
  return z < 0 ? -1 : z + 1;
}

/** inflatePartition in TypeScript (the module's fallback, and what it is checked against). */
export function inflatePartitionTs(stream: Uint8Array): { bytes: Uint8Array; members: number; failed: number } {
  const starts: number[] = [];
  for (let i = 0; i + 2 < stream.length; i++) if (stream[i] === 0x1f && stream[i + 1] === 0x8b && stream[i + 2] === 0x08) starts.push(i);
  const pieces: Uint8Array[] = [];
  let window: Uint8Array = new Uint8Array(0);
  let failed = 0;
  starts.forEach((s, k) => {
    const end = k + 1 < starts.length ? starts[k + 1] : stream.length;
    const flags = stream[s + 3];
    let p = s + 10;
    if (flags & 4) p += 2 + (stream[p] | (stream[p + 1] << 8));
    if (flags & 8) {
      p = afterZero(stream, p);
      if (p < 0) {
        failed++;
        return;
      }
    }
    if (flags & 16) {
      p = afterZero(stream, p);
      if (p < 0) {
        failed++;
        return;
      }
    }
    if (flags & 2) p += 2;
    try {
      const body = inflateRaw(stream.subarray(p, end), window);
      pieces.push(body);
      window = concat([window, body]).subarray(-32768);
    } catch {
      failed++;
    }
  });
  return { bytes: concat(pieces), members: starts.length, failed };
}

/** The part of the rvt-rs module the grids read: the class census (rvtClassIds.ts). */
export type GridParameterReader = ClassIdsReader;

/** The grids of one Revit file: every Grid record the census finds, and the lines read from them. */
export interface GridFile {
  /** the ElementIds of the file's Grid records (the census's Grid class) */
  ids: number[];
  /** the lines read, one per grid, sorted by id */
  lines: GridLine[];
  /** true when every Grid record gave a line with a name no other grid has: the drawing shows the file's grids, not some */
  complete: boolean;
  /** Partitions members that did not inflate, so a grid in one of them is not read */
  failed: number;
}

/**
 * The grid lines in every Partitions stream of the Revit file `bytes` whose ElementId is one of `ids`, as the module reads
 * them in one call over the whole file (op 5: each partition inflated and searched in the module, its bytes never handed
 * back). The TypeScript does the same stream by stream (readStreams is cfb.ts's readCompoundFile). `failed` counts the
 * members that did not inflate.
 */
export function gridLinesOfFile(bytes: Uint8Array, ids: ReadonlySet<number>, readStreams: (bytes: Uint8Array) => Map<string, () => Uint8Array>): { lines: GridLine[]; failed: number } {
  const out = wasm.call(5, [bytes, [...ids]]);
  if (out !== NO_WASM) return out as { lines: GridLine[]; failed: number };
  const lines: GridLine[] = [];
  let failed = 0;
  for (const [name, read] of readStreams(bytes)) {
    if (!/^Partitions\//.test(name)) continue;
    const part = inflatePartition(read());
    failed += part.failed;
    lines.push(...findGridLines(part.bytes, ids));
  }
  return { lines, failed };
}

/**
 * The grids of the Revit file `bytes`: the census's Grid ids (classIdsOfFile over ids 0 to maxId, or `census` when the caller
 * has read it, its Grid list), then gridLinesOfFile over the partitions. A file whose Grid records are not all read, or whose
 * names repeat, is not complete. Throws nothing about a file it can't read: the census is empty and the file gives no grids.
 * `readStreams` gives the file's streams by name (cfb.ts's readCompoundFile), used where the module is not in.
 */
export function gridsOfFile(
  rvt: GridParameterReader,
  bytes: Uint8Array,
  readStreams: (bytes: Uint8Array) => Map<string, () => Uint8Array>,
  maxId = 3_000_000,
  census?: RecordClassIds,
): GridFile {
  const gridIds = new Set<number>((census ?? classIdsOfFile(rvt, bytes, ["Grid"], maxId)).Grid ?? []);
  // nothing to find when the file has no Grid record: the partitions are not read
  const found = gridIds.size ? gridLinesOfFile(bytes, gridIds, readStreams) : { lines: [], failed: 0 };
  const lines = found.lines;
  const names = new Set(lines.map((g) => g.name));
  return {
    ids: [...gridIds].sort((a, b) => a - b),
    lines: lines.sort((a, b) => a.id - b.id),
    complete: gridIds.size > 0 && lines.length === gridIds.size && names.size === lines.length,
    failed: found.failed,
  };
}
