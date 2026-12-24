// Records of the format Vectorworks 2020 saves in (format number 203, FORMAT.md §1.4a) as the 2021-layout ones Rodeo reads.
// container.ts calls from2020 for the record stream of a file whose header says 203.
//
// A 2020 file is packed as later ones are (Snappy chunks of records under the 0x50-byte header), but its bodies are still
// mostly Vectorworks 2018 and 2019's (legacyEarly.ts):
//
//   drawn objects  have no u32 material slot at body +0x38 (record +0x88), so every field after it is 4 bytes early
//   text           keeps two u16 point sizes per style run where 2021 has two f64s
//   components     (69) are 280-byte blocks
//   3D bodies      (114) start 10 bytes later than 2021's, whose first ten Rodeo doesn't read
//
// and these already 2021's: the name table, hatches, line types, record formats and data, the style lists (102, 107, 127, 74
// bytes), and 3D polygons but for the slot (their corner count sits just before the corners).
//
// Measured on one public 2020 save (26,345 records; it has no twin in another year): with the slot in, all 987 rectangles,
// 48 polygons, 22 polylines and 817 texts agree with the bounds they store. Types it doesn't hold are taken as slotted when
// 2018's and 2022's are (SLOTTED_UNSEEN).
//
// Rodeo opened these files as they were before 2026-12-22 and saved them so, adding its own new records in the 2021 layout.
// Records whose sizes say they are 2021's already (is2021) are left alone, so such a file reads right too.
import { concat, setU64, u16, u32 } from "./bytes.ts";
import { legacyHeader } from "./legacy.ts";
import { earlyBody } from "./legacyEarly.ts";
import { headerForYear } from "./yearExport.ts";

/** the format number (u16 big-endian at 0x36) in the header of a file in this layout */
const FORMAT_AT = 0x36;
const FORMAT_2020 = 203;

const HEAD = 0x50;
const SLOT_AT = 0x38;
const SLOT = 4;

/** Types the 2020 save holds whose bodies are 2021's without the material slot. */
const SLOTTED = [3, 5, 11, 16, 18, 21, 24, 25, 31, 54, 56, 57, 60, 63, 65, 78, 84, 86, 122];
/** Types it doesn't hold that have the slot in 2022 and lack it in 2018, or (41, 68, 85, 95, 116) are drawn objects with the slot in 2022. */
const SLOTTED_UNSEEN = [4, 6, 13, 14, 15, 34, 38, 40, 41, 51, 68, 71, 81, 85, 92, 95, 111, 116];
const HAS_SLOT: ReadonlySet<number> = new Set([...SLOTTED, ...SLOTTED_UNSEEN]);

const TEXT = 10;
const COMPONENTS = 69;
const BODY = 114;

/** 2021's body sizes of the types that have one size there; 2020's are 4 bytes less. */
const SIZE_2021: Readonly<Record<number, number>> = { 3: 108, 4: 108, 6: 130, 11: 124, 13: 124, 15: 200, 16: 266, 24: 244, 63: 768, 84: 306, 86: 280 };

/** Whether a slotted type's body already has 2021's layout, by its size (no 2020 body has the size: the counted ones differ by 4 in steps of 16, 36 and 24). */
function is2021(type: number, body: Uint8Array): boolean {
  if (type in SIZE_2021) return body.length === SIZE_2021[type];
  if (type === 5) return body.length >= 0x40 && body.length === 0x40 + 16 * u16(body, 0x3e);
  if (type === 21) return body.length >= 0x40 && body.length === 0x40 + 36 * u16(body, 0x3e);
  if (type === 31) return isLayer2021(body);
  if (type === 25) return body.length >= 0x82 && body.length === 0x82 + 24 * u16(body, 0x80);
  return false;
}

/**
 * Whether a text's body reads as 2021's: a line and a run at least, then its line table, a 38-byte block per run and 10 bytes
 * a character leave 4 bytes, or 4 and some tens (14 in most; all 1,047 texts of four newer public files; none of 2020's 817).
 */
function isText2021(body: Uint8Array): boolean {
  if (body.length < 0xb8) return false;
  const lines = u16(body, 0xb0);
  const runs = u16(body, 0xb2);
  const rest = body.length - (0xb8 + 2 * (lines - 1) + 38 * runs + 10 * u16(body, 0xa6));
  return lines >= 1 && runs >= 1 && rest >= 0 && rest % 10 === 4;
}

/** Whether a layer's body has its two strings (each a u32 byte length and UTF-16) and last u32 where 2021 does, to its end. */
function isLayer2021(body: Uint8Array): boolean {
  if (body.length < 0x246) return false;
  const title = 0x246 + u32(body, 0x242);
  return title + 4 <= body.length && title + 4 + u32(body, title) + 4 === body.length;
}

/** The first section's offset, where 2021 has it in a 3D body (10 bytes after 2020's place). */
function isBody2021(body: Uint8Array): boolean {
  return body.length >= 0x16 && u32(body, 0x12) === 0x5a;
}

/** The 2021 body of a 2020 record of type `type`: `body` itself where they are the same. */
export function body2020(type: number, body: Uint8Array): Uint8Array {
  if (HAS_SLOT.has(type)) {
    if (body.length < SLOT_AT || is2021(type, body)) return body;
    const out = new Uint8Array(body.length + SLOT);
    out.set(body.subarray(0, SLOT_AT), 0);
    out.set(body.subarray(SLOT_AT), SLOT_AT + SLOT);
    return out;
  }
  if ((type === TEXT && !isText2021(body)) || type === COMPONENTS || (type === BODY && !isBody2021(body))) return earlyBody(type, body) ?? body;
  return body;
}

/** Whether a file with this header is in the 2020 layout. */
export function is2020(header: Uint8Array): boolean {
  return header.length >= FORMAT_AT + 2 && ((header[FORMAT_AT] << 8) | header[FORMAT_AT + 1]) === FORMAT_2020;
}

/**
 * The header a 2020 drawing is saved under once its records are 2021's, and its length unit: Rodeo's blank one with the
 * drawing's units, as for every older layout (legacyHeader), and 2021's format number and stamp, which name the records'
 * layout. (2020's own settings block is 4 bytes shorter than 2021's, and where they go is not known.)
 */
export function header2020(file: Uint8Array): { header: Uint8Array; units: string } {
  const { header, units } = legacyHeader(file);
  return { header: headerForYear(header, 2021), units };
}

/** A 2020 record (0x50 bytes or more) as a 2021 one, in room `alloc` gives. */
export function record2020(rec: Uint8Array, alloc: (n: number) => Uint8Array = (n) => new Uint8Array(n)): Uint8Array {
  const body = body2020(rec[0x19], rec.subarray(HEAD));
  const out = alloc(HEAD + body.length);
  out.set(rec.subarray(0, HEAD), 0);
  setU64(out, 0, BigInt(out.length));
  out.set(body, HEAD);
  return out;
}

/** The records of a 2020 record stream as 2021's. A stream that stops reading as records keeps the rest as it is, for the record reader to refuse. */
export function stream2020(raw: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let p = 0;
  while (raw.length - p >= HEAD) {
    const size = u32(raw, p);
    if (u32(raw, p + 4) !== 0 || size < HEAD || p + size > raw.length) break;
    parts.push(record2020(raw.subarray(p, p + size)));
    p += size;
  }
  parts.push(raw.subarray(p));
  return concat(parts);
}
