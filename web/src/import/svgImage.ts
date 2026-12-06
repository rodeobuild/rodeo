// Pictures of an SVG `image` element, the helpers the reader (import/svg.ts) needs: the bytes of a data
// URL, the file name a sibling reference names, and the pixel size of a PNG, JPEG, GIF or WebP read
// from its header (no decoding, so it runs under Node too). The reader draws a picture as a picture
// only when it has its bytes; an SVG picture (image/svg+xml) is not a raster, so it is not drawn.

/** A data URL's bytes and its media type ("image/png" when the URL gives none and the bytes say PNG). */
export interface DataUrl {
  readonly mime: string;
  readonly bytes: Uint8Array;
}

/** The pixel size of a picture, from its header. */
export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

/**
 * The bytes of a `data:` URL, base64 or percent-encoded, or null when it is not one. White space inside
 * the base64 (an SVG often breaks it over lines) is ignored. A base64 text that does not decode is null too.
 */
export function dataUrlBytes(href: string): DataUrl | null {
  const m = /^data:([^,]*),([\s\S]*)$/i.exec(href.trim());
  if (!m) return null;
  const params = m[1].split(";").map((p) => p.trim());
  const base64 = params.some((p) => p.toLowerCase() === "base64");
  const declared = (params[0] ?? "").toLowerCase();
  let bytes: Uint8Array;
  if (base64) {
    let text: string;
    try {
      text = atob(m[2].replace(/\s+/g, ""));
    } catch {
      return null;
    }
    bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
  } else {
    let text: string;
    try {
      text = decodeURIComponent(m[2]);
    } catch {
      return null;
    }
    bytes = new TextEncoder().encode(text);
  }
  return { mime: declared && declared.includes("/") ? declared : sniffMime(bytes), bytes };
}

/** The file name an `href` names, without its folders: "../img/a.png" is "a.png". Percent-escapes are decoded. */
export function hrefFileName(href: string): string {
  let t = href.trim();
  try {
    t = decodeURIComponent(t);
  } catch {
    // a stray percent sign is kept as written
  }
  return (t.split(/[\\/]/).pop() ?? "").trim();
}

/** The media type a picture's first bytes show, or "image/png" when none is known. */
export function sniffMime(b: Uint8Array): string {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "image/webp";
  return "image/png";
}

/** The pixel size from a picture's header, or null when it is not a PNG, JPEG, GIF or WebP this reads. */
export function pictureSize(b: Uint8Array): PictureSize | null {
  const kind = sniffMime(b);
  const isPng = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  if (isPng) {
    if (b.length < 24 || ascii(b, 12, 4) !== "IHDR") return null;
    return size(u32be(b, 16), u32be(b, 20));
  }
  if (kind === "image/gif") {
    if (b.length < 10) return null;
    return size(b[6] | (b[7] << 8), b[8] | (b[9] << 8));
  }
  if (kind === "image/jpeg") return jpegSize(b);
  if (kind === "image/webp") return webpSize(b);
  return null;
}

/** Walks a JPEG's markers to its first frame header (SOF0 to SOF15, not the DHT, JPG or DAC markers). */
function jpegSize(b: Uint8Array): PictureSize | null {
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    // markers with no length: start of image, end of image, and restart markers
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (i + 9 > b.length) return null;
      return size((b[i + 7] << 8) | b[i + 8], (b[i + 5] << 8) | b[i + 6]);
    }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}

/** A WebP's size from its VP8X, VP8L or VP8 chunk (the first one). */
function webpSize(b: Uint8Array): PictureSize | null {
  const chunk = ascii(b, 12, 4);
  if (chunk === "VP8X" && b.length >= 30) return size(1 + u24le(b, 24), 1 + u24le(b, 27));
  if (chunk === "VP8L" && b.length >= 25 && b[20] === 0x2f) {
    const bits = u32le(b, 21);
    return size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (chunk === "VP8 " && b.length >= 30 && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
    return size((b[26] | (b[27] << 8)) & 0x3fff, (b[28] | (b[29] << 8)) & 0x3fff);
  }
  return null;
}

/** A size when both sides are positive whole numbers, else null. */
function size(width: number, height: number): PictureSize | null {
  return width > 0 && height > 0 ? { width, height } : null;
}

function ascii(b: Uint8Array, at: number, n: number): string {
  let s = "";
  for (let i = at; i < at + n && i < b.length; i++) s += String.fromCharCode(b[i]);
  return s;
}

function u32be(b: Uint8Array, at: number): number {
  return ((b[at] << 24) >>> 0) + ((b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]);
}

function u32le(b: Uint8Array, at: number): number {
  return ((b[at + 3] << 24) >>> 0) + ((b[at + 2] << 16) | (b[at + 1] << 8) | b[at]);
}

function u24le(b: Uint8Array, at: number): number {
  return b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
}
