// Predefined CMaps: the code-to-CID tables that a composite font names by its /Encoding, such as
// 90ms-RKSJ-H (Japanese Shift-JIS) or UniJIS-UTF16-H. Adobe's files are read here as text, from
// web/public/cmaps/ (BSD-3-Clause, see LICENSE.md there), and only when a file uses one: a font
// with one is the only reader of them. Only the CMaps the public samples need ship (the Japan1 set in full, and
// for GB1 only the ranges one sample uses, see web/public/cmaps/LICENSE.md); a name not among them gives null, and
// the font reads as it did before. A collection's CID-to-Unicode table is the inverse of its Unicode CMap
// (UniJIS-UCS2-H for Japan1, UniGB-UCS2-H for GB1), a CID's preferred code point taking it (see preference).
//
// A code from a CMap is a key: its value plus 2^32 for each byte past the first, so a one-byte 0x20
// and a two-byte 0x0020 stay apart. rawOf gives the value back for a ToUnicode map, which is keyed by value.

/** the predefined CMaps Rodeo carries, by name */
export const PREDEFINED_CMAPS = ["90ms-RKSJ-H", "UniJIS-UTF16-H", "UniJIS-UCS2-H", "UniJIS-UTF32-H", "GBK-EUC-H", "UniGB-UCS2-H"] as const;

/** a predefined CMap as Rodeo reads it */
export interface CMap {
  /** the keys of a string's codes, read by the code space ranges (the shortest range each byte run fits) */
  codes(s: Uint8Array): number[];
  /** the CID a key maps to, 0 (notdef) when the CMap maps it to none */
  cid(key: number): number;
  /** every key the CMap maps, with its CID */
  entries(): Iterable<[number, number]>;
}

/** the value of a key, without its byte count */
export function rawOf(key: number): number {
  return key % 0x100000000;
}

/** a code's byte count, from its key */
export function bytesOf(key: number): number {
  return Math.floor(key / 0x100000000) + 1;
}

const BYTE_SPAN = 0x100000000;

/** a CMap's text parsed: its code space ranges and its CID ranges and characters */
export function parseCMap(text: string): CMap {
  const spaces: { lo: number[]; hi: number[] }[] = [];
  const cids = new Map<number, number>();
  const sections = (begin: string, end: string): string[] => {
    const out: string[] = [];
    let at = 0;
    for (;;) {
      const a = text.indexOf(begin, at);
      if (a < 0) return out;
      const b = text.indexOf(end, a);
      if (b < 0) return out;
      out.push(text.slice(a + begin.length, b));
      at = b + end.length;
    }
  };
  const bytesOfHex = (hex: string): number[] => {
    const out: number[] = [];
    for (let i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
    return out;
  };
  const keyOf = (bytes: number[]): number => bytes.reduce((v, b) => v * 256 + b, 0) + (bytes.length - 1) * BYTE_SPAN;
  for (const body of sections("begincodespacerange", "endcodespacerange")) {
    for (const m of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      // a range with no bytes at all (a lone hex digit) can't read a code: left out, so every code is a byte at least
      // (with it, a run that fits no range took no bytes and looped forever)
      const lo = bytesOfHex(m[1]);
      if (lo.length) spaces.push({ lo, hi: bytesOfHex(m[2]) });
    }
  }
  for (const body of sections("begincidrange", "endcidrange")) {
    for (const m of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s+(\d+)/g)) {
      const lo = bytesOfHex(m[1]);
      const hi = bytesOfHex(m[2]);
      if (lo.length !== hi.length || lo.length > 4) continue;
      const first = keyOf(lo);
      const last = keyOf(hi);
      const cid = Number(m[3]);
      // a range is capped at 65,536 codes, so a damaged one can't fill the map
      for (let k = first; k <= last && k - first < 0x10000; k++) cids.set(k, cid + (k - first));
    }
  }
  for (const body of sections("begincidchar", "endcidchar")) {
    for (const m of body.matchAll(/<([0-9A-Fa-f]+)>\s+(\d+)/g)) {
      const bytes = bytesOfHex(m[1]);
      if (bytes.length <= 4) cids.set(keyOf(bytes), Number(m[2]));
    }
  }
  // the shortest byte count first, as the spec reads codes: a byte run takes the shortest range that fits
  spaces.sort((a, b) => a.lo.length - b.lo.length);
  const fits = (bytes: number[], at: number, n: number): boolean => {
    for (const sp of spaces) {
      if (sp.lo.length !== n || at + n > bytes.length) continue;
      if (sp.lo.every((lo, k) => bytes[at + k] >= lo && bytes[at + k] <= sp.hi[k])) return true;
    }
    return false;
  };
  const shortest = spaces.length ? spaces[0].lo.length : 2;
  return {
    codes(s) {
      const bytes = Array.from(s);
      const out: number[] = [];
      let i = 0;
      while (i < bytes.length) {
        let n = shortest;
        for (let k = 1; k <= 4; k++) {
          if (fits(bytes, i, k)) {
            n = k;
            break;
          }
        }
        // a run that fits no range is read at the shortest length, so the rest of the string still lines up
        if (i + n > bytes.length) break;
        out.push(keyOf(bytes.slice(i, i + n)));
        i += n;
      }
      return out;
    },
    cid(key) {
      return cids.get(key) ?? 0;
    },
    entries() {
      return cids.entries();
    },
  };
}

/**
 * How much a code point is wanted for its CID: the compatibility ideographs and radicals (CJK Radicals
 * Supplement, Kangxi Radicals, the compatibility ideographs and forms) come last, so 日 is U+65E5, not
 * the radical U+2F47 that the same CID also has; within a class the lowest code point wins.
 */
function preference(u: number): number {
  const compat = (u >= 0x2e80 && u <= 0x2fdf) || (u >= 0xf900 && u <= 0xfaff) || (u >= 0xfe30 && u <= 0xfe4f);
  return (compat ? 0x100000 : 0) + u;
}

/**
 * A collection's CID-to-Unicode table: the inverse of its Unicode CMaps, a CID's preferred code point taking it
 * (see preference). A CID that no Unicode CMap names has no character. Japan1's set is UniJIS-UCS2-H and UniJIS-UTF32-H.
 */
export function japan1Unicode(unicodeMaps: CMap[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const m of unicodeMaps) {
    // a Unicode CMap's keys are the code points themselves, one byte span a byte past the first
    for (const [key, cid] of m.entries()) {
      if (cid === 0) continue;
      const u = rawOf(key);
      const have = out.get(cid);
      if (have === undefined || preference(u) < preference(have)) out.set(cid, u);
    }
  }
  return out;
}

/** The Unicode CMaps that give each CID of a character collection its character, by the collection's Ordering. */
const UNICODE_CMAPS: Readonly<Record<string, readonly string[]>> = {
  Japan1: ["UniJIS-UCS2-H", "UniJIS-UTF32-H"],
  GB1: ["UniGB-UCS2-H"],
};

/**
 * An embedded CMap stream's text as a CMap (a font's /Encoding that is a stream). With `usecmap` the stream takes
 * its code space, and the CIDs its own ranges leave out, from the predefined CMap it names; null when that CMap
 * is one Rodeo doesn't carry.
 */
export async function embeddedCMap(text: string): Promise<CMap | null> {
  const own = parseCMap(text);
  const use = /\/([A-Za-z0-9_\-]+)\s+usecmap/.exec(text);
  if (!use) return own;
  const base = await predefinedCMap(use[1]);
  if (!base) return null;
  return {
    codes: (s) => base.codes(s),
    cid: (key) => own.cid(key) || base.cid(key),
    entries: () => [...own.entries(), ...base.entries()],
  };
}

/**
 * Where the CMap files come from. A program with none has no predefined CMaps (each reads as absent, as a
 * missing file does); the editor sets its own with setCMapSource, fetching them beside the app (web/src/app/pdfCMapFiles.ts).
 */
let source: (name: string) => Promise<string | null> = async () => null;

/** Sets where CMap files come from (a Node check reads them from disk); a name's text or null. */
export function setCMapSource(fn: (name: string) => Promise<string | null>): void {
  source = fn;
  loaded.clear();
  loadedText.clear();
  collections.clear();
}

const loadedText = new Map<string, Promise<string | null>>();
const loaded = new Map<string, Promise<CMap | null>>();

/**
 * A predefined CMap file's text by name, as the source gives it, loaded on first use; null for a name Rodeo doesn't carry
 * or a file it can't fetch. (pdf.wasm asks for these by name and is given the texts.)
 */
export function predefinedCMapText(name: string): Promise<string | null> {
  if (!(PREDEFINED_CMAPS as readonly string[]).includes(name)) return Promise.resolve(null);
  let p = loadedText.get(name);
  if (!p) {
    p = source(name).then(
      (text) => text,
      () => null,
    );
    loadedText.set(name, p);
  }
  return p;
}

/** A predefined CMap by name, loaded on first use; null for a name Rodeo doesn't carry, or a file it can't fetch. */
export function predefinedCMap(name: string): Promise<CMap | null> {
  if (!(PREDEFINED_CMAPS as readonly string[]).includes(name)) return Promise.resolve(null);
  let p = loaded.get(name);
  if (!p) {
    p = predefinedCMapText(name).then((text) => (text === null ? null : parseCMap(text)));
    loaded.set(name, p);
  }
  return p;
}

const collections = new Map<string, Promise<Map<number, number> | null>>();

/**
 * The characters of a collection's CIDs (see japan1Unicode), by the Ordering a CIDSystemInfo names, loaded on first
 * use. Null for an ordering Rodeo carries no Unicode CMap for, or when none of its CMaps can be read.
 */
export function collectionCharacters(ordering: string): Promise<Map<number, number> | null> {
  const names = Object.prototype.hasOwnProperty.call(UNICODE_CMAPS, ordering) ? UNICODE_CMAPS[ordering] : undefined;
  if (!names) return Promise.resolve(null);
  let p = collections.get(ordering);
  if (!p) {
    p = Promise.all(names.map((n) => predefinedCMap(n))).then((all) => {
      const maps = all.filter((m): m is CMap => m !== null);
      return maps.length ? japan1Unicode(maps) : null;
    });
    collections.set(ordering, p);
  }
  return p;
}
