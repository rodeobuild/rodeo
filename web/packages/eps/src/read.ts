// Reads the header of an Encapsulated PostScript file: its version line, its DSC comments (the
// bounding boxes, title, creator, pages and the fonts it needs), the DOS binary header Photoshop
// and Illustrator write in front of it (with a TIFF or WMF preview), and its screen preview, either
// the TIFF in that header or an EPSI preview in the comments. It does not run the PostScript and
// reads no drawing from it: the program inside is PostScript, which Rodeo doesn't interpret. A file
// that isn't EPS is refused; a damaged part is left out and named in `warnings`.

/** A rectangle in points: left, bottom, right, top. */
export interface EpsBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** A section of the file: where it starts and how long it is, in bytes. */
export interface EpsSection {
  readonly offset: number;
  readonly length: number;
}

/** The screen preview a file carries: none, the TIFF of its DOS header, or an EPSI preview in its comments. */
export type EpsPreview =
  | { readonly kind: "none" }
  | { readonly kind: "tiff"; readonly width: number; readonly height: number; readonly section: EpsSection }
  | { readonly kind: "epsi"; readonly width: number; readonly height: number; readonly depth: number; readonly lines: number };

export interface EpsInfo {
  /** the PostScript language level of the header line (`PS-Adobe-3.0` gives 3.0), or null when not given */
  readonly psVersion: string | null;
  /** the EPSF version in the header line (`EPSF-3.0`), or null for a file with no EPSF marker */
  readonly epsfVersion: string | null;
  /** the file's bounding box from %%BoundingBox (the one at the end when it says (atend)), or null when it has none */
  readonly boundingBox: EpsBox | null;
  /** %%HiResBoundingBox when given */
  readonly hiResBoundingBox: EpsBox | null;
  readonly title: string | null;
  readonly creator: string | null;
  readonly creationDate: string | null;
  /** %%Pages, or null when not given (or given as (atend)) */
  readonly pages: number | null;
  /** %%LanguageLevel, or null */
  readonly languageLevel: number | null;
  /** the fonts %%DocumentNeededResources names, in order */
  readonly neededFonts: readonly string[];
  /** the DOS binary header's sections, when the file has one */
  readonly dos: { readonly postScript: EpsSection; readonly wmf: EpsSection | null; readonly tiff: EpsSection | null } | null;
  readonly preview: EpsPreview;
  /** where the PostScript starts in the file: 0, or after the DOS header's PostScript offset */
  readonly postScript: EpsSection;
  /** the parts that were damaged or missing and were left out */
  readonly warnings: readonly string[];
}

const DOS_MAGIC = [0xc5, 0xd0, 0xd3, 0xc6];

/**
 * The header of an EPS file: its comments, its DOS header and its preview. Throws an Error when the
 * bytes are not an EPS file (no %! line at the start, nor a DOS header with one).
 */
export function readEps(bytes: Uint8Array): EpsInfo {
  const warnings: string[] = [];
  const u32 = (at: number): number => (at + 4 <= bytes.length ? (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0 : 0);

  let dos: EpsInfo["dos"] = null;
  let postScript: EpsSection = { offset: 0, length: bytes.length };
  let tiffSection: EpsSection | null = null;
  if (DOS_MAGIC.every((b, i) => bytes[i] === b)) {
    const psOffset = u32(4);
    const psLength = u32(8);
    const wmf = u32(12) > 0 && u32(16) > 0 ? { offset: u32(12), length: u32(16) } : null;
    const tiff = u32(20) > 0 && u32(24) > 0 ? { offset: u32(20), length: u32(24) } : null;
    if (psOffset + psLength > bytes.length || psLength === 0) {
      // the header's PostScript is out of range: the program is found by its %! line after the header, if it's there
      const at = findPostScript(bytes, 30);
      warnings.push("the DOS header's PostScript section runs past the end of the file");
      if (at >= 0) postScript = { offset: at, length: bytes.length - at };
    } else {
      postScript = { offset: psOffset, length: psLength };
    }
    if (tiff && tiff.offset + tiff.length > bytes.length) {
      warnings.push("the DOS header's TIFF preview runs past the end of the file");
    } else tiffSection = tiff;
    dos = { postScript, wmf, tiff: tiffSection };
    if (wmf && wmf.offset + wmf.length > bytes.length) warnings.push("the DOS header's WMF preview runs past the end of the file");
  }

  const text = latin1(bytes, postScript.offset, postScript.length);
  if (!text.startsWith("%!")) {
    throw new Error("not an EPS file: it has no PostScript header line (%!)");
  }
  const lines = text.split(/\r\n|\n|\r/);
  const first = lines[0];
  const version = /^%!PS-Adobe-(\S+)(?:\s+EPSF-(\S+))?/.exec(first);
  const psVersion = version ? version[1] : null;
  const epsfVersion = version && version[2] ? version[2] : null;
  if (!epsfVersion) warnings.push("the header line has no EPSF marker, so this is PostScript that may not be placed as EPS");

  let boundingBox: EpsBox | null = null;
  let hiResBoundingBox: EpsBox | null = null;
  let title: string | null = null;
  let creator: string | null = null;
  let creationDate: string | null = null;
  let pages: number | null = null;
  let languageLevel: number | null = null;
  const neededFonts: string[] = [];
  let preview: EpsPreview = { kind: "none" };
  let atEndBox = false;

  // the header comments run to %%EndComments; a preview is read from them too
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("%%EndComments")) break;
    if (line.startsWith("%%BoundingBox:")) {
      if (line.includes("(atend)")) atEndBox = true;
      else boundingBox = box(line.slice("%%BoundingBox:".length)) ?? boundingBox;
    } else if (line.startsWith("%%HiResBoundingBox:")) {
      hiResBoundingBox = box(line.slice("%%HiResBoundingBox:".length)) ?? hiResBoundingBox;
    } else if (line.startsWith("%%Title:")) title = parens(line.slice("%%Title:".length));
    else if (line.startsWith("%%Creator:")) creator = line.slice("%%Creator:".length).trim();
    else if (line.startsWith("%%CreationDate:")) creationDate = parens(line.slice("%%CreationDate:".length));
    else if (line.startsWith("%%Pages:")) {
      const n = Number(line.slice("%%Pages:".length).trim());
      pages = Number.isInteger(n) && n >= 0 ? n : null;
    } else if (line.startsWith("%%LanguageLevel:")) {
      const n = Number(line.slice("%%LanguageLevel:".length).trim());
      languageLevel = Number.isFinite(n) ? n : null;
    } else if (line.startsWith("%%DocumentNeededResources:")) {
      const rest = line.slice("%%DocumentNeededResources:".length).trim().split(/\s+/);
      // a loop, not a spread: a spread of a very long list of names throws a RangeError (too many arguments)
      if (rest[0] === "font") for (const name of rest.slice(1)) neededFonts.push(name);
    } else if (line.startsWith("%%BeginPreview:")) {
      const preview0 = epsiHeader(line);
      if (preview0) {
        // the preview lines themselves are read by epsiPreviewGrey; here only the size is noted
        preview = preview0;
        while (i + 1 < lines.length && !lines[i + 1].startsWith("%%EndPreview")) i++;
      } else warnings.push("an EPSI preview's %%BeginPreview line has no size");
    }
  }
  if (atEndBox) {
    // a file that writes its bounding box at the end (%%BoundingBox: (atend)): the one after %%Trailer, or the last one there is
    for (const line of lines) {
      if (line.startsWith("%%BoundingBox:") && !line.includes("(atend)")) boundingBox = box(line.slice("%%BoundingBox:".length)) ?? boundingBox;
    }
    if (!boundingBox) warnings.push("%%BoundingBox says (atend) and the file gives no box at the end");
  }
  if (!boundingBox) warnings.push("the file has no bounding box");

  // the TIFF of a DOS header is the preview Windows programs read, so it is preferred to an EPSI preview
  if (tiffSection) {
    const tiff = tiffSize(bytes, tiffSection);
    if (tiff) preview = { kind: "tiff", width: tiff.width, height: tiff.height, section: tiffSection };
    else warnings.push("the DOS header's TIFF preview is not a TIFF file");
  }

  return {
    psVersion,
    epsfVersion,
    boundingBox,
    hiResBoundingBox,
    title,
    creator,
    creationDate,
    pages,
    languageLevel,
    neededFonts,
    dos,
    preview,
    postScript,
    warnings,
  };
}

/** The grey samples of an EPSI preview (8-bit hex, the rows running on across its lines), rows top down; null when there is none. */
export function epsiGrey(bytes: Uint8Array): { width: number; height: number; grey: Uint8Array } | null {
  const text = latin1(bytes, 0, bytes.length);
  const at = text.indexOf("%%BeginPreview:");
  if (at < 0) return null;
  // the preview's line ends at its first line break (CR LF, LF or CR): a file whose lines end in CR has no LF to find
  const brk = /\r\n|\n|\r/.exec(text.slice(at));
  if (!brk) return null;
  const head = epsiHeader(text.slice(at, at + brk.index));
  const end = text.indexOf("%%EndPreview", at);
  if (!head || head.kind !== "epsi" || head.depth !== 8 || end < 0) return null;
  const hex = text
    .slice(at + brk.index + brk[0].length, end)
    .split(/\r\n|\n|\r/)
    .filter((l) => l.startsWith("%"))
    .map((l) => l.slice(1).replace(/\s/g, ""))
    .join("");
  if (hex.length !== head.width * head.height * 2) return null;
  const grey = new Uint8Array(head.width * head.height);
  for (let i = 0; i < grey.length; i++) grey[i] = parseInt(hex.substr(i * 2, 2), 16);
  return { width: head.width, height: head.height, grey };
}

// ---- helpers ------------------------------------------------------------------------------

/** Bytes of the file as a string, one char a byte (the header is ASCII; the DOS header's bytes are read as Latin-1). */
function latin1(bytes: Uint8Array, offset: number, length: number): string {
  const end = Math.min(bytes.length, offset + Math.min(length, 1 << 20));
  let out = "";
  for (let i = offset; i < end; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

/** Where the PostScript starts after `from`: its %! line, or -1 when there is none. */
function findPostScript(bytes: Uint8Array, from: number): number {
  for (let i = from; i + 1 < bytes.length; i++) if (bytes[i] === 0x25 && bytes[i + 1] === 0x21) return i;
  return -1;
}

/** The four numbers of a bounding box comment, as a box, or null when they are not four numbers. */
function box(rest: string): EpsBox | null {
  const v = rest.trim().split(/\s+/).map(Number);
  if (v.length !== 4 || v.some((n) => !Number.isFinite(n))) return null;
  return { x0: v[0], y0: v[1], x1: v[2], y1: v[3] };
}

/** The text between the first pair of parentheses, or the rest of the line trimmed when it has none. */
function parens(rest: string): string {
  const m = /^\s*\((.*)\)\s*$/.exec(rest);
  return m ? m[1].replace(/\\([()\\])/g, "$1") : rest.trim();
}

/** The size of an EPSI preview from its %%BeginPreview line: width height depth lines. */
function epsiHeader(line: string): EpsPreview | null {
  const v = line.slice("%%BeginPreview:".length).trim().split(/\s+/).map(Number);
  if (v.length < 3 || !Number.isInteger(v[0]) || !Number.isInteger(v[1]) || v[0] <= 0 || v[1] <= 0) return null;
  const depth = v[2];
  const lines = v.length >= 4 ? v[3] : v[1];
  return { kind: "epsi", width: v[0], height: v[1], depth, lines };
}

/** The width and height of a TIFF file's first image, from its IFD tags 256 and 257; null when it isn't a TIFF. */
function tiffSize(bytes: Uint8Array, section: EpsSection): { width: number; height: number } | null {
  const at = section.offset;
  if (section.length < 8) return null;
  const le = bytes[at] === 0x49 && bytes[at + 1] === 0x49;
  const be = bytes[at] === 0x4d && bytes[at + 1] === 0x4d;
  if (!le && !be) return null;
  const u16 = (p: number): number => (le ? bytes[p] | (bytes[p + 1] << 8) : (bytes[p] << 8) | bytes[p + 1]);
  const u32 = (p: number): number => (le ? (bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24)) >>> 0 : ((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) >>> 0);
  if (u16(at + 2) !== 42) return null;
  const ifd = at + u32(at + 4);
  if (ifd + 2 > at + section.length || ifd + 2 > bytes.length) return null;
  const entries = u16(ifd);
  let width = 0;
  let height = 0;
  for (let k = 0; k < entries; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > bytes.length) return null;
    const tag = u16(e);
    // the entry's type is at +2: a LONG (4) value is 32 bits, else 16
    const value = u16(e + 2) === 4 ? u32(e + 8) : u16(e + 8);
    if (tag === 256) width = value;
    else if (tag === 257) height = value;
  }
  return width > 0 && height > 0 ? { width, height } : null;
}
