// E57 point clouds (ASTM E2807, E57 1.0), the reading side. parseE57 reads the file's pages (1024 bytes,
// the last four a CRC-32C of the rest, checked: a bad page is a warning), its XML section (the scans, their
// poses and colour and intensity limits, and each scan's point prototype), and each scan's compressed
// points. The points are bit-packed: each field is one bytestream, and within a data packet each
// bytestream's bits carry on into the next packet's, so a field's values are read as one run of bits, the
// way the reference library (libE57Format) reads them. A Float is raw IEEE (single or double), an
// Integer or ScaledInteger is its minimum plus a bit count's worth of value (scaled for a ScaledInteger).
// Spherical points become Cartesian; a point whose cartesianInvalidState is not 0 is left out and counted;
// each scan's pose moves its points into the file's frame. Colour and intensity are mapped to 8 and 16
// bits by the scan's limits. The images are counted, not read. A scan whose codecs or field types Rodeo
// does not decode is left out with a warning. Lengths and offsets are from E2807 as libE57Format reads them.

import { child, childrenNamed, parseXml, attr, type XmlNode } from "@rodeo.build/codecs";
import type { PointCloud } from "@rodeo.build/vwx/pointcloud";

const PAGE = 1024;
const PAGE_DATA = 1020;
const DATA_PACKET = 1;
/** The bit count's largest that the decoder's number arithmetic holds exactly. */
const MAX_BITS = 52;
const CRC_TABLE = ((): Uint32Array => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32C (Castagnoli) of bytes [from, to). */
function crc32c(b: Uint8Array, from: number, to: number): number {
  let c = 0xffffffff;
  for (let i = from; i < to; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The number of bits a range of `r` distinct steps needs (the bit length of r). */
function bitLength(r: number): number {
  let bits = 0;
  for (let x = r; x >= 1; x = Math.floor(x / 2)) bits++;
  return bits;
}

/** A number from an attribute or an element's text, with a default for when it is missing or empty. */
function numberOf(text: string | undefined, fallback: number): number {
  if (text === undefined) return fallback;
  const s = text.trim();
  if (s === "") return fallback;
  const v = Number(s);
  return Number.isFinite(v) ? v : fallback;
}

/** How one prototype field is stored in its bytestream. */
interface Field {
  name: string;
  /** f32 and f64 are raw IEEE values; int is a bit-packed integer; const has no bits (its value is `base`) */
  kind: "f32" | "f64" | "int" | "const";
  /** bits per record (int) */
  bits: number;
  /** an int's minimum: the value is (base + the bits' value) * scale + offset */
  base: number;
  scale: number;
  offset: number;
  /** the field's own minimum and maximum attributes, when it has them (a default range for colour and intensity) */
  min?: number;
  max?: number;
}

/** The decoder for one bytestream: its bits (or bytes, for a float) carried across the packets' buffers. */
class Channel {
  readonly out: Float64Array;
  n = 0;
  private buf = 0;
  private nbits = 0;
  private fbytes = new Uint8Array(8);
  private fn = 0;

  constructor(
    readonly field: Field,
    readonly count: number,
  ) {
    this.out = new Float64Array(count);
    if (field.kind === "const") {
      const v = field.base * field.scale + field.offset;
      this.out.fill(v);
      this.n = count;
    }
  }

  /** Decodes the bytes [from, to) of `src`, the next part of this bytestream. */
  feed(src: Uint8Array, from: number, to: number): void {
    const f = this.field;
    if (this.n >= this.count || f.kind === "const") return;
    if (f.kind === "f32" || f.kind === "f64") {
      const size = f.kind === "f32" ? 4 : 8;
      for (let i = from; i < to && this.n < this.count; i++) {
        this.fbytes[this.fn++] = src[i];
        if (this.fn === size) {
          const dv = new DataView(this.fbytes.buffer, 0, size);
          this.out[this.n++] = size === 4 ? dv.getFloat32(0, true) : dv.getFloat64(0, true);
          this.fn = 0;
        }
      }
      return;
    }
    // bit-packed, least significant bit first, as libE57Format reads a word
    const span = 2 ** f.bits;
    for (let i = from; i < to && this.n < this.count; i++) {
      this.buf += src[i] * 2 ** this.nbits;
      this.nbits += 8;
      while (this.nbits >= f.bits && this.n < this.count) {
        const w = this.buf % span;
        this.buf = (this.buf - w) / span;
        this.nbits -= f.bits;
        this.out[this.n++] = (f.base + w) * f.scale + f.offset;
      }
    }
  }
}

/** A limit element's value: its text, scaled when the element is a ScaledInteger, else undefined when it has none. */
function limitOf(node: XmlNode | undefined, fallback: number): number {
  if (!node) return fallback;
  const raw = numberOf(node.text, fallback);
  if (node.attrs.type === "ScaledInteger") return raw * numberOf(node.attrs.scale, 1) + numberOf(node.attrs.offset, 0);
  return raw;
}

/** The decoder field for one prototype node. Throws for a type Rodeo does not decode. */
function fieldOf(node: XmlNode): Field {
  const type = node.attrs.type;
  const name = node.name;
  if (type === "Float") {
    const precision = node.attrs.precision ?? "double";
    if (precision !== "single" && precision !== "double") throw new Error(`field ${name} has precision "${precision}"`);
    return { name, kind: precision === "single" ? "f32" : "f64", bits: 0, base: 0, scale: 1, offset: 0 };
  }
  if (type === "Integer" || type === "ScaledInteger") {
    const min = numberOf(node.attrs.minimum, -2147483648);
    const max = numberOf(node.attrs.maximum, 2147483647);
    const scale = type === "ScaledInteger" ? numberOf(node.attrs.scale, 1) : 1;
    const offset = type === "ScaledInteger" ? numberOf(node.attrs.offset, 0) : 0;
    if (max < min) throw new Error(`field ${name} has a maximum below its minimum`);
    const bits = bitLength(max - min);
    if (bits > MAX_BITS) throw new Error(`field ${name} spans ${max - min} steps, more than Rodeo decodes`);
    return { name, kind: bits === 0 ? "const" : "int", bits, base: min, scale, offset, min: min * scale + offset, max: max * scale + offset };
  }
  throw new Error(`field ${name} has type ${type ?? "(none)"}, which Rodeo does not decode`);
}

/**
 * The records of a compressed vector's binary section, one array per prototype field. The section starts
 * at `sectionAt` in the logical bytes: its header gives the physical offset of the first data packet.
 */
function decodeScan(logical: Uint8Array, sectionAt: number, count: number, fields: Field[], warnings: string[]): Float64Array[] {
  const dv = new DataView(logical.buffer, logical.byteOffset, logical.byteLength);
  if (sectionAt + 32 > logical.length) throw new Error("the binary section starts past the end of the file");
  if (logical[sectionAt] !== 1) throw new Error(`the binary section at ${sectionAt} is not a compressed vector section`);
  const sectionLength = Number(dv.getBigUint64(sectionAt + 8, true));
  const dataPhysical = Number(dv.getBigUint64(sectionAt + 16, true));
  const end = sectionAt + sectionLength;
  if (sectionLength < 32 || end > logical.length) throw new Error("the binary section runs past the end of the file");
  let p = toLogical(dataPhysical);
  // no more records than the bytes can hold (a bit-packed record takes at least one bit): a larger count is read as
  // the points the bytes give, the rest reported as missing, so a header's count sizes no more than the file. A record
  // whose fields are all constant takes no bits at all, so there the count stands (its points are the constant)
  const sized = fields.some((f) => f.kind !== "const") ? Math.min(count, 8 * logical.length) : count;
  const channels = fields.map((f) => new Channel(f, sized));
  while (p < end && channels.some((c) => c.n < count)) {
    if (p + 6 > end) break;
    const type = logical[p];
    const plen = dv.getUint16(p + 2, true) + 1;
    const streams = dv.getUint16(p + 4, true);
    if (p + plen > end) throw new Error("a packet runs past the end of its binary section");
    if (type === DATA_PACKET) {
      if (streams !== fields.length) throw new Error(`a data packet has ${streams} bytestreams for ${fields.length} fields`);
      let s = p + 6 + 2 * streams;
      if (s > p + plen) throw new Error("a data packet is too short for its bytestream lengths");
      for (let k = 0; k < streams; k++) {
        const len = dv.getUint16(p + 6 + 2 * k, true);
        if (s + len > p + plen) throw new Error("a bytestream runs past its data packet");
        channels[k].feed(logical, s, s + len);
        s += len;
      }
    }
    // An index packet (0) or an empty one is skipped by its length.
    p += plen;
  }
  const got = Math.min(...channels.map((c) => c.n));
  if (got < count) warnings.push(`the data has ${got} of the ${count} points the scan declares; the rest are left out`);
  return channels.map((c) => (got === count ? c.out : c.out.slice(0, got)));
}

/** A physical offset in the file as an offset into the logical bytes (the pages' CRCs taken out). */
function toLogical(physical: number): number {
  return Math.floor(physical / PAGE) * PAGE_DATA + (physical % PAGE);
}

/** The pose's translation and unit quaternion (w, x, y, z), or undefined when the scan has none. */
function poseOf(scan: XmlNode): { t: number[]; q: number[] } | undefined {
  const pose = child(scan, "pose");
  if (!pose) return undefined;
  const tr = child(pose, "translation");
  const ro = child(pose, "rotation");
  const t = [numberOf(child(tr, "x")?.text, 0), numberOf(child(tr, "y")?.text, 0), numberOf(child(tr, "z")?.text, 0)];
  let q = [numberOf(child(ro, "w")?.text, 1), numberOf(child(ro, "x")?.text, 0), numberOf(child(ro, "y")?.text, 0), numberOf(child(ro, "z")?.text, 0)];
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  q = len > 0 ? q.map((v) => v / len) : [1, 0, 0, 0];
  return { t, q };
}

/**
 * Parses an E57 file into one point cloud, every scan's points in the file's frame (metres), with each
 * scan's pose applied. Throws an Error that says what is wrong with a file it cannot read.
 */
export function parseE57(bytes: Uint8Array): PointCloud {
  if (bytes.length < 48) throw new Error(`not an E57 file: ${bytes.length} bytes is shorter than the 48-byte header`);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (new TextDecoder().decode(bytes.subarray(0, 8)) !== "ASTM-E57") throw new Error("not an E57 file: no ASTM-E57 signature at its start");
  const major = dv.getUint32(8, true);
  const minor = dv.getUint32(12, true);
  const fileLength = Number(dv.getBigUint64(16, true));
  const xmlPhysical = Number(dv.getBigUint64(24, true));
  const xmlLength = Number(dv.getBigUint64(32, true));
  const pageSize = Number(dv.getBigUint64(40, true));
  if (major !== 1) throw new Error(`E57 ${major}.${minor} is not a version Rodeo reads (E57 1.0)`);
  if (pageSize !== PAGE) throw new Error(`E57 page size ${pageSize} is not the 1024 bytes the standard sets`);
  if (fileLength > bytes.length) throw new Error(`the file is ${bytes.length} bytes but its header says ${fileLength}: the file is short or truncated`);
  if (bytes.length % PAGE !== 0) throw new Error(`the file is ${bytes.length} bytes, not a whole number of 1024-byte pages`);

  // The logical bytes: every page's 1020 data bytes, its CRC-32C (stored big-endian) checked.
  const pages = bytes.length / PAGE;
  const logical = new Uint8Array(pages * PAGE_DATA);
  const warnings: string[] = [];
  let badPages = 0;
  for (let pg = 0; pg < pages; pg++) {
    const at = pg * PAGE;
    logical.set(bytes.subarray(at, at + PAGE_DATA), pg * PAGE_DATA);
    if (crc32c(bytes, at, at + PAGE_DATA) !== dv.getUint32(at + PAGE_DATA, false)) badPages++;
  }
  if (badPages > 0) warnings.push(`${badPages} pages fail their checksum; their data is read as it is`);

  // The XML section is the xmlLength logical bytes at the physical offset, with no header of its own.
  const xmlAt = toLogical(xmlPhysical);
  if (xmlAt + xmlLength > logical.length) throw new Error("the XML section runs past the end of the file");
  const xmlText = new TextDecoder().decode(logical.subarray(xmlAt, xmlAt + xmlLength));
  const root = parseXml(xmlText);
  if (root.name !== "e57Root") throw new Error(`the XML root is <${root.name}>, not <e57Root>`);

  const images = child(root, "images2D");
  const imageCount = childrenNamed(images, "vectorChild").length;
  if (imageCount > 0) warnings.push(`${imageCount} 2D images counted, not read`);
  const crsText = child(root, "coordinateMetadata")?.text.trim() ?? "";

  const xs: Float64Array[] = [];
  const colours: (Uint8Array | undefined)[] = [];
  const intensities: (Uint16Array | undefined)[] = [];
  let total = 0;
  const scans = childrenNamed(child(root, "data3D"), "vectorChild");
  if (scans.length === 0) warnings.push("the file has no scans");
  for (const scan of scans) {
    const label = child(scan, "name")?.text.trim() || child(scan, "guid")?.text.trim() || "scan";
    const points = child(scan, "points");
    if (!points || points.attrs.type !== "CompressedVector") {
      warnings.push(`scan "${label}" has no compressed points; left out`);
      continue;
    }
    try {
      const scanWarnings: string[] = [];
      const cloud = readScan(logical, points, scan, scanWarnings);
      for (const w of scanWarnings) warnings.push(`scan "${label}": ${w}`);
      if (cloud.count === 0) continue;
      xs.push(cloud.xyz);
      colours.push(cloud.rgb);
      intensities.push(cloud.intensity);
      total += cloud.count;
    } catch (e) {
      warnings.push(`scan "${label}" left out: ${(e as Error).message}`);
    }
  }

  const xyz = new Float64Array(total * 3);
  const anyColour = colours.some((c) => c !== undefined);
  const anyIntensity = intensities.some((c) => c !== undefined);
  const rgb = anyColour ? new Uint8Array(total * 3) : undefined;
  const intensity = anyIntensity ? new Uint16Array(total) : undefined;
  let at = 0;
  for (let s = 0; s < xs.length; s++) {
    xyz.set(xs[s], at * 3);
    const n = xs[s].length / 3;
    const c = colours[s];
    if (rgb && c) rgb.set(c, at * 3);
    const i = intensities[s];
    if (intensity && i) intensity.set(i, at);
    at += n;
  }
  if (anyColour && colours.some((c) => c === undefined)) warnings.push("some scans have no colour; their points are black");
  if (anyIntensity && intensities.some((c) => c === undefined)) warnings.push("some scans have no intensity; their points are 0");
  if (total === 0) warnings.push("the file has no points");

  const cloud: PointCloud = { version: `E57 ${major}.${minor}`, count: total, xyz, mm: 1000, warnings };
  if (rgb) cloud.rgb = rgb;
  if (intensity) cloud.intensity = intensity;
  if (crsText) cloud.crs = crsText;
  return cloud;
}

/** One scan's points, in the file's frame with its pose applied, plus its colour and intensity. */
function readScan(
  logical: Uint8Array,
  points: XmlNode,
  scan: XmlNode,
  warnings: string[],
): { count: number; xyz: Float64Array; rgb?: Uint8Array; intensity?: Uint16Array } {
  const recordCount = numberOf(attr(points, "recordCount"), 0);
  const fileOffset = numberOf(attr(points, "fileOffset"), 0);
  const prototype = child(points, "prototype");
  if (!prototype) throw new Error("it has no prototype");
  if (child(points, "codecs")?.children.length) throw new Error("it names codecs other than the default bit packing, which Rodeo does not read");
  const nodes = prototype.children;
  const fields = nodes.map(fieldOf);
  const byName = new Map(fields.map((f, i) => [f.name, i] as const));
  const has = (n: string): boolean => byName.has(n);
  const cart = has("cartesianX") && has("cartesianY") && has("cartesianZ");
  const sph = has("sphericalRange") && has("sphericalAzimuth") && has("sphericalElevation");
  if (!cart && !sph) throw new Error("it has no Cartesian or spherical positions");
  if (recordCount === 0) return { count: 0, xyz: new Float64Array(0) };
  // a count is a whole, non-negative number: the arrays are sized by it
  if (!Number.isInteger(recordCount) || recordCount < 0) throw new Error(`the scan declares ${recordCount} points, which is not a count`);

  const cols = decodeScan(logical, toLogical(fileOffset), recordCount, fields, warnings);
  const n = cols[0].length;
  const at = (name: string): Float64Array | undefined => (byName.has(name) ? cols[byName.get(name)!] : undefined);
  const xyz = new Float64Array(n * 3);
  if (cart) {
    const cx = at("cartesianX")!;
    const cy = at("cartesianY")!;
    const cz = at("cartesianZ")!;
    for (let i = 0; i < n; i++) {
      xyz[i * 3] = cx[i];
      xyz[i * 3 + 1] = cy[i];
      xyz[i * 3 + 2] = cz[i];
    }
  } else {
    const r = at("sphericalRange")!;
    const az = at("sphericalAzimuth")!;
    const el = at("sphericalElevation")!;
    for (let i = 0; i < n; i++) {
      xyz[i * 3] = r[i] * Math.cos(el[i]) * Math.cos(az[i]);
      xyz[i * 3 + 1] = r[i] * Math.cos(el[i]) * Math.sin(az[i]);
      xyz[i * 3 + 2] = r[i] * Math.sin(el[i]);
    }
  }

  // A point whose invalid state is not 0 has no position: it is left out. A spherical scan names it
  // sphericalInvalidState, a Cartesian one cartesianInvalidState.
  const invalid = at("cartesianInvalidState") ?? at("sphericalInvalidState");
  const keep = new Uint8Array(n).fill(1);
  let dropped = 0;
  if (invalid) {
    for (let i = 0; i < n; i++) if (invalid[i] !== 0) {
      keep[i] = 0;
      dropped++;
    }
  }
  if (dropped > 0) warnings.push(`${dropped} points with an invalid state left out`);

  // The pose moves each scan's points into the file's frame.
  const pose = poseOf(scan);
  const [w, x, y, z] = pose?.q ?? [1, 0, 0, 0];
  const t = pose?.t ?? [0, 0, 0];
  const rot = [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];

  const kept = n - dropped;
  const outXyz = new Float64Array(kept * 3);
  // colour and intensity, mapped by the scan's limits (or the field's own range)
  const colourFields = [at("colorRed"), at("colorGreen"), at("colorBlue")];
  const rgb = colourFields[0] && colourFields[1] && colourFields[2] ? new Uint8Array(kept * 3) : undefined;
  const intensityCol = at("intensity");
  const intensity = intensityCol ? new Uint16Array(kept) : undefined;
  const limits = child(scan, "colorLimits");
  const ilimits = child(scan, "intensityLimits");
  // A colour channel's range: the scan's colorLimits, else the field's own minimum and maximum (0..1 for a
  // float, 0..255 for an integer that gives none).
  const colourRange = (name: string, limit: string): [number, number] => {
    const f = fields[byName.get(name) ?? -1];
    const isFloat = f?.kind === "f32" || f?.kind === "f64";
    const lo = limitOf(child(limits, `${limit}Minimum`), f?.min ?? 0);
    const hi = limitOf(child(limits, `${limit}Maximum`), f?.max ?? (isFloat ? 1 : 255));
    return [lo, hi];
  };
  const colourFieldRanges = [colourRange("colorRed", "colorRed"), colourRange("colorGreen", "colorGreen"), colourRange("colorBlue", "colorBlue")];
  const iFieldRange: [number, number] = (() => {
    const f = fields[byName.get("intensity") ?? -1];
    const lo = limitOf(child(ilimits, "intensityMinimum"), f?.min ?? 0);
    const hi = limitOf(child(ilimits, "intensityMaximum"), f?.max ?? 1);
    return [lo, hi];
  })();

  let j = 0;
  for (let i = 0; i < n; i++) {
    if (!keep[i]) continue;
    const px = xyz[i * 3];
    const py = xyz[i * 3 + 1];
    const pz = xyz[i * 3 + 2];
    outXyz[j * 3] = rot[0] * px + rot[1] * py + rot[2] * pz + t[0];
    outXyz[j * 3 + 1] = rot[3] * px + rot[4] * py + rot[5] * pz + t[1];
    outXyz[j * 3 + 2] = rot[6] * px + rot[7] * py + rot[8] * pz + t[2];
    if (rgb) {
      for (let c = 0; c < 3; c++) {
        const [lo, hi] = colourFieldRanges[c];
        const v = colourFields[c]![i];
        const scaled = hi > lo ? ((v - lo) / (hi - lo)) * 255 : v;
        rgb[j * 3 + c] = Math.max(0, Math.min(255, Math.round(scaled)));
      }
    }
    if (intensity && intensityCol) {
      const [lo, hi] = iFieldRange;
      const scaled = hi > lo ? ((intensityCol[i] - lo) / (hi - lo)) * 65535 : 0;
      intensity[j] = Math.max(0, Math.min(65535, Math.round(scaled)));
    }
    j++;
  }
  return { count: kept, xyz: outXyz, rgb, intensity };
}
