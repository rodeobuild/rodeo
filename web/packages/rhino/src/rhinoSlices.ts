// A big Rhino .3dm file opened a slice at a time. rhino3dm's memory holds 2 GB at most and it takes about four and a
// half times a file's size to open it, so past 400 MB or so it gives back part of the file and says nothing, or
// stops ("Aborted()"). openSlices cuts the file's big objects (breps, meshes, extrusions, SubDs, surfaces and point
// clouds) out of its object table and opens the rest, each cut object standing as a point that says which it was;
// an object's own geometry is then read from a small file of it and its neighbours when it is asked for, and only
// the last few of those stay open. Everything else about the file (its tables, its attributes, the order of its
// objects) is the same as opening it whole, so the reader reads it the same way (read.ts).

import type { File3dm, File3dmObject, GeometryBase } from "rhino3dm";
import { chunkReader, CRC, END_OF_TABLE, type Chunk } from "./rhinoSettings.ts";
import type { Rhino } from "./read.ts";

/** Files of this many bytes or more are read in slices. */
export const SLICE_FROM = 96 * 2 ** 20;

/** How the file is cut, for a check that forces small slices. */
export interface SliceSizes {
  /** the smallest objects cut out, in bytes, tried in order until what is left is `light` or less */
  readonly heavy: readonly number[];
  readonly light: number;
  /** how many bytes of objects are opened at a time (one bigger object is opened alone) */
  readonly batch: number;
  /** how many batches stay open */
  readonly open: number;
  /** an object bigger than this can't be opened in rhino3dm's memory */
  readonly most: number;
}

const SIZES: SliceSizes = { heavy: [65536, 8192, 1024], light: 128 * 2 ** 20, batch: 64 * 2 ** 20, open: 2, most: 400 * 2 ** 20 };

type Objects = ReturnType<File3dm["objects"]>;

export interface RhinoSlices {
  /** the file without its big objects' geometry: its tables are the whole file's */
  readonly file: File3dm;
  /** that file's bytes, which hold every record the reader reads by hand */
  readonly bytes: Uint8Array;
  /** its objects, each with its own geometry (null for one that can't be read) */
  readonly objects: Objects;
  /** its objects as the file without them has them: a point for each one cut out */
  readonly light: Objects;
  /** frees every file still open */
  close(): void;
}

const HEADER = 32;
const TABLE = 0x10000000;
const OBJECT_TABLE = 0x10000013;
const LIGHT_TABLE = 0x10000012;
const HISTORY_TABLE = 0x10000026;
const PROPERTIES_TABLE = 0x10000014;
const SETTINGS_TABLE = 0x10000015;
const OBJECT_RECORD = 0x20000070;
const OBJECT_TYPE = 0x82000071;
const OBJECT_CLASS = 0x00027ffa;
const CLASS_UUID = 0x0002fffb;
const CLASS_DATA = 0x0002fffc;
const CLASS_END = 0x80027fff;
const END_OF_FILE = 0x00007fff;
/** the object types cut out (ON::object_type): point set, surface, brep, mesh, SubD, extrusion */
const HEAVY_TYPES = new Set([0x2, 0x8, 0x10, 0x20, 0x40000, 0x40000000]);
const POINT_TYPE = 1;
/** ON_Point's class id, C3101A1D-F157-11D3-BFE7-0010830122F0, as the file writes it, and that id's checksum */
const POINT_UUID = [0x1d, 0x1a, 0x10, 0xc3, 0x57, 0xf1, 0xd3, 0x11, 0xbf, 0xe7, 0x00, 0x10, 0x83, 0x01, 0x22, 0xf0, 0x4c, 0x54, 0x07, 0xa4];
/** the y and z of a point standing for an object cut out (its x is which): no drawing has a point there */
const MARK_Y = 1.7320508e299;
const MARK_Z = -2.2360679e299;
/** a table of the head bigger than this goes into the slices empty: nothing in it changes how an object's geometry is read */
const SMALL_TABLE = 262_144;

/** A file's archive version, from its header; NaN for bytes that aren't a Rhino file. */
export function archiveOf(bytes: Uint8Array): number {
  const start = String.fromCharCode(...bytes.subarray(0, HEADER));
  return start.startsWith("3D Geometry File Format ") ? Number.parseInt(start.slice(24).trim(), 10) : Number.NaN;
}

/** How many objects the file's object table holds; null where it can't be told (Rhino 1's files have none). */
export function objectsIn(bytes: Uint8Array): number | null {
  const archive = archiveOf(bytes);
  if (!(archive >= 2)) return null;
  const walk = chunkReader(bytes, archive);
  let n: number | null = null;
  for (const c of walk.kids(HEADER, bytes.length)) {
    if (c.code !== OBJECT_TABLE) continue;
    n ??= 0;
    for (const r of walk.kids(c.start, c.body)) if ((r.code & ~CRC) === OBJECT_RECORD) n++;
  }
  return n;
}

/** Opens `bytes` in slices; null when it isn't a file that can be cut (a version before 2, or one cut short), which opens whole. */
export function openSlices(bytes: Uint8Array, rhino: Rhino, sizes: SliceSizes = SIZES): RhinoSlices | null {
  const archive = archiveOf(bytes);
  if (!(archive >= 2)) return null;
  const walk = chunkReader(bytes, archive);
  const wide = archive >= 50;
  const top = [...walk.kids(HEADER, bytes.length)];
  const at = top.findIndex((c) => c.code === OBJECT_TABLE);
  if (at < 0 || top.at(-1)?.code !== END_OF_FILE) return null;
  const table = top[at];
  const startOf = (c: Chunk): number => c.start - (wide ? 12 : 8);
  const records = [...walk.kids(table.start, table.body)].filter((c) => (c.code & ~CRC) === OBJECT_RECORD);

  // what is left when every object of a size or more goes, and so which size that is
  const heavyAt = records.map((c) => {
    const type = walk.chunk(c.start);
    return type.code === OBJECT_TYPE && HEAVY_TYPES.has(type.value >>> 0) ? c.end - startOf(c) : 0;
  });
  const whole = bytes.length;
  let least = sizes.heavy[0];
  for (const size of sizes.heavy) {
    least = size;
    if (whole - heavyAt.reduce((n, b) => (b >= size ? n + b : n), 0) <= sizes.light) break;
  }
  const heavy: Chunk[] = [];

  /** a chunk's header: its code and its length (or a short chunk's value) */
  const head = (code: number, value: number): Uint8Array => {
    const b = new Uint8Array(wide ? 12 : 8);
    const dv = new DataView(b.buffer);
    dv.setUint32(0, code, true);
    if (wide) dv.setBigInt64(4, BigInt(value), true);
    else dv.setInt32(4, value | 0, true);
    return b;
  };
  /** a chunk with its body, given in pieces */
  const chunk = (code: number, body: readonly Uint8Array[]): Uint8Array[] => [head(code, sum(body)), ...body];
  const end = head(END_OF_TABLE, 0);

  /** the record of the `k`th object cut out: its attributes and user data with a point for its geometry */
  const stub = (c: Chunk, k: number): Uint8Array[] => {
    const kids = [...walk.kids(c.start, c.body)];
    const body: Uint8Array[] = [];
    for (const kid of kids) {
      if (kid.code === OBJECT_TYPE) body.push(head(OBJECT_TYPE, POINT_TYPE));
      else if (kid.code === OBJECT_CLASS) body.push(...chunk(OBJECT_CLASS, [...chunk(CLASS_UUID, [Uint8Array.from(POINT_UUID)]), ...chunk(CLASS_DATA, [mark(k)]), head(CLASS_END, 0)]));
      else body.push(bytes.subarray(startOf(kid), kid.end));
    }
    // a record's checksum is of its own bytes, and it has none (its chunks have theirs)
    if ((c.code & CRC) !== 0) body.push(new Uint8Array(4));
    return chunk(c.code, body);
  };

  /** a file of `parts`, ending as a file does with its length */
  const fileOf = (parts: readonly Uint8Array[]): Uint8Array => {
    const lengthSize = wide ? 8 : 4;
    const total = sum(parts) + end.length + lengthSize;
    const last = new Uint8Array(lengthSize);
    const dv = new DataView(last.buffer);
    if (wide) dv.setBigInt64(0, BigInt(total), true);
    else dv.setInt32(0, total | 0, true);
    return joined([...parts, head(END_OF_FILE, lengthSize), last], total);
  };

  const light: Uint8Array[] = [];
  records.forEach((c, i) => {
    if (heavyAt[i] >= least) light.push(...stub(c, heavy.push(c) - 1));
    else light.push(bytes.subarray(startOf(c), c.end));
  });
  if (!heavy.length) return null;
  const lightBytes = fileOf([bytes.subarray(0, startOf(table)), ...chunk(OBJECT_TABLE, [...light, end]), bytes.subarray(table.end, startOf(top[top.length - 1]))]);
  const file = rhino.File3dm.fromByteArray(lightBytes);
  if (!file) return null;

  // the head of a slice: the start section, the properties and the settings as they are, the other tables empty when they are
  // big, and the lights always (rhino3dm gives a file's lights among its objects)
  const sliceHead: Uint8Array[] = [bytes.subarray(0, HEADER)];
  for (const c of top.slice(0, at)) {
    const keep = (c.code & 0xf0000000) !== TABLE || c.code === PROPERTIES_TABLE || c.code === SETTINGS_TABLE || (c.code !== LIGHT_TABLE && c.end - c.start <= SMALL_TABLE);
    if (keep) sliceHead.push(bytes.subarray(startOf(c), c.end));
    else sliceHead.push(...chunk(c.code, [end]));
  }
  // openNURBS looks for the history table after the objects from version 60 (archive 4 on have it too), and finds none in a slice
  const sliceTail = top.some((c) => c.code === HISTORY_TABLE) ? chunk(HISTORY_TABLE, [end]) : [];

  // the objects cut out, in runs of `batch` bytes
  const runs: { from: number; to: number }[] = [];
  const runOf = new Int32Array(heavy.length);
  let held = 0;
  heavy.forEach((c, k) => {
    const size = c.end - startOf(c);
    const last = runs.at(-1);
    if (!last || held + size > sizes.batch) {
      runs.push({ from: k, to: k + 1 });
      held = size;
    } else {
      last.to = k + 1;
      held += size;
    }
    runOf[k] = runs.length - 1;
  });

  /** the objects from `from` to `to` as a file of their own, or null when rhino3dm doesn't give them all */
  const openRun = (from: number, to: number): { file: File3dm; objects: Objects } | null => {
    const body: Uint8Array[] = [];
    for (let k = from; k < to; k++) body.push(bytes.subarray(startOf(heavy[k]), heavy[k].end));
    const got = rhino.File3dm.fromByteArray(fileOf([...sliceHead, ...chunk(OBJECT_TABLE, [...body, end]), ...sliceTail]));
    if (!got) return null;
    const objects = got.objects();
    if (objects.count === to - from) return { file: got, objects };
    shut({ file: got, objects });
    return null;
  };

  /** the runs open now, the last one used first; `from` is the first object of each */
  const open: { run: number; from: number; to: number; file: File3dm; objects: Objects }[] = [];
  const hold = (run: number, from: number, to: number): boolean => {
    while (open.length >= sizes.open) shut(open.pop()!);
    const got = openRun(from, to);
    if (got) open.unshift({ run, from, to, ...got });
    return got !== null;
  };
  /** the runs rhino3dm doesn't give whole, whose objects are opened one at a time */
  const broken = new Set<number>();

  /** the geometry of the `k`th object cut out, or null when it can't be read */
  const geometryOf = (k: number): GeometryBase | null => {
    if (heavy[k].end - startOf(heavy[k]) > sizes.most) return null;
    let i = open.findIndex((o) => k >= o.from && k < o.to);
    if (i < 0) {
      const run = runOf[k];
      if (broken.has(run) || !hold(run, runs[run].from, runs[run].to)) {
        broken.add(run);
        if (!hold(run, k, k + 1)) return null;
      }
      i = 0;
    } else if (i > 0) {
      open.unshift(...open.splice(i, 1));
      i = 0;
    }
    const o = open[0].objects.get(k - open[0].from);
    // an object keeps its file's memory until both of its halves have been taken and freed
    free(o.attributes());
    const g = o.geometry();
    free(o);
    return g;
  };

  const lightObjects = file.objects();
  const whole1 = (o: File3dmObject | null): File3dmObject => {
    if (!o) return o as unknown as File3dmObject;
    return {
      attributes: () => o.attributes(),
      geometry: () => {
        const g = o.geometry();
        const k = markOf(g, rhino);
        if (k < 0 || k >= heavy.length) return g;
        free(g);
        return geometryOf(k);
      },
      delete: () => free(o),
    } as unknown as File3dmObject;
  };
  const objects = {
    get count() {
      return lightObjects.count;
    },
    get: (i: number) => whole1(lightObjects.get(i)),
    findId: (id: string) => whole1(lightObjects.findId(id)),
  } as unknown as Objects;

  return {
    file,
    bytes: lightBytes,
    objects,
    light: lightObjects,
    close() {
      for (const o of open.splice(0)) shut(o);
      shut({ file, objects: lightObjects });
    },
  };
}

/** The data of the point that stands for the `k`th object cut out: its version, its place and their checksum. */
function mark(k: number): Uint8Array {
  const b = new Uint8Array(29);
  const dv = new DataView(b.buffer);
  b[0] = 0x10;
  [k, MARK_Y, MARK_Z].forEach((v, i) => dv.setFloat64(1 + 8 * i, v, true));
  dv.setUint32(25, crc32(b.subarray(0, 25)), true);
  return b;
}

/** Which object cut out a point stands for, or -1 for any other geometry. */
function markOf(g: GeometryBase | null, rhino: Rhino): number {
  if (!(g instanceof rhino.Point)) return -1;
  const [x, y, z] = (g as unknown as { location: number[] }).location;
  return y === MARK_Y && z === MARK_Z ? x : -1;
}

/** CRC-32 (zlib's, from 0), as a chunk's checksum is made. */
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const v of b) {
    c ^= v;
    for (let i = 0; i < 8; i++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function sum(parts: readonly Uint8Array[]): number {
  return parts.reduce((n, p) => n + p.length, 0);
}

function joined(parts: readonly Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * Frees a file and its object table, which holds on to the file's memory by itself. The table's own `delete(id)`
 * takes an object out, so the one that frees it is the last up its chain of prototypes.
 */
function shut(f: { file: File3dm; objects: Objects }): void {
  let freeTable: (() => void) | undefined;
  for (let p: object | null = f.objects; p; p = Object.getPrototypeOf(p) as object | null) {
    if (Object.hasOwn(p, "delete")) freeTable = (p as { delete: () => void }).delete;
  }
  freeTable?.call(f.objects);
  free(f.file);
}

function free(o: object | null | undefined): void {
  (o as { delete?: () => void } | null | undefined)?.delete?.();
}
