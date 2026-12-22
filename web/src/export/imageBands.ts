// TIFF and BMP files written a band of rows at a time, so a large picture's pixels are never all in
// memory at once (File > Export > Export Image File reads each band off the canvas). The files are the
// same bytes as the whole-picture writers in @rodeo.build/codecs (encodeTiff, encodeBmp) make: the header
// comes from one of them written for a single row, with the heights and byte counts that depend on the
// picture's height put in, and each band is the data the writer makes for that band. No DOM: this runs in
// Node too (imageBands.check.ts).

import { encodeBmp, encodeTiff, type Pixels } from "@rodeo.build/codecs";

/** The pixels of a band of rows, RGBA, rows top down (a canvas's ImageData). Called in the order the file takes them. */
export type BandSource = (y0: number, rows: number) => Pixels;

export interface BandOptions {
  readonly alpha: boolean;
  readonly gray: boolean;
  readonly dpi: number;
}

/** The rows of a band that take about `bytes` of pixels at `width` px (at least one row). */
export function bandRows(width: number, bytes = 16 * 1024 * 1024): number {
  return Math.max(1, Math.floor(bytes / (Math.max(1, width) * 4)));
}

/**
 * A TIFF of width × height px as a list of parts (for a Blob), the bands taken from `source` top down.
 * The same bytes as encodeTiff over the whole picture.
 */
export function bandedTiff(width: number, height: number, opts: BandOptions, source: BandSource, rows = bandRows(width)): BlobPart[] {
  const samples = opts.gray ? 1 : opts.alpha ? 4 : 3;
  const one = encodeTiff({ width, height: 1, data: new Uint8ClampedArray(width * 4) }, opts);
  // a single row's file ends with that row's samples, and the header is the rest
  const header = one.slice(0, one.length - width * samples);
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  // the IFD's ImageLength (257), RowsPerStrip (278) and StripByteCounts (279) take the whole picture's
  const ifd = view.getUint32(4, true);
  const entries = view.getUint16(ifd, true);
  for (let i = 0; i < entries; i++) {
    const at = ifd + 2 + i * 12;
    const tag = view.getUint16(at, true);
    if (tag === 257) view.setUint32(at + 8, height, true);
    else if (tag === 278) view.setUint32(at + 8, height, true);
    else if (tag === 279) view.setUint32(at + 8, width * height * samples, true);
  }
  const parts: BlobPart[] = [header];
  for (let y0 = 0; y0 < height; y0 += rows) {
    const n = Math.min(rows, height - y0);
    const band = source(y0, n);
    const piece = encodeTiff(band, opts);
    // the band's file is its header and then its samples, so the samples are its tail
    parts.push(piece.subarray(piece.length - n * width * samples));
  }
  return parts;
}

/**
 * A 24-bit BMP of width × height px as a list of parts, the bands taken from `source` top down but written
 * bottom up, as the format keeps its rows. The same bytes as encodeBmp over the whole picture.
 */
export function bandedBmp(width: number, height: number, dpi: number, source: BandSource, rows = bandRows(width)): BlobPart[] {
  const one = encodeBmp({ width, height: 1, data: new Uint8ClampedArray(width * 4) }, dpi);
  const header = one.slice(0, 54);
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const padded = Math.ceil((width * 3) / 4) * 4;
  view.setUint32(2, 54 + padded * height, true);
  view.setInt32(22, height, true);
  view.setUint32(34, padded * height, true);
  const parts: BlobPart[] = [header];
  // the bands from the bottom up: the last band of the picture comes first in the file
  const starts: number[] = [];
  for (let y0 = 0; y0 < height; y0 += rows) starts.push(y0);
  for (const y0 of starts.reverse()) {
    const n = Math.min(rows, height - y0);
    const piece = encodeBmp(source(y0, n), dpi);
    parts.push(piece.subarray(54));
  }
  return parts;
}
