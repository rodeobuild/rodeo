// Archicad project files from before Archicad 17 (.pln, .pla, .tpl), the container: what the file says of itself and where its
// sections are. These files don't start "ROF FDB " (pln.ts); they start "WW" (saved on Windows), "mm" (an Intel Mac) or "MM" (a
// PowerPC Mac), a u16, then the version times 1000 as a little-endian u32 (13003 is Archicad 13, 12001 Archicad 12, 6500
// Archicad 6.5) and the build number a little later. At 0x100 a section directory follows: the tag "lTlM" (stored as here,
// the four letters reversed), a u32 count, a u32, the directory's byte length (count x 16), then the entries from 0x110: u32 0,
// the section's four-letter tag stored reversed ("RESU" for USER), its offset and its length. Each section opens with "gBlM",
// its tag again and eight zero bytes, and ends with "dElM" and twelve zero bytes. Its contents are stored one of three ways,
// told by their first eight bytes: as they are; zlib-compressed (3e 9a, two bytes, "zip" 01, then a zlib stream, then ff "ZIP"
// a4 a5 9d 3c); or enciphered (3e 9a "crypt" 01, then frames of 7f 7f, a byte count and 16 bytes, then ff "CRYPT" 9d 3c).
// The enciphered sections are the model's: PLAN, the floor plan's database, and the "##" databases (sections, elevations,
// details, worksheets and layouts, numbered ##01 on). Archicad enciphers them in files saved by a trial copy ("files written in
// the trial version are encrypted and can only be opened with the same copy of ARCHICAD, on the computer on which they were
// created", Graphisoft's help); the cipher works on 8-byte blocks of the compressed contents, and the key isn't in the file. Rodeo
// doesn't open those sections. Checked on an Archicad 13 file saved on a Mac (the reported file; its contents are not quoted).

import type { ReadRange } from "./pln.ts";

export type LegacyPlatform = "Windows" | "Mac" | "PowerPC Mac";

/** How a section's contents are kept: as they are, zlib-compressed, or enciphered (a trial copy's file). */
export type LegacyStored = "plain" | "zip" | "crypt";

export interface LegacySection {
  /** the four-letter tag as it reads ("PLAN", "ATTR", "##" and a u16 number for the view databases) */
  readonly tag: string;
  readonly offset: number;
  readonly length: number;
  readonly stored: LegacyStored;
}

export interface LegacyHead {
  readonly platform: LegacyPlatform;
  /** the Archicad version that saved the file (13, 12, 6.5…) */
  readonly version: number;
  /** the stored version word (13003) */
  readonly versionWord: number;
  /** the sections the directory lists, in its order; empty when the file keeps no directory where Archicad 13's is */
  readonly sections: readonly LegacySection[];
}

const PLATFORM: Record<string, LegacyPlatform> = { WW: "Windows", mm: "Mac", MM: "PowerPC Mac" };

const u32 = (b: Uint8Array, at: number): number => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
const ascii = (b: Uint8Array, from: number, to: number): string => String.fromCharCode(...b.subarray(from, to));

/** The version an Archicad file from before 17 says it was saved by (13, 12, 6.5), from its first 8 bytes; null when they aren't such a file's. */
export function legacyVersion(head: Uint8Array): number | null {
  if (head.length < 8 || !PLATFORM[ascii(head, 0, 2)]) return null;
  const stored = u32(head, 4);
  if (stored < 4000 || stored >= 17000) return null;
  const major = Math.floor(stored / 1000);
  const minor = Math.floor((stored % 1000) / 100);
  return minor ? major + minor / 10 : major;
}

/** How the section whose contents start with `first` (its bytes after the 16-byte section header) keeps them. */
export function storedAs(first: Uint8Array): LegacyStored {
  if (first.length >= 8 && first[0] === 0x3e && first[1] === 0x9a) {
    if (ascii(first, 2, 8) === "crypt\x01") return "crypt";
    if (ascii(first, 4, 8) === "zip\x01") return "zip";
  }
  return "plain";
}

/** What an Archicad file from before 17 says of itself and its sections, read by ranges; null when it isn't one. */
export async function readLegacyHead(read: ReadRange): Promise<LegacyHead | null> {
  const head = await read(0, 0x110);
  const version = legacyVersion(head);
  if (version === null) return null;
  const platform = PLATFORM[ascii(head, 0, 2)];
  const sections: LegacySection[] = [];
  if (head.length >= 0x110 && ascii(head, 0x100, 0x104) === "lTlM") {
    const count = u32(head, 0x104);
    if (count > 0 && count < 4096) {
      const dir = await read(0x110, count * 16);
      for (let k = 0; k + 16 <= dir.length; k += 16) {
        const offset = u32(dir, k + 8);
        const length = u32(dir, k + 12);
        if (!offset || length < 32) continue;
        const tag = ascii(dir, k + 4, k + 8).split("").reverse().join("");
        const top = await read(offset, 24);
        if (ascii(top, 0, 4) !== "gBlM") continue;
        sections.push({ tag, offset, length, stored: storedAs(top.subarray(16)) });
      }
    }
  }
  return { platform, version, versionWord: u32(head, 4), sections };
}

/** True when the file keeps its model enciphered, as a trial copy of Archicad saves it: the floor plan's section is "crypt". */
export function isTrialLocked(h: LegacyHead): boolean {
  return h.sections.some((s) => s.tag === "PLAN" && s.stored === "crypt");
}
