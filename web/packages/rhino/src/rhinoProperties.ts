// Rhino's document properties that rhino3dm (8.35) does not give: the notes and the preview image, read by hand from the
// file's properties table (openNURBS opennurbs_3dm_properties.cpp: ON_3dmProperties::Read, ON_3dmNotes::Read; the
// preview is an ON_WindowsBitmap, opennurbs_bitmap.cpp: ReadCompressed). The notes are an ON_3dmNotes record (a chunk
// version, a flag for HTML, the text, visibility, a window rectangle and from minor 1 a lock flag). The preview is a
// Windows device-independent bitmap (a 40-byte BITMAPINFOHEADER, then the palette and the bits) written compressed: the
// size of the bits comes first, then the bits as one zlib stream. The stream's start is not framed by a field this reads,
// so it is found where a zlib header begins and inflates to exactly the bits' size (the public files put it 61 bytes in).
// The bitmap is returned as a PNG (24 and 32 bits per pixel; an 8 bit palette bitmap is not decoded).
import { crc32, deflate, inflate } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A file's notes: the text, whether it is HTML, whether the notes window is shown, and whether it is locked. */
export interface RhinoNotes {
  readonly text: string;
  readonly html: boolean;
  readonly visible: boolean;
  readonly locked: boolean;
}

/** The preview image Rhino shows for the file, as a PNG, with its size in pixels. */
export interface RhinoPreview {
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** What the properties table holds that this reads (both are null when the file has none, or it does not read). */
export interface RhinoProperties {
  readonly notes: RhinoNotes | null;
  readonly preview: RhinoPreview | null;
}

const SHORT = 0x80000000;
const CRC = 0x8000;
const END_OF_TABLE = 0xffffffff;
/** TCODE_PROPERTIES_TABLE, the notes and the compressed preview image records (TCODE_TABLEREC | CRC) */
const PROPERTIES_TABLE = 0x10000014;
const NOTES = 0x20008022;
const COMPRESSED_PREVIEW = 0x20008025;
/** the most a notes text may hold, and the largest preview bitmap decoded (bytes of pixels) */
const MAX_NOTES = 1 << 20;
const MAX_BITS = 1 << 28;

const same = (code: number, want: number): boolean => ((code >>> 0) & ~CRC) === ((want >>> 0) & ~CRC);

/**
 * The notes and the preview of a .3dm file, read from its properties table. Both are null when the table is missing, the
 * record is not there, or the bytes don't read; this never throws.
 */
export function readProperties(bytes: Uint8Array): RhinoProperties {
  const out = wasm.call(1, [bytes]);
  return out === NO_WASM ? readPropertiesTs(bytes) : (out as RhinoProperties);
}

/** The TypeScript reader behind readProperties (properties.rs gives the same to the bit once the module is handed over). */
export function readPropertiesTs(bytes: Uint8Array): RhinoProperties {
  try {
    return read(bytes);
  } catch {
    return { notes: null, preview: null };
  }
}

function read(b: Uint8Array): RhinoProperties {
  const none: RhinoProperties = { notes: null, preview: null };
  if (b.length < 40 || String.fromCharCode(...b.subarray(0, 24)) !== "3D Geometry File Format ") return none;
  const version = parseInt(String.fromCharCode(...b.subarray(24, 32)).trim(), 10);
  if (!Number.isFinite(version)) return none;
  const w = new Walker(b, version >= 50);
  let notes: RhinoNotes | null = null;
  let preview: RhinoPreview | null = null;
  for (const table of w.kids(32, b.length)) {
    if (!same(table.code, PROPERTIES_TABLE)) continue;
    for (const rec of w.kids(table.start, table.body)) {
      if (rec.code === END_OF_TABLE) break;
      try {
        if (same(rec.code, NOTES)) notes = notesOf(w, rec.start, rec.body);
        else if (same(rec.code, COMPRESSED_PREVIEW)) preview = previewOf(w, rec.start, rec.body);
      } catch {
        // a record that doesn't read is left out; the rest of the table still comes in
      }
    }
  }
  return { notes, preview };
}

/** ON_3dmNotes: a chunk version (two ints), the HTML flag, the text, visibility, the window, and a lock flag from minor 1. */
function notesOf(w: Walker, start: number, end: number): RhinoNotes {
  const dv = w.dv;
  const minor = dv.getInt32(start + 4, true);
  let at = start + 8;
  const html = dv.getInt32(at, true) !== 0;
  at += 4;
  const text = wString(dv, at, end);
  at = text.end;
  const visible = dv.getInt32(at, true) !== 0;
  at += 4 + 16;
  const locked = minor >= 1 && dv.getUint8(at) === 1;
  return { text: text.s, html, visible, locked };
}

/**
 * ON_WindowsBitmap::ReadCompressed: the bitmap header (a BITMAPINFOHEADER: its size, width, height, planes, bits per pixel,
 * compression, size of the bits, pixels per metre, colours used and important), then the size of the bits (an int) and the
 * zlib stream of the bits. Returned as a PNG, rows top down, RGB (or RGBA for 32 bits), or null when it isn't decoded.
 */
function previewOf(w: Walker, start: number, end: number): RhinoPreview | null {
  const dv = w.dv;
  if (dv.getInt32(start, true) !== 40) return null;
  const width = dv.getInt32(start + 4, true);
  const height = dv.getInt32(start + 8, true);
  const bpp = dv.getUint16(start + 14, true);
  const sizeImage = dv.getInt32(start + 20, true);
  if (width <= 0 || height === 0 || (bpp !== 24 && bpp !== 32)) return null;
  const rows = Math.abs(height);
  const stride = Math.ceil((width * bpp) / 8 / 4) * 4;
  const bits = stride * rows;
  if (bits > MAX_BITS || (sizeImage > 0 && sizeImage !== bits)) return null;
  // the zlib stream begins where a zlib header is that inflates to the bits (see the file comment)
  let raw: Uint8Array | null = null;
  for (let at = start + 40; at < Math.min(start + 80, end - 2) && !raw; at++) {
    if (w.b[at] !== 0x78 || (w.b[at + 1] & 0x20) !== 0 || ((w.b[at] << 8) | w.b[at + 1]) % 31 !== 0) continue;
    try {
      const out = inflate(w.b.subarray(at, end));
      if (out.length === bits) raw = out;
    } catch {
      // not the stream: keep looking
    }
  }
  if (!raw) return null;
  const png = toPng(raw, width, height, bpp, stride);
  return { png, width, height: rows };
}

/** The bits as a PNG: rows are flipped to top down when the bitmap is bottom up, BGR(A) becomes RGB(A), and each row has filter 0. */
function toPng(bits: Uint8Array, width: number, height: number, bpp: number, stride: number): Uint8Array {
  const channels = bpp / 8;
  const rows = Math.abs(height);
  const bottomUp = height > 0;
  const colour = channels === 4 ? 4 : 3;
  const pixels = new Uint8Array((1 + width * colour) * rows);
  for (let y = 0; y < rows; y++) {
    const src = (bottomUp ? rows - 1 - y : y) * stride;
    const dst = y * (1 + width * colour);
    pixels[dst] = 0;
    for (let x = 0; x < width; x++) {
      const p = src + x * channels;
      const q = dst + 1 + x * colour;
      pixels[q] = bits[p + 2];
      pixels[q + 1] = bits[p + 1];
      pixels[q + 2] = bits[p];
      if (colour === 4) pixels[q + 3] = bits[p + 3];
    }
  }
  return pngOf(pixels, width, rows, colour === 4 ? 6 : 2);
}

/** A PNG file of the filtered scanlines (8 bits a channel), its colour type 2 (RGB) or 6 (RGBA). */
function pngOf(scanlines: Uint8Array, width: number, height: number, colourType: number): Uint8Array {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = colourType;
  const idat = deflate(scanlines);
  const chunks = [chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const size = sig.length + chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(size);
  out.set(sig, 0);
  let at = sig.length;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** One PNG chunk: its length, its type and data, then the CRC-32 of the type and data. */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** An ON_wString at `at`, read within `end`: its length in UTF-16 units (the zero included), then the units. */
function wString(dv: DataView, at: number, end: number): { s: string; end: number } {
  const n = dv.getInt32(at, true);
  if (n < 0 || n > MAX_NOTES || at + 4 + 2 * n > end) throw new Error("a string of the wrong length");
  let s = "";
  for (let i = 0; i < n - 1; i++) s += String.fromCharCode(dv.getUint16(at + 4 + 2 * i, true));
  return { s, end: at + 4 + 2 * n };
}

/** The chunk walk (4-byte lengths before archive 50, 8-byte from 50), as in rhinoLinetype.ts. */
class Walker {
  readonly dv: DataView;
  constructor(
    readonly b: Uint8Array,
    readonly wide: boolean,
  ) {
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }

  chunk(at: number): { code: number; start: number; body: number; end: number } {
    const lengthSize = this.wide ? 8 : 4;
    const code = this.dv.getUint32(at, true);
    const value = this.wide ? Number(this.dv.getBigInt64(at + 4, true)) : this.dv.getInt32(at + 4, true);
    const bare = code === END_OF_TABLE || (code & SHORT) !== 0;
    const start = at + 4 + lengthSize;
    const end = bare ? start : start + value;
    if (end > this.b.length || end < start) throw new Error("a chunk past the end of the file");
    return { code, start, end, body: bare ? start : end - ((code & CRC) !== 0 ? 4 : 0) };
  }

  *kids(start: number, end: number): Generator<{ code: number; start: number; body: number; end: number }> {
    let at = start;
    while (at + 4 + (this.wide ? 8 : 4) <= end) {
      const c = this.chunk(at);
      if (c.end > end || c.end <= at) return;
      yield c;
      if (c.code === END_OF_TABLE) return;
      at = c.end;
    }
  }
}
