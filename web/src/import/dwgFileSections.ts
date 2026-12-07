// The small DWG sections that hold a drawing's history and settings, decoded as the Open Design Alliance's
// "Open Design Specification for .dwg files" (v5.4.1) gives them: AcDb:AuxHeader (section 27), AcDb:Template
// (section 22) and AcDb:FileDepList (section 17). Each reader returns undefined, rather than throwing, when the
// bytes do not hold the layout it expects, so a drawing with a section that reads oddly still opens.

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
 * The save count, the creation and update times and the handle seed of AcDb:AuxHeader (ODA section 27). The
 * fields are at the offsets the spec gives for the releases before 2018 and for 2018 (the same 123 bytes, with
 * 6 more at the end from 2018 on). Undefined when the section is too short or its times are not times.
 */
export function auxTimesOf(aux: Uint8Array): DwgAuxTimes | undefined {
  if (aux.length < 87) return undefined;
  const dv = new DataView(aux.buffer, aux.byteOffset, aux.byteLength);
  const saves = dv.getInt32(7, true);
  const created = timeOf(dv, 63);
  const updated = timeOf(dv, 71);
  if (saves < 1 || saves > 1000000 || created === undefined || updated === undefined) return undefined;
  const seed = dv.getInt32(79, true);
  return { saves, created, updated, handleSeed: seed >= 0 ? seed : undefined };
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
  const decoder = new TextDecoder(wide ? "utf-16le" : "windows-1252");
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
  if (seconds < 0) return undefined;
  return new Date((seconds + SECONDS_1970_TO_1980) * 1000).toISOString();
}
