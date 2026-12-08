// Checks SketchUp's location and shadow settings reader (skpGeo.ts) under Node. Run from web/:
//   npx tsx packages/skp/src/skpGeo.check.ts
// Built here, with no files needed: a classic file from openskp's writer, its location doubles set in
// place and read back, so the classic reader is checked against bytes whose values are known; a VFF file built in the check (a zip of
// model.dat around the shadow block, with a stray record that looks like its tag and is not), read
// back; a SketchUp file openskp's writer gives the Boulder default, read as not placed; and the
// parse of both through parseSkp. With SKP_DIR set to a folder of .skp files (the same public
// corpus as skp.check.ts) each file is read and printed as one row: its container, shadow time,
// city, latitude, longitude, time zone, north azimuth and whether it was placed. The known files
// named there are checked against the values their own records give.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { create, createVff } from "openskp";
import { parseSkp } from "./read.ts";
import { readSkpLocation, skpGeoreference, type SkpLocation } from "./skpGeo.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const DEG = 180 / Math.PI;

/** UTF-16LE text as the classic archive writes it: the marker, a count byte, the code units. */
function utf16(text: string): number[] {
  const out = [0xff, 0xfe, 0xff, text.length];
  for (const ch of text) out.push(ch.charCodeAt(0) & 0xff, ch.charCodeAt(0) >> 8);
  return out;
}

/** the file's bytes with one 8-byte double written at each offset */
function putDouble(bytes: Uint8Array, at: number, value: number): void {
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setFloat64(at, value, true);
}

// ---- a classic file: openskp's writer's, with its location set ----------------------------

const blank = create();
blank.addFace([
  [0, 0, 0],
  [10, 0, 0],
  [10, 10, 0],
]);
const classicBytes = blank.toBytes();
// the blank classic document's shadow record has an empty city and an empty country, each a marker and a
// zero count; the record's doubles follow the country's string. The doubles are rewritten in place, so no
// byte moves and the file's own offsets stay true.
const emptyPair = [0xff, 0xfe, 0xff, 0x00, 0xff, 0xfe, 0xff, 0x00];
let at = -1;
for (let i = 0; i + emptyPair.length <= classicBytes.length && at < 0; i++) {
  if (emptyPair.every((b, k) => classicBytes[i + k] === b)) at = i;
}
check(at > 0, "the blank classic file has an empty city and country to write its location after");
const classic = new Uint8Array(classicBytes);
const doubles = at + emptyPair.length;
const angle = 0.1;
putDouble(classic, doubles, -3.7038); // longitude
putDouble(classic, doubles + 8, 40.4168); // latitude
putDouble(classic, doubles + 16, 1); // time zone: one hour east
putDouble(classic, doubles + 24, Math.sin(angle)); // the north vector's first field: the sine
putDouble(classic, doubles + 32, Math.cos(angle)); // and its second: the cosine

const fromClassic = readSkpLocation(classic);
check(fromClassic !== null, "a classic file's written location is read");
if (fromClassic) {
  check(fromClassic.format === "classic", "the classic record is read from a classic file");
  check(Math.abs(fromClassic.latitude - 40.4168) < 1e-12 && Math.abs(fromClassic.longitude + 3.7038) < 1e-12, "latitude and longitude read exactly");
  check(fromClassic.timeZone === 1, "the time zone read as written");
  check(Math.abs(fromClassic.northAzimuth - angle * DEG) < 1e-9, `the north azimuth is theta from the sine and cosine (${fromClassic.northAzimuth.toFixed(4)} degrees)`);
  check(fromClassic.placed, "a location away from SketchUp's default is placed");
  const g = skpGeoreference(fromClassic);
  check(g !== null && g.latitude === fromClassic.latitude && g.north === fromClassic.northAzimuth, "the georeference takes the latitude, longitude and north");
}

// ---- a VFF file, built in code: a stored zip whose model.dat holds the shadow container -------

/** TLV record: u16 tag, u32 length, payload */
function tlv(tag: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(6 + payload.length);
  const v = new DataView(out.buffer);
  v.setUint16(0, tag, true);
  v.setUint32(2, payload.length, true);
  out.set(payload, 6);
  return out;
}
const u32 = (n: number): Uint8Array => new Uint8Array(new Uint32Array([n]).buffer);
const u8 = (n: number): Uint8Array => Uint8Array.from([n]);
const f64 = (...xs: number[]): Uint8Array => new Uint8Array(new Float64Array(xs).buffer);
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
};

const shadow = cat(
  tlv(26001, u32(1794144600)),
  tlv(26002, u8(1)),
  tlv(26003, utf8("Madrid")),
  tlv(26004, utf8("Spain")),
  tlv(26005, f64(-3.7038)),
  tlv(26006, f64(40.4168)),
  tlv(26007, f64(1)),
  tlv(26008, f64(Math.sin(angle), Math.cos(angle), 0)),
  tlv(26009, u8(0)),
  tlv(26010, u8(0)),
  tlv(26011, u8(1)),
  tlv(26012, u8(1)),
  tlv(26013, u8(0)),
  tlv(26014, u32(80)),
  tlv(26015, u32(35)),
  tlv(26016, u8(0)),
);
// a stray record whose first bytes read as the container's tag with a short length, then the container itself
const model = cat(tlv(516, Uint8Array.from([0x00, 0x65, 0x01, 0, 0, 0])), tlv(26000, shadow));

/** a zip with one stored entry, which the reader takes as its central directory says */
function zipStored(name: string, data: Uint8Array): Uint8Array {
  const n = utf8(name);
  const local = new Uint8Array(30 + n.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint32(18, data.length, true);
  lv.setUint32(22, data.length, true);
  lv.setUint16(26, n.length, true);
  local.set(n, 30);
  const central = new Uint8Array(46 + n.length);
  const cv = new DataView(central.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(4, 20, true);
  cv.setUint16(6, 20, true);
  cv.setUint32(20, data.length, true);
  cv.setUint32(24, data.length, true);
  cv.setUint16(28, n.length, true);
  cv.setUint32(42, 0, true);
  central.set(n, 46);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, central.length, true);
  ev.setUint32(16, local.length + data.length, true);
  return cat(local, data, central, end);
}

const header = cat(Uint8Array.from(utf16("SketchUp Model")), Uint8Array.from(utf16("{26.2.0}")));
const vffBytes = cat(header, zipStored("model.dat", model));
const fromVff = readSkpLocation(vffBytes);
check(fromVff !== null, "a VFF file's shadow block is read past a stray record");
if (fromVff) {
  check(fromVff.format === "vff" && fromVff.city === "Madrid" && fromVff.country === "Spain", `VFF city and country read (${fromVff.city}, ${fromVff.country})`);
  check(Math.abs(fromVff.latitude - 40.4168) < 1e-12 && Math.abs(fromVff.longitude + 3.7038) < 1e-12 && fromVff.timeZone === 1, "VFF latitude, longitude and time zone read");
  check(Math.abs(fromVff.northAzimuth - angle * DEG) < 1e-9, "VFF north vector read as the same angle as the classic one");
  check(fromVff.shadowTime.year === 2026 && fromVff.shadowTime.month === 11 && fromVff.shadowTime.day === 8 && fromVff.shadowTime.hour === 13 && fromVff.shadowTime.minute === 30, "the shadow time is the file's own local clock (2026-11-08 13:30)");
  check(fromVff.daylightSaving && fromVff.lightPercent === 80 && fromVff.darkPercent === 35 && !fromVff.useSunForAllShading, "daylight saving and the light and dark percentages read");
}

// ---- the defaults and refusals --------------------------------------------------------------

const blankVffBuilder = createVff();
blankVffBuilder.addFace([
  [0, 0, 0],
  [10, 0, 0],
  [10, 10, 0],
]);
const blankVff = blankVffBuilder.toBytes();
const blankLocation = readSkpLocation(blankVff);
check(blankLocation !== null, "a new VFF file from openskp's writer has a shadow block");
if (blankLocation) check(!blankLocation.placed, `SketchUp's default location is not called placed (${blankLocation.latitude}, ${blankLocation.longitude})`);

const withDefault = readSkpLocation(new Uint8Array(classicBytes));
check(withDefault !== null && !withDefault.placed, "a classic file's own blank location is read and not called placed");
check(readSkpLocation(new TextEncoder().encode("not a SketchUp file, just text")) === null, "bytes that aren't SketchUp give no location");
check(readSkpLocation(classic.subarray(0, 200)) === null, "a truncated classic file gives no location and doesn't throw");
check(readSkpLocation(vffBytes.subarray(0, 300)) === null, "a truncated VFF file gives no location and doesn't throw");

// the parse keeps the location next to the geometry
const parsed = parseSkp(new Uint8Array(classic));
check(parsed.location !== undefined && parsed.location.placed, "parseSkp returns the placed location with the model");
check(parseSkp(new Uint8Array(blankVff)).location?.placed === false, "parseSkp returns the default location, not placed");
check(
  parsed.place !== undefined && parsed.place.latitude === parsed.location?.latitude && parsed.place.longitude === parsed.location.longitude && parsed.place.north === parsed.location.northAzimuth,
  "a placed file's place (the drawing's georeferencing) is its location and north",
);
check(parseSkp(new Uint8Array(blankVff)).place === undefined, "a file on SketchUp's default location gives no place");

// ---- SketchUp's own public files, when a folder is given -----------------------------------

/** the .skp files under a folder, its subfolders too, as paths relative to it */
function skpFiles(folder: string, within = ""): string[] {
  return readdirSync(join(folder, within), { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((e) => (e.isDirectory() ? skpFiles(folder, join(within, e.name)) : /\.skp$/i.test(e.name) ? [join(within, e.name)] : []));
}

const dir = process.env.SKP_DIR;
if (dir) {
  const files = skpFiles(dir);
  let read = 0;
  let placed = 0;
  for (const name of files) {
    const bytes = new Uint8Array(readFileSync(join(dir, name)));
    const version = /\{[\d.]+\}/.exec(new TextDecoder("utf-16le").decode(bytes.subarray(0, 96)))?.[0] ?? "";
    let loc: SkpLocation | null;
    try {
      loc = readSkpLocation(bytes);
    } catch (err) {
      console.log(`     ${name} ${version}: refused, ${(err as Error).message}`);
      continue;
    }
    if (!loc) {
      console.log(`     ${name} ${version}: no shadow record`);
      continue;
    }
    read++;
    if (loc.placed) placed++;
    const t = loc.shadowTime;
    console.log(
      `     ${name} ${version}: ${loc.format}; ${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")} ${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}${loc.daylightSaving ? " DST" : ""}; ${JSON.stringify(loc.city)} ${JSON.stringify(loc.country)}; lat ${loc.latitude.toFixed(4)} lon ${loc.longitude.toFixed(4)} tz ${loc.timeZone}; north ${loc.northAzimuth.toFixed(4)}°; ${loc.placed ? "placed" : "default"}`,
    );
    if (name.endsWith("provenance_traces_2021.skp")) {
      check(loc.format === "vff" && loc.placed && Math.abs(loc.latitude - 37.7749) < 1e-9 && Math.abs(loc.longitude + 122.4194) < 1e-9 && loc.timeZone === -8, `${name}: its VFF location (San Francisco, -8 h) read`);
      check(Math.abs(loc.northAzimuth - (Math.asin(-0.00620857222897256) * DEG)) < 1e-6, `${name}: north is the angle of its classic twin's field (${loc.northAzimuth.toFixed(5)}°)`);
    }
    if (name.endsWith("provenance_traces_2017.skp")) {
      check(loc.format === "classic" && loc.placed && Math.abs(loc.latitude - 37.7749) < 1e-9, `${name}: its classic location (San Francisco) read`);
    }
    if (name.includes("Hearst_Tower")) {
      check(loc.placed && Math.abs(loc.latitude - 40.7666) < 1e-3 && Math.abs(loc.longitude + 73.9837) < 1e-3, `${name}: placed at Manhattan (40.7666, -73.9837)`);
    }
  }
  console.log(`     ${read} of ${files.length} read; ${placed} placed`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
