// The container of a Tekla Structures model database (.db1), the reading side (no DOM). readTeklaContainer
// takes a file's bytes (gzip-wrapped or raw), reads its "Xsteel" header (the internal format string and, where the
// file has one, the database UUID), splits the payload into tables at each 66 C0 CE DB delimiter, and reads each
// table's header (tuple size, field count, one descriptor per field) and its records (a marker byte, the tuple,
// then eight trailer bytes). A record whose marker has bit 0x08 set is an invisible row (deleted in Tekla).
//
// The framing follows tekla-db1-sdk (SchoolerN1, AGPL-3.0, C++20; src/container.cpp, its parse_header, parse_table,
// parse_delimited_table and decode_payload). Its delimiter bytes, footers and rules are ported here; the code is
// TypeScript written from those rules. The licence text is in web/public/licences/tekla-db1-sdk.txt and the file's
// own header names it. The 7.82 files Rodeo has seen use the same framing without a UUID after the format string.

import { gunzip } from "@rodeo.build/codecs";

const END = [0x66, 0xc0, 0xce, 0xdb];
const FOOT = [0x4f, 0x61, 0xbc, 0x00];

export interface TeklaTable {
  /** its place in the file: table 0 is the first table after the global header */
  index: number;
  tuple: number;
  /** one descriptor per field, as the file gives them */
  desc: number[];
  /** how many records the table has, and how many are visible */
  rows: number;
  visible: number;
  /** the tuple bytes of each visible record, in file order */
  records: Uint8Array[];
}

export interface TeklaContainer {
  /** "Xsteel", the product name */
  product: string;
  /** the internal format string, for example "8.95" or "7.82" */
  format: string;
  /** the database UUID when the header has one (8.95 and later), else empty */
  uuid: string;
  tables: TeklaTable[];
}

function u32(b: Uint8Array, at: number): number {
  return (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
}

function endsWith(b: Uint8Array, magic: number[], at: number): boolean {
  if (at < 0 || at + magic.length > b.length) return false;
  for (let i = 0; i < magic.length; i++) if (b[at + i] !== magic[i]) return false;
  return true;
}

function indexOfMagic(b: Uint8Array, magic: number[], from: number): number {
  for (let i = from; i + magic.length <= b.length; i++) {
    if (b[i] === magic[0] && endsWith(b, magic, i)) return i;
  }
  return -1;
}

/** The global header: "Xsteel", a kind byte in 0x80 to 0x8F, a space, the format (digits and dots), then optionally a space and a UUID. */
function readHeader(b: Uint8Array): { product: string; format: string; uuid: string; end: number } {
  const product = String.fromCharCode(...b.subarray(0, 6));
  if (product !== "Xsteel" || b.length < 16) throw new Error("the file does not start with the Xsteel header");
  const kind = b[6];
  if (kind < 0x80 || kind > 0x8f || b[7] !== 0x20) throw new Error("the Xsteel kind marker is not one Tekla writes");
  let at = 8;
  let dots = 0;
  while (at < b.length && ((b[at] >= 0x30 && b[at] <= 0x39) || b[at] === 0x2e)) {
    if (b[at] === 0x2e) dots++;
    at++;
  }
  if (dots !== 1 || at === 8) throw new Error("the Xsteel internal format is not a version number");
  const format = String.fromCharCode(...b.subarray(8, at));
  let uuid = "";
  if (b[at] === 0x20 && at + 37 <= b.length) {
    const candidate = String.fromCharCode(...b.subarray(at + 1, at + 37));
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidate)) {
      uuid = candidate;
      at += 37;
    }
  }
  return { product, format, uuid, end: at };
}

/** One table section: from the byte after the previous delimiter to the one after its own. */
function readSection(s: Uint8Array, index: number, footerSize: number): TeklaTable | null {
  if (s.length < footerSize + 8) return null;
  const tuple = u32(s, 0);
  const fields = u32(s, 4);
  const header = 8 + 4 * fields;
  const recordSize = 1 + tuple + 8;
  const contentEnd = s.length - footerSize;
  if (header > contentEnd || recordSize <= 0 || fields > 1e6) return null;
  const body = contentEnd - header;
  if (body % recordSize !== 0) return null;
  const desc: number[] = [];
  for (let i = 0; i < fields; i++) desc.push(u32(s, 8 + 4 * i));
  if (desc.some((d) => d > 255)) return null;
  const rows = body / recordSize;
  const records: Uint8Array[] = [];
  let visible = 0;
  for (let r = 0; r < rows; r++) {
    const at = header + r * recordSize;
    if ((s[at] & 0x08) === 0) {
      visible++;
      records.push(s.subarray(at + 1, at + 1 + tuple));
    }
  }
  return { index, tuple, desc, rows, visible, records };
}

/** The 8.95-era table: a 13-, 9- or 5-byte footer, each tried in turn, as the SDK does. */
function readDelimited(s: Uint8Array, index: number): TeklaTable | null {
  const candidates: Array<[string, number]> = [];
  if (s.length >= 13 && s[s.length - 13] === 0 && endsWith(s, FOOT, s.length - 12) && endsWith(s, END, s.length - 4)) candidates.push(["connected", 13]);
  if (s.length >= 9 && s[s.length - 9] === 0 && endsWith(s, END, s.length - 4)) candidates.push(["keyed", 9]);
  if (s.length >= 5 && s[s.length - 5] === 0 && endsWith(s, END, s.length - 4)) candidates.push(["plain", 5]);
  for (const [, size] of candidates) {
    const t = readSection(s, index, size);
    if (t) return t;
  }
  return null;
}

/** The model's tables and header, from a .db1 file's bytes (gzip-wrapped or raw). Throws with a plain message when the framing is not one Tekla writes. */
export function readTeklaContainer(bytes: Uint8Array): TeklaContainer {
  const raw = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzip(bytes) : bytes;
  const head = readHeader(raw);
  const cuts: number[] = [];
  for (let at = indexOfMagic(raw, END, 0); at >= 0; at = indexOfMagic(raw, END, at + 4)) cuts.push(at + 4);
  if (cuts.length < 2) throw new Error("the Tekla database has no table delimiters");
  const tables: TeklaTable[] = [];
  for (let i = 1; i < cuts.length; i++) {
    const s = raw.subarray(cuts[i - 1], cuts[i]);
    const t = readDelimited(s, tables.length);
    if (!t) throw new Error(`table ${tables.length} of the Tekla database has an unknown layout`);
    tables.push(t);
  }
  const trailing = raw.subarray(cuts[cuts.length - 1]);
  if (trailing.length >= 5 && trailing[trailing.length - 5] === 0 && endsWith(trailing, FOOT, trailing.length - 4)) {
    const t = readSection(trailing, tables.length, 5);
    if (!t) throw new Error("the last Tekla table has an unknown layout");
    tables.push(t);
  } else {
    throw new Error("the Tekla database's last table has an unknown footer");
  }
  return { product: head.product, format: head.format, uuid: head.uuid, tables };
}
