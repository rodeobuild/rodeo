// The settings a Rhino .3dm file keeps that rhino3dm 8.35 doesn't give: the document's grid defaults, each view's
// construction plane and grid, the page margins and printer of each layout, the viewport locks and symmetries, and
// the font table of archives before 60. Rodeo reads them by hand from openNURBS' chunks (see docs/formats/3dm.md),
// with the chunk walk shared with rhinoPages.ts. Every reader here returns null for a short or damaged chunk, so a
// bad body costs its own setting and nothing else.

/** a chunk's typecode and where its body is, as the file lays it out */
export interface Chunk {
  readonly code: number;
  /** the length, or a short chunk's value */
  readonly value: number;
  readonly start: number;
  /** where the next chunk starts */
  readonly end: number;
  /** where the body's bytes end (before a checksum) */
  readonly body: number;
}

/** a bounded reader over a chunk's body: a read past `end` throws, and the caller turns that into null */
export interface Reader {
  at: number;
  readonly end: number;
  i32(): number;
  u8(): number;
  bool(): boolean;
  f64(): number;
  v3(): [number, number, number];
  uuid(): string;
  /** a count-prefixed UTF-16 string, as openNURBS' ON_wString writes it (the count includes a closing null) */
  wideText(): string;
}

export interface ChunkReader {
  /** the chunk at `at`, which must start inside the file */
  chunk(at: number): Chunk;
  /** the chunks of [start, end), until the end-of-table mark or a chunk that runs past `end` */
  kids(start: number, end: number): Generator<Chunk>;
  /** a bounded reader from `at` to `end` */
  reader(at: number, end: number): Reader;
}

export const SHORT = 0x80000000;
export const CRC = 0x8000;
export const END_OF_TABLE = 0xffffffff;

/**
 * The chunk walk for a file of the given archive version: 4-byte lengths before archive 50, 8-byte from 50, a short
 * chunk carrying its value in the length, and a body with the CRC bit ending in a 4-byte checksum (not counted in
 * `body`).
 */
export function chunkReader(b: Uint8Array, archive: number): ChunkReader {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const wide = archive >= 50;
  const lengthSize = wide ? 8 : 4;

  const chunk = (at: number): Chunk => {
    const code = dv.getUint32(at, true);
    const value = wide ? Number(dv.getBigInt64(at + 4, true)) : dv.getInt32(at + 4, true);
    const bare = code === END_OF_TABLE || (code & SHORT) !== 0;
    const start = at + 4 + lengthSize;
    const end = bare ? start : start + value;
    return { code, value, start, end, body: bare ? start : end - ((code & CRC) !== 0 ? 4 : 0) };
  };

  function* kids(start: number, end: number): Generator<Chunk> {
    let at = start;
    while (at + 4 + lengthSize <= end) {
      const c = chunk(at);
      if (c.end > end || c.end < at) return;
      yield c;
      if (c.code === END_OF_TABLE || c.end === at) return;
      at = c.end;
    }
  }

  const reader = (at: number, end: number): Reader => {
    const need = (n: number): void => {
      if (at + n > end) throw new RangeError("chunk body ends early");
    };
    const r: Reader = {
      get at() {
        return at;
      },
      set at(v: number) {
        at = v;
      },
      end,
      i32() {
        need(4);
        const v = dv.getInt32(at, true);
        at += 4;
        return v;
      },
      u8() {
        need(1);
        return dv.getUint8(at++);
      },
      bool() {
        need(1);
        return dv.getUint8(at++) !== 0;
      },
      f64() {
        need(8);
        const v = dv.getFloat64(at, true);
        at += 8;
        return v;
      },
      v3() {
        return [r.f64(), r.f64(), r.f64()];
      },
      uuid() {
        need(16);
        const hex = (n: number, w: number): string => n.toString(16).padStart(w, "0");
        const d1 = dv.getUint32(at, true);
        const d2 = dv.getUint16(at + 4, true);
        const d3 = dv.getUint16(at + 6, true);
        const d4 = [...b.subarray(at + 8, at + 16)].map((x) => hex(x, 2)).join("");
        at += 16;
        return `${hex(d1, 8)}-${hex(d2, 4)}-${hex(d3, 4)}-${d4.slice(0, 4)}-${d4.slice(4)}`;
      },
      wideText() {
        const n = r.i32();
        if (n < 0) throw new RangeError("negative string length");
        need(2 * n);
        let s = "";
        for (let i = 0; i < n; i++) {
          const c = dv.getUint16(at + 2 * i, true);
          if (c) s += String.fromCharCode(c);
        }
        at += 2 * n;
        return s;
      },
    };
    return r;
  };

  return { chunk, kids, reader };
}

/** Runs a hand reader and turns any read past a chunk's end into null (the file then goes on without that setting). */
export function guarded<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

/** a chunk version byte's major and minor: openNURBS' Write3dmChunkVersion packs them into one byte */
export function versionByte(r: Reader): { major: number; minor: number } {
  const v = r.u8();
  return { major: v >> 4, minor: v & 15 };
}

/** The document's grid defaults (ON_3dmConstructionPlaneGridDefaults under TCODE_SETTINGS_GRID_DEFAULTS). */
export interface RhinoGridDefaults {
  /** the spacing of grid lines, and of snapping, in the file's model units */
  readonly spacing: number;
  readonly snapSpacing: number;
  /** the number of grid lines from the origin along each axis */
  readonly lineCount: number;
  /** every how many lines a grid line is drawn thick */
  readonly thickFrequency: number;
  readonly showGrid: boolean;
  readonly showGridAxes: boolean;
  readonly showWorldAxes: boolean;
}

/** Reads ON_3dmConstructionPlaneGridDefaults (version 1.0): a version byte, two doubles, five ints. */
export function gridDefaults(r: Reader): RhinoGridDefaults | null {
  const { major } = versionByte(r);
  if (major !== 1) return null;
  return {
    spacing: r.f64(),
    snapSpacing: r.f64(),
    lineCount: r.i32(),
    thickFrequency: r.i32(),
    showGrid: r.i32() !== 0,
    showGridAxes: r.i32() !== 0,
    showWorldAxes: r.i32() !== 0,
  };
}

/** A view's construction plane: its frame and grid (ON_3dmConstructionPlane, version 1.x). */
export interface RhinoConstructionPlane {
  readonly origin: readonly [number, number, number];
  readonly xAxis: readonly [number, number, number];
  readonly yAxis: readonly [number, number, number];
  readonly zAxis: readonly [number, number, number];
  readonly grid: { readonly spacing: number; readonly snapSpacing: number; readonly lineCount: number; readonly thickFrequency: number };
  readonly name: string;
  /** whether the plane's depth buffer is on (version 1.1 and later; false before) */
  readonly depthBuffered: boolean;
}

/** Reads ON_3dmConstructionPlane: a version byte, ON_Plane (origin, three axes, plane equation), grid, name, depth. */
export function constructionPlane(r: Reader): RhinoConstructionPlane | null {
  const { major, minor } = versionByte(r);
  if (major !== 1) return null;
  const origin = r.v3();
  const xAxis = r.v3();
  const yAxis = r.v3();
  const zAxis = r.v3();
  for (let i = 0; i < 4; i++) r.f64(); // the plane equation, which follows from the frame
  const grid = { spacing: r.f64(), snapSpacing: r.f64(), lineCount: r.i32(), thickFrequency: r.i32() };
  const name = r.wideText();
  const depthBuffered = minor >= 1 ? r.bool() : false;
  return { origin, xAxis, yAxis, zAxis, grid, name, depthBuffered };
}

/** A layout's page settings (ON_3dmPageSettings, version 1.0): the paper's size, margins and printer, in mm. */
export interface RhinoPageSettings {
  readonly number: number;
  readonly width: number;
  readonly height: number;
  readonly margins: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number };
  /** the printer the layout was set up for, empty when none */
  readonly printerName: string;
}

/**
 * Reads ON_3dmPageSettings. Its chunk is versioned with two ints (major, then minor), not a byte, and then the page
 * number, the paper's width and height, the four margins and the printer's name.
 */
export function pageSettings(r: Reader): RhinoPageSettings | null {
  const major = r.i32();
  r.i32(); // the minor version, 0 in every file seen
  if (major !== 1) return null;
  const number = r.i32();
  const width = r.f64();
  const height = r.f64();
  const left = r.f64();
  const right = r.f64();
  const top = r.f64();
  const bottom = r.f64();
  const printerName = r.wideText();
  return { number, width, height, margins: { left, right, top, bottom }, printerName };
}

/** The viewport's camera locks and frustum symmetries (ON_Viewport version 1.2 fields, after its id). */
export interface RhinoViewportLocks {
  readonly cameraUp: boolean;
  readonly cameraDirection: boolean;
  readonly cameraLocation: boolean;
  /** the frustum's left and right edges mirror each other, so it is symmetric across the view */
  readonly frustumLeftRight: boolean;
  readonly frustumTopBottom: boolean;
}

/** Reads the five flags of ON_Viewport version 1.2: up, direction and location locks, then the two symmetries. */
export function viewportLocks(r: Reader): RhinoViewportLocks {
  return {
    cameraUp: r.bool(),
    cameraDirection: r.bool(),
    cameraLocation: r.bool(),
    frustumLeftRight: r.bool(),
    frustumTopBottom: r.bool(),
  };
}

/** One record of the font table before archive 60 (ON_Font::WriteV5, inside its class record). */
export interface RhinoFont {
  /** the font's index in the file's table (the referenced component index) */
  readonly index: number;
  /** the PostScript, family or Windows name the font was saved under */
  readonly description: string;
  /** the Windows LOGFONT face name, the name the font shows as in Rhino */
  readonly faceName: string;
  /** the Windows weight: 300 light, 400 normal, 500 medium, 700 bold, as the file saved it */
  readonly weight: number;
  readonly italic: boolean;
  readonly lineFeedRatio: number;
  /** the font's id, which dimension styles and text styles name */
  readonly id: string;
}

/**
 * Reads ON_Font::WriteV5 (version 1.2): a version byte, the referenced index, the description, 64 UTF-16 units of the
 * LOGFONT face name, the weight, the italic flag, the line feed ratio and the font's id.
 */
export function fontRecord(r: Reader): RhinoFont | null {
  const { major, minor } = versionByte(r);
  if (major !== 1 || minor < 2) return null;
  const index = r.i32();
  const description = r.wideText();
  let faceName = "";
  for (let i = 0; i < 64; i++) {
    const c = r.u8() | (r.u8() << 8);
    if (c && faceName.length < 64) faceName += String.fromCharCode(c);
  }
  const weight = r.i32();
  const italic = r.i32() !== 0;
  const lineFeedRatio = r.f64();
  const id = r.uuid();
  return { index, description, faceName, weight, italic, lineFeedRatio, id };
}
