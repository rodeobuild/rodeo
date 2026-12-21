// Radiance HDR (.hdr, RGBE) files, as File > Export > Export HDRI… writes them: the linear picture,
// each pixel as three 8-bit mantissas sharing an 8-bit exponent, in the new run-length encoding
// (each scanline's four channels coded apart, runs of a byte as a count and the byte, the rest as
// literal stretches), top row first. A scanline under 8 or over 32,767 pixels wide is written flat,
// as the format asks. The scanline's bytes are geom's (encodeScanline, packages/geom/src/hdrScanline.ts);
// the header and the file are here.

import { encodeScanline } from "@rodeo.build/geom/hdrScanline";

/** The header Radiance and every reader of .hdr files expect, for a picture of `width` × `height`. */
function header(width: number, height: number): string {
  return `#?RADIANCE\n# Made by Rodeo\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`;
}

/** Writes a .hdr file a scanline at a time, top row first, so a big picture needn't be in memory at once as floats. */
export class HdrWriter {
  private readonly parts: Uint8Array[];
  private rows = 0;

  constructor(
    private readonly width: number,
    private readonly height: number,
  ) {
    if (!(Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0)) throw new Error("a picture is a whole number of pixels a side");
    this.parts = [new TextEncoder().encode(header(width, height))];
  }

  /** The next scanline: `width` RGBA floats of `pixels` from `offset` (alpha ignored; negative and non-finite values black). */
  row(pixels: Float32Array, offset: number): void {
    if (this.rows >= this.height) throw new Error("the picture has all its rows");
    this.parts.push(encodeScanline(pixels.subarray(offset, offset + this.width * 4), this.width));
    this.rows++;
  }

  /** The file, once every row is in. */
  finish(): Blob {
    if (this.rows !== this.height) throw new Error(`the picture has ${this.rows} of its ${this.height} rows`);
    return new Blob(this.parts as BlobPart[], { type: "image/vnd.radiance" });
  }
}

/** A .hdr file of a linear RGBA float picture `pixels` (`width` × `height`, top row first). */
export function encodeHdr(pixels: Float32Array, width: number, height: number): Blob {
  if (pixels.length < width * height * 4) throw new Error("the picture is smaller than its size says");
  const writer = new HdrWriter(width, height);
  for (let y = 0; y < height; y++) writer.row(pixels, y * width * 4);
  return writer.finish();
}
