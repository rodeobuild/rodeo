// SketchUp's location and shadow settings (Window > Shadows: the date and time the shadows are
// cast for, the time zone, and Add Location's city, country, latitude and longitude, and the north
// direction). They are read from the bytes of both containers: a classic file's CShadowInfo record
// (SketchUp 3 to 2020, found by its UTF-16 city string and the fixed fields after it) and a VFF
// file's shadow block (tags 26000 to 26016 inside model.dat, 2021 on). openskp reads the classic
// record only into its defaults, which it does not return, and it never reads the VFF block, so
// this reads them itself. A file that was never placed keeps SketchUp's Boulder (CO) default; it is
// read but not called placed.
//
// The north direction is stored as two numbers (sin θ, cos θ), θ being the angle of true north
// clockwise from the model's +Y (SketchUp's green axis, which is north in a new model), so θ is the
// atan2 of the first over the second. Both containers hold it that way. In openskp's provenance
// fixture the VFF record's first number is the same digits as the classic record's first field, and
// its second is the square root of one minus the first squared, to about 1e-10, which is the check
// for this reading. The sign has not been checked against a SketchUp save with a set north.

import { unzip } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** What a file's shadow settings say, in the units the file keeps them in (degrees, hours, radians). */
export interface SkpLocation {
  /** the container the record was read from */
  format: "classic" | "vff";
  /** degrees, north positive */
  latitude: number;
  /** degrees, east positive */
  longitude: number;
  /** the time zone's offset from UTC in hours, east positive (SketchUp keeps the standard offset) */
  timeZone: number;
  city: string;
  country: string;
  /** the shadow date and clock time as the file's own local calendar (its UTC fields are the local ones) */
  shadowTime: { year: number; month: number; day: number; hour: number; minute: number; second: number };
  /** whether the shadow time is in daylight saving */
  daylightSaving: boolean;
  /** true north's azimuth from the model's +Y axis, clockwise, degrees */
  northAzimuth: number;
  /** the Shadow Settings' light and dark percentages */
  lightPercent: number;
  darkPercent: number;
  /** whether all shading uses the sun alone ("Use sun for all shading") */
  useSunForAllShading: boolean;
  /**
   * whether Add Location placed the model: false where the location is SketchUp's own Boulder (CO)
   * default (the place every new model starts at), which is not one the user chose
   */
  placed: boolean;
}

/** SketchUp's default location, as its new models carry it, in both containers and in its older versions */
const SKETCHUP_DEFAULTS: readonly (readonly [number, number])[] = [
  [-105.2421, 40.0183],
  [-105.242139, 40.018309],
  [-105.283, 40.017],
  [0, 0],
];
/** how near, in degrees, a location must be to one of those defaults to count as one */
const DEFAULT_TOLERANCE = 0.001;

const DEG = 180 / Math.PI;
const UTF16_MARK = [0xff, 0xfe, 0xff];
const VFF_CONTAINER = 26000;
const VFF_FIRST = 26001;
const VFF_LAST = 26016;

/** The location and shadow settings a SketchUp file carries, or null when it has none it can read. */
export function readSkpLocation(bytes: Uint8Array): SkpLocation | null {
  // skp.wasm reads it once a program hands the module over (wasm.ts); the TypeScript below otherwise, and the same to the bit
  const loc = wasm.call(0, bytes);
  return loc === NO_WASM ? readSkpLocationTs(bytes) : (loc as SkpLocation | null);
}

/** readSkpLocation in TypeScript: the reader skp.wasm is checked against (skpWasm.check.ts). */
export function readSkpLocationTs(bytes: Uint8Array): SkpLocation | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // the shared header: the text "SketchUp Model", then the version such as "{26.2.0}"
  const head = utf16At(bytes, view, 0);
  if (!head || head[0] !== "SketchUp Model") return null;
  const version = utf16At(bytes, view, head[1]);
  // a file that holds a zip after its header is a VFF file (SketchUp 2021 on), whose records are model.dat;
  // one that doesn't is a classic archive. A damaged zip gives no VFF record and the classic scan follows.
  const zip = findZip(bytes, version ? version[1] : head[1]);
  if (zip >= 0) {
    try {
      const dat = unzip(bytes.subarray(zip)).get("model.dat");
      const found = dat ? vffLocation(dat()) : null;
      if (found) return found;
    } catch {
      // not a readable zip: read it as the classic archive it may be
    }
  }
  return classicLocation(bytes, view);
}

/** The zip's start (its first local file header) from `from` on, or -1. */
function findZip(bytes: Uint8Array, from: number): number {
  for (let i = from; i + 4 <= bytes.length; i++) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 3 && bytes[i + 3] === 4) return i;
  }
  return -1;
}

/** Where the UTF-16 marker's first byte sits from `from` on, or -1. */
function findMark(bytes: Uint8Array, from: number): number {
  for (let i = from; i + 3 <= bytes.length; i++) {
    if (bytes[i] === UTF16_MARK[0] && bytes[i + 1] === UTF16_MARK[1] && bytes[i + 2] === UTF16_MARK[2]) return i;
  }
  return -1;
}

/** A UTF-16LE string written as the classic archive writes it (marker, count byte or 0xFF then a 16-bit count), with where it ends. */
function utf16At(bytes: Uint8Array, view: DataView, pos: number): [string, number] | null {
  if (pos + 4 > bytes.length || bytes[pos] !== UTF16_MARK[0] || bytes[pos + 1] !== UTF16_MARK[1] || bytes[pos + 2] !== UTF16_MARK[2]) return null;
  let count = bytes[pos + 3];
  let p = pos + 4;
  if (count === 0xff) {
    if (p + 2 > bytes.length) return null;
    count = view.getUint16(p, true);
    p += 2;
    if (count === 0xffff) {
      if (p + 4 > bytes.length) return null;
      count = view.getUint32(p, true);
      p += 4;
    }
  }
  const end = p + 2 * count;
  if (end > bytes.length || count > 16384) return null;
  let text = "";
  for (let i = 0; i < count; i++) text += String.fromCharCode(view.getUint16(p + i * 2, true));
  return [text, end];
}

/**
 * The classic CShadowInfo record: a daylight-saving byte, then the shadow time (a u32 just before it),
 * then the city and country strings and the fixed fields. A candidate is taken only when every field
 * is in range, so a stray marker does not pass for the record.
 */
function classicLocation(bytes: Uint8Array, view: DataView): SkpLocation | null {
  for (let at = findMark(bytes, 0); at >= 0; at = findMark(bytes, at + 1)) {
    if (at < 5 || at + 70 > bytes.length) continue;
    const dst = bytes[at - 1];
    if (dst > 1) continue;
    const city = utf16At(bytes, view, at);
    if (!city || city[0].length > 128) continue;
    const country = utf16At(bytes, view, city[1]);
    if (!country || country[0].length > 128 || country[1] + 63 > bytes.length) continue;
    const e = country[1];
    const longitude = view.getFloat64(e, true);
    const latitude = view.getFloat64(e + 8, true);
    const timeZone = view.getFloat64(e + 16, true);
    // the first two of the north vector's three fields: the sine and the cosine of θ
    const sine = view.getFloat64(e + 24, true);
    const cosine = view.getFloat64(e + 32, true);
    const norm = Math.hypot(sine, cosine);
    const useSun = bytes[e + 60];
    const light = view.getUint32(e + 52, true);
    const dark = view.getUint32(e + 56, true);
    const valid =
      [longitude, latitude, timeZone, sine, cosine].every(Number.isFinite) &&
      longitude >= -180.5 && longitude <= 180.5 &&
      latitude >= -90.5 && latitude <= 90.5 &&
      timeZone >= -24.5 && timeZone <= 24.5 &&
      norm >= 0.99 && norm <= 1.01 &&
      bytes[e + 48] <= 1 && bytes[e + 49] <= 1 && bytes[e + 50] <= 1 && bytes[e + 51] <= 1 && useSun <= 1 &&
      light <= 100 && dark <= 100 && view.getUint16(e + 61, true) === 0;
    if (!valid) continue;
    return describe("classic", {
      time: view.getUint32(at - 5, true),
      daylightSaving: dst !== 0,
      city: city[0],
      country: country[0],
      longitude,
      latitude,
      timeZone,
      northAzimuth: Math.atan2(sine, cosine) * DEG,
      light,
      dark,
      useSun: useSun !== 0,
    });
  }
  return null;
}

/**
 * The VFF shadow block: a container (26000) of tagged records, each a u16 tag, a u32 length and its
 * payload. The container is found by its own header, and taken only when its records fill it exactly.
 */
function vffLocation(dat: Uint8Array): SkpLocation | null {
  const view = new DataView(dat.buffer, dat.byteOffset, dat.byteLength);
  for (let at = 0; at + 6 <= dat.length; at++) {
    if (view.getUint16(at, true) !== VFF_CONTAINER) continue;
    const size = view.getUint32(at + 2, true);
    const end = at + 6 + size;
    if (size < 16 || end > dat.length) continue;
    const fields = new Map<number, Uint8Array>();
    let p = at + 6;
    let ok = true;
    while (p + 6 <= end) {
      const tag = view.getUint16(p, true);
      const len = view.getUint32(p + 2, true);
      if (p + 6 + len > end || tag < VFF_FIRST || tag > VFF_LAST) {
        ok = false;
        break;
      }
      fields.set(tag, dat.subarray(p + 6, p + 6 + len));
      p += 6 + len;
    }
    if (!ok || p !== end || !fields.has(26005) || !fields.has(26006)) continue;
    const num = (tag: number, width: number): number | null => {
      const f = fields.get(tag);
      if (!f || f.length !== width) return null;
      const v = new DataView(f.buffer, f.byteOffset, f.byteLength);
      return width === 8 ? v.getFloat64(0, true) : width === 4 ? v.getUint32(0, true) : f[0];
    };
    const text = (tag: number): string => new TextDecoder().decode(fields.get(tag) ?? new Uint8Array());
    const north = fields.get(26008);
    if (!north || north.length !== 24) continue;
    const nv = new DataView(north.buffer, north.byteOffset, north.byteLength);
    const time = num(26001, 4);
    const longitude = num(26005, 8);
    const latitude = num(26006, 8);
    const timeZone = num(26007, 8) ?? 0;
    const light = num(26014, 4) ?? 0;
    const dark = num(26015, 4) ?? 0;
    const useSun = num(26016, 1) ?? 0;
    const dst = num(26002, 1) ?? 0;
    if (time === null || longitude === null || latitude === null) continue;
    if (![longitude, latitude, timeZone, nv.getFloat64(0, true), nv.getFloat64(8, true)].every(Number.isFinite)) continue;
    if (Math.abs(longitude) > 180.5 || Math.abs(latitude) > 90.5 || Math.abs(timeZone) > 24.5) continue;
    return describe("vff", {
      time,
      daylightSaving: dst !== 0,
      city: text(26003),
      country: text(26004),
      longitude,
      latitude,
      timeZone,
      northAzimuth: Math.atan2(nv.getFloat64(0, true), nv.getFloat64(8, true)) * DEG,
      light,
      dark,
      useSun: useSun !== 0,
    });
  }
  return null;
}

interface Raw {
  time: number;
  daylightSaving: boolean;
  city: string;
  country: string;
  longitude: number;
  latitude: number;
  timeZone: number;
  northAzimuth: number;
  light: number;
  dark: number;
  useSun: boolean;
}

function describe(format: "classic" | "vff", r: Raw): SkpLocation {
  const d = new Date(r.time * 1000);
  const placed = !SKETCHUP_DEFAULTS.some(([lon, lat]) => Math.abs(r.longitude - lon) <= DEFAULT_TOLERANCE && Math.abs(r.latitude - lat) <= DEFAULT_TOLERANCE);
  return {
    format,
    latitude: r.latitude,
    longitude: r.longitude,
    timeZone: r.timeZone,
    city: r.city,
    country: r.country,
    shadowTime: {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
    },
    daylightSaving: r.daylightSaving,
    northAzimuth: r.northAzimuth,
    lightPercent: r.light,
    darkPercent: r.dark,
    useSunForAllShading: r.useSun,
    placed,
  };
}

/**
 * The drawing's place on the Earth from a file's location: the model origin's latitude and longitude
 * and the angle of true north, which is how Rodeo's georeferencing places a drawing. Null where the
 * file was never placed.
 */
export function skpGeoreference(loc: SkpLocation): { latitude: number; longitude: number; north: number } | null {
  if (!loc.placed) return null;
  return { latitude: loc.latitude, longitude: loc.longitude, north: loc.northAzimuth };
}
