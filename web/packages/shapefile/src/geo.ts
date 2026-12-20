// What the GeoJSON and KML readers share: each feature's parts gathered by kind, the rings of a
// polygon wound the way the shapefile reader winds them (outlines clockwise, holes anticlockwise),
// the attribute fields inferred from the features' values, and the Shapefile sets they come out
// as, so the GIS import reads all three the same way. Kept apart from the page so it runs in Node.

import type { Pt } from "@rodeo.build/vwx";
import type { CoordinateSystem, DbfField, DbfValue, ShapeGeometry, Shapefile } from "./read.ts";

/** Longitude and latitude in degrees on WGS 84: the system RFC 7946 fixes and KML always uses. */
export const WGS84: CoordinateSystem = { name: "WGS 84", geographic: true, metresPerUnit: 1, unitName: "degree" };

/** What a reader met and did not read, as "what: count" lines for the import's message. */
export class Tally {
  private counts = new Map<string, number>();
  add(what: string, n = 1): void {
    this.counts.set(what, (this.counts.get(what) ?? 0) + n);
  }
  get(what: string): number {
    return this.counts.get(what) ?? 0;
  }
  get lines(): string[] {
    return [...this.counts].map(([what, n]) => `${what}: ${n.toLocaleString()}`);
  }
}

/** One feature's part of one kind, with the feature's attribute values. */
export interface GeoRecord {
  props: Record<string, unknown>;
  geom: ShapeGeometry;
}

/** Twice the ring's signed area: negative when it runs clockwise (the shapefile reader's rule). */
function area2(ring: readonly Pt[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j].x - ring[i].x) * (ring[j].y + ring[i].y);
  return a;
}

/**
 * A polygon from its rings, the outer ring first and the holes after, as the shapefile reader makes
 * them: the repeated closing point left off, rings with fewer than three corners dropped, the outer
 * clockwise and each hole anticlockwise (turned where the file winds them the other way). Null when
 * the outer ring is unusable.
 */
export function polygonOf(rings: readonly Pt[][], tally: Tally): { outer: Pt[]; holes: Pt[][] } | null {
  // probe-only (shapefile.wasm op 9): the module is slower here; one run, 0.006 to 28 ms TypeScript against 0.04 to 190 ms module (30 to 300,000 corners)
  const usable = rings.map((r, i) => {
    let pts = r;
    const first = r[0];
    const last = r[r.length - 1];
    if (r.length > 1 && first && last && first.x === last.x && first.y === last.y) pts = r.slice(0, -1);
    else if (r.length) tally.add("rings not closed in the file (closed by the reader)");
    if (pts.length < 3) {
      tally.add("rings with fewer than four positions, dropped");
      return null;
    }
    // an outer ring must run clockwise, a hole anticlockwise (RFC 7946 has the outer one the other way round)
    const a = area2(pts);
    const wantNegative = i === 0;
    return (a < 0) !== wantNegative && a !== 0 ? pts.slice().reverse() : pts;
  });
  const outer = usable[0];
  if (!outer) {
    tally.add("polygons without a usable outer ring, dropped");
    return null;
  }
  return { outer, holes: usable.slice(1).filter((h): h is Pt[] => h !== null) };
}

/**
 * Each feature's parts, merged by kind: a feature with several members of one kind is one part of
 * that kind, and a feature with members of several kinds gives one record per kind.
 */
export function recordsOf(props: Record<string, unknown>, parts: readonly ShapeGeometry[]): GeoRecord[] {
  // probe-only (shapefile.wasm op 8): the module is slower here; one run, 0.00 to 7 ms TypeScript against 0.05 to 366 ms module at 10 to 100,000 records
  const points: Pt[] = [];
  const lines: Pt[][] = [];
  const polygons: { outer: Pt[]; holes: Pt[][] }[] = [];
  // loops, not spreads: a large feature's list would overflow the call's arguments
  for (const p of parts) {
    if (p.kind === "point") for (const q of p.points) points.push(q);
    else if (p.kind === "line") for (const q of p.parts) lines.push(q);
    else for (const q of p.polygons) polygons.push(q);
  }
  const out: GeoRecord[] = [];
  if (points.length) out.push({ props, geom: { kind: "point", points } });
  if (lines.length) out.push({ props, geom: { kind: "line", parts: lines } });
  if (polygons.length) out.push({ props, geom: { kind: "polygon", polygons } });
  return out;
}

/** The text a value takes in a text field: nested objects and arrays as their JSON. */
function asText(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "object" && v !== null) return JSON.stringify(v);
  return String(v);
}

/** The largest of some numbers, read in a loop so a long column cannot overflow the call stack. */
function maxOf(values: readonly number[]): number {
  let m = -Infinity;
  for (const v of values) if (v > m) m = v;
  return m;
}

/** The decimal places a number shows, as far as its text does. */
function decimalsOf(n: number): number {
  const s = String(n);
  if (s.includes("e")) return 15;
  return s.split(".")[1]?.length ?? 0;
}

/**
 * The attribute table of a set of records: the union of their keys in first-seen order, each key a
 * number field when every value that is there is a number, a logical field when every one is a
 * boolean, and otherwise text (nested values as JSON). A key nothing has a value for is text.
 */
export function fieldsOf(records: readonly GeoRecord[]): { fields: DbfField[]; rows: DbfValue[][] } {
  // probe-only (shapefile.wasm op 7): the module is slower here; one run, 0.03 to 109 ms TypeScript against 0.07 to 416 ms module at 10 to 100,000 records
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const r of records) {
    for (const k of Object.keys(r.props)) {
      if (!seen.has(k)) {
        seen.add(k);
        keys.push(k);
      }
    }
  }
  const raw = records.map((r) => keys.map((k) => (Object.prototype.hasOwnProperty.call(r.props, k) ? r.props[k] : null)));
  const fields: DbfField[] = [];
  const rows: DbfValue[][] = raw.map(() => []);
  keys.forEach((name, j) => {
    const values = raw.map((row) => row[j]).filter((v) => v !== null && v !== undefined);
    if (values.length && values.every((v) => typeof v === "number" && Number.isFinite(v))) {
      const nums = values as number[];
      const integers = nums.every((n) => Number.isInteger(n));
      const decimals = integers ? 0 : Math.min(15, maxOf(nums.map(decimalsOf)));
      const length = Math.max(1, maxOf(nums.map((n) => (integers ? String(n).length : n.toFixed(decimals).length))));
      fields.push({ name, type: "N", length, decimals });
      raw.forEach((row, i) => rows[i].push(typeof row[j] === "number" ? (row[j] as number) : null));
    } else if (values.length && values.every((v) => typeof v === "boolean")) {
      fields.push({ name, type: "L", length: 1, decimals: 0 });
      raw.forEach((row, i) => rows[i].push(typeof row[j] === "boolean" ? (row[j] as boolean) : null));
    } else {
      const texts = raw.map((row) => (row[j] === null || row[j] === undefined ? null : asText(row[j])));
      const length = Math.max(1, maxOf(texts.map((t) => (t ?? "").length)));
      fields.push({ name, type: "C", length, decimals: 0 });
      texts.forEach((t, i) => rows[i].push(t));
    }
  });
  return { fields, rows };
}

/** The bounds of the points a set's features hold, or null when it has none. */
function boundsOf(features: readonly (ShapeGeometry | null)[]): Shapefile["bbox"] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const grow = (p: Pt): void => {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  };
  for (const f of features) {
    if (!f) continue;
    if (f.kind === "point") f.points.forEach(grow);
    else if (f.kind === "line") f.parts.forEach((p) => p.forEach(grow));
    else f.polygons.forEach((p) => p.outer.forEach(grow));
  }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
}

/**
 * The Shapefile sets of a file's records: one set per kind present (points, lines, polygons, in
 * that order), named `<name> points` and so on, each with the attributes of its own records.
 */
export function shapefileSets(name: string, records: readonly GeoRecord[], crs: CoordinateSystem | null): Shapefile[] {
  // probe-only (shapefile.wasm op 10): the module is slower here; one run, 0.04 to 155 ms TypeScript against 0.09 to 620 ms module at 10 to 100,000 records
  const out: Shapefile[] = [];
  const kinds: { kind: ShapeGeometry["kind"]; word: string }[] = [
    { kind: "point", word: "points" },
    { kind: "line", word: "lines" },
    { kind: "polygon", word: "polygons" },
  ];
  for (const { kind, word } of kinds) {
    const mine = records.filter((r) => r.geom.kind === kind);
    if (!mine.length) continue;
    const table = fieldsOf(mine);
    const features = mine.map((r) => r.geom);
    out.push({ name: `${name} ${word}`, features, fields: table.fields, rows: table.rows, crs, skipped: 0, bbox: boundsOf(features) });
  }
  return out;
}
