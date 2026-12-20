// Made-up FBX files for fbxRecordsWasm.check.ts and fbxRecordsRoute.check.ts: a record tree written as binary (any
// version, raw or zlib arrays) or as ASCII, and scenes of a grid of quads or of many models, at any size. Not a check
// itself; it holds no assertions.

import { deflateSync } from "node:zlib";

/** A property: a scalar of a binary type code, or an array of one. */
export type MadeProp = { t: "S" | "R" | "Y" | "C" | "I" | "F" | "D" | "L"; v: number | string | Uint8Array } | { arr: "d" | "f" | "l" | "i" | "b" | "c"; v: ArrayLike<number>; zlib?: boolean };
export type MadeNode = { name: string | Uint8Array; props: MadeProp[]; children?: MadeNode[] };

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** Bytes written front to back, the buffer doubled when full. */
class Out {
  a = new Uint8Array(1 << 16);
  n = 0;
  dv = new DataView(this.a.buffer);
  room(k: number): void {
    if (this.n + k <= this.a.length) return;
    const b = new Uint8Array(Math.max(this.a.length * 2, this.n + k));
    b.set(this.a.subarray(0, this.n));
    this.a = b;
    this.dv = new DataView(b.buffer);
  }
  u8(x: number): void { this.room(1); this.a[this.n++] = x & 0xff; }
  u32(x: number): void { this.room(4); this.dv.setUint32(this.n, x >>> 0, true); this.n += 4; }
  u64(x: number | bigint): void { this.room(8); this.dv.setBigUint64(this.n, BigInt.asUintN(64, BigInt(x)), true); this.n += 8; }
  raw(b: Uint8Array): void { this.room(b.length); this.a.set(b, this.n); this.n += b.length; }
  zeros(k: number): void { this.room(k); this.a.fill(0, this.n, this.n + k); this.n += k; }
}

function arrayBytes(p: { arr: string; v: ArrayLike<number> }): Uint8Array {
  const size = p.arr === "d" || p.arr === "l" ? 8 : p.arr === "f" || p.arr === "i" ? 4 : 1;
  const dv = new DataView(new ArrayBuffer(p.v.length * size));
  for (let i = 0; i < p.v.length; i++) {
    const x = p.v[i]!;
    if (p.arr === "d") dv.setFloat64(i * 8, x, true);
    else if (p.arr === "l") dv.setBigInt64(i * 8, BigInt(Math.trunc(x)), true);
    else if (p.arr === "f") dv.setFloat32(i * 4, x, true);
    else if (p.arr === "i") dv.setInt32(i * 4, x, true);
    else dv.setUint8(i, x ? 1 : 0);
  }
  return new Uint8Array(dv.buffer);
}

function writeProp(out: Out, p: MadeProp): void {
  if ("arr" in p) {
    out.u8(p.arr.charCodeAt(0));
    const data = arrayBytes(p);
    const body = p.zlib ? deflateSync(data) : data;
    out.u32(p.v.length);
    out.u32(p.zlib ? 1 : 0);
    out.u32(body.length);
    out.raw(body);
    return;
  }
  out.u8(p.t.charCodeAt(0));
  const v = p.v;
  if (p.t === "S" || p.t === "R") {
    const b = typeof v === "string" ? enc(v) : (v as Uint8Array);
    out.u32(b.length);
    out.raw(b);
  } else if (p.t === "Y") { out.room(2); out.dv.setInt16(out.n, v as number, true); out.n += 2; }
  else if (p.t === "C") out.u8(v ? 1 : 0);
  else if (p.t === "I") { out.room(4); out.dv.setInt32(out.n, v as number, true); out.n += 4; }
  else if (p.t === "F") { out.room(4); out.dv.setFloat32(out.n, v as number, true); out.n += 4; }
  else if (p.t === "D") { out.room(8); out.dv.setFloat64(out.n, v as number, true); out.n += 8; }
  else out.u64(v as number);
}

function writeNode(out: Out, n: MadeNode, wide: boolean): void {
  const start = out.n;
  if (wide) { out.u64(0); out.u64(n.props.length); out.u64(0); }
  else { out.u32(0); out.u32(n.props.length); out.u32(0); }
  const name = typeof n.name === "string" ? enc(n.name) : n.name;
  out.u8(name.length);
  out.raw(name);
  const propsAt = out.n;
  for (const p of n.props) writeProp(out, p);
  const propsLength = out.n - propsAt;
  const kids = n.children ?? [];
  for (const c of kids) writeNode(out, c, wide);
  if (kids.length) out.zeros(wide ? 25 : 13);
  if (wide) { out.dv.setBigUint64(start, BigInt(out.n), true); out.dv.setBigUint64(start + 16, BigInt(propsLength), true); }
  else { out.dv.setUint32(start, out.n, true); out.dv.setUint32(start + 8, propsLength, true); }
}

/** A binary FBX file of these records: header, records (32-bit offsets before 7500, 64-bit from it), the null record. */
export function binaryFbx(version: number, top: MadeNode[]): Uint8Array {
  const out = new Out();
  out.raw(enc("Kaydara FBX Binary  \0"));
  out.u8(0x1a);
  out.u8(0x00);
  out.u32(version);
  for (const n of top) writeNode(out, n, version >= 7500);
  out.zeros(version >= 7500 ? 25 : 13);
  out.zeros(20);
  return out.a.slice(0, out.n);
}

/** An ASCII FBX file of these records, as Blender and the FBX SDK write it: `Name: values {`, arrays as `*n { a: ... }`. */
export function asciiFbx(version: number, top: MadeNode[]): Uint8Array {
  const parts: string[] = [`; FBX ${Math.floor(version / 1000)}.${Math.floor(version / 100) % 10}.0 project file\n`];
  const value = (p: MadeProp): string => {
    if ("arr" in p) {
      const items: string[] = new Array(p.v.length);
      for (let i = 0; i < p.v.length; i++) items[i] = p.arr === "f" ? String(Math.fround(p.v[i]!)) : p.arr === "b" || p.arr === "c" ? (p.v[i] ? "1" : "0") : String(p.v[i]);
      return `*${p.v.length} {\n\ta: ${items.join(",")}\n}`;
    }
    if (p.t === "S") return `"${String(p.v).replace(/"/g, "'").replace(/\x00\x01/g, "::")}"`;
    if (p.t === "R") return `"${Buffer.from(p.v as Uint8Array).toString("base64")}"`;
    return String(p.v);
  };
  const write = (n: MadeNode, indent: string): void => {
    const arrays = n.props.filter((p) => "arr" in p);
    const scalars = n.props.filter((p) => !("arr" in p));
    const kids = n.children ?? [];
    let line = `${indent}${n.name}: ${scalars.map(value).join(", ")}`;
    if (arrays.length === 1 && !kids.length) {
      parts.push(`${line}${scalars.length ? ", " : ""}${value(arrays[0]!)}\n`);
      return;
    }
    if (kids.length || arrays.length) {
      line += " {\n";
      parts.push(line);
      for (const a of arrays) {
        const p = a as { v: ArrayLike<number> };
        parts.push(`${indent}\ta: ${Array.from(p.v).join(",")}\n`);
      }
      for (const c of kids) write(c, `${indent}\t`);
      parts.push(`${indent}}\n`);
    } else parts.push(`${line}\n`);
  };
  for (const n of top) write(n, "");
  return enc(parts.join(""));
}

/** A grid of nx × ny quads as one Geometry and Model, placed by a connection. */
export function gridScene(version: number, nx: number, ny: number, opts: { zlib?: boolean; floats?: boolean } = {}): MadeNode[] {
  const verts = new Float64Array(3 * (nx + 1) * (ny + 1));
  let v = 0;
  for (let y = 0; y <= ny; y++)
    for (let x = 0; x <= nx; x++) {
      verts[v++] = x * 0.1;
      verts[v++] = y * 0.1;
      verts[v++] = Math.sin(x / 3) * Math.cos(y / 5);
    }
  const idx = new Int32Array(4 * nx * ny);
  let q = 0;
  for (let y = 0; y < ny; y++)
    for (let x = 0; x < nx; x++) {
      const a = y * (nx + 1) + x;
      idx[q++] = a;
      idx[q++] = a + 1;
      idx[q++] = a + nx + 2;
      idx[q++] = -(a + nx + 1) - 1;
    }
  const normals = new Float64Array(3 * idx.length);
  for (let i = 2; i < normals.length; i += 3) normals[i] = 1;
  return [
    { name: "FBXHeaderExtension", props: [], children: [{ name: "FBXVersion", props: [{ t: "I", v: version }] }] },
    {
      name: "Objects",
      props: [],
      children: [
        {
          name: "Geometry",
          props: [{ t: "L", v: 1001 }, { t: "S", v: "Grid\x00\x01Geometry" }, { t: "S", v: "Mesh" }],
          children: [
            { name: "Vertices", props: [{ arr: opts.floats ? "f" : "d", v: verts, zlib: opts.zlib }] },
            { name: "PolygonVertexIndex", props: [{ arr: "i", v: idx, zlib: opts.zlib }] },
            { name: "GeometryVersion", props: [{ t: "I", v: 124 }] },
            { name: "LayerElementNormal", props: [{ t: "I", v: 0 }], children: [{ name: "Normals", props: [{ arr: "d", v: normals, zlib: opts.zlib }] }] },
          ],
        },
        { name: "Model", props: [{ t: "L", v: 2001 }, { t: "S", v: "Grid\x00\x01Model" }, { t: "S", v: "Mesh" }], children: [{ name: "Version", props: [{ t: "I", v: 232 }] }] },
      ],
    },
    { name: "Connections", props: [], children: [{ name: "C", props: [{ t: "S", v: "OO" }, { t: "L", v: 1001 }, { t: "L", v: 2001 }] }] },
  ];
}

/** `count` models, each a box Geometry with its Properties70 and connections, as an exporter writes a scene of many objects. */
export function manyModels(version: number, count: number, opts: { zlib?: boolean } = {}): MadeNode[] {
  const box = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1];
  const faces = [0, 1, 2, -4, 4, 5, 6, -8, 0, 1, 5, -5, 1, 2, 6, -6, 2, 3, 7, -7, 3, 0, 4, -8];
  const objects: MadeNode[] = [];
  const conns: MadeNode[] = [];
  const P = (name: string, type: string, flag: string, ...v: MadeProp[]): MadeNode => ({ name: "P", props: [{ t: "S", v: name }, { t: "S", v: type }, { t: "S", v: "" }, { t: "S", v: flag }, ...v] });
  for (let i = 0; i < count; i++) {
    const g = 1_000_000 + 2 * i, m = g + 1;
    objects.push({
      name: "Geometry",
      props: [{ t: "L", v: g }, { t: "S", v: `Box${i}\x00\x01Geometry` }, { t: "S", v: "Mesh" }],
      children: [
        { name: "Vertices", props: [{ arr: "d", v: box.map((x) => x + i), zlib: opts.zlib }] },
        { name: "PolygonVertexIndex", props: [{ arr: "i", v: faces, zlib: opts.zlib }] },
        { name: "GeometryVersion", props: [{ t: "I", v: 124 }] },
      ],
    });
    objects.push({
      name: "Model",
      props: [{ t: "L", v: m }, { t: "S", v: `Box${i}\x00\x01Model` }, { t: "S", v: "Mesh" }],
      children: [
        { name: "Version", props: [{ t: "I", v: 232 }] },
        {
          name: "Properties70",
          props: [],
          children: [
            P("Lcl Translation", "Lcl Translation", "A", { t: "D", v: i * 1.5 }, { t: "D", v: 0 }, { t: "D", v: -i }),
            P("Lcl Rotation", "Lcl Rotation", "A", { t: "D", v: 0 }, { t: "D", v: 45 }, { t: "D", v: 0 }),
            P("Lcl Scaling", "Lcl Scaling", "A", { t: "D", v: 1 }, { t: "D", v: 1 }, { t: "D", v: 1 }),
            P("DefaultAttributeIndex", "int", "Integer", { t: "I", v: 0 }),
          ],
        },
        { name: "Shading", props: [{ t: "C", v: 1 }] },
        { name: "Culling", props: [{ t: "S", v: "CullingOff" }] },
      ],
    });
    conns.push({ name: "C", props: [{ t: "S", v: "OO" }, { t: "L", v: g }, { t: "L", v: m }] });
    conns.push({ name: "C", props: [{ t: "S", v: "OO" }, { t: "L", v: m }, { t: "L", v: 0 }] });
  }
  return [
    { name: "FBXHeaderExtension", props: [], children: [{ name: "FBXVersion", props: [{ t: "I", v: version }] }] },
    { name: "Objects", props: [], children: objects },
    { name: "Connections", props: [], children: conns },
  ];
}

/** A box and an embedded picture of `kb` KB (a Video record's Content: raw bytes in binary, base64 text in ASCII). */
export function embedded(version: number, kb: number): MadeNode[] {
  const bytes = new Uint8Array(kb * 1024);
  let s = 7;
  for (let i = 0; i < bytes.length; i++) bytes[i] = (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 24;
  const scene = manyModels(version, 1);
  scene[1]!.children!.push({ name: "Video", props: [{ t: "L", v: 3001 }, { t: "S", v: "Video\x00\x01Video" }, { t: "S", v: "Clip" }], children: [{ name: "Type", props: [{ t: "S", v: "Clip" }] }, { name: "Content", props: [{ t: "R", v: bytes }] }] });
  return scene;
}
