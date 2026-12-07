// Layers for the PSD reader: layer records, their pixels and masks, the additional information
// (names, text, adjustments, groups), and the rebuild of folders into a tree of groups. No DOM here.

import { blendOfKey } from "../../../app/raster/blend.ts";
import { Reader, LONG_KEYS, unicodeChars } from "./bytes.ts";
import { channelRaw } from "./packbits.ts";
import { colourCountOf, rawToPlane, toRgba, type ColourMode } from "./color.ts";
import { readTySh } from "./descriptor.ts";
import { effectsOf, legacyEffectsOf } from "./effects.ts";
import { paintOf, strokeOf, fillEnabledOf } from "./paint.ts";
import { vectorMaskOf, type PsdVectorMask } from "./vector.ts";
import { coverageOf, regionOf } from "../shapes.ts";
import type { PsdAdjustment, PsdLayer, PsdLayerKind, PsdMask } from "./types.ts";

/** What the layers need from the file as a whole. */
export interface LayerCtx {
  readonly mode: ColourMode;
  readonly depth: number;
  /** channels the document's data holds (colour and extra) */
  readonly channels: number;
  readonly palette: Uint8Array | null;
  readonly big: boolean;
  /** the canvas size, which the vector masks' coordinates are fractions of */
  readonly width: number;
  readonly height: number;
}

/** A layer mask: its rectangle, default colour and whether it is switched off. */
interface MaskRect {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
  readonly def: number;
  readonly disabled: boolean;
}

/** One layer record, before its pixels are read. */
interface Rec {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
  readonly channels: readonly { readonly id: number; readonly len: number }[];
  readonly blendKey: string;
  readonly opacity: number;
  readonly clipping: boolean;
  readonly flags: number;
  readonly user: MaskRect | null;
  readonly real: MaskRect | null;
  readonly name: string;
  /** additional information by key (the first of each) */
  readonly info: ReadonlyMap<string, Uint8Array>;
}

/** Each layer's decoded 8-bit planes, by channel id (-1 alpha, -2 user mask, -3 real mask). */
type Planes = Map<number, Uint8Array>;

/** Adjustment layers, by the key of their settings block. */
const ADJUSTMENT_KEYS: readonly string[] = [
  "levl", "curv", "brit", "blnc", "hue2", "hue ", "vibA", "selc", "mixr", "grdm", "phfl", "thrs", "post", "nvrt", "expA", "blwh", "CgEd", "clrL",
];
/** Fill layers, by the key of their fill block. */
const FILL_KEYS: readonly string[] = ["SoCo", "GdFl", "PtFl"];

function rectOf(r: Reader): { top: number; left: number; bottom: number; right: number } {
  const top = r.i32("a layer rectangle");
  const left = r.i32("a layer rectangle");
  const bottom = r.i32("a layer rectangle");
  const right = r.i32("a layer rectangle");
  return { top, left, bottom, right };
}

/** The user and real masks of a layer's mask data block. Unreadable data gives none. */
function parseMask(d: Uint8Array): { user: MaskRect | null; real: MaskRect | null } {
  if (d.length === 0) return { user: null, real: null };
  try {
    const r = new Reader(d);
    const rect = rectOf(r);
    const def = r.u8("a mask");
    const flags = r.u8("a mask");
    const user: MaskRect = { ...rect, def, disabled: (flags & 2) !== 0 };
    // the parameters byte is only there when it is not zero; a zero byte is the real mask's flags
    if (flags & 0x10 && r.left() > 0 && r.bytes[r.pos] !== 0) {
      const pb = r.u8("a mask");
      if (pb & 1) r.skip(1, "a mask");
      if (pb & 2) r.skip(8, "a mask");
      if (pb & 4) r.skip(1, "a mask");
      if (pb & 8) r.skip(8, "a mask");
    }
    let real: MaskRect | null = null;
    if (r.left() >= 18) {
      const rflags = r.u8("a mask");
      const rdef = r.u8("a mask");
      const rrect = rectOf(r);
      real = { ...rrect, def: rdef, disabled: (rflags & 2) !== 0 };
    }
    return { user, real };
  } catch {
    return { user: null, real: null };
  }
}

/** One layer record (its rectangle, channel lengths, blend, masks and additional information). */
function readRec(r: Reader, big: boolean): Rec {
  const { top, left, bottom, right } = rectOf(r);
  const nch = r.u16("channel count");
  const channels: { id: number; len: number }[] = [];
  for (let i = 0; i < nch; i++) {
    const id = r.i16("a channel");
    const len = r.len(big, "a channel length");
    channels.push({ id, len });
  }
  r.sig("a blend signature");
  const blendKey = r.sig("a blend mode");
  const opacity = r.u8("opacity");
  const clipping = r.u8("clipping") !== 0;
  const flags = r.u8("flags");
  r.u8("filler");
  const extraLen = r.u32("layer data length");
  const x = r.sub(extraLen, "layer data");
  const maskLen = x.u32("mask data length");
  const masks = parseMask(x.take(maskLen, "mask data"));
  const brLen = x.u32("blending ranges length");
  x.skip(brLen, "blending ranges");
  const name = x.pascal(4, "a layer name");
  const info = new Map<string, Uint8Array>();
  while (x.left() >= 12) {
    const s = x.sig("additional information");
    if (s !== "8BIM" && s !== "8B64") break;
    const key = x.sig("additional information key");
    const n = big && LONG_KEYS.has(key) ? x.u64("a block length") : x.u32("a block length");
    if (n > x.left()) break;
    const data = x.take(n, "additional information");
    if (!info.has(key)) info.set(key, data);
    // Photoshop doesn't pad a layer record's blocks beyond their even lengths (bebek's 'luni' is 14 bytes, then 'lsct'),
    // but the spec rounds an odd length up to even and Rodeo wrote them padded to 4 before 2026-12-07: up to 3 zero
    // bytes are passed over when the next block's signature follows them
    for (let pad = 1; pad <= 3 && x.left() >= pad + 4 && !blockSignatureAt(x.bytes, x.pos) && x.bytes[x.pos] === 0; pad++) {
      if (blockSignatureAt(x.bytes, x.pos + pad)) {
        x.skip(pad, "padding");
        break;
      }
    }
  }
  return { top, left, bottom, right, channels, blendKey, opacity, clipping, flags, user: masks.user, real: masks.real, name, info };
}

function widthOf(rec: { left: number; right: number }): number {
  return Math.max(0, rec.right - rec.left);
}

function heightOf(rec: { top: number; bottom: number }): number {
  return Math.max(0, rec.bottom - rec.top);
}

/** Reads each channel of a record from `r` (they follow the records) into 8-bit planes. */
async function readPlanes(r: Reader, rec: Rec, ctx: LayerCtx): Promise<Planes> {
  const planes: Planes = new Map();
  for (const ch of rec.channels) {
    const data = r.take(ch.len, "layer pixels");
    const mask = ch.id === -2 ? rec.user : ch.id === -3 ? rec.real : null;
    const w = ch.id === -2 || ch.id === -3 ? (mask ? widthOf(mask) : 0) : widthOf(rec);
    const h = ch.id === -2 || ch.id === -3 ? (mask ? heightOf(mask) : 0) : heightOf(rec);
    if (data.length < 2 || w === 0 || h === 0) continue;
    const comp = (data[0] << 8) | data[1];
    const raw = await channelRaw(data.subarray(2), comp, w, h, ctx.depth, ctx.big);
    planes.set(ch.id, rawToPlane(raw, w, h, ctx.depth, ch.id < 0));
  }
  return planes;
}

/** A layer's straight RGBA over its own rectangle, with its mask applied to the alpha. */
function layerRgba(rec: Rec, planes: Planes, ctx: LayerCtx): Uint8ClampedArray {
  const w = widthOf(rec);
  const h = heightOf(rec);
  if (w === 0 || h === 0) return new Uint8ClampedArray(0);
  const cc = colourCountOf(ctx.mode, ctx.channels);
  const colour: Uint8Array[] = [];
  for (let c = 0; c < cc; c++) colour.push(planes.get(c) ?? new Uint8Array(w * h));
  const out = toRgba(ctx.mode, colour, planes.get(-1) ?? null, ctx.palette, w, h);
  const useUser = rec.user !== null && planes.has(-2);
  const mask = useUser ? rec.user : rec.real !== null && planes.has(-3) ? rec.real : null;
  const plane = useUser ? planes.get(-2) : planes.get(-3);
  if (mask && plane && !mask.disabled) {
    const mw = widthOf(mask);
    const mh = heightOf(mask);
    for (let y = 0; y < h; y++) {
      const my = y + rec.top - mask.top;
      for (let x = 0; x < w; x++) {
        const mx = x + rec.left - mask.left;
        const m = mx >= 0 && mx < mw && my >= 0 && my < mh ? plane[my * mw + mx] : mask.def;
        const o = (y * w + x) * 4 + 3;
        out[o] = (out[o] * m) / 255;
      }
    }
  }
  return out;
}

/** A fill layer's pixel mask over the whole canvas (0 to 255), when its mask is on; undefined otherwise. */
function canvasMaskOf(rec: Rec, planes: Planes, ctx: LayerCtx): Uint8ClampedArray | undefined {
  const useUser = rec.user !== null && planes.has(-2);
  const mask = useUser ? rec.user : rec.real !== null && planes.has(-3) ? rec.real : null;
  const plane = useUser ? planes.get(-2) : planes.get(-3);
  if (!mask || !plane || mask.disabled) return undefined;
  const mw = widthOf(mask);
  const mh = heightOf(mask);
  const out = new Uint8ClampedArray(ctx.width * ctx.height).fill(mask.def);
  for (let y = 0; y < ctx.height; y++) {
    const my = y - mask.top;
    if (my < 0 || my >= mh) continue;
    for (let x = 0; x < ctx.width; x++) {
      const mx = x - mask.left;
      if (mx >= 0 && mx < mw) out[y * ctx.width + x] = plane[my * mw + mx];
    }
  }
  return out;
}

/** Cuts a layer's alpha to its vector mask (disabled masks are not applied), each pixel by its centre. */
function clipToVector(rgba: Uint8ClampedArray, rec: Rec, w: number, h: number, vector: PsdVectorMask, ctx: LayerCtx): void {
  if (vector.disabled || rgba.length === 0) return;
  const cover = coverageOf(regionOf(vector, ctx.width, ctx.height), rec.left, rec.top, w, h);
  for (let i = 0; i < w * h; i++) rgba[i * 4 + 3] = rgba[i * 4 + 3] * cover[i];
}

/** Whether an additional-information block's signature ('8BIM' or '8B64') starts at byte `at`. */
function blockSignatureAt(b: Uint8Array, at: number): boolean {
  return at + 4 <= b.length && b[at] === 0x38 && b[at + 1] === 0x42 && ((b[at + 2] === 0x49 && b[at + 3] === 0x4d) || (b[at + 2] === 0x36 && b[at + 3] === 0x34));
}

function keyOf(info: ReadonlyMap<string, Uint8Array>, key: string): boolean {
  return info.has(key);
}

/** A layer's name: its Unicode name ('luni') when it has one, else the Pascal name. */
function nameOf(rec: Rec): string {
  const lu = rec.info.get("luni");
  if (lu && lu.length >= 4) {
    try {
      const r = new Reader(lu);
      const n = r.u32("a name");
      return unicodeChars(r, n, "a name");
    } catch {
      return rec.name;
    }
  }
  return rec.name;
}

/**
 * The layer's kind, from which additional information it has. Shapes follow Photoshop's own rule:
 * a fill or no-fill layer whose record says its pixel data is irrelevant (flag value 16) and which
 * has vector data is a shape; its geometry is in the vector data, not the pixels.
 */
function kindOf(info: ReadonlyMap<string, Uint8Array>, pixelDataIrrelevant: boolean): PsdLayerKind {
  if (keyOf(info, "TySh")) return "text";
  if (keyOf(info, "SoLd") || keyOf(info, "PlLd") || keyOf(info, "SoLE")) return "smart";
  const isFill = FILL_KEYS.some((k) => keyOf(info, k));
  const vector = ["vogk", "vscg", "vmsk", "vsms", "vstk"].some((k) => keyOf(info, k));
  if (pixelDataIrrelevant && vector && (isFill || !ADJUSTMENT_KEYS.some((k) => keyOf(info, k)))) return "shape";
  if (isFill) return "fill";
  if (ADJUSTMENT_KEYS.some((k) => keyOf(info, k))) return "adjustment";
  return "pixel";
}

/** Photoshop's Fill (iOpa), 255 when the layer has none. */
function fillOf(info: ReadonlyMap<string, Uint8Array>): number {
  const d = info.get("iOpa");
  return d && d.length >= 1 ? d[0] : 255;
}

/** Locked when Photoshop's protection flags (lspf) have any lock set. */
function lockedOf(info: ReadonlyMap<string, Uint8Array>): boolean {
  const d = info.get("lspf");
  if (!d || d.length < 4) return false;
  const v = ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0;
  return (v & 0x0f) !== 0 || (v & 0x80000000) !== 0;
}

/** The layer's mask as the read data keeps it: the user mask, else the real one. */
function maskOf(rec: Rec): PsdMask | undefined {
  const m = rec.user ?? rec.real;
  if (!m) return undefined;
  return { top: m.top, left: m.left, bottom: m.bottom, right: m.right, def: m.def, disabled: m.disabled, real: rec.user === null };
}

/** An adjustment layer's settings, for the kinds Rodeo reads (brightness and contrast, colour balance). */
function adjustmentOf(info: ReadonlyMap<string, Uint8Array>): PsdAdjustment | undefined {
  const key = ADJUSTMENT_KEYS.find((k) => keyOf(info, k));
  if (!key) return undefined;
  const d = info.get(key);
  try {
    if (key === "brit" && d && d.length >= 7) {
      const r = new Reader(d);
      return { key, kind: "brightness-contrast", brightness: r.i16("brightness"), contrast: r.i16("contrast"), mean: r.u16("mean"), labOnly: r.u8("lab") !== 0 };
    }
    if (key === "blnc" && d && d.length >= 19) {
      const r = new Reader(d);
      const triple = (): number[] => [r.i16("colour balance"), r.i16("colour balance"), r.i16("colour balance")];
      return { key, kind: "color-balance", shadows: triple(), midtones: triple(), highlights: triple(), luminosity: r.u8("luminosity") !== 0 };
    }
  } catch {
    // fall through to the key alone
  }
  return { key, kind: "other" };
}

/** A pixel-based layer (picture, text, shape, smart object, adjustment or fill). */
function leafLayer(rec: Rec, planes: Planes, ctx: LayerCtx): PsdLayer {
  const vmsk = rec.info.get("vmsk") ?? rec.info.get("vsms");
  const vector = vmsk ? vectorMaskOf(vmsk, ctx.width, ctx.height) : undefined;
  // a shape with no outline at all is a fill (psd-tools calls it so): its empty mask is not a shape's geometry
  const kind0 = kindOf(rec.info, (rec.flags & 16) !== 0);
  const kind: PsdLayerKind = kind0 === "shape" && (!vector || vector.subpaths.length === 0) ? "fill" : kind0;
  const tySh = rec.info.get("TySh");
  const t = kind === "text" && tySh ? readTySh(tySh) : undefined;
  const w = widthOf(rec);
  const h = heightOf(rec);
  const lfx2 = rec.info.get("lfx2");
  const mask = maskOf(rec);
  const adjustment = kind === "adjustment" ? adjustmentOf(rec.info) : undefined;
  // a shape's stroke, and its fill (none when the stroke turns the fill off)
  const vstk = rec.info.get("vstk");
  const stroke = kind === "shape" ? strokeOf(vstk) : undefined;
  const paint = kind === "shape" || kind === "fill" ? (fillEnabledOf(vstk) ? paintOf(rec.info) : undefined) : undefined;
  const lrfx = rec.info.get("lrFX");
  const fillMask = kind === "fill" ? canvasMaskOf(rec, planes, ctx) : undefined;
  // a picture, text or smart layer is cut to its vector mask (a shape or fill is its outline already)
  const pixels = layerRgba(rec, planes, ctx);
  if (vector && kind !== "shape" && kind !== "fill") clipToVector(pixels, rec, w, h, vector, ctx);
  return {
    name: nameOf(rec),
    kind,
    left: rec.left,
    top: rec.top,
    width: w,
    height: h,
    rgba: pixels,
    opacity: rec.opacity,
    fill: fillOf(rec.info),
    blend: blendOfKey(rec.blendKey),
    hidden: (rec.flags & 2) !== 0,
    clipped: rec.clipping,
    locked: lockedOf(rec.info),
    children: [],
    ...(t?.text !== undefined ? { text: t.text } : {}),
    ...(t?.fontSize !== undefined || t?.fontName !== undefined ? { font: { name: t.fontName, size: t.fontSize } } : {}),
    ...(t?.transform !== undefined ? { transform: t.transform } : {}),
    ...(t?.bounds !== undefined ? { textBounds: t.bounds } : {}),
    channels: rec.channels.map((c) => c.id),
    ...(mask ? { mask } : {}),
    // the layer's effects: the current block, else the legacy one (lrFX) that files without it have
    effects: lfx2 ? effectsOf(lfx2) : lrfx ? legacyEffectsOf(lrfx) : [],
    ...(paint ? { paint } : {}),
    ...(stroke ? { stroke } : {}),
    ...(vector ? { vectorMask: vector } : {}),
    ...(fillMask ? { fillMask } : {}),
    ...(adjustment ? { adjustment } : {}),
  };
}

/** A folder's divider type: 1 open, 2 closed, 3 bounding (a group's start), 0 none. */
function dividerOf(rec: Rec): { type: number; key: string | null } {
  const d = rec.info.get("lsct") ?? rec.info.get("lsdk");
  if (!d || d.length < 4) return { type: 0, key: null };
  const type = ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0;
  const key = d.length >= 12 ? String.fromCharCode(d[8], d[9], d[10], d[11]) : null;
  return { type, key };
}

/** A group from its folder record and its children (top first). */
function groupLayer(rec: Rec, children: PsdLayer[], type: number, key: string | null): PsdLayer {
  const blendKey = key ?? rec.blendKey;
  return {
    name: nameOf(rec),
    kind: "group",
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    rgba: new Uint8ClampedArray(0),
    opacity: rec.opacity,
    fill: 255,
    blend: blendOfKey(blendKey),
    passThrough: blendKey === "pass",
    hidden: (rec.flags & 2) !== 0,
    clipped: rec.clipping,
    locked: lockedOf(rec.info),
    children,
    closed: type === 2,
  };
}

/**
 * Records are stored bottom first, a group as its bounding divider, its layers, then its folder
 * record. Rebuilds the tree, returning the layers top first.
 */
function buildTree(recs: readonly Rec[], planes: readonly Planes[], ctx: LayerCtx): PsdLayer[] {
  const root: PsdLayer[] = [];
  const stack: PsdLayer[][] = [];
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i];
    const { type, key } = dividerOf(rec);
    if (type === 3) {
      stack.push([]);
      continue;
    }
    if (type === 1 || type === 2) {
      const items = stack.pop() ?? [];
      const parent = stack.length > 0 ? stack[stack.length - 1] : root;
      parent.push(groupLayer(rec, items.reverse(), type, key));
      continue;
    }
    const parent = stack.length > 0 ? stack[stack.length - 1] : root;
    parent.push(leafLayer(rec, planes[i], ctx));
  }
  // folders that never closed: their layers stay where they are
  while (stack.length > 0) {
    const items = stack.pop() ?? [];
    const parent = stack.length > 0 ? stack[stack.length - 1] : root;
    parent.push(...items);
  }
  return root.reverse();
}

/**
 * A layer info block (the count, the records, then each record's pixels) to PsdLayers, top first.
 * A negative count only says the first alpha channel of the merged picture is transparency.
 */
export async function readLayerInfo(r: Reader, ctx: LayerCtx): Promise<PsdLayer[]> {
  const count = Math.abs(r.i16("layer count"));
  if (count === 0) return [];
  const recs: Rec[] = [];
  for (let i = 0; i < count; i++) recs.push(readRec(r, ctx.big));
  const planes: Planes[] = [];
  for (const rec of recs) planes.push(await readPlanes(r, rec, ctx));
  return buildTree(recs, planes, ctx);
}
