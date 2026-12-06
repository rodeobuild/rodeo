// gzip (RFC 1952) for the readers of gzipped files: VRML's .wrz and X3D's .x3dz, SVG's .svgz.

import { inflate } from "../export/flate.ts";

/** A gzip file's inflated bytes: the header is skipped and the deflate body read behind the zlib wrapper the inflater takes. */
export function gunzip(bytes: Uint8Array): Uint8Array {
  const flags = bytes[3];
  let at = 10;
  if (flags & 4) at += 2 + (bytes[at] | (bytes[at + 1] << 8));
  if (flags & 8) {
    while (at < bytes.length && bytes[at] !== 0) at++;
    at++;
  }
  if (flags & 16) {
    while (at < bytes.length && bytes[at] !== 0) at++;
    at++;
  }
  if (flags & 2) at += 2;
  if (at + 8 > bytes.length) throw new Error("the gzip file is damaged");
  const z = new Uint8Array(bytes.length - at - 8 + 2);
  z.set([0x78, 0x9c]);
  z.set(bytes.subarray(at, bytes.length - 8), 2);
  try {
    return inflate(z);
  } catch {
    throw new Error("the gzip file is damaged");
  }
}
