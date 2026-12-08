// The variable-length records of a LAS file that describe its points (ASPRS LAS 1.2 to 1.4): the
// classification lookup, the text area description and the extra bytes descriptions (user LASF_Spec),
// and the OGC WKT math transform (user LASF_Projection, record 2111). Each reader takes the record's data
// and returns what it names, or nothing it cannot read. Their record numbers and layouts are from the
// ASPRS specification; docs/formats/las.md says which public files each one was checked on.

/** One variable-length record (or extended one): its user ID, record ID and data. */
export interface VlrRecord {
  user: string;
  id: number;
  data: Uint8Array;
}

/** The classification lookup (LASF_Spec, record 0): 256 entries of 16 bytes, the code then a 15-byte name. */
export const CLASS_LOOKUP = 0;
/** The text area description (LASF_Spec, record 3): free text, as long as the record. */
export const TEXT_AREA = 3;
/** The extra bytes descriptions (LASF_Spec, record 4): one 192-byte entry per extra attribute. */
export const EXTRA_BYTES = 4;
/** The OGC math transform WKT (LASF_Projection, record 2111). */
export const MATH_WKT = 2111;

/** One extra attribute a point record carries past its standard fields, as its file describes it. */
export interface LasExtraByte {
  name: string;
  /** the data type (1 to 10 are the plain types; 11 to 30 are the types with a unit or a no-data value) */
  type: number;
  description: string;
  /** the scale and offset the value is stored with, for the first of its three values */
  scale: number;
  offset: number;
}

/** The text of `bytes` at `at`, up to `len` bytes, with its NUL and space padding taken off. */
export function vlrText(bytes: Uint8Array, at: number, len: number): string {
  let end = Math.min(bytes.length, at + len);
  while (end > at && (bytes[end - 1] === 0 || bytes[end - 1] === 32)) end--;
  return new TextDecoder().decode(bytes.subarray(at, end));
}

/** The classification names the file gives, by code (only the codes with a name). */
export function classLookup(data: Uint8Array): Map<number, string> {
  const names = new Map<number, string>();
  for (let at = 0; at + 16 <= data.length; at += 16) {
    const name = vlrText(data, at + 1, 15);
    if (name !== "") names.set(data[at], name);
  }
  return names;
}

/** The extra bytes descriptions: each entry's name, type, description and first scale and offset. */
export function extraBytesDescriptions(data: Uint8Array): LasExtraByte[] {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: LasExtraByte[] = [];
  for (let at = 0; at + 192 <= data.length; at += 192) {
    out.push({
      name: vlrText(data, at + 4, 32),
      type: data[at + 2],
      description: vlrText(data, at + 160, 32),
      scale: dv.getFloat64(at + 112, true),
      offset: dv.getFloat64(at + 136, true),
    });
  }
  return out;
}

/** The first length UNIT in a WKT text that is not an angle, as metres per unit and its name. */
export function wktLinearUnit(wkt: string): { m: number; name: string } | undefined {
  for (const u of wkt.matchAll(/(?:LENGTH)?UNIT\s*\[\s*"([^"]+)"\s*,\s*([0-9.eE+-]+)/g)) {
    if (/degree|radian|grad|arc|second|minute/i.test(u[1])) continue;
    const m = Number(u[2]);
    if (!(m > 0)) return undefined;
    return { m, name: /us survey/i.test(u[1]) ? "US survey feet" : /foot|feet/i.test(u[1]) ? "feet" : m === 1 ? "metres" : u[1] };
  }
  return undefined;
}
