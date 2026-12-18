// allplan.wasm's warm-up (format's WasmSlot.warmWith, see "First calls" in format/src/wasm.ts): a made-up drawing of a few
// hexagonal prisms in the 2026 layout, read by operation 0 as parseAllplan reads a file, so the module's code for the whole
// read (the record walk, each body's faces, the model and its answer) is compiled before a drawing is chosen. Its answer is
// dropped. Made up here, from no file. madeDrawing(n) is the same layout at n prisms (the route check's sizes).

const H = 40;
const PAGE = 0x7ff8;
const dv = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** One element record: its 40-byte header (class 0xc6 for a body, key in the header), then its payload. */
function record(payload: Uint8Array, cls: number, key: [number, number]): Uint8Array {
  const size = Math.ceil(payload.length / 8) * 8;
  const out = new Uint8Array(H + size);
  out.set(payload, H);
  const v = dv(out);
  out[0] = 0x08;
  out[4] = cls;
  out[7] = 0x50;
  v.setUint16(12, key[1], true);
  v.setUint16(14, 0, true);
  const n8 = size / 8;
  out[17] = (n8 >> 16) & 0xff;
  out[18] = n8 & 0xff;
  out[19] = (n8 >> 8) & 0xff;
  v.setUint32(24, key[0], true);
  return out;
}

/** A body record of one hexagonal prism of 400 mm radius and 3 m height, at grid cell i. */
function prism(i: number): Uint8Array {
  const hh = 6;
  const cx = (i % 100) * 1000;
  const cy = Math.floor(i / 100) * 1000;
  const ring = Array.from({ length: hh }, (_, k) => [cx + 400 * Math.cos((k * Math.PI) / 3), cy + 400 * Math.sin((k * Math.PI) / 3)]);
  const verts: number[][] = [...ring.map(([x, y]) => [x, y, 0]), ...ring.map(([x, y]) => [x, y, 3000])];
  const verticesAt = 24 + 32;
  const boxAt = verticesAt + 24 * verts.length;
  const topoAt = boxAt + 48;
  const pl = new Uint8Array(topoAt + 16);
  const p = dv(pl);
  pl[0] = 0x1e;
  pl[2] = 0x03;
  p.setUint16(24, 0x0301, true);
  p.setInt32(28, -2 * hh, true);
  p.setUint32(36, 1, true);
  verts.forEach((q, k) => {
    for (let c = 0; c < 3; c++) p.setFloat64(verticesAt + 24 * k + 8 * c, q[c] ?? 0, true);
  });
  return record(pl, 0xc6, [1 + (i % 50), 1 + (i % 7)]);
}

/** A drawing file of n prisms: its header, its name page and its stream of records (the layout the reader's first case reads). */
export function madeDrawing(n: number): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let i = 0; i < n; i++) parts.push(prism(i));
  const stream = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    stream.set(p, at);
    at += p.length;
  }
  const pages = 2 + Math.max(1, Math.ceil(stream.length / PAGE)) + 1;
  const file = new Uint8Array(12 + pages * PAGE);
  const v = dv(file);
  file.set([0x52, 0x02]);
  v.setUint16(2, 2, true);
  v.setUint16(4, PAGE, true);
  v.setUint16(8, pages * 2, true);
  file[10] = 8;
  file[11] = 8;
  const name = "Route";
  for (let i = 0; i < name.length; i++) v.setUint16(12 + PAGE + 4 + 2 * i, name.charCodeAt(i), true);
  file.set(stream, 12 + 2 * PAGE);
  return file;
}

/** The warm-up's drawing: four prisms. */
export const WARM_DRAWING: Uint8Array = madeDrawing(4);
