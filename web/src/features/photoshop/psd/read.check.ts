// Checks for the PSD reader. Run with: npx tsx src/features/photoshop/psd/read.check.ts
// Builds small PSD and PSB files in memory (a minimal writer below) and checks what readPsd gives back.
// With PSD_CORPUS=/some/folder set, also reads every .psd and .psb in that folder, prints one line
// per file and a summary, and times the largest one. The corpus is not part of the repo.

import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { readPsd } from "./read.ts";
import { readTySh, fontOfEngineData, descriptor } from "./descriptor.ts";
import { effectsOf } from "./effects.ts";
import { vectorMaskOf } from "./vector.ts";
import { guidesOf, slicesOf } from "./resources.ts";
import { Reader } from "./bytes.ts";
import type { PsdLayer } from "./types.ts";

// ---- a minimal writer -------------------------------------------------------------------------

/** Big-endian bytes, appended in order. */
class Bytes {
  private readonly parts: Uint8Array[] = [];
  private n = 0;

  push(b: Uint8Array): this {
    this.parts.push(b);
    this.n += b.length;
    return this;
  }

  u8(v: number): this {
    return this.push(Uint8Array.of(v & 255));
  }

  u16(v: number): this {
    return this.push(Uint8Array.of((v >>> 8) & 255, v & 255));
  }

  u32(v: number): this {
    return this.push(Uint8Array.of((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255));
  }

  i32(v: number): this {
    return this.u32(v);
  }

  u64(v: number): this {
    return this.u32(Math.floor(v / 4294967296)).u32(v >>> 0);
  }

  ascii(s: string): this {
    return this.push(Uint8Array.from(s, (c) => c.charCodeAt(0)));
  }

  pascal(name: string, pad: number): this {
    this.u8(name.length).ascii(name);
    let total = 1 + name.length;
    while (total % pad !== 0) {
      this.u8(0);
      total++;
    }
    return this;
  }

  get length(): number {
    return this.n;
  }

  bytes(): Uint8Array {
    const out = new Uint8Array(this.n);
    let o = 0;
    for (const p of this.parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const n = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function rowBytes(w: number, depth: number): number {
  return depth === 1 ? (w + 7) >> 3 : (w * depth) / 8;
}

/** PackBits-encodes one row: runs of two or more equal bytes, else literal runs. */
function packRow(row: Uint8Array): Uint8Array {
  const out: number[] = [];
  const n = row.length;
  let i = 0;
  while (i < n) {
    let run = 1;
    while (i + run < n && run < 128 && row[i + run] === row[i]) run++;
    if (run >= 2) {
      out.push(257 - run, row[i]);
      i += run;
      continue;
    }
    let lit = 1;
    while (i + lit < n && lit < 128 && !(i + lit + 1 < n && row[i + lit] === row[i + lit + 1])) lit++;
    out.push(lit - 1);
    for (let k = 0; k < lit; k++) out.push(row[i + k]);
    i += lit;
  }
  return Uint8Array.from(out);
}

/** The ZIP predictor, as the reader undoes it: 16-bit word deltas; 32-bit byte planes, then deltas. */
function predict(raw: Uint8Array, w: number, h: number, depth: number): Uint8Array {
  const rb = rowBytes(w, depth);
  if (depth === 16) {
    const out = new Uint8Array(raw.length);
    for (let y = 0; y < h; y++) {
      let prev = 0;
      for (let x = 0; x < w; x++) {
        const i = y * rb + 2 * x;
        const cur = (raw[i] << 8) | raw[i + 1];
        const d = (cur - prev) & 0xffff;
        out[i] = d >> 8;
        out[i + 1] = d & 255;
        prev = cur;
      }
    }
    return out;
  }
  if (depth === 32) {
    const out = new Uint8Array(raw.length);
    const planar = new Uint8Array(w * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) for (let b = 0; b < 4; b++) planar[b * w + x] = raw[y * rb + x * 4 + b];
      let prev = 0;
      for (let j = 0; j < w * 4; j++) {
        out[y * rb + j] = (planar[j] - prev) & 255;
        prev = planar[j];
      }
    }
    return out;
  }
  return raw;
}

/** One channel's bytes as stored: its compression code, then the data. */
function encodeChannel(raw: Uint8Array, w: number, h: number, depth: number, comp: number, big: boolean): Uint8Array {
  const rb = rowBytes(w, depth);
  const code = (c: number): Uint8Array => Uint8Array.of(0, c);
  if (comp === 0) return concat([code(0), raw]);
  if (comp === 1) {
    const rows: Uint8Array[] = [];
    for (let y = 0; y < h; y++) rows.push(packRow(raw.subarray(y * rb, (y + 1) * rb)));
    const cw = big ? 4 : 2;
    const counts = new Bytes();
    for (const r of rows) {
      if (cw === 4) counts.u32(r.length);
      else counts.u16(r.length);
    }
    return concat([code(1), counts.bytes(), ...rows]);
  }
  if (comp === 2) return concat([code(2), new Uint8Array(deflateSync(raw))]);
  return concat([code(3), new Uint8Array(deflateSync(predict(raw, w, h, depth)))]);
}

interface ChanSpec {
  readonly id: number;
  readonly w: number;
  readonly h: number;
  readonly raw: Uint8Array;
}

interface LayerSpec {
  readonly name: string;
  readonly rect: readonly [number, number, number, number];
  readonly chans: readonly ChanSpec[];
  readonly blend?: string;
  readonly opacity?: number;
  readonly flags?: number;
  readonly clip?: boolean;
  /** lsct type: 1 open folder, 2 closed folder, 3 bounding divider */
  readonly folder?: number;
  readonly mask?: { readonly rect: readonly [number, number, number, number]; readonly def: number };
  readonly info?: readonly { readonly key: string; readonly data: Uint8Array }[];
  /** the Pascal name, when it differs from the Unicode one */
  readonly pascal?: string;
  /** each additional-information block's data padded with zeros to a multiple of this (none by default, as Photoshop) */
  readonly pad?: number;
}

interface DocSpec {
  readonly big?: boolean;
  /** more image resources after the resolution (id and data) */
  readonly resources?: readonly { readonly id: number; readonly data: Uint8Array }[];
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly mode: number;
  readonly channels: number;
  readonly palette?: Uint8Array;
  readonly comp: number;
  /** raw planes of the merged picture, one per channel */
  readonly composite: readonly Uint8Array[] | null;
  /** bottom first */
  readonly layers?: readonly LayerSpec[];
  /** write the layer count negative */
  readonly negativeCount?: boolean;
  /** compression of the layers' channels (default RLE) */
  readonly layerComp?: number;
}

function lsct(type: number, blend: string): Uint8Array {
  return new Bytes().u32(type).ascii("8BIM").ascii(blend).bytes();
}

function writeRecord(b: Bytes, s: LayerSpec, enc: Uint8Array[], big: boolean): void {
  const [t, l, bo, r] = s.rect;
  b.i32(t).i32(l).i32(bo).i32(r);
  b.u16(s.chans.length);
  s.chans.forEach((c, i) => {
    b.u16(c.id & 0xffff);
    if (big) b.u64(enc[i].length);
    else b.u32(enc[i].length);
  });
  b.ascii("8BIM").ascii(s.blend ?? "norm").u8(s.opacity ?? 255).u8(s.clip ? 1 : 0).u8(s.flags ?? 0).u8(0);
  const x = new Bytes();
  if (s.mask) {
    const m = new Bytes();
    const [mt, ml, mb, mr] = s.mask.rect;
    m.i32(mt).i32(ml).i32(mb).i32(mr).u8(s.mask.def).u8(0).u8(0).u8(0);
    x.u32(m.length).push(m.bytes());
  } else {
    x.u32(0);
  }
  x.u32(0);
  x.pascal(s.pascal ?? s.name, 4);
  const info = new Bytes();
  const block = (key: string, data: Uint8Array): void => {
    // a layer record's block is not padded (as Photoshop writes them, and psd-tools reads them), unless the spec asks
    info.ascii("8BIM").ascii(key).u32(data.length).push(data);
    const pad = s.pad ? (s.pad - (data.length % s.pad)) % s.pad : 0;
    for (let p = 0; p < pad; p++) info.u8(0);
  };
  const uni = new Bytes().u32(s.name.length);
  for (let i = 0; i < s.name.length; i++) uni.u16(s.name.charCodeAt(i));
  block("luni", uni.bytes());
  for (const i of s.info ?? []) block(i.key, i.data);
  if (s.folder !== undefined) block("lsct", lsct(s.folder, s.blend ?? "norm"));
  x.push(info.bytes());
  const xb = x.bytes();
  b.u32(xb.length).push(xb);
}

/** The layer info block (count, records, then each channel's bytes). */
function layerInfo(layers: readonly LayerSpec[], depth: number, big: boolean, neg: boolean, comp: number): Bytes {
  const b = new Bytes();
  b.u16(((neg ? -1 : 1) * layers.length) & 0xffff);
  const encs = layers.map((s) => s.chans.map((c) => encodeChannel(c.raw, c.w, c.h, depth, comp, big)));
  layers.forEach((s, i) => writeRecord(b, s, encs[i], big));
  for (const list of encs) for (const e of list) b.push(e);
  return b;
}

/** Builds a whole file. */
function buildPsd(d: DocSpec): Uint8Array {
  const big = d.big === true;
  // one resolution block (300 pixels per inch), in an image resources section
  const res = new Bytes().u32(300 << 16).u16(1).u16(1).u32(300 << 16).u16(1).u16(1);
  const resource = new Bytes().ascii("8BIM").u16(0x03ed).pascal("", 2).u32(res.length).push(res.bytes());
  for (const extra of d.resources ?? []) {
    resource.ascii("8BIM").u16(extra.id).pascal("", 2).u32(extra.data.length).push(extra.data);
    if (extra.data.length % 2 === 1) resource.u8(0);
  }
  const resourceBytes = resource.bytes();
  const b = new Bytes();
  b.ascii("8BPS").u16(big ? 2 : 1).push(new Uint8Array(6));
  b.u16(d.channels).u32(d.height).u32(d.width).u16(d.depth).u16(d.mode);
  const pal = d.palette ?? null;
  b.u32(pal ? pal.length : 0);
  if (pal) b.push(pal);
  b.u32(resourceBytes.length).push(resourceBytes);
  // layer and mask information
  const layers = d.layers ?? [];
  const lm = new Bytes();
  if (layers.length > 0) {
    const infoBytes = layerInfo(layers, d.depth, big, d.negativeCount === true, d.layerComp ?? 1).bytes();
    if (big) lm.u64(infoBytes.length);
    else lm.u32(infoBytes.length);
    lm.push(infoBytes);
    lm.u32(0);
  }
  if (big) b.u64(lm.length);
  else b.u32(lm.length);
  b.push(lm.bytes());
  // the merged picture
  if (d.composite) {
    const planes = d.composite;
    const w = d.width;
    const h = d.height;
    b.u16(d.comp);
    if (d.comp === 0) {
      for (const p of planes) b.push(p);
    } else if (d.comp === 1) {
      const cw = big ? 4 : 2;
      const rows: Uint8Array[] = [];
      for (const p of planes) {
        const rb = p.length / h;
        for (let y = 0; y < h; y++) rows.push(packRow(p.subarray(y * rb, (y + 1) * rb)));
      }
      const counts = new Bytes();
      for (const r of rows) {
        if (cw === 4) counts.u32(r.length);
        else counts.u16(r.length);
      }
      b.push(counts.bytes());
      for (const r of rows) b.push(r);
    } else {
      const stream = concat(planes.map((p) => (d.comp === 3 ? predict(p, w, h, d.depth) : p)));
      b.push(new Uint8Array(deflateSync(stream)));
    }
  }
  return b.bytes();
}

// ---- helpers ----------------------------------------------------------------------------------

/** A plane of 8-bit values from a function of (x, y). */
function plane8(w: number, h: number, f: (x: number, y: number) => number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = f(x, y);
  return out;
}

function solid(w: number, h: number, v: number): Uint8Array {
  return new Uint8Array(w * h).fill(v);
}

function words(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 2);
  values.forEach((v, i) => {
    out[2 * i] = v >> 8;
    out[2 * i + 1] = v & 255;
  });
  return out;
}

function floats(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const dv = new DataView(out.buffer);
  values.forEach((v, i) => dv.setFloat32(4 * i, v));
  return out;
}

function srgb(v: number): number {
  return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
}

/** The RGBA of one pixel of a picture. */
function px(rgba: Uint8ClampedArray, w: number, x: number, y: number): number[] {
  const o = (y * w + x) * 4;
  return [rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3]];
}

function layerCount(ls: readonly PsdLayer[]): number {
  return ls.reduce((a, l) => a + 1 + layerCount(l.children), 0);
}

// ---- the checks -------------------------------------------------------------------------------

async function checkRgbRleWithGroupAndMask(): Promise<void> {
  const W = 4;
  const H = 3;
  const base = { r: solid(W, H, 10), g: solid(W, H, 20), b: solid(W, H, 30), a: solid(W, H, 255) };
  const layers: LayerSpec[] = [
    { name: "Empty", rect: [0, 0, 0, 0], chans: [{ id: -1, w: 0, h: 0, raw: new Uint8Array(0) }] },
    {
      name: "Base",
      rect: [0, 0, H, W],
      chans: [
        { id: -1, w: W, h: H, raw: base.a },
        { id: 0, w: W, h: H, raw: base.r },
        { id: 1, w: W, h: H, raw: base.g },
        { id: 2, w: W, h: H, raw: base.b },
      ],
    },
    { name: "</Layer group>", rect: [0, 0, 0, 0], chans: [], folder: 3 },
    {
      name: "Inside",
      rect: [1, 1, 3, 3],
      chans: [
        { id: -1, w: 2, h: 2, raw: solid(2, 2, 255) },
        { id: 0, w: 2, h: 2, raw: solid(2, 2, 200) },
        { id: 1, w: 2, h: 2, raw: solid(2, 2, 0) },
        { id: 2, w: 2, h: 2, raw: solid(2, 2, 0) },
      ],
      blend: "mul ",
      opacity: 128,
      flags: 2,
    },
    { name: "Group", rect: [0, 0, 0, 0], chans: [], folder: 2, blend: "pass" },
    {
      name: "Top",
      rect: [0, 0, 2, 2],
      chans: [
        { id: -1, w: 2, h: 2, raw: solid(2, 2, 255) },
        { id: 0, w: 2, h: 2, raw: solid(2, 2, 0) },
        { id: 1, w: 2, h: 2, raw: solid(2, 2, 0) },
        { id: 2, w: 2, h: 2, raw: solid(2, 2, 255) },
        { id: -2, w: 1, h: 2, raw: Uint8Array.of(255, 0) },
      ],
      mask: { rect: [0, 0, 2, 1], def: 0 },
    },
  ];
  // the Unicode name carries a tick; the Pascal name stays plain
  const named = layers.map((l) => (l.name === "Top" ? { ...l, name: "Top ✓", pascal: "Top" } : l));
  const bytes = buildPsd({
    width: W,
    height: H,
    depth: 8,
    mode: 3,
    channels: 3,
    comp: 1,
    composite: [base.r, base.g, base.b],
    layers: named,
    negativeCount: true,
  });
  const d = await readPsd(bytes);
  // the same layers with each block padded to 4 (Rodeo's writer before 2026-12-07), and with a 3-byte block padded to
  // even (the spec's rule for an odd length) before the group's 'lsct': the names and the group tree read the same
  for (const pad of [4, 2]) {
    const padded = named.map((l) => ({ ...l, pad, info: [{ key: "zzzz", data: Uint8Array.of(1, 2, 3) }, ...(l.info ?? [])] }));
    const back = await readPsd(buildPsd({ width: W, height: H, depth: 8, mode: 3, channels: 3, comp: 1, composite: [base.r, base.g, base.b], layers: padded, negativeCount: true }));
    assert.deepEqual(back.layers.map((l) => l.name), ["Top ✓", "Group", "Base", "Empty"], `blocks padded to ${pad}`);
    assert.equal(back.layers[1].kind, d.layers[1].kind, `the group survives blocks padded to ${pad}`);
  }
  assert.equal(d.width, W);
  assert.equal(d.height, H);
  assert.equal(d.depth, 8);
  assert.equal(d.mode, "rgb");
  assert.equal(d.ppi, 300);
  assert.equal(d.big, false);
  assert.deepEqual(
    d.layers.map((l) => l.name),
    ["Top ✓", "Group", "Base", "Empty"],
  );
  const [top, group, bottom, empty] = d.layers;
  // mask: pixel (0,0) keeps its alpha, (0,1) is cut, x=1 is outside the mask and uses its default (0)
  assert.equal(top.kind, "pixel");
  assert.equal(top.blend, "normal");
  assert.deepEqual(px(top.rgba, 2, 0, 0), [0, 0, 255, 255]);
  assert.deepEqual(px(top.rgba, 2, 0, 1), [0, 0, 255, 0]);
  assert.deepEqual(px(top.rgba, 2, 1, 0), [0, 0, 255, 0]);
  // the group: closed, passes through, its child is hidden and multiplied at 50%
  assert.equal(group.kind, "group");
  assert.equal(group.closed, true);
  assert.equal(group.passThrough, true);
  assert.equal(group.blend, "normal");
  assert.equal(group.children.length, 1);
  const inside = group.children[0];
  assert.equal(inside.name, "Inside");
  assert.equal(inside.hidden, true);
  assert.equal(inside.blend, "multiply");
  assert.equal(inside.opacity, 128);
  assert.equal(inside.left, 1);
  assert.equal(inside.top, 1);
  assert.equal(inside.width, 2);
  assert.equal(inside.height, 2);
  assert.deepEqual(px(inside.rgba, 2, 1, 1), [200, 0, 0, 255]);
  // the base layer is the whole picture
  assert.equal(bottom.width, W);
  assert.equal(bottom.height, H);
  assert.equal(bottom.rgba.length, W * H * 4);
  assert.deepEqual(px(bottom.rgba, W, 3, 2), [10, 20, 30, 255]);
  // the empty layer has no pixels
  assert.equal(empty.width, 0);
  assert.equal(empty.height, 0);
  assert.equal(empty.rgba.length, 0);
  // the merged picture
  assert.ok(d.composite);
  assert.equal(d.composite.length, W * H * 4);
  assert.deepEqual(px(d.composite, W, 0, 0), [10, 20, 30, 255]);
}

async function checkGray16Raw(): Promise<void> {
  const bytes = buildPsd({
    width: 3,
    height: 1,
    depth: 16,
    mode: 1,
    channels: 1,
    comp: 0,
    composite: [words([0xff00, 0x8000, 0x0000])],
  });
  const d = await readPsd(bytes);
  assert.equal(d.mode, "grayscale");
  assert.equal(d.depth, 16);
  assert.deepEqual(d.layers, []);
  assert.ok(d.composite);
  assert.deepEqual(px(d.composite, 3, 0, 0), [255, 255, 255, 255]);
  assert.deepEqual(px(d.composite, 3, 1, 0), [128, 128, 128, 255]);
  assert.deepEqual(px(d.composite, 3, 2, 0), [0, 0, 0, 255]);
}

async function checkPsbRle(): Promise<void> {
  const W = 2;
  const H = 2;
  const bytes = buildPsd({
    big: true,
    width: W,
    height: H,
    depth: 8,
    mode: 3,
    channels: 3,
    comp: 1,
    composite: [solid(W, H, 1), solid(W, H, 2), solid(W, H, 3)],
    layers: [
      {
        name: "Solo",
        rect: [0, 0, H, W],
        chans: [
          { id: -1, w: W, h: H, raw: solid(W, H, 255) },
          { id: 0, w: W, h: H, raw: solid(W, H, 1) },
          { id: 1, w: W, h: H, raw: solid(W, H, 2) },
          { id: 2, w: W, h: H, raw: solid(W, H, 3) },
        ],
      },
    ],
  });
  const d = await readPsd(bytes);
  assert.equal(d.big, true);
  assert.equal(d.layers.length, 1);
  assert.deepEqual(px(d.layers[0].rgba, W, 1, 1), [1, 2, 3, 255]);
  assert.ok(d.composite);
  assert.deepEqual(px(d.composite, W, 1, 0), [1, 2, 3, 255]);
}

async function checkZipAndPrediction(): Promise<void> {
  // 8-bit RGB, plain ZIP
  const W = 3;
  const H = 2;
  const r = plane8(W, H, (x, y) => x * 10 + y);
  const g = plane8(W, H, (x, y) => 100 + x + y);
  const bl = plane8(W, H, () => 7);
  const zip8 = await readPsd(buildPsd({ width: W, height: H, depth: 8, mode: 3, channels: 3, comp: 2, composite: [r, g, bl] }));
  assert.ok(zip8.composite);
  assert.deepEqual(px(zip8.composite, W, 2, 1), [21, 103, 7, 255]);

  // 16-bit gray with the ZIP predictor
  const gw = words([0x1234, 0xffff, 0x0001, 0x8000, 0x7fff, 0x0000, 0xabcd, 0x00ff]);
  const gray16 = await readPsd(buildPsd({ width: 4, height: 2, depth: 16, mode: 1, channels: 1, comp: 3, composite: [gw] }));
  assert.ok(gray16.composite);
  assert.deepEqual(px(gray16.composite, 4, 0, 0), [0x12, 0x12, 0x12, 255]);
  assert.deepEqual(px(gray16.composite, 4, 1, 0), [255, 255, 255, 255]);
  assert.deepEqual(px(gray16.composite, 4, 3, 0), [128, 128, 128, 255]);
  assert.deepEqual(px(gray16.composite, 4, 3, 1), [0, 0, 0, 255]);
  assert.deepEqual(px(gray16.composite, 4, 0, 1), [0x7f, 0x7f, 0x7f, 255]);
  assert.deepEqual(px(gray16.composite, 4, 2, 1), [0xab, 0xab, 0xab, 255]);

  // 32-bit RGB with the predictor: linear 0.5 is sRGB 188, 1 is 255, 0 is 0
  const f = await readPsd(
    buildPsd({ width: 2, height: 1, depth: 32, mode: 3, channels: 3, comp: 3, composite: [floats([0.5, 0.5]), floats([1, 1]), floats([0, 0])] }),
  );
  assert.ok(f.composite);
  assert.deepEqual(px(f.composite, 2, 1, 0), [srgb(0.5), 255, 0, 255]);
  assert.equal(srgb(0.5), 188);
}

/** A layer whose channels are ZIP-packed (plain zlib), and one with ZIP and the predictor. */
async function checkLayerZip(): Promise<void> {
  const W = 2;
  const H = 2;
  const chans: ChanSpec[] = [
    { id: -1, w: W, h: H, raw: solid(W, H, 255) },
    { id: 0, w: W, h: H, raw: solid(W, H, 9) },
    { id: 1, w: W, h: H, raw: solid(W, H, 8) },
    { id: 2, w: W, h: H, raw: solid(W, H, 7) },
  ];
  for (const layerComp of [2, 3]) {
    const d = await readPsd(
      buildPsd({
        width: W,
        height: H,
        depth: 8,
        mode: 3,
        channels: 3,
        comp: 0,
        composite: [solid(W, H, 0), solid(W, H, 0), solid(W, H, 0)],
        layers: [{ name: "Packed", rect: [0, 0, H, W], chans }],
        layerComp,
      }),
    );
    assert.deepEqual(px(d.layers[0].rgba, 2, 1, 1), [9, 8, 7, 255]);
  }
}

async function checkCmykIndexedBitmap(): Promise<void> {
  // CMYK: stored values are inverted, so 255 is no ink; (255, 0, 0, 255) is pure red
  const cmyk = await readPsd(
    buildPsd({
      width: 2,
      height: 1,
      depth: 8,
      mode: 4,
      channels: 4,
      comp: 0,
      composite: [Uint8Array.of(255, 255), Uint8Array.of(0, 255), Uint8Array.of(0, 255), Uint8Array.of(255, 255)],
    }),
  );
  assert.equal(cmyk.mode, "cmyk");
  assert.ok(cmyk.composite);
  assert.deepEqual(px(cmyk.composite, 2, 0, 0), [255, 0, 0, 255]);
  assert.deepEqual(px(cmyk.composite, 2, 1, 0), [255, 255, 255, 255]);

  // indexed: the palette's entry 1 is (1, 2, 3)
  const pal = new Uint8Array(768);
  pal[1] = 1;
  pal[256 + 1] = 2;
  pal[512 + 1] = 3;
  const idx = await readPsd(
    buildPsd({ width: 2, height: 1, depth: 8, mode: 2, channels: 1, comp: 0, palette: pal, composite: [Uint8Array.of(0, 1)] }),
  );
  assert.equal(idx.mode, "indexed");
  assert.ok(idx.composite);
  assert.deepEqual(px(idx.composite, 2, 1, 0), [1, 2, 3, 255]);

  // bitmap: 1 bit per pixel, 1 is white
  const bm = await readPsd(buildPsd({ width: 8, height: 1, depth: 1, mode: 0, channels: 1, comp: 0, composite: [Uint8Array.of(0xa0)] }));
  assert.equal(bm.mode, "bitmap");
  assert.ok(bm.composite);
  assert.deepEqual(px(bm.composite, 8, 0, 0), [255, 255, 255, 255]);
  assert.deepEqual(px(bm.composite, 8, 1, 0), [0, 0, 0, 255]);
}

function textDescriptor(text: string): Uint8Array {
  const b = new Bytes();
  b.u16(1);
  b.push(new Uint8Array(48));
  b.u16(50).u32(16);
  // the top descriptor: empty name, a class with a 4-letter id, one item
  b.u32(0).u32(0).ascii("TxLr").u32(1);
  // key 'Txt ' as a 4-letter key, type TEXT, unicode string
  b.u32(0).ascii("Txt ").ascii("TEXT");
  b.u32(text.length);
  for (let i = 0; i < text.length; i++) b.u16(text.charCodeAt(i));
  return b.bytes();
}

async function checkTextAndAdjustment(): Promise<void> {
  const W = 2;
  const H = 2;
  const bytes = buildPsd({
    width: W,
    height: H,
    depth: 8,
    mode: 3,
    channels: 3,
    comp: 1,
    composite: [solid(W, H, 1), solid(W, H, 1), solid(W, H, 1)],
    layers: [
      {
        name: "Text",
        rect: [0, 0, H, W],
        chans: [
          { id: -1, w: W, h: H, raw: solid(W, H, 255) },
          { id: 0, w: W, h: H, raw: solid(W, H, 1) },
          { id: 1, w: W, h: H, raw: solid(W, H, 1) },
          { id: 2, w: W, h: H, raw: solid(W, H, 1) },
        ],
        info: [{ key: "TySh", data: textDescriptor("Hi\rthere") }],
      },
      {
        name: "Levels",
        rect: [0, 0, 0, 0],
        chans: [],
        info: [{ key: "levl", data: new Uint8Array(4) }],
      },
    ],
  });
  const d = await readPsd(bytes);
  assert.deepEqual(
    d.layers.map((l) => l.kind),
    ["adjustment", "text"],
  );
  assert.equal(d.layers[1].text, "Hi\nthere");
}

/** A big-endian 8-byte float. */
function f64(v: number): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setFloat64(0, v);
  return out;
}

/** A descriptor item: its key (four letters with a zero length, or a length and the letters), its type, then the value. */
function item(b: Bytes, key: string, type: string, value: (v: Bytes) => void): void {
  if (key.length === 4) b.u32(0).ascii(key);
  else b.u32(key.length).ascii(key);
  b.ascii(type);
  value(b);
}

/** A descriptor's name, class and item count (the items follow in the caller's bytes). */
function descriptorHead(b: Bytes, count: number): void {
  b.u32(0).u32(0).ascii("null").u32(count);
}

/** Photoshop's engine data for one run: a font index, a size and a font name (a PostScript-like text). */
function engineData(size: number, font: string): Uint8Array {
  const text = `<< /EngineDict << /StyleRun << /RunArray [ << /StyleSheet << /StyleSheetData << /Font 0 /FontSize ${size} >> >> >> ] >> >> /ResourceDict << /FontSet [ << /Name (${font}) >> ] >> >> >>`;
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

/** A 'TySh' block with text, engine data (size and font), a 'UnFl' item and a warp and bounds. */
function tySh(text: string, size: number, font: string, bounds: readonly [number, number, number, number]): Uint8Array {
  const b = new Bytes();
  b.u16(1);
  for (const v of [1, 0, 0, 1, 10, 20]) b.push(f64(v));
  b.u16(50).u32(16);
  descriptorHead(b, 3);
  item(b, "Txt ", "TEXT", (v) => {
    v.u32(text.length);
    for (let i = 0; i < text.length; i++) v.u16(text.charCodeAt(i));
  });
  const eng = engineData(size, font);
  item(b, "EngineData", "tdta", (v) => v.u32(eng.length).push(eng));
  item(b, "Scl ", "UnFl", (v) => {
    v.ascii("#Pxl").u32(2).push(f64(1)).push(f64(2));
  });
  // the warp: its version, a version-16 descriptor with no items, then the bounds
  b.u16(1).u32(16);
  descriptorHead(b, 0);
  for (const n of bounds) b.i32(n);
  return b.bytes();
}

/** An 8.24 fixed-point value as the path records store it. */
function fixed(v: number): number {
  return Math.round(v * 0x01000000);
}

/** A 'vmsk' block: a closed subpath of three knots, then an open one of two, then a fill rule. */
function vmsk(inverted: boolean): Uint8Array {
  const b = new Bytes().u32(3).u32(inverted ? 1 : 0);
  // closed length record: selector 0, three knots, then 22 bytes
  b.u16(0).u16(3).push(new Uint8Array(22));
  // knot: selector 1, then (vertical, horizontal) for each of the three points, as canvas fractions
  const knot = (v: number[]): void => {
    b.u16(1);
    for (const n of v) b.i32(fixed(n));
  };
  knot([0.5, 0.25, 0.5, 0.5, 0.25, 0.5]);
  knot([0.0, 0.0, 0.0, 1.0, 1.0, 1.0]);
  knot([1.0, 0.0, 1.0, 1.0, 1.0, 0.0]);
  // open length record: selector 3, two knots, then 22 bytes
  b.u16(3).u16(2).push(new Uint8Array(22));
  b.u16(4);
  [0.1, 0.2, 0.1, 0.2, 0.1, 0.2].forEach((n) => b.i32(fixed(n)));
  b.u16(4);
  [0.3, 0.4, 0.3, 0.4, 0.3, 0.4].forEach((n) => b.i32(fixed(n)));
  // path fill rule record: selector 6, 24 bytes
  b.u16(6).push(new Uint8Array(24));
  return b.bytes();
}

/** A 'lfx2' block: a drop shadow on and off, a colour overlay that is not present, and a stroke that is off. */
function lfx2(masterOn: boolean): Uint8Array {
  const b = new Bytes().u32(0).u32(16);
  descriptorHead(b, 5);
  item(b, "masterFXSwitch", "bool", (v) => v.u8(masterOn ? 1 : 0));
  // a drop shadow: present and on
  item(b, "DrSh", "Objc", (v) => {
    descriptorHead(v, 2);
    item(v, "present", "bool", (w) => w.u8(1));
    item(v, "enab", "bool", (w) => w.u8(1));
  });
  // a colour overlay: its settings are kept but it is not present
  item(b, "SoFi", "Objc", (v) => {
    descriptorHead(v, 2);
    item(v, "present", "bool", (w) => w.u8(0));
    item(v, "enab", "bool", (w) => w.u8(0));
  });
  // a stroke in a list of effects, present and off
  item(b, "frameFXMulti", "VlLs", (v) => {
    // a list item has its type and value, with no key
    v.u32(1).ascii("Objc");
    descriptorHead(v, 2);
    item(v, "present", "bool", (x) => x.u8(1));
    item(v, "enab", "bool", (x) => x.u8(0));
  });
  item(b, "Scl ", "UntF", (v) => v.ascii("#Prc").push(f64(100)));
  return b.bytes();
}

/** The image resource 1032: version 1, grid spacing, a count, then each guide (location in 1/32 pixel, direction). */
function guidesBlock(): Uint8Array {
  return new Bytes().u32(1).u32(576).u32(576).u32(2).u32(64 * 32).u8(0).u32(16 * 32).u8(1).bytes();
}

async function checkDescriptorsAndResources(): Promise<void> {
  // UnFl is a unit, a count and that many numbers; the text's bounds come after the warp
  const t = readTySh(tySh("Hi", 13.5, "ArialMT", [3, 4, 5, 6]));
  assert.ok(t);
  assert.equal(t.text, "Hi");
  assert.equal(t.fontSize, 13.5);
  assert.equal(t.fontName, "ArialMT");
  assert.deepEqual(t.transform, [1, 0, 0, 1, 10, 20]);
  assert.deepEqual(t.bounds, { left: 3, top: 4, right: 5, bottom: 6 });
  // the font name is read from the font set, not the first string in the data
  assert.equal(fontOfEngineData(engineData(9, "Georgia")).name, "Georgia");
  // a block with no engine data still gives the words
  assert.equal(readTySh(tySh("x", 1, "F", [0, 0, 0, 0]))?.text, "x");
  // a descriptor value of a type the reader doesn't know stops the read with no words
  assert.equal(readTySh(Uint8Array.of(0, 1, 2)), undefined);
  // a descriptor on its own parses to its items
  const d = descriptor(new Reader(lfx2(true), 8));
  assert.ok(d.has("DrSh"));

  // effects: the present ones, with their own switches; the master switch turns them off
  const on = effectsOf(lfx2(true));
  assert.deepEqual(on, [
    { name: "Drop Shadow", enabled: true, shown: true },
    { name: "Stroke", enabled: false, shown: false },
  ]);
  assert.deepEqual(
    effectsOf(lfx2(false)).map((e) => e.shown),
    [false, false],
  );
  assert.deepEqual(effectsOf(Uint8Array.of(0, 0)), []);

  // vector masks: knots in canvas pixels (fractions times the width and the height), closed and open
  const vm = vectorMaskOf(vmsk(true), 200, 100);
  assert.ok(vm);
  assert.equal(vm.inverted, true);
  assert.equal(vm.disabled, false);
  assert.equal(vm.subpaths.length, 2);
  assert.equal(vm.subpaths[0].closed, true);
  assert.equal(vm.subpaths[0].knots.length, 3);
  // the 8.24 values are rounded to about 1e-7 of a fraction, so compare to a hundredth of a pixel
  const near = (v: readonly number[]): number[] => v.map((n) => Math.round(n * 100) / 100);
  assert.deepEqual(near(vm.subpaths[0].knots[0].anchor), [100, 50]);
  assert.deepEqual(near(vm.subpaths[0].knots[0].preceding), [50, 50]);
  assert.equal(vm.subpaths[1].closed, false);
  assert.deepEqual(near(vm.subpaths[1].knots[1].anchor), [80, 30]);
  assert.equal(vectorMaskOf(Uint8Array.of(0, 0, 0, 2, 0, 0, 0, 0), 10, 10), undefined);

  // guides: location in 1/32 pixel, direction 0 vertical and 1 horizontal
  assert.deepEqual(guidesOf(guidesBlock()), [
    { vertical: true, position: 64 },
    { vertical: false, position: 16 },
  ]);
  assert.deepEqual(guidesOf(Uint8Array.of(0, 0, 0, 1)), []);

  // slices: version 6 gives the set's name and each slice's box, top, left, bottom, right
  const sb = new Bytes().u32(6).u32(0).u32(0).u32(0).u32(0).u32(0).u32(1);
  sb.u32(7).u32(0).u32(0); // id, group, origin
  sb.u32(0); // name: empty
  sb.u32(0); // type
  sb.u32(10).u32(20).u32(30).u32(40); // top, left, bottom, right
  sb.u32(0).u32(0).u32(0).u32(0); // url, target, message, alt tag (all empty)
  sb.u8(0).u32(0); // cell html flag and empty cell text
  sb.u32(0).u32(0).u8(255).u8(0).u8(0).u8(0);
  const slices = slicesOf(sb.bytes());
  assert.equal(slices.version, 6);
  assert.deepEqual(slices.slices, [{ name: "", top: 10, left: 20, bottom: 30, right: 40 }]);
  assert.deepEqual(slicesOf(Uint8Array.of(0, 0, 0, 7)).slices, []);

  // a whole file: guides and a slice set come through readPsd, and a brit adjustment reads its values
  const brit = new Bytes().u16(-20 & 0xffff).u16(30).u16(128).u8(0).u8(0).bytes();
  const doc = await readPsd(
    buildPsd({
      width: 2,
      height: 2,
      depth: 8,
      mode: 3,
      channels: 3,
      comp: 0,
      composite: [solid(2, 2, 1), solid(2, 2, 1), solid(2, 2, 1)],
      resources: [
        { id: 0x0408, data: guidesBlock() },
        { id: 0x041a, data: sb.bytes() },
      ],
      layers: [
        {
          name: "Brightness",
          rect: [0, 0, 0, 0],
          chans: [],
          info: [{ key: "brit", data: brit }],
        },
      ],
    }),
  );
  assert.equal(doc.guides?.length, 2);
  assert.equal(doc.slices?.length, 1);
  assert.equal(doc.layers[0].kind, "adjustment");
  assert.deepEqual(doc.layers[0].adjustment, { key: "brit", kind: "brightness-contrast", brightness: -20, contrast: 30, mean: 128, labOnly: false });
}

async function checkErrors(): Promise<void> {
  await assert.rejects(readPsd(Uint8Array.of(1, 2, 3)), /not a Photoshop file/);
  const good = buildPsd({
    width: 2,
    height: 2,
    depth: 8,
    mode: 1,
    channels: 1,
    comp: 0,
    composite: [solid(2, 2, 5)],
  });
  await assert.rejects(readPsd(good.slice(0, good.length - 3)), /cut short/);
  const odd = buildPsd({ width: 2, height: 2, depth: 8, mode: 1, channels: 1, comp: 0, composite: [solid(2, 2, 5)] });
  odd[25] = 5;
  await assert.rejects(readPsd(odd), /colour mode 5 is not known/);
}

/** A big RGB picture (4000 × 3000, RLE): read time. */
async function checkSpeed(): Promise<number> {
  const W = 4000;
  const H = 3000;
  const r = plane8(W, H, (_x, y) => (y >> 4) & 255);
  const g = plane8(W, H, (x) => x & 255);
  const bl = solid(W, H, 90);
  const bytes = buildPsd({ width: W, height: H, depth: 8, mode: 3, channels: 3, comp: 1, composite: [r, g, bl] });
  const t = performance.now();
  const d = await readPsd(bytes);
  const ms = performance.now() - t;
  assert.ok(d.composite);
  assert.deepEqual(px(d.composite, W, 17, 32), [(32 >> 4) & 255, 17, 90, 255]);
  assert.ok(ms < 10000, `a 4000 × 3000 RLE picture took ${Math.round(ms)} ms`);
  return ms;
}

// ---- the run ----------------------------------------------------------------------------------

async function corpusRun(dir: string): Promise<void> {
  const files = readdirSync(dir)
    .filter((f) => /\.(psd|psb)$/i.test(f))
    .sort();
  let ok = 0;
  let composite = 0;
  let largest = { name: "", size: -1 };
  for (const name of files) {
    const path = join(dir, name);
    const size = statSync(path).size;
    if (size > largest.size) largest = { name, size };
    const bytes = new Uint8Array(readFileSync(path));
    try {
      const d = await readPsd(bytes);
      ok++;
      if (d.composite) composite++;
      console.log(
        `${name}\t${d.mode}\t${d.depth}\t${d.width}x${d.height}\t${size}\tlayers ${layerCount(d.layers)}\tcomposite ${d.composite ? "yes" : "no"}\tok`,
      );
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      console.log(`${name}\t${size}\tFAILED: ${why}`);
    }
  }
  console.log(`corpus: ${ok} of ${files.length} read, ${composite} with a composite`);
  if (largest.size >= 0) {
    const t = performance.now();
    await readPsd(new Uint8Array(readFileSync(join(dir, largest.name))));
    console.log(`largest corpus file ${largest.name} (${largest.size} bytes): ${Math.round(performance.now() - t)} ms`);
  }
}

async function main(): Promise<void> {
  await checkRgbRleWithGroupAndMask();
  await checkGray16Raw();
  await checkPsbRle();
  await checkZipAndPrediction();
  await checkLayerZip();
  await checkCmykIndexedBitmap();
  await checkTextAndAdjustment();
  await checkDescriptorsAndResources();
  await checkErrors();
  const ms = await checkSpeed();
  console.log(`read.check: ok (4000 × 3000 RLE read in ${Math.round(ms)} ms)`);
  const corpus = process.env.PSD_CORPUS;
  if (corpus) await corpusRun(corpus);
}

await main();
