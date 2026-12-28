// Text point clouds. PTX (Leica Cyclone): a run of scans, each a line of columns and a line of rows, its scanner's
// position (one line of 3), its axes (3 lines of 3), its 4 x 4 pose matrix (4 lines of 4, the translation in the last
// line), then one line a point, `x y z intensity [r g b]`, columns x rows of them. A point with no return is 0 0 0.
// A scan's points are row vectors times its matrix. PTS: a count, then `x y z [intensity] [r g b]` a line. XYZ: `x y z`
// a line, then an intensity, a colour or both, told by their numbers. The file is decoded a megabyte at a
// time and split into lines, never as one string, so a gigabyte file reads in bounded text.

import type { PointCloud } from "@rodeo.build/vwx/pointcloud";

const CHUNK = 1 << 20;
/** Millimetres in a metre: PTX, PTS and XYZ are metres. */
const MM = 1000;

/** The file's lines, decoded a piece at a time. */
function* lines(bytes: Uint8Array): Generator<string> {
  const dec = new TextDecoder();
  let carry = "";
  for (let at = 0; at < bytes.length; at += CHUNK) {
    const parts = (carry + dec.decode(bytes.subarray(at, at + CHUNK), { stream: true })).split("\n");
    carry = parts.pop() ?? "";
    yield* parts;
  }
  carry += dec.decode();
  if (carry.trim() !== "") yield carry;
}

/** Between two numbers: spaces, or a comma or semicolon as spreadsheets write them. */
const FIELD = /\s*[,;]\s*|\s+/;

/** The numbers of a line, or undefined when a field is not a number. */
function numbers(line: string): number[] | undefined {
  const fields = line.trim().split(FIELD);
  const out = new Array<number>(fields.length);
  for (let i = 0; i < fields.length; i++) {
    const v = Number(fields[i]);
    if (!Number.isFinite(v)) return undefined;
    out[i] = v;
  }
  return out;
}

/** The points as they are read: positions in metres, intensity and colour where a point has them. */
class Points {
  n = 0;
  xyz = new Float64Array(3 * 4096);
  intensity = new Float64Array(4096);
  rgb = new Uint8Array(3 * 4096);
  hasIntensity = false;
  hasRgb = false;

  add(x: number, y: number, z: number, intensity: number | undefined, rgb: number[] | undefined): void {
    if (this.n === this.intensity.length) this.grow();
    const k = this.n++;
    this.xyz[3 * k] = x;
    this.xyz[3 * k + 1] = y;
    this.xyz[3 * k + 2] = z;
    if (intensity !== undefined) {
      this.intensity[k] = intensity;
      this.hasIntensity = true;
    }
    if (rgb) {
      this.rgb[3 * k] = rgb[0]!;
      this.rgb[3 * k + 1] = rgb[1]!;
      this.rgb[3 * k + 2] = rgb[2]!;
      this.hasRgb = true;
    }
  }

  private grow(): void {
    const cap = this.intensity.length * 2;
    const xyz = new Float64Array(3 * cap);
    xyz.set(this.xyz);
    this.xyz = xyz;
    const intensity = new Float64Array(cap);
    intensity.set(this.intensity);
    this.intensity = intensity;
    const rgb = new Uint8Array(3 * cap);
    rgb.set(this.rgb);
    this.rgb = rgb;
  }

  /** The cloud, its intensity made to 16 bits by `scale`, which takes the file's own values. */
  cloud(version: string, scale: (v: number) => number, warnings: string[]): PointCloud {
    const out: PointCloud = {
      version,
      count: this.n,
      xyz: this.xyz.subarray(0, 3 * this.n),
      mm: MM,
      warnings,
    };
    if (this.hasIntensity) {
      const intensity = new Uint16Array(this.n);
      for (let k = 0; k < this.n; k++) intensity[k] = scale(this.intensity[k]!);
      out.intensity = intensity;
    }
    if (this.hasRgb) out.rgb = this.rgb.subarray(0, 3 * this.n);
    return out;
  }
}

/** A value from 0 to 1 as 16 bits (PTX's intensity is 0 to 1). */
function unit16(v: number): number {
  return Math.round(Math.min(1, Math.max(0, v)) * 65535);
}

/** The file's own range stretched to 16 bits (PTS and XYZ do not say their intensity's range). */
function stretch(values: Float64Array, n: number): (v: number) => number {
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = 0; k < n; k++) {
    const v = values[k]!;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = hi - lo;
  return (v) => (span > 0 ? Math.round(((v - lo) / span) * 65535) : 0);
}

function colourOf(v: number[], at: number): number[] | undefined {
  const c = [v[at], v[at + 1], v[at + 2]];
  if (c.some((x) => x === undefined)) return undefined;
  return c.map((x) => Math.min(255, Math.max(0, Math.round(x!))));
}

/** A Leica Cyclone PTX file: every scan's points, each through its scan's matrix. Points with no return are left out. */
export function parsePtx(bytes: Uint8Array): PointCloud {
  const src = lines(bytes);
  const take = (): string | undefined => {
    const r = src.next();
    return r.done ? undefined : r.value;
  };
  const points = new Points();
  const warnings: string[] = [];
  let missing = 0;
  let scans = 0;
  let line = 0;
  let eof = false;
  const need = (what: string): string => {
    const s = take();
    line++;
    if (s === undefined) {
      eof = true;
      throw new Error(`PTX: the file ends where ${what} should be (line ${line})`);
    }
    return s;
  };
  const nums = (what: string, want: number): number[] => {
    const v = numbers(need(what));
    if (!v || v.length !== want) throw new Error(`PTX: ${what} is not ${want} numbers (line ${line})`);
    return v;
  };
  for (;;) {
    // the next scan's columns; the file ends after the last scan's points
    const head = take();
    if (head === undefined) break;
    line++;
    if (head.trim() === "") continue;
    const cols = numbers(head);
    if (!cols || cols.length !== 1 || !Number.isInteger(cols[0]) || cols[0]! < 1) throw new Error(`PTX: the columns of scan ${scans + 1} are not a count (line ${line})`);
    // a file cut inside a later scan's header keeps the scans before it
    let rows = 0;
    const m: number[][] = [];
    try {
      rows = nums("the rows of a scan", 1)[0]!;
      if (!Number.isInteger(rows) || rows < 1) throw new Error(`PTX: the rows of scan ${scans + 1} are not a count (line ${line})`);
      nums("the scanner's position", 3);
      for (let i = 0; i < 3; i++) nums("a scanner axis", 3);
      for (let i = 0; i < 4; i++) m.push(nums("a row of the matrix", 4));
    } catch (e) {
      if (eof && scans > 0) {
        warnings.push(`the file ends inside scan ${scans + 1}'s header: it is left out`);
        break;
      }
      throw e;
    }
    scans++;
    const total = cols[0]! * rows;
    let read = 0;
    for (; read < total; read++) {
      const s = take();
      if (s === undefined) break;
      line++;
      const v = numbers(s);
      if (!v || v.length < 3) throw new Error(`PTX: a point is not x y z (line ${line})`);
      if (v[0] === 0 && v[1] === 0 && v[2] === 0) {
        missing++;
        continue;
      }
      // the row vector (x, y, z, 1) times the matrix; the same as the point's columns in the matrix's rows
      const x = v[0]! * m[0]![0]! + v[1]! * m[1]![0]! + v[2]! * m[2]![0]! + m[3]![0]!;
      const y = v[0]! * m[0]![1]! + v[1]! * m[1]![1]! + v[2]! * m[2]![1]! + m[3]![1]!;
      const z = v[0]! * m[0]![2]! + v[1]! * m[1]![2]! + v[2]! * m[2]![2]! + m[3]![2]!;
      points.add(x, y, z, v.length >= 4 ? v[3] : undefined, v.length >= 7 ? colourOf(v, 4) : undefined);
    }
    if (read < total) {
      warnings.push(`scan ${scans}: ${total} points declared, ${read} in the file`);
      break;
    }
  }
  if (scans === 0) throw new Error("PTX: no scan in the file");
  if (missing) warnings.push(`${missing} points with no return (0 0 0) left out`);
  if (scans > 1) warnings.push(`${scans} scans read as one cloud`);
  return points.cloud("PTX", unit16, warnings);
}

/** A PTS file: a count, then one point a line. The first point says whether a line has intensity or colour. */
export function parsePts(bytes: Uint8Array): PointCloud {
  const src = lines(bytes);
  const first = src.next();
  if (first.done) throw new Error("PTS: the file is empty");
  const count = numbers(first.value);
  if (!count || count.length !== 1 || !Number.isInteger(count[0]) || count[0]! < 0) throw new Error("PTS: the first line is not a point count");
  let declared = count[0]!;
  const points = new Points();
  const warnings: string[] = [];
  let width = -1;
  let skipped = 0;
  for (const s of src) {
    if (s.trim() === "") continue;
    const v = numbers(s);
    if (v?.length === 1 && Number.isInteger(v[0])) {
      // a file of several scans: the next one's count
      declared += v[0]!;
      continue;
    }
    if (!v || v.length < 3 || v.length > 7) {
      skipped++;
      continue;
    }
    if (width < 0) width = v.length;
    if (v.length !== width) {
      skipped++;
      continue;
    }
    points.add(v[0]!, v[1]!, v[2]!, v.length >= 4 ? v[3] : undefined, v.length >= 7 ? colourOf(v, 4) : undefined);
  }
  if (skipped) warnings.push(`${skipped} lines not read as points left out`);
  if (points.n !== declared) warnings.push(`${declared} points declared, ${points.n} read`);
  return points.cloud("PTS", stretch(points.intensity, points.n), warnings);
}

/** The columns an XYZ file's lines have after x y z, from its first points: where its colour and its intensity are, or -1. */
function columnsOf(sample: readonly number[][]): { rgb: number; intensity: number } {
  const width = sample[0]!.length;
  /** three columns of whole numbers from 0 to 255 (and not just 0 and 1, which a normal along an axis has) */
  const colour = (at: number): boolean => sample.every((v) => [0, 1, 2].every((k) => Number.isInteger(v[at + k]) && v[at + k]! >= 0 && v[at + k]! <= 255)) && sample.some((v) => Math.max(v[at]!, v[at + 1]!, v[at + 2]!) > 1);
  // x y z [i] [r g b] [i or a normal]: CloudCompare, Recap and Leica text exports
  const rgb = [3, 4].find((at) => at + 3 <= width && colour(at)) ?? -1;
  return { rgb, intensity: rgb === 4 || width === 4 ? 3 : rgb === 3 && width === 7 ? 6 : -1 };
}

/**
 * An XYZ file: x y z a line, split by spaces, commas or semicolons, then what else its lines have. A colour and an
 * intensity are found by their numbers (columnsOf); normals and other columns are left out.
 */
export function parseXyz(bytes: Uint8Array): PointCloud {
  const points = new Points();
  const warnings: string[] = [];
  const sample: number[][] = [];
  let columns: { rgb: number; intensity: number } | null = null;
  let skipped = 0;
  const add = (v: number[]): void => {
    columns ??= columnsOf(sample);
    points.add(v[0]!, v[1]!, v[2]!, columns.intensity < 0 ? undefined : v[columns.intensity], columns.rgb < 0 ? undefined : colourOf(v, columns.rgb));
  };
  for (const s of lines(bytes)) {
    if (s.trim() === "") continue;
    if (points.n + sample.length + skipped === 0 && /^\s*ncols\s/i.test(s)) throw new Error("XYZ: this .asc is an Esri height grid, not a list of points");
    const v = numbers(s);
    if (!v || v.length < 3 || (sample.length > 0 && v.length !== sample[0]!.length)) {
      skipped++;
      continue;
    }
    if (sample.length < SAMPLE) {
      sample.push(v);
      if (sample.length === SAMPLE) sample.forEach(add);
    } else add(v);
  }
  if (sample.length < SAMPLE) sample.forEach(add);
  if (skipped) warnings.push(`${skipped} lines not read as points left out`);
  if (points.n === 0) throw new Error("XYZ: no point in the file");
  return points.cloud("XYZ", stretch(points.intensity, points.n), warnings);
}

/** How many points say what an XYZ file's columns are. */
const SAMPLE = 200;
