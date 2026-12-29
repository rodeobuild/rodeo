// Saving for Vectorworks 2008 (VW13, format 146): the inverse of legacy2008.ts's reader, built on write2010.ts (the
// same record converters, with the 2010 body converters and the 2010 walk, the 2013 narrow records). It differs from
// 2010 only where the 2008 saves do, as measured on the eleven public 2008 saves (FORMAT.md §1.1b):
//
//   layer     628 bytes, not 692. Name, visibility, scale and kind at 2010's offsets. After the kind (record +0x22f to
//             +0x273), the bytes are the ones the eleven layers show constant, +0x272 and +0x273 as 0x59 and 0x40 (the
//             f64 100 that ends the record), and the rest zero: the bytes that vary across the layers are not understood.
//   classes   108 bytes, as 2010 (the same converter).
//   lines     no dash table. Every drawable's style is saved solid and counted in a note, and the line types (96) are
//             left out with the counts; 2008's dash entries (688 bytes) are not understood, so none is written.
//   header    the settings block of the eleven saves: the per-byte mode of their header and settings (0x94 + 0x858
//             bytes), with the serial and the version names cleared; format 146 at 0x36, VW13.0.1 VW13.0.1 at 0x0e,
//             build 88670, and the units as the file's own.
//
// Nothing else differs from 2010 in the eleven: the drawables' attribute blocks and plan boxes, the one-line texts,
// the groups and the lists are read and written the same way. The 2010 writer's notes say what was left out.
//
// Not checked: whether Vectorworks 2008 reads these files. The notes say so, as the 2010 writer's do.

import { concat, setU32, setU32be } from "./bytes.ts";
import { sizeField } from "./fileSize.ts";
import { readContainer } from "./container.ts";
import { body13, cutRecords18, dropNotes, groupNotes, putUnits, unitsOf } from "./write2016.ts";
import { type Layout10, recordsForLayout, type Written2010 } from "./write2010.ts";
import { fileYear, recordsForYear } from "./yearExport.ts";

/** the 2008 layer body (from +0x28): 628 bytes less the 0x28-byte header */
const LAYER_BODY_08 = 0x274 - 0x28;
/** the 2013 layer body's offsets the 2008 one takes its bytes from (the 2010 mapping, layer10) */
const H13 = 0x28;
/** the 2008 layer's kind byte (record +0x22e) and what follows it (record +0x22f to +0x273): the constant tail */
const TAIL_AT = 0x22f - H13;
/** record +0x272 and +0x273 (the end of the record): the bytes the eleven layers hold, 0x59 0x40 (the f64 100) */
const TAIL_END = [0x59, 0x40];

/**
 * A 2018+ layer (through write2016's body13) as a 2008 body of 588 bytes: the 2010 mapping (the first 16 bytes as they
 * are, then the rest 8 bytes earlier, as layer10 gives it), the bytes after the kind as the eleven layers show them, and
 * null for a sheet layer (kind 2), which the 2008 reader doesn't read.
 */
export function layer08(B: Uint8Array): Uint8Array | null {
  const b = body13(31, B);
  if (b === null) return null;
  if (b[0x236 - H13] === 2) return null;
  const out = new Uint8Array(LAYER_BODY_08);
  out.set(b.subarray(0, 0x10), 0);
  out.set(b.subarray(0x18, 0x18 + LAYER_BODY_08 - 0x10), 0x10);
  out.fill(0, TAIL_AT);
  out.set(TAIL_END, LAYER_BODY_08 - TAIL_END.length);
  return out;
}

/** The 2008 layout: 2010's converters with layer08 and no dash table entries (every line style saved solid). */
export const LAYOUT_2008: Layout10 = { year: 2008, maxLines: 0, layer: layer08 };

/** The records of a drawing as Vectorworks 2008 records, with what was left out and grouped, and the saved-solid count. */
export function recordsFor2008(records: readonly Uint8Array[]): Written2010 {
  return recordsForLayout(records, LAYOUT_2008);
}

/** The 2008 header template: the settings block of the eleven public 2008 saves (their per-byte mode), serial and version names cleared. */
const TEMPLATE_08 =
  "AAAIWAAAAAAAAACUACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFZlY3RvcldvcmtzAA0A" +
  "ASADAAECAAAAAVpeAAF7wgAACZYAAJRyAABCVUlMRDogODg2NzAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAFgIAAAAAAAA/nrxFgAgAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA////////7///////" +
  "///vf////////+9/////////7/+8cPEWUnbxFv//AgUAAAAAAAAACA8iAgAAAAAAAAgPIgIAAABJO0ctSf3vP/gf39k0/9w/" +
  "KlHeqECSCcBIAAAAAAAAAAAAAADvA6kFhY+ZH7UhNED+HLsfQ/srQAEAAQABAAAAAAAAAAAAIUAAAAAAAAAmQEk7Ry1J/e8/" +
  "AAAAAAAAAAAAAPA/F8dxHMdxfD9oL6G9hPZCPwIADUZlZXQgJiBJbmNoZXNuIGkGZSBkcgEiAAAAAAAAAAABJwAAAAAAAAAA" +
  "AS0AAAAAAAAAAAwABiBzcSBmdAAAAAAAAACQAAAABiBjdSBmdAAAAAAAAADABgAAAwAAAIYAAwAAAAMAAAADAAAAAgALU3F1" +
  "YXJlIEZlZXQAAAAAAAAAAAAABiBzcSBmdAAAAAAAAAADAAAACkN1YmljIEZlZXQAAAAAAAAAAAAAAAYgY3UgZnQAAAAAAAAA" +
  "AwAAAAEBAQEAAQAAAAAIALxw8RYBAAAAHIQAAAAAAAAAAAIAAAAGAAAAAAAAAAAAAAAAAAEBAAEBAQAB4nPxFgAAAAAAAOA/" +
  "//9IAEgAAQBRdWlja0RyYXcgM0QgSW50ZXJhY3RpdmUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAARoDxFgAAAABmZmZmZmY5QAAAAAAAAAAAAAAAAAAAAAAAAAtNaWxsaW1l" +
  "dGVyc2Vz/K8xFQsAAAACbW0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAYgc3EgbW0AAAAAAAAAAQAAAAYgY3UgbW0A" +
  "AAAAAAAAAQAAAAAAAABBAAAAAAADAAAAAwAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAGZmZmZmZglAZmZmZmZmCUAAAAAAAAAAAGZmZmZmZilA" +
  "ZmZmZmZmKUAAAQAAAAAAAAAAAAABAQAAAAAAAAAAAAABAQEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEA" +
  "AQAAAAIAAAABAkgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA8D8CAAAAAwAAAAEAAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AABmZmZmZmY5QAAAAAAAAAAAAAABAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAA" +
  "ZmZmZmZmCUBmZmZmZmYJQGZmZmZmZilAZmZmZmZmKUAAAAAAAAAAAAABZGQBAQEAAAAAAAEBAAAAAAAAAAAAAAAAAAAAAAAA" +
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";

/** the header and settings block of a 2008 save (0x94 + 0x858 bytes), decoded once */
function template08(): Uint8Array {
  const s = atob(TEMPLATE_08);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** A big-endian u16 at `at`. */
function setU16be(b: Uint8Array, at: number, v: number): void {
  b[at] = v >> 8;
  b[at + 1] = v & 0xff;
}

/** the build number the eleven saves carry (88670) */
const BUILD_08 = 88670;

/** The 2008 header: the template with its version names, format 146, build and units set. */
function header08(units: string): Uint8Array {
  const h = template08();
  setU32be(h, 0, 0x858);
  setU32be(h, 8, 0x94);
  setU32(h, 0x94, 0x858);
  h.fill(0, 0x0e, 0x2e);
  h.set(new TextEncoder().encode("VW13.0.1 VW13.0.1"), 0x0e);
  setU16be(h, 0x36, 146);
  setU32be(h, 0x50, BUILD_08);
  h.fill(0, 0x62, 0x8e);
  h.set(new TextEncoder().encode(`BUILD: ${BUILD_08}`), 0x62);
  putUnits(h, 0x178, unitsOf(units));
  return h;
}

/** The notes of a 2008 save: what the converters grouped and left out, the styles saved solid, and that the header is unchecked. */
function notesFor2008(done: Written2010): string[] {
  const notes = [...groupNotes(done.grouped), ...dropNotes(done.dropped, 2008)];
  if (done.solid > 0) {
    notes.push(`${done.solid} line ${done.solid === 1 ? "style was" : "styles were"} saved solid: Vectorworks 2008's dash table is not written`);
  }
  notes.push("Vectorworks 2008 may not read this file: its header is not checked against a 2008 save");
  return notes;
}

/** A .vwx in the 2021 layout as Vectorworks 2008 saves one: the records of 2008's layout, uncompressed, and the notes. */
export function writeFor2008(bytes: Uint8Array): { bytes: Uint8Array; notes: string[] } {
  const c = readContainer(bytes);
  // as writeFor2010: a newer drawing is stepped down to the 2021 layout first
  const from = fileYear(bytes) ?? 2021;
  const recs = from > 2021 ? recordsForYear(cutRecords18(c.raw), from, 2021) : cutRecords18(c.raw);
  const done = recordsFor2008(recs);
  const out = concat([header08(c.units), ...done.records]);
  setU32be(out, 0x54, sizeField(out.length));
  return { bytes: out, notes: notesFor2008(done) };
}
