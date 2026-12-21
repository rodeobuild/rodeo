// The small DWG sections that hold a drawing's history and settings, decoded as the Open Design Alliance's
// "Open Design Specification for .dwg files" (v5.4.1) gives them: AcDb:AuxHeader (section 27), AcDb:Template
// (section 22), AcDb:FileDepList (section 17) and AcDb:ObjFreeSpace (section 21, with the 89-byte form that the
// ODA's 5.4.2 text adds). AcDb:XrefManifest is in no ODA text; its layout is read from the one public file
// that has it. Each reader returns undefined, rather than throwing, when the bytes do not hold the layout it
// expects, so a drawing with a section that reads oddly still opens.
import { NO_WASM } from "@rodeo.build/format";
import { decodeLatin1Routed } from "./decodeLatin1Route.ts";
import { wasm } from "./wasm.ts";

/** The save count and the times the AuxHeader gives (section 27: RL at 7 and 103, TD at 63 and 71, RL at 79). */
export interface DwgAuxTimes {
  /** the number of saves, starting at 1; the file holds it twice (at 7 and at 103) and both read the same */
  readonly saves: number;
  /** TDCREATE, as an ISO time (local or UTC is not settled; the Z is nominal) */
  readonly created: string;
  /** TDUPDATE, as an ISO time on the same clock: the last save */
  readonly updated: string;
  /** HANDSEED, the next handle to give out (absent when the file writes -1) */
  readonly handleSeed?: number;
}

/** One file the drawing depends on (section 17, one entry of the file list). */
export interface DwgFileDep {
  /** the full file name as the drawing names it */
  readonly name: string;
  /** the path the file was found at when the drawing was saved (empty when it was not found) */
  readonly found: string;
  /** the feature that uses the file: "Acad:Text" (a font), "Acad:Image", "Acad:XRef", "Acad:PlotConfig" or "Acad:PlotStyle" */
  readonly feature: string;
  /** seconds since 1 January 1980 when the file was last written, as the file gives it (-1 when unknown) */
  readonly timestamp: number;
  /** the file's size in bytes */
  readonly size: number;
  /** whether the file changes what is drawn (1 in the file) */
  readonly affectsGraphics: boolean;
  /** how many entries of the drawing use the file */
  readonly references: number;
}

/** The Julian day number of 1 January 1970 (the Unix epoch) at noon, and a day in milliseconds. */
const UNIX_EPOCH_JDN = 2440588;
const DAY_MS = 86400000;
/** The seconds from 1 January 1970 to 1 January 1980, the base of FileDepList's timestamps. */
const SECONDS_1970_TO_1980 = 315532800;

/**
 * A TD (ODA section 1): a Julian day number (RL) then the milliseconds since midnight (RL), read as if UTC. The day number
 * is the civil day whose noon it counts, so the day starts at the number less half a day. Undefined when the day or
 * the milliseconds are out of range.
 */
function timeOf(dv: DataView, at: number): string | undefined {
  const jdn = dv.getInt32(at, true);
  const ms = dv.getInt32(at + 4, true);
  if (jdn < 2400000 || jdn > 2600000 || ms < 0 || ms >= DAY_MS) return undefined;
  return new Date((jdn - UNIX_EPOCH_JDN) * DAY_MS + ms).toISOString();
}

/**
 * The save count, the creation and update times and the handle seed of AcDb:AuxHeader (ODA section 27), in either of
 * the two layouts the public files hold: the spec's (save count at 7 and again at 103, TDCREATE at 63, TDUPDATE at 71,
 * HANDSEED at 79), which every R2004 to R2013 file and LibreDWG's April 2018 R2018 files have, and a later R2018 one
 * whose fields sit further on (save count at 9 and again at 109, the times at 69 and 77, HANDSEED at 85), which five
 * R2018 files written by AutoCAD and ODA have: their HANDSEED there is the object map's last handle plus one, and their
 * TDUPDATE is ObjFreeSpace's time. Both are 129 bytes in R2018. Undefined when neither layout holds times.
 */
export function auxTimesOf(aux: Uint8Array): DwgAuxTimes | undefined {
  if (aux.length < 87) return undefined;
  const dv = new DataView(aux.buffer, aux.byteOffset, aux.byteLength);
  const read = (savesAt: number, timesAt: number, seedAt: number): DwgAuxTimes | undefined => {
    const saves = dv.getInt32(savesAt, true);
    const created = timeOf(dv, timesAt);
    const updated = timeOf(dv, timesAt + 8);
    if (saves < 1 || saves > 1000000 || created === undefined || updated === undefined) return undefined;
    const seed = dv.getInt32(seedAt, true);
    return { saves, created, updated, handleSeed: seed >= 0 ? seed : undefined };
  };
  const spec = read(7, 63, 79);
  if (spec || aux.length < 113) return spec;
  // the later R2018 layout: taken only when its two save counts agree, as the spec's two do
  return dv.getInt32(9, true) === dv.getInt32(109, true) ? read(9, 69, 85) : undefined;
}

/**
 * The $MEASUREMENT of AcDb:Template (ODA section 22): the last 16-bit value, 0 English and 1 metric. The section is
 * 4 bytes before 2007 and 6 from 2007 on (the spec's description length and its MEASUREMENT; the 2007-on file has
 * one more leading 16-bit value that this reader does not name: 1 in the 2007-on samples, 0 in the 2004 and 2018 ones). Undefined for any other size or
 * a value that is neither 0 nor 1.
 */
export function templateMeasurement(template: Uint8Array): number | undefined {
  if (template.length !== 4 && template.length !== 6) return undefined;
  const value = new DataView(template.buffer, template.byteOffset, template.byteLength).getUint16(template.length - 2, true);
  return value === 0 || value === 1 ? value : undefined;
}

/**
 * The file list of AcDb:FileDepList (ODA section 17). Its strings are 32-bit lengths then bytes: in 8-bit text
 * before 2007, in UTF-16 from 2007 (the length is then in bytes). Undefined when the list does not read to its
 * end, so a damaged list is left out rather than read wrong.
 */
export function fileDepsOf(list: Uint8Array, version: number): DwgFileDep[] | undefined {
  const dv = new DataView(list.buffer, list.byteOffset, list.byteLength);
  const wide = version >= 1021;
  // windows-1252 as browsers decode it (Node's TextDecoder gives control characters for 0x80 to 0x9f)
  const decoder: { decode(b: Uint8Array): string } = wide ? new TextDecoder("utf-16le") : { decode: (b) => decodeLatin1Routed(b) };
  let at = 0;
  const need = (n: number): void => {
    if (at + n > list.length) throw new RangeError("the file list runs past its end");
  };
  const int32 = (): number => {
    need(4);
    const v = dv.getInt32(at, true);
    at += 4;
    return v;
  };
  const text = (): string => {
    const n = int32();
    if (n < 0) throw new RangeError("a negative string length");
    need(n);
    const s = decoder.decode(list.subarray(at, at + n));
    at += n;
    return s;
  };
  try {
    const features: string[] = [];
    const featureCount = int32();
    if (featureCount < 0 || featureCount > 1000) return undefined;
    for (let i = 0; i < featureCount; i++) features.push(text());
    const count = int32();
    if (count < 0 || count > 100000) return undefined;
    const out: DwgFileDep[] = [];
    for (let i = 0; i < count; i++) {
      const name = text();
      const found = text();
      text(); // the fingerprint GUID (xrefs only)
      text(); // the version GUID (xrefs only)
      const feature = int32();
      const timestamp = int32();
      const size = int32();
      need(2);
      const graphics = dv.getInt16(at, true);
      at += 2;
      const references = int32();
      out.push({
        name,
        found,
        feature: features[feature] ?? `feature ${feature}`,
        timestamp,
        size,
        affectsGraphics: graphics === 1,
        references,
      });
    }
    return at === list.length ? out : undefined;
  } catch {
    return undefined;
  }
}

/** The seconds in a FileDepList timestamp as a date (UTC), for a timestamp of -1 or less undefined. */
export function timestampDate(seconds: number): string | undefined {
  const iso = wasm.call(103, [seconds]);
  return iso === NO_WASM ? timestampDateTs(seconds) : (iso as string | undefined);
}

/** timestampDate in TypeScript (the module's op 103 gives the same text; it is the fallback). */
export function timestampDateTs(seconds: number): string | undefined {
  if (seconds < 0) return undefined;
  return new Date((seconds + SECONDS_1970_TO_1980) * 1000).toISOString();
}

/**
 * AcDb:ObjFreeSpace (ODA section 21), in the 53-byte form of R2004 and R2007 (ODA 21.1) or the 89-byte form of R2010
 * on (ODA 21.2, from the ODA's 5.4.2 text). Both forms hold the update time as a Julian day and milliseconds, then a
 * count byte of 4 and four 64-bit values (the ODA names them max32, max64, maxtbl and maxrl); the 89-byte form widens
 * the two words before the time to 64 bits, has no objects offset, and writes each of the four values in 16 bytes
 * (the value, then 8 zero bytes), read here as eight. Undefined when the section is neither length, or its count byte
 * is not 4.
 */
export interface DwgObjFreeSpace {
  /** the length the section has: 53 (R2004 and R2007) or 89 (R2010 on) */
  readonly form: 53 | 89;
  /** the update time, as an ISO time read as UTC: the same instant as AuxHeader's TDUPDATE on the files that have one at the 27 layout */
  readonly updated?: string;
  /**
   * the approximate number of handles (the ODA's "number of handles"), the UInt64 at 8 of the 89-byte form. Not set for
   * the 53-byte form: its word at 4 is not a count on 43 of the 44 public files that have the section (see dwg.md)
   */
  readonly approxHandles?: number;
  /** the 53-byte form's offset of the objects section: 0 on every public sample (the ODA says 0 since R2000) */
  readonly objectsOffset?: number;
  /** the 64-bit value at 0 of the 89-byte form (the ODA writes 0; four public files hold another value, see dwg.md) */
  readonly lead?: number;
  /** the count byte that gives how many 64-bit values follow (4 in every sample) */
  readonly count: number;
  /**
   * the 64-bit values after the count byte, as the ODA lists them: four in the 53-byte form (0x32, 0x64, 0x200, 0xFFFFFFFF
   * on every sample), eight in the 89-byte form (each value followed by its high half, 0 on every sample)
   */
  readonly values: readonly number[];
}

/** A 64-bit little-endian value as a number, exact below 2^53 (larger values are read to the nearest number). */
function u64Of(dv: DataView, at: number): number {
  return dv.getUint32(at + 4, true) * 2 ** 32 + dv.getUint32(at, true);
}

/** The fields of AcDb:ObjFreeSpace in either of its forms (see DwgObjFreeSpace). Undefined for any other length or count. */
export function objFreeSpaceOf(section: Uint8Array): DwgObjFreeSpace | undefined {
  if (section.length !== 53 && section.length !== 89) return undefined;
  const dv = new DataView(section.buffer, section.byteOffset, section.byteLength);
  const wide = section.length === 89;
  const count = dv.getUint8(wide ? 24 : 20);
  if (count !== 4) return undefined;
  const values: number[] = [];
  const first = wide ? 25 : 21;
  for (let at = first; at + 8 <= section.length; at += 8) values.push(u64Of(dv, at));
  const updated = timeOf(dv, wide ? 16 : 8);
  if (wide) {
    return { form: 89, updated, approxHandles: u64Of(dv, 8), lead: u64Of(dv, 0), count, values };
  }
  return { form: 53, updated, objectsOffset: dv.getUint32(16, true), count, values };
}

/** One text style or other record the drawing's XrefManifest lists (its "xrefs" entries). */
export interface DwgXrefEntry {
  /** the "path" the entry gives, a font or file name as the file has it (TXT, txt in the one public sample) */
  readonly path: string;
  /** the handle of the record, read from the hex text the file gives it */
  readonly handle: number;
  /** the DXF-style class name of the record (AcDbTextStyleTableRecord in the sample) */
  readonly class: string;
}

/**
 * AcDb:XrefManifest: an 8-byte length (the text's byte count, as a 64-bit value) then UTF-8 JSON, with "xrefs" (a list
 * of entries), "version" and "wasFullSave". ODA's text does not describe this section; the layout is read from the one
 * public file that has it (AC1021/block_acad2027.dwg, 329 bytes). Undefined when the length or the JSON do not hold
 * that shape, so a damaged manifest is left out.
 */
export interface DwgXrefManifest {
  readonly version: string;
  /** the file's "wasFullSave" text as a flag ("true" or "false"), undefined when the text is neither */
  readonly wasFullSave?: boolean;
  readonly xrefs: readonly DwgXrefEntry[];
}

export function xrefManifestOf(section: Uint8Array): DwgXrefManifest | undefined {
  if (section.length < 8) return undefined;
  const dv = new DataView(section.buffer, section.byteOffset, section.byteLength);
  if (u64Of(dv, 0) !== section.length - 8) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(section.subarray(8)));
  } catch {
    return undefined;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const o = data as Record<string, unknown>;
  if (typeof o.version !== "string" || !Array.isArray(o.xrefs)) return undefined;
  const xrefs: DwgXrefEntry[] = [];
  for (const x of o.xrefs) {
    if (typeof x !== "object" || x === null) return undefined;
    const e = x as Record<string, unknown>;
    if (typeof e.path !== "string" || typeof e.class !== "string" || typeof e.handle !== "string" || !/^[0-9A-Fa-f]+$/.test(e.handle)) return undefined;
    xrefs.push({ path: e.path, handle: parseInt(e.handle, 16), class: e.class });
  }
  const saved = o.wasFullSave;
  return { version: o.version, wasFullSave: saved === "true" ? true : saved === "false" ? false : undefined, xrefs };
}
