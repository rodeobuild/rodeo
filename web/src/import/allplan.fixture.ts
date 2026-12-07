// Allplan drawing files built in memory, for the checks of the Allplan reader (import/allplan.check.ts)
// and the browser check: records as the specification lays them out (pages of 32,760 bytes, 40-byte
// record headers) or as Allplan 2027 does (pages of 65,528 bytes, a 16-byte id in each record header, a
// table naming the name and element pages). Ported from the builders of the Open BIM Suite's tests of
// the reader allplan.ts is ported from. Only the checks import it.

// ---- bytes ----------------------------------------------------------------------------------------------

export const f64 = (v: number): number[] => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, v, true);
  return [...b];
};
export const u16 = (v: number): number[] => [v & 255, (v >> 8) & 255];
export const u32 = (v: number): number[] => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
export const i32 = (v: number): number[] => u32(v >>> 0);
export const zeros = (n: number): number[] => new Array<number>(n).fill(0);
export const utf16 = (text: string, units: number): number[] => {
  const out: number[] = [];
  for (let i = 0; i < units; i++) out.push(...u16(i < text.length ? text.charCodeAt(i) : 0x20));
  return out;
};
export function put(r: number[], at: number, bytes: readonly number[]): void {
  for (let i = 0; i < bytes.length; i++) r[at + i] = bytes[i];
}
export function resize(r: number[], n: number): number[] {
  while (r.length < n) r.push(0);
  r.length = n;
  return r;
}
export type V3 = [number, number, number];
export type M12 = readonly number[];
export const IDENTITY: M12 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
export const MOVE: M12 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 10000, 0, 0];
export const TURN: M12 = [0, 1, 0, -1, 0, 0, 0, 0, 1, 0, 5000, 0];
export const MIRROR: M12 = [-1, 0, 0, 0, 1, 0, 0, 0, 1, 20000, 0, 0];
export const FORM_CLIP = 0x0701;
export const FORM_OPEN = 0x0201;

// ---- drawing files, in either layout --------------------------------------------------------------------

export interface Layout {
  readonly name: string;
  readonly version: 2 | 3;
  readonly page: number;
  readonly header: number;
}
export const SPEC: Layout = { name: "format 2", version: 2, page: 0x7ff8, header: 40 };
export const ALLPLAN_2027: Layout = { name: "Allplan 2027", version: 3, page: 0xfff8, header: 56 };

export interface Spec {
  flags1: number;
  kind: number;
  form: number;
  v: number;
  e: number;
  f: number;
  translate: V3;
  vertices: readonly V3[];
  topology: readonly number[];
}

/** The record and file builders of one layout. */
export function builders(L: Layout) {
  const H = L.header;
  const PAGE = L.page;
  const STREAM_START = 12 + 2 * PAGE;

  /**
   * A drawing file of `pages` pages: the name and `stream` from the third page. Allplan 2027's has the
   * name on `namePage` and the stream on `streamPages` (by default the pages from 2 on that it needs),
   * which the table after the last page names; other pages are left empty.
   */
  function file(pages: number, name: string, stream: readonly number[], v3?: { namePage: number; streamPages: number[]; fill?: (d: Uint8Array) => void }): Uint8Array {
    const pageAt = (n: number): number => 12 + n * PAGE;
    const table = 64;
    const d = new Uint8Array(pageAt(pages) + table);
    d.set(L.version === 2 ? [0x52, 0x02, 0x02, 0x00, 0xf8, 0x7f, 0x04, 0x00] : [0x52, 0x02, 0x03, 0x00, 0xf8, 0xff, 0x22, 0x00]);
    d.set(u16((L.version === 2 ? 2 : 4) * pages), 8);
    d.set([8, 8], 10);
    const namePage = v3?.namePage ?? 1;
    d.set(utf16(name, 70), pageAt(namePage) + 4);
    const streamPages = v3?.streamPages ?? Array.from({ length: Math.max(1, Math.ceil(stream.length / PAGE)) }, (_, i) => 2 + i);
    if (stream.length > streamPages.length * PAGE) throw new Error("the stream doesn't fit the pages");
    streamPages.forEach((n, i) => d.set(stream.slice(i * PAGE, (i + 1) * PAGE), pageAt(n)));
    // the table after the last page: arbitrary bytes in the specification's file; Allplan 2027's names its pages
    for (let i = 0; i < table; i++) d[pageAt(pages) + i] = (i * 37 + 11) & 255;
    if (L.version === 3) {
      d.fill(0, pageAt(pages), pageAt(pages) + 32);
      d.set(u16(namePage), pageAt(pages));
      streamPages.forEach((n, i) => d.set(u16(n), pageAt(pages) + 2 + 2 * i));
    }
    v3?.fill?.(d);
    return d;
  }

  /** An element record header of `cls` with length `H + 16·n16 + 8·n8`. */
  function header(cls: number, flags1: number, n16: number, n8: number): number[] {
    const h = zeros(H);
    h[0] = 0x78;
    h[1] = flags1;
    h[4] = cls;
    h[5] = 0x01;
    h[7] = L.version === 2 ? 0x5c : 0x6c;
    put(h, 14, u16(n16));
    if (L.version === 2) {
      h[17] = (n8 >> 16) & 255;
      put(h, 18, u16(n8 & 0xffff));
    } else {
      put(h, 17, [n8 & 255, (n8 >> 8) & 255, (n8 >> 16) & 255]);
      // the record's id
      for (let i = 40; i < 56; i++) h[i] = (i * 29 + 7) & 255;
    }
    return h;
  }

  /** A class 0xC6 body record with a 12-value matrix (identity plus `translate`). */
  function body(s: Spec): number[] {
    const b = [0x1e, 12, 0x03, s.kind, ...zeros(20)];
    for (const v of [1, 0, 0, 0, 1, 0, 0, 0, 1, ...s.translate]) b.push(...f64(v));
    b.push(...u16(s.form), ...u16(0), ...i32(s.v), ...u32(s.e), ...u32(s.f));
    const l = s.topology.length ? (s.topology.length - 8 * s.e - 8 * s.f) / 8 : 4 * Math.max(0, s.f - 2) + s.vertices.length;
    b.push(...u32(l), ...u32(0));
    if (s.kind !== 0) b.push(0x00, 0x00, 0x00, 0x20, 0x00, 0x20, 0x20, 0x38);
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    s.vertices.forEach((p, i) => {
      p.forEach((c) => b.push(...f64(c)));
      if (s.kind !== 4 || i > 0) {
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], p[k] + s.translate[k]);
          hi[k] = Math.max(hi[k], p[k] + s.translate[k]);
        }
      }
    });
    [...lo, ...hi].forEach((c) => b.push(...f64(c)));
    b.push(...s.topology);
    if (b.length % 8 !== 0) throw new Error("a body not a whole number of blocks");
    return [...header(0xc6, s.flags1, 0, b.length / 8), ...b];
  }

  /** A box prism (V = −8) from `lo` to `hi`. */
  function prism(flags1: number, form: number, lo: V3, hi: V3): number[] {
    const ring = [
      [lo[0], lo[1]],
      [hi[0], lo[1]],
      [hi[0], hi[1]],
      [lo[0], hi[1]],
    ];
    const vertices = [...ring.map((p): V3 => [p[0], p[1], lo[2]]), ...ring.map((p): V3 => [p[0], p[1], hi[2]])];
    return body({ flags1, kind: 1, form, v: -8, e: 12, f: 6, translate: [0, 0, 0], vertices, topology: [] });
  }

  /** A box prism of `kind` from local (0, 0, 0) to (1000, 200, 3000), placed by the 12-value matrix `m`. */
  function placedBox(kind: number, form: number, m: M12): number[] {
    const ring = [
      [0, 0],
      [1000, 0],
      [1000, 200],
      [0, 200],
    ];
    const vertices = [...ring.map((p): V3 => [p[0], p[1], 0]), ...ring.map((p): V3 => [p[0], p[1], 3000])];
    const r = body({ flags1: 0, kind, form, v: -8, e: 12, f: 6, translate: [0, 0, 0], vertices, topology: [] });
    m.forEach((v, i) => put(r, H + 24 + 8 * i, f64(v)));
    return r;
  }

  /** A kind 4 body: one horizontal face 1000 × 1000 with a 500 × 500 hole, its outer loop clockwise and its hole walked through reversed edges. */
  function plateWithHole(translate: V3): number[] {
    const z = 5000;
    const vertices: V3[] = [
      [1e9, 1e9, 1e9], // slot 0, unused
      [0, 0, z],
      [0, 1000, z],
      [1000, 1000, z],
      [1000, 0, z],
      [250, 250, z],
      [750, 250, z],
      [750, 750, z],
      [250, 750, z],
    ];
    const edges = [
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 1],
      [6, 5],
      [7, 6],
      [8, 7],
      [5, 8],
    ];
    const topology: number[] = [];
    for (const [a, b] of edges) topology.push(...i32(a), ...i32(b));
    topology.push(...f64(8));
    for (const k of [1, 2, 3, 4, -8, -5, -6, -7]) topology.push(...f64(k));
    return body({ flags1: 0, kind: 4, form: 0x0301, v: 8, e: 8, f: 1, translate, vertices, topology });
  }

  /** A kind 4 body from 1-based `vertices` and faces as loops of vertex numbers; edges are shared between faces and walked reversed where needed. */
  function explicitBody(vertices: readonly V3[], faces: readonly (readonly number[])[][]): number[] {
    const edges: [number, number][] = [];
    const sizes: number[] = [];
    const entries: number[] = [];
    for (const face of faces) {
      sizes.push(face.reduce((n, ring) => n + ring.length, 0));
      for (const ring of face) {
        ring.forEach((a, i) => {
          const b = ring[(i + 1) % ring.length];
          const k = edges.findIndex((e) => (e[0] === a && e[1] === b) || (e[0] === b && e[1] === a));
          if (k < 0) entries.push(edges.push([a, b]));
          else entries.push(edges[k][0] === a ? k + 1 : -(k + 1));
        });
      }
    }
    const topology: number[] = [];
    for (const [a, b] of edges) topology.push(...i32(a), ...i32(b));
    for (const v of [...sizes, ...entries]) topology.push(...f64(v));
    return body({ flags1: 0, kind: 4, form: 0x0301, v: vertices.length, e: edges.length, f: faces.length, translate: [0, 0, 0], vertices: [[0, 0, 0], ...vertices], topology });
  }

  /** A kind-0 open surface (form 0x0201) of one triangle (§9.3). */
  function openTriangle(flags1: number, corners: readonly V3[]): number[] {
    const topology: number[] = [];
    for (const [a, b] of [
      [1, 2],
      [2, 3],
      [3, 1],
    ])
      topology.push(...i32(a), ...i32(b));
    for (const v of [3, 1, 2, 3]) topology.push(...f64(v));
    return body({ flags1, kind: 0, form: FORM_OPEN, v: 3, e: 3, f: 1, translate: [0, 0, 0], vertices: corners, topology });
  }

  function attribute(): number[] {
    return resize([0x12, 0x00, 5, 0x01, 0x00, 0x00, 0xbe, 0x00, ...utf16("Walls", 5)], 8 + 16);
  }

  /** Sets the key (u32 at 24, u16 at 12) of a record (§8). */
  function keyed(record: number[], key: readonly [number, number]): number[] {
    put(record, 24, u32(key[0]));
    put(record, 12, u16(key[1]));
    return record;
  }

  /** An element record (§8): a rectangular outline (n16 = 4) and `n8` blocks of 8 bytes, so q = H + 64. */
  function element(key: readonly [number, number], marker: boolean, name: string, quantities: readonly number[], typeCode: readonly [number, number] | null, n8: number): number[] {
    const r = header(0xef, 0, 4, n8);
    for (const [x, y] of [
      [0, 0],
      [1000, 0],
      [1000, 200],
      [0, 200],
    ])
      r.push(...f64(x), ...f64(y));
    resize(r, H + 64 + 8 * n8);
    const q = H + 64;
    if (marker) put(r, q + 8, [0x7c, 0x7c, 0x7c, 0x7c]);
    put(r, q + 32, utf16(name, 36));
    quantities.forEach((v, i) => put(r, q + 104 + 8 * i, f64(v)));
    if (typeCode && q + 284 <= r.length) {
      r[q + 280] = 0x81;
      r[q + 282] = typeCode[0];
      r[q + 283] = typeCode[1];
    }
    return keyed(r, key);
  }

  /** A representation (0x50): 3D or 2D, its nested records 176 bytes past its header. */
  function representation(threeD: boolean, nested: readonly number[]): number[] {
    const len = H + 176 + nested.length;
    const r = resize(header(0x50, 0, 0, (len - H) / 8), H + 176);
    r[H + 40] = threeD ? 0 : 1;
    r[H + 41] = threeD ? 1 : 0;
    return [...r, ...nested];
  }

  /** A macro definition (0x5A): number, name and representations 336 bytes past its header (§9.1). */
  function definition(number: number, name: string, representations: readonly number[][]): number[] {
    const start = H + 336;
    const len = start + representations.reduce((n, r) => n + r.length, 0);
    const d = resize(header(0x5a, 0, 0, (len - H) / 8), start);
    put(d, 28, u32(number));
    put(d, H + 8, [0x7c, 0x7c, 0x7c, 0x7c]);
    put(d, H + 32, utf16(name, 32));
    return [...d, ...representations.flat()];
  }

  /** A macro placement (0xEB) with a four-point outline, a name and a matrix in the 104 bytes before its last 8 (§9.2). */
  function placement(number: number, name: string, m: M12): number[] {
    const r = resize(header(0xeb, 0, 4, 24), H + 256);
    put(r, 28, u32(number));
    const q = H + 64;
    put(r, q + 8, [0x7c, 0x7c, 0x7c, 0x7c]);
    put(r, q + 16, utf16(name, 32));
    m.forEach((v, i) => put(r, r.length - 104 + 8 * i, f64(v)));
    return r;
  }

  /** A 2D line (0x82) or polyline (0x84) record. */
  function lineRecord(points: readonly (readonly [number, number])[], key: readonly [number, number]): number[] {
    const r = header(points.length === 2 ? 0x82 : 0x84, 0, points.length, 0);
    for (const p of points) r.push(...f64(p[0]), ...f64(p[1]));
    return keyed(r, key);
  }

  /** A circular arc (0x88, §12.2): its centre, start angle and radius, the radius again in the fifth number. */
  function arcRecord(center: readonly [number, number], start: number, radius: number, key: readonly [number, number], radiusY = radius): number[] {
    const r = header(0x88, 0, 1, 5);
    r.push(...f64(center[0]), ...f64(center[1]), ...f64(start), ...f64(radius), ...f64(radiusY));
    while (r.length < H + 56) r.push(0);
    return keyed(r, key);
  }

  /** A text (0x8c, §12.3): the frame's four corners, a closing point, the anchor and a zero point; then the characters from byte 222. */
  /**
   * A text record as Allplan 2027 writes one: the seven points, the height and character width (tenths of a mm) at
   * H + 144 and H + 152, a u16 measure at H + 166 (here 0x5b, a printable '[' as in the template, which must not be
   * read as part of the text), the string from H + 168 and its NUL.
   */
  function textRecord(frame: readonly [number, number, number, number], anchor: readonly [number, number], text: string, key: readonly [number, number], size = 0, charWidth = size): number[] {
    const [x0, y0, x1, y1] = frame;
    const r = header(0x8c, 0, 7, 13);
    for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0], anchor, [0, 0]] as const) r.push(...f64(x), ...f64(y));
    while (r.length < H + 144) r.push(0);
    r.push(...f64(size), ...f64(charWidth));
    while (r.length < H + 166) r.push(0);
    r.push(...u16(0x5b));
    for (const ch of text) r.push(...u16(ch.charCodeAt(0)));
    r.push(0, 0);
    while (r.length < H + 216) r.push(0);
    return keyed(r, key);
  }

  /** The stream of §7.1 plus the other cases. */
  function sampleStream(): number[] {
    const boxed = prism(0, 0x0301, [0, 0, 0], [1000, 200, 3000]);
    return [
      ...header(0x64, 0, 0, boxed.length / 8),
      ...boxed,
      ...attribute(),
      ...zeros(16),
      ...plateWithHole([10000, 0, 0]),
      ...header(0x62, 0, 0, 0),
      ...header(0x82, 0, 2, 0),
      ...new Array<number>(32).fill(0x11),
      ...prism(1, 0x0301, [2000, 0, 0], [3000, 200, 2000]),
      ...prism(0, FORM_CLIP, [-1e6, -1e6, -10000], [1e6, 1e6, 100000]),
      // garbage that is no record, then a body the reader finds again
      ...new Array<number>(24).fill(0xff),
      ...prism(0, 0x0301, [0, 5000, -300], [500, 5500, 0]),
    ];
  }

  /** The macro stream of §7.5 plus the other cases, with the placements' offsets. */
  function macroStream(): { stream: number[]; placements: number[] } {
    const boxed = prism(0, 0x0301, [0, 0, 0], [1000, 200, 3000]);
    const triangle = openTriangle(0, [
      [0, 0, 3000],
      [1000, 0, 3000],
      [0, 200, 3000],
    ]);
    const opening = prism(1, 0x0301, [100, 0, 100], [900, 200, 900]);
    const flat = prism(0, 0x0301, [0, 0, 0], [5e5, 5e5, 1]);
    const chair = definition(7, "Stuhl", [representation(false, flat), representation(true, [...boxed, ...triangle, ...opening])]);
    const second = definition(7, "Second", [representation(true, flat)]);
    const planOnly = definition(8, "Nur 2D", [representation(false, flat)]);
    const short = resize(header(0xeb, 0, 0, 3), H + 24);
    put(short, 28, u32(7));
    const stream: number[] = [];
    const placements: number[] = [];
    const add = (record: number[], isPlacement = false): void => {
      if (isPlacement) placements.push(STREAM_START + stream.length);
      stream.push(...record);
    };
    // 0: placed before its definition; 1: no name of its own (the macro's); 2: mirrored
    add(placement(7, "Chair", MOVE), true);
    add(chair);
    add(placement(7, "", TURN), true);
    add(placement(7, "Mirrored chair", MIRROR), true);
    // 3: an unknown macro, 4: a macro without 3D, 5: a catalogue name, 6: too short
    add(placement(99, "Ghost", MOVE), true);
    add(planOnly);
    add(placement(8, "Plan", MOVE), true);
    add(placement(7, "ID-WD\\", MOVE), true);
    add(short, true);
    // a later definition with the same number doesn't count
    add(second);
    // an open surface in the drawing itself, its loop running so that a closed body would turn round
    add(
      openTriangle(0, [
        [0, 0, 0],
        [1000, 0, 1000],
        [1000, 1000, 0],
      ]),
    );
    return { stream, placements };
  }

  return { H, PAGE, STREAM_START, file, header, body, prism, placedBox, plateWithHole, explicitBody, openTriangle, keyed, element, representation, definition, placement, lineRecord, arcRecord, textRecord, sampleStream, macroStream };
}
