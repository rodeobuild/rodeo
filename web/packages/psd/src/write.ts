// Writes a Photoshop document as a PSD (version 1) or PSB (version 2, the large format) file, 8-bit
// RGB, following Adobe's "Photoshop File Formats Specification": layer records bottom first, each
// layer's pixels as PackBits-compressed channels over its own bounds, groups as folder dividers,
// and the merged picture. Pure bytes out: no DOM here.

import { blendInfo } from "@rodeo.build/raster/blend";
import { compositeLayers } from "./composite.ts";
import type { PsdDoc, PsdLayer } from "./types.ts";
import { packRow } from "./packbits.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export interface WriteOptions {
  /** write the large-document format (PSB) even when the picture is small */
  readonly big?: boolean;
}

/** Sides a PSD may have; anything larger is written as PSB. */
const PSD_MAX_SIDE = 30000;
/** Sides a PSB may have. */
const PSB_MAX_SIDE = 300000;

/** A growable big-endian byte buffer. */
class Out {
  private buf = new Uint8Array(4096);
  private view = new DataView(this.buf.buffer);
  length = 0;

  private room(n: number): void {
    if (this.length + n <= this.buf.length) return;
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.length + n));
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  u8(v: number): void {
    this.room(1);
    this.buf[this.length++] = v & 255;
  }

  u16(v: number): void {
    this.room(2);
    this.view.setUint16(this.length, v & 0xffff);
    this.length += 2;
  }

  i16(v: number): void {
    this.room(2);
    this.view.setInt16(this.length, v);
    this.length += 2;
  }

  u32(v: number): void {
    this.room(4);
    this.view.setUint32(this.length, v >>> 0);
    this.length += 4;
  }

  i32(v: number): void {
    this.room(4);
    this.view.setInt32(this.length, v);
    this.length += 4;
  }

  u64(v: number): void {
    this.u32(Math.floor(v / 4294967296));
    this.u32(v >>> 0);
  }

  /** A length: 4 bytes in a PSD, 8 in a PSB. */
  len(big: boolean, v: number): void {
    if (big) this.u64(v);
    else this.u32(v);
  }

  bytes(b: Uint8Array): void {
    this.room(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
  }

  /** Four ASCII characters ("8BIM", "lsct"). */
  tag(s: string): void {
    for (let i = 0; i < 4; i++) this.u8(s.charCodeAt(i) ?? 32);
  }

  zeros(n: number): void {
    this.room(n);
    this.buf.fill(0, this.length, this.length + n);
    this.length += n;
  }

  /** The bytes written so far (a copy). */
  finish(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

/**
 * One 8-bit plane (w × h) as a channel's image data: its compression code (1, RLE), the row
 * byte counts, then the packed rows. Empty planes are just the code.
 */
function rleChannel(plane: Uint8Array, w: number, h: number, big: boolean): Uint8Array {
  if (w <= 0 || h <= 0) return Uint8Array.of(0, 0);
  const rows: Uint8Array[] = [];
  for (let y = 0; y < h; y++) rows.push(packRow(plane.subarray(y * w, (y + 1) * w)));
  const cw = big ? 4 : 2;
  const counts = new Out();
  let total = 2 + rows.length * cw;
  for (const r of rows) {
    if (big) counts.u32(r.length);
    else counts.u16(r.length);
    total += r.length;
  }
  const out = new Out();
  out.u16(1);
  out.bytes(counts.finish());
  for (const r of rows) out.bytes(r);
  if (out.length !== total) throw new Error("channel size mismatch");
  return out.finish();
}

/** One colour channel of an RGBA picture (0 R, 1 G, 2 B, 3 alpha) over `w` × `h`. */
function planeOf(rgba: Uint8ClampedArray, w: number, h: number, c: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = rgba[i * 4 + c];
  return out;
}

/** A name as Pascal bytes (Latin-1; other characters become "?"), padded so the field is a multiple of `pad`. */
function pascal(out: Out, name: string, pad: number): void {
  const bytes = Array.from(name.slice(0, 255), (ch) => (ch.charCodeAt(0) < 256 ? ch.charCodeAt(0) : 63));
  out.u8(bytes.length);
  for (const b of bytes) out.u8(b);
  let total = 1 + bytes.length;
  while (total % pad !== 0) {
    out.u8(0);
    total++;
  }
}

/**
 * A layer's additional-information block: '8BIM', its key, a length, then the data. The data is not padded
 * in a layer record (psd-tools writes them with padding 1, and a 'luni' of 14 bytes is followed by the next block).
 */
function block(out: Out, key: string, data: Uint8Array): void {
  out.tag("8BIM");
  out.tag(key);
  out.u32(data.length);
  out.bytes(data);
}

/** UTF-16 big-endian name data for 'luni': a character count, then the code units. */
function unicodeName(name: string): Uint8Array {
  const out = new Out();
  out.u32(name.length);
  for (let i = 0; i < name.length; i++) out.u16(name.charCodeAt(i));
  return out.finish();
}

/** One layer record as the writer sees it: its bounds, channel data (in channel order), and its settings. */
interface Rec {
  readonly name: string;
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
  /** channel id and its encoded image data (with the compression code) */
  readonly channels: readonly { readonly id: number; readonly data: Uint8Array }[];
  readonly blendKey: string;
  readonly opacity: number;
  readonly clipped: boolean;
  readonly hidden: boolean;
  readonly locked: boolean;
  /** Photoshop's Fill, 0–255, for a pixel layer */
  readonly fill: number | null;
  /** a folder's divider: 1 open, 2 closed, 3 bounding section; null for a pixel layer */
  readonly divider: { readonly type: number; readonly key: string } | null;
}

/** Records for `layers` (top first), bottom first, a group as its bounding divider, its layers, then its folder. */
function recordsOf(layers: readonly PsdLayer[], big: boolean, out: Rec[]): void {
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (l.kind === "group") {
      const key = l.passThrough ? "pass" : blendInfo(l.blend).key;
      out.push(divider("</Layer group>", 3, "norm"));
      recordsOf(l.children, big, out);
      out.push({
        name: l.name,
        top: 0,
        left: 0,
        bottom: 0,
        right: 0,
        channels: [],
        blendKey: key,
        opacity: l.opacity,
        clipped: l.clipped,
        hidden: l.hidden,
        locked: l.locked,
        fill: null,
        divider: { type: l.closed ? 2 : 1, key },
      });
      continue;
    }
    out.push(pixelRecord(l, big));
  }
}

/** A bounding divider record (no pixels). */
function divider(name: string, type: number, key: string): Rec {
  return {
    name,
    top: 0,
    left: 0,
    bottom: 0,
    right: 0,
    channels: [],
    blendKey: key,
    opacity: 255,
    clipped: false,
    hidden: false,
    locked: false,
    fill: null,
    divider: { type, key },
  };
}

/** A pixel layer's record: its bounds, and its four channels (alpha, R, G, B) compressed with RLE. */
function pixelRecord(l: PsdLayer, big: boolean): Rec {
  const w = Math.max(0, l.width);
  const h = Math.max(0, l.height);
  const empty = w === 0 || h === 0;
  const channels = [-1, 0, 1, 2].map((id) => ({
    id,
    data: empty ? Uint8Array.of(0, 0) : rleChannel(planeOf(l.rgba, w, h, id === -1 ? 3 : id), w, h, big),
  }));
  return {
    name: l.name,
    top: l.top,
    left: l.left,
    bottom: l.top + h,
    right: l.left + w,
    channels,
    blendKey: blendInfo(l.blend).key,
    opacity: l.opacity,
    clipped: l.clipped,
    hidden: l.hidden,
    locked: l.locked,
    fill: l.fill,
    divider: null,
  };
}

/** Writes one layer record (Adobe: layer records, section 'Layer records'). */
function writeRecord(out: Out, rec: Rec, big: boolean): void {
  out.i32(rec.top);
  out.i32(rec.left);
  out.i32(rec.bottom);
  out.i32(rec.right);
  out.u16(rec.channels.length);
  for (const ch of rec.channels) {
    out.i16(ch.id);
    out.len(big, ch.data.length);
  }
  out.tag("8BIM");
  out.tag(rec.blendKey);
  out.u8(Math.round(rec.opacity));
  out.u8(rec.clipped ? 1 : 0);
  out.u8((rec.locked ? 1 : 0) | (rec.hidden ? 2 : 0) | 8);
  out.u8(0);

  // the extra data: mask (none), blending ranges, name, additional information
  const extra = new Out();
  extra.u32(0);
  const ranges = 8 + 8 * rec.channels.length;
  extra.u32(ranges);
  // composite gray, then each channel: source and destination ranges (0–255)
  extra.bytes(Uint8Array.of(0, 0, 255, 255, 0, 0, 255, 255));
  for (let i = 0; i < rec.channels.length; i++) extra.bytes(Uint8Array.of(0, 0, 255, 255, 0, 0, 255, 255));
  pascal(extra, rec.name, 4);
  block(extra, "luni", unicodeName(rec.name));
  if (rec.fill !== null) block(extra, "iOpa", Uint8Array.of(rec.fill));
  if (rec.locked) block(extra, "lspf", Uint8Array.of(0, 0, 0, 1));
  if (rec.divider) {
    const d = new Out();
    d.u32(rec.divider.type);
    d.tag("8BIM");
    d.tag(rec.divider.key);
    block(extra, "lsct", d.finish());
  }
  const bytes = extra.finish();
  out.u32(bytes.length);
  out.bytes(bytes);
}

/** The layer info section: its count, the records, then every record's channel data, padded to an even length. */
function layerInfo(recs: readonly Rec[], big: boolean): Uint8Array {
  const out = new Out();
  out.i16(recs.length);
  for (const r of recs) writeRecord(out, r, big);
  for (const r of recs) for (const ch of r.channels) out.bytes(ch.data);
  if (out.length % 2 === 1) out.u8(0);
  return out.finish();
}

/** The merged picture: its channels' planes one after another, RLE compressed. */
function mergedPicture(rgba: Uint8ClampedArray, w: number, h: number, channels: number, big: boolean): Uint8Array {
  const planes: Uint8Array[] = [];
  for (let c = 0; c < channels; c++) planes.push(planeOf(rgba, w, h, c));
  const counts = new Out();
  const data = new Out();
  for (const plane of planes) {
    for (let y = 0; y < h; y++) {
      const row = packRow(plane.subarray(y * w, (y + 1) * w));
      if (big) counts.u32(row.length);
      else counts.u16(row.length);
      data.bytes(row);
    }
  }
  const out = new Out();
  out.u16(1);
  out.bytes(counts.finish());
  out.bytes(data.finish());
  return out.finish();
}

/**
 * The bytes of a PSD (or PSB) file for `doc`. The merged picture is `doc.composite` when given,
 * else the layers flattened (composite.ts). Throws when a side is too large for the format.
 */
export function writePsdTs(doc: PsdDoc, opts: WriteOptions = {}): Uint8Array {
  const w = doc.width;
  const h = doc.height;
  if (!(w >= 1 && h >= 1)) throw new Error("the picture has no size");
  const big = opts.big === true || w > PSD_MAX_SIDE || h > PSD_MAX_SIDE;
  if (w > PSB_MAX_SIDE || h > PSB_MAX_SIDE) throw new Error(`a ${w} × ${h} picture is too large for Photoshop`);

  const composite = doc.composite ?? compositeLayers(w, h, doc.layers);
  if (composite.length !== w * h * 4) throw new Error("the merged picture does not match its size");
  let hasAlpha = false;
  for (let i = 3; i < composite.length; i += 4) {
    if (composite[i] !== 255) {
      hasAlpha = true;
      break;
    }
  }
  const channels = hasAlpha ? 4 : 3;

  const out = new Out();
  out.tag("8BPS");
  out.u16(big ? 2 : 1);
  out.zeros(6);
  out.u16(channels);
  out.u32(h);
  out.u32(w);
  out.u16(8);
  out.u16(3);

  // colour mode data: none for RGB
  out.u32(0);

  // image resources: the resolution (0x03ED), in pixels per inch as 16.16 fixed point
  const res = new Out();
  const ppi = Math.max(1, doc.ppi);
  const fixed = Math.round(ppi * 65536);
  res.u32(fixed);
  res.u16(1);
  res.u16(1);
  res.u32(fixed);
  res.u16(1);
  res.u16(1);
  const resBytes = res.finish();
  const resources = new Out();
  resources.tag("8BIM");
  resources.u16(0x03ed);
  resources.u16(0);
  resources.u32(resBytes.length);
  resources.bytes(resBytes);
  out.u32(resources.length);
  out.bytes(resources.finish());

  // layer and mask information
  const lm = new Out();
  if (doc.layers.length > 0) {
    const recs: Rec[] = [];
    recordsOf(doc.layers, big, recs);
    if (recs.length > 32767) throw new Error("too many layers for Photoshop (32767 at most)");
    const info = layerInfo(recs, big);
    lm.len(big, info.length);
    lm.bytes(info);
  }
  if (doc.layers.length > 0) {
    lm.u32(0);
    out.len(big, lm.length);
    out.bytes(lm.finish());
  } else {
    out.len(big, 0);
  }

  // merged picture
  out.bytes(mergedPicture(composite, w, h, channels, big));
  return out.finish();
}

/**
 * The bytes of a PSD (or PSB) file for `doc`: written by psd.wasm (write.rs) once the program hands it the module, else
 * (or where the module hands the document over, as it does for a size the TypeScript refuses) by writePsdTs. The same
 * bytes either way.
 */
export function writePsd(doc: PsdDoc, opts: WriteOptions = {}): Uint8Array {
  const wire = wireDoc(doc);
  if (wire === null) return writePsdTs(doc, opts);
  const out = wasm.call(1, [wire, { big: opts.big === true }]);
  return out === NO_WASM ? writePsdTs(doc, opts) : (out as Uint8Array);
}

/** The document as the module reads it: plain values, each layer's pixels as bytes; null when a picture is not bytes. */
export function wireDoc(doc: PsdDoc): Record<string, unknown> | null {
  const composite = doc.composite === null || doc.composite === undefined ? null : bytesOf(doc.composite);
  if (doc.composite !== null && doc.composite !== undefined && composite === null) return null;
  const layers: Record<string, unknown>[] = [];
  for (const l of doc.layers) {
    const wire = wireLayer(l);
    if (wire === null) return null;
    layers.push(wire);
  }
  return { width: doc.width, height: doc.height, ppi: doc.ppi, layers, composite };
}

function wireLayer(l: PsdLayer): Record<string, unknown> | null {
  const rgba = l.kind === "group" ? undefined : bytesOf(l.rgba);
  if (l.kind !== "group" && rgba === null) return null;
  const children: Record<string, unknown>[] = [];
  for (const c of l.children ?? []) {
    const wire = wireLayer(c);
    if (wire === null) return null;
    children.push(wire);
  }
  return {
    kind: l.kind,
    name: l.name,
    top: l.top,
    left: l.left,
    width: l.width,
    height: l.height,
    rgba,
    blend: l.blend,
    opacity: l.opacity,
    fill: l.fill,
    clipped: !!l.clipped,
    hidden: !!l.hidden,
    locked: !!l.locked,
    closed: !!l.closed,
    passThrough: !!l.passThrough,
    children,
  };
}

/** A typed array of bytes as a Uint8Array over the same memory, or null for anything else. */
function bytesOf(x: ArrayLike<number>): Uint8Array | null {
  if (x instanceof Uint8Array || x instanceof Uint8ClampedArray) return new Uint8Array(x.buffer, x.byteOffset, x.length);
  return null;
}
