// Checks which picture and which panel mapping the 3D view is given. Run from web/:
//   npx tsx packages/vwx/src/textureImage.check.ts
// Synthetic records only:
// - a texture shows its colour shader's image, not the bump or reflectivity map stored before it,
//   and keeps its mask;
// - an image prop's panel shows the prop's picture once, whatever mapping the prop records;
// - a window's glass, whose texture record holds no texture, shows its class's.

import type { Model } from "./model.ts";
import { glazingTexture, isPropPanel } from "./model3d.ts";
import { Rec } from "./records.ts";
import { readResources } from "./resources.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const AUX = 76;
const PLUGIN = 86;
const EXTRUDE = 24;
const POLY3D = 25;

function rec(type: number, size: number, children: Rec[] = [], fill?: (d: Uint8Array, dv: DataView) => void): Rec {
  const d = new Uint8Array(size);
  d[0x19] = type;
  fill?.(d, new DataView(d.buffer));
  const r = new Rec(d);
  for (const c of children) c.parent = r;
  r.children = children;
  return r;
}

/** A TDMD "ttwr" aux record with one i32 under each key. */
function ttwr(values: Record<number, number>): Rec {
  const keys = Object.keys(values).map(Number);
  const dir = 0x60;
  return rec(AUX, dir + 16 * keys.length, [], (d, dv) => {
    d.set(new TextEncoder().encode("TDMD"), 0x50);
    d.set(new TextEncoder().encode("ttwr"), 0x56);
    dv.setUint16(0x5a, keys.length, true);
    keys.forEach((k, i) => {
      const at = dir + 6 * keys.length + 10 * i;
      dv.setUint16(dir + 6 * i, k, true);
      dv.setUint32(dir + 6 * i + 2, at - dir, true);
      dv.setUint16(at, 8, true);
      dv.setUint32(at + 2, 1, true);
      dv.setInt32(at + 6, values[k], true);
    });
  });
}

// ---- which image a texture shows ---------------------------------------------

/** A preview record holding a PNG signature and one byte telling the pictures apart. */
const picture = (mark: number): Rec => rec(119, 0x120, [], (d) => d.set([0x89, 0x50, 0x4e, 0x47, mark], 0xea));
/** A shader record of the named format, its image in a holder under it. */
const shader = (format: number, mark: number): Rec => rec(48, 0x80, [rec(93, 0x80, [picture(mark)])], (_, dv) => dv.setUint16(0x50, format, true));

const names = new Map([
  [5, "Planks"],
  [10, "NNAMaxon Image Bump"],
  [11, "NNAMaxon Image Reflectivity"],
  [12, "NNAMaxon Image Color"],
  [13, "NNAMaxon Image Mask Transparency"],
]);
const texture = (children: Rec[]): Rec => rec(97, 0x80, children, (_, dv) => dv.setUint16(0x1a, 5, true));
const shown = (children: Rec[]) => {
  const t = readResources([texture(children)], names)[0];
  return { image: t.image?.[4], mask: t.mask?.[4] };
};

const all = shown([shader(10, 1), shader(11, 2), shader(13, 4), shader(12, 3)]);
check(all.image === 3, "the colour image shows, not the bump or reflectivity map stored before it");
check(all.mask === 4, "the transparency mask is still the mask");
check(shown([shader(10, 1)]).image === undefined, "a bump map alone is no picture");

// ---- the panels of an image prop, and a window's glass ------------------------

const GLASS = 7;
const CLASS = 3;
const plugins = new Map<Rec, string>();
const doc = {
  pluginName: (r: Rec) => plugins.get(r) ?? null,
  classRecs: new Map([[CLASS, rec(94, 0xa4, [], (_, dv) => dv.setInt32(0x9e, GLASS, true))]]),
} as unknown as Model;
const inClass = (type: number, children: Rec[]): Rec => rec(type, 0x100, children, (_, dv) => dv.setUint32(0x20, CLASS, true));
const plugin = (name: string, children: Rec[], own = -1): Rec => {
  const p = rec(PLUGIN, 0x100, [ttwr({ 3: own, 5: 0 }), ...children]);
  plugins.set(p, name);
  return p;
};

// a panel's texture record holds no texture, only its key 8
const panel = rec(POLY3D, 0x100, [ttwr({ 8: 0 })]);
const prop = plugin("Image Prop", [panel], 9);
check(isPropPanel(doc, prop, panel), "an image prop's panel shows the prop's picture once");
check(!isPropPanel(doc, plugin("Stake", [panel], 9), panel), "another plug-in's polygon does not");
const own = rec(POLY3D, 0x100, [ttwr({ 3: 4 })]);
check(!isPropPanel(doc, plugin("Image Prop", [own], 9), own), "a panel with its own texture keeps it");

const pane = inClass(EXTRUDE, [ttwr({ 8: 0 })]);
plugin("Window", [rec(11, 0x100, [pane])]);
check(glazingTexture(doc, pane) === GLASS, "a window's glass shows its class's texture");
const set = inClass(EXTRUDE, [ttwr({ 8: 0 })]);
plugin("Window", [set], 4);
check(glazingTexture(doc, set) === undefined, "not under a window given a texture of its own");
const loose = inClass(EXTRUDE, [ttwr({ 8: 0 })]);
rec(11, 0x100, [loose]);
check(glazingTexture(doc, loose) === undefined, "not on an extrude outside a window or door");

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
