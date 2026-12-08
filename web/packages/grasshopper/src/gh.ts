// The binary form of a Grasshopper archive (.gh) read into the archive tree of archive.ts.
// Layout, as the files show it (see archive.ts for the sources): the whole file is one raw
// DEFLATE stream. Inside it, a chunk is: name (a .NET string: a 7-bit length, then UTF-8),
// index (int32, -1 for none), item count (int32), child chunk count (int32), the items, then the
// child chunks. An item is: name, index (int32, -1 for none), type code (int32), then the value
// in that type's binary form. Little-endian throughout, as .NET writes it.

import { COMPOSITE_FIELDS, GhFormatError, TYPE_NAMES, decimalText, guidText, inflateRaw, type GhChunk, type GhItem, type GhItemValue } from "./archive.ts";

const utf8 = new TextDecoder("utf-8");

class Reader {
  private readonly view: DataView;
  pos = 0;

  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private need(n: number): void {
    if (n < 0 || this.pos + n > this.bytes.length) {
      throw new GhFormatError(`the .gh file ends early: ${n} more bytes are needed at byte ${this.pos}`);
    }
  }

  u8(): number {
    this.need(1);
    return this.bytes[this.pos++];
  }

  i32(): number {
    this.need(4);
    const v = this.view.getInt32(this.pos, true);
    this.pos += 4;
    return v;
  }

  i64(): string {
    this.need(8);
    const v = this.view.getBigInt64(this.pos, true);
    this.pos += 8;
    return v.toString();
  }

  f32(): number {
    this.need(4);
    const v = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }

  f64(): number {
    this.need(8);
    const v = this.view.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }

  raw(n: number): Uint8Array {
    this.need(n);
    const out = this.bytes.slice(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  /** A .NET string: its byte length as a 7-bit encoded int, then UTF-8. */
  str(): string {
    let len = 0;
    let shift = 0;
    for (;;) {
      const b = this.u8();
      len |= (b & 0x7f) << shift;
      shift += 7;
      if ((b & 0x80) === 0) break;
      if (shift > 28) throw new GhFormatError(`the .gh file has a bad string length at byte ${this.pos}`);
    }
    return utf8.decode(this.raw(len));
  }

  /** A count that must fit in the bytes left (each entry takes at least one byte). */
  count(what: string): number {
    const n = this.i32();
    if (n < 0 || n > this.bytes.length - this.pos) throw new GhFormatError(`the .gh file has a bad ${what} count ${n} at byte ${this.pos}`);
    return n;
  }
}

function valueOf(r: Reader, code: number): GhItemValue {
  switch (code) {
    case 1:
      return r.u8() !== 0;
    case 2:
      return r.u8();
    case 3:
      return r.i32();
    case 4:
    case 8:
      return r.i64();
    case 5:
      return r.f32();
    case 6:
      return r.f64();
    case 7: {
      const lo = r.i32();
      const mid = r.i32();
      const hi = r.i32();
      const flags = r.i32();
      return decimalText(lo, mid, hi, flags);
    }
    case 9:
      return guidText(r.raw(16));
    case 10:
      return r.str();
    case 20:
    case 37: {
      const n = r.i32();
      if (n < 0) throw new GhFormatError(`the .gh file has a bad byte count at byte ${r.pos}`);
      return r.raw(n);
    }
    case 36: {
      // a little-endian ARGB int32: the bytes are B, G, R, A
      const [B, G, R, A] = r.raw(4);
      return { A, R, G, B };
    }
    case 80:
      return { Major: r.i32(), Minor: r.i32(), Revision: r.i32() };
    default: {
      const fields = COMPOSITE_FIELDS[code];
      if (!fields) throw new GhFormatError(`the .gh file holds an item of unknown type code ${code} at byte ${r.pos}`);
      const single = code === 31 || code === 33 || code === 35;
      const integer = code === 30 || code === 32 || code === 34;
      const out: Record<string, number> = {};
      for (const f of fields) out[f] = integer ? r.i32() : single ? r.f32() : r.f64();
      return out;
    }
  }
}

function chunkOf(r: Reader, depth: number): GhChunk {
  if (depth > 256) throw new GhFormatError("the .gh file nests its chunks too deeply");
  const name = r.str();
  const index = r.i32();
  const itemCount = r.count("item");
  const chunkCount = r.count("chunk");
  const items: GhItem[] = [];
  for (let i = 0; i < itemCount; i++) {
    const iname = r.str();
    const iindex = r.i32();
    const code = r.i32();
    const value = valueOf(r, code);
    items.push({ name: iname, index: iindex === -1 ? null : iindex, code, value });
  }
  const chunks: GhChunk[] = [];
  for (let i = 0; i < chunkCount; i++) chunks.push(chunkOf(r, depth + 1));
  return { name, index: index === -1 ? null : index, items, chunks };
}

/** The .gh bytes as an archive tree. Throws a GhFormatError if they are damaged or do not fit the layout. */
export function parseGh(bytes: Uint8Array): GhChunk {
  const body = inflateRaw(bytes);
  const r = new Reader(body);
  const root = chunkOf(r, 0);
  if (r.pos !== body.length) throw new GhFormatError(`the .gh file has ${body.length - r.pos} unread bytes after its last chunk`);
  return root;
}

export { TYPE_NAMES };
