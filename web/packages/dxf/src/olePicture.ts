// The picture of an OLE object (AutoCAD's OLEFRAME, and OLE2FRAME from R2000): the frame's corners and the picture its
// data holds. An OLEFRAME's data (DXF group 310, the hex chunks joined; a DWG object's data block) is a short header
// (a two-byte word, then the frame's four corners as three doubles each, x, y and z, counter-clockwise from the lower
// left; z is 0 in plan) followed by an OLE compound file. The compound file holds the object's presentation stream,
// "\x02OlePres000", which is the picture the object shows: a DIB (clipboard format 8), read as a PNG here, or a
// metafile (3 WMF, 14 EMF) or a bitmap (2), which are counted and not drawn. An embedded file ("\x01Ole10Native")
// is not a picture and is not drawn. Layout as read from one public OLEFRAME (LibreDWG 2018 test data), where the
// header and the compound file are as described; the presentation stream's layout is MS-OLEDS's (see below), not
// yet checked against an AutoCAD file that holds one.

import type { Pt } from "@rodeo.build/vwx/types";
import { dibBitsOffset, pngRgb, readDib } from "@rodeo.build/codecs";
import { readCompoundFile } from "@rodeo.build/codecs";

/** The bytes of DXF group 310 values (hex, two digits a byte, the chunks joined), or null when a chunk is not hex. */
export function hexBytes(chunks: readonly string[]): Uint8Array | null {
  const hex = chunks.join("");
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

const COMPOUND_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/**
 * The frame's four corners in plan, counter-clockwise from the lower left (the order an IMAGE's corners take), read from the
 * header: each corner is three doubles at 2 + 24k (x), 10 + 24k (y) and 18 + 24k (z, not read: the frame is in plan). Null
 * when they are not a rectangle whose sides are above zero.
 */
export function oleFrameCorners(data: Uint8Array): [Pt, Pt, Pt, Pt] | null {
  if (data.length < 2 + 24 * 4) return null;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const pts: Pt[] = [];
  for (let k = 0; k < 4; k++) {
    const x = v.getFloat64(2 + 24 * k, true);
    const y = v.getFloat64(10 + 24 * k, true);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    pts.push({ x, y });
  }
  const [a, b, c, d] = pts;
  const scale = Math.max(1, Math.abs(a.x), Math.abs(a.y), Math.abs(c.x), Math.abs(c.y));
  const eq = (p: number, q: number): boolean => Math.abs(p - q) <= 1e-9 * scale;
  const rect = eq(a.y, b.y) && eq(b.x, c.x) && eq(c.y, d.y) && eq(d.x, a.x);
  if (!rect || eq(a.x, b.x) || eq(a.y, d.y)) return null;
  return [a, b, c, d];
}

/** The picture an OLE object holds: its PNG, its pixel size, or why it is not drawn. */
export type OlePicture = { readonly png: Uint8Array; readonly width: number; readonly height: number } | { readonly reason: string };

/**
 * The picture in the OLE data: the presentation stream's DIB as a PNG. The stream (MS-OLEDS's OLEPresentationStream): a
 * clipboard format (a 0xFFFFFFFF tag, then the format: 8 CF_DIB, 2 CF_BITMAP, 3 CF_METAFILEPICT, 14 CF_ENHMETAFILE), the
 * target device's size (4 when there is none) and the device, then the aspect, lindex, advise flags and reserved words (4
 * each), the width and height in HIMETRIC, the data's size (4 each), and the data.
 */
export function olePictureOf(data: Uint8Array): OlePicture {
  const at = indexOfBytes(data, COMPOUND_SIGNATURE);
  if (at < 0) return { reason: "no OLE compound file in its data" };
  let streams: Map<string, () => Uint8Array>;
  try {
    streams = readCompoundFile(data.subarray(at));
  } catch {
    return { reason: "an OLE compound file that does not read" };
  }
  const pres = streams.get("\u0002OlePres000");
  if (!pres) return { reason: streams.has("\u0001Ole10Native") ? "an embedded file, no picture" : "no presentation stream" };
  let p: Uint8Array;
  try {
    p = pres();
  } catch {
    return { reason: "a presentation stream that does not read" };
  }
  const v = new DataView(p.buffer, p.byteOffset, p.byteLength);
  if (p.length < 12 || v.getUint32(0, true) !== 0xffffffff) return { reason: "a presentation with no clipboard format" };
  const format = v.getUint32(4, true);
  // the target device's size is at 8 and counts its own 4 bytes (4 when there is no device), so the aspect words start at
  // 8 plus it; a writer that puts 0 there is read as having no device
  const device = v.getUint32(8, true);
  const q = 8 + Math.max(4, device);
  if (q + 28 > p.length) return { reason: "a presentation that runs past its stream" };
  const size = v.getUint32(q + 24, true);
  if (q + 28 + size > p.length) return { reason: "a presentation picture that runs past its stream" };
  if (format === 3 || format === 14) return { reason: "OLE picture in a metafile" };
  if (format !== 8) return { reason: `OLE picture in clipboard format ${format}` };
  const dib = p.subarray(q + 28, q + 28 + size);
  return dibPicture(dib);
}

/** A DIB as a PNG, or the reason it is not read (its header, bit depth or size). */
export function dibPicture(dib: Uint8Array): OlePicture {
  try {
    return dibPictureOrThrow(dib);
  } catch {
    return { reason: "a DIB that does not read" };
  }
}

function dibPictureOrThrow(dib: Uint8Array): OlePicture {
  if (dib.length < 16) return { reason: "a DIB too short for its header" };
  const v = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
  const headerSize = v.getUint32(0, true);
  const width = Math.abs(headerSize === 12 ? v.getUint16(4, true) : v.getInt32(4, true));
  const height = Math.abs(headerSize === 12 ? v.getUint16(6, true) : v.getInt32(8, true));
  if (width === 0 || height === 0) return { reason: "an empty DIB" };
  const bits = dibBitsOffset(dib, 0);
  if (bits < 0) return { reason: "a DIB whose header does not read" };
  const rgb = readDib(dib, 0, dib.length, bits, 0, { x: 0, y: 0, w: width, h: height }, 0);
  if (typeof rgb === "string") return { reason: `a DIB: ${rgb}` };
  return { png: pngRgb(rgb.width, rgb.height, rgb.rgb), width: rgb.width, height: rgb.height };
}

function indexOfBytes(data: Uint8Array, sig: readonly number[]): number {
  for (let i = 0; i + sig.length <= data.length; i++) {
    if (sig.every((b, k) => data[i + k] === b)) return i;
  }
  return -1;
}
