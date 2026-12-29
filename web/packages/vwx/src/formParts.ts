// The records Vectorworks attaches to objects, for the ones Rodeo made (formObjects.ts, formWalls.ts): the constant ones,
// copied from github.com/lkraider/vwx-rosetta (Apache-2.0), whose files Vectorworks saved, and the dictionaries of numbers
// ("TDMD": FORMAT.md §2, "What a genuine file always has").

import { f64, setF64, setI32, setU16, setU32, setU64, u32 } from "./bytes.ts";
import type { FormNode } from "./formTree.ts";
import { setNewGuidBytes } from "./records.ts";

const GUID = 0x38;
export const HEAD = 0x50;
export const GROUP = 11;
export const DICTIONARY = 76;
export const BOX = 0x68;
export const BOX_3D = 0x9c;
export const MAX = Number.MAX_VALUE;

export const bytesOf = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16));

/** Bytes written as hex, a run of zeros as its length in brackets. */
export function unpack(text: string): Uint8Array {
  const out: number[] = [];
  for (const [, run, hex] of text.matchAll(/\((\d+)\)|([0-9a-f]{2})/g)) {
    if (run) for (let i = 0; i < Number(run); i++) out.push(0);
    else out.push(parseInt(hex, 16));
  }
  return Uint8Array.from(out);
}

/** "SCDT", the same in every object. */
export const SCDT = bytesOf("54444d4405005343445401001300000001000c00000000000000000001000100000000000000000000");
/** "svwr" of a light. */
export const LIGHT = bytesOf("54444d4405007376777201001a00000001000c000000000000000000060001000000000000000000f03f000000000000");
/** "ttwr", how a texture lies on an object: none set, in the layout from 2022 on and the one before it. */
export const TEXTURED = bytesOf(
  "54444d4405007474777208000b01000001003600000002004000000003004a00000004005400000005005b00000006006500000007009b000000080001010000" +
    "0000000000000800010000000300000008000100000000000000080001000000ffffffff0100010000000c080001000000000000000600060000000000000000" +
    "0000000000000000000000000000000000f03f000000000000f03f00000000000000000000000000408f4006000c000000000000000000f03f00000000000000" +
    "0000000000000000000000000000000000000000000000f03f000000000000000000000000000000000000000000000000000000000000f03f00000000000000" +
    "000000000000000000000000000000000008000100000000000000000000000000",
);
export const TEXTURED_2021 = bytesOf(
  "54444d440500747477720700fb00000001003000000002003a00000003004400000004004e00000005005500000006005f000000070095000000000000000000" +
    "0800010000000300000008000100000000000000080001000000ffffffff0100010000000c080001000000000000000600060000000000000000000000000000" +
    "0000000000000000000000f03f000000000000f03f00000000000000000000000000408f4006000c000000000000000000f03f00000000000000000000000000" +
    "00000000000000000000000000000000000000f03f000000000000000000000000000000000000000000000000000000000000f03f00000000000000000000" +
    "0000000000000000000000000000",
);
/** "ndpv" of a viewport. */
export const VIEWPORT_SETTINGS = bytesOf(
  "54444d4405006e64707606006201000001002a0000000300300000000400760000000500e000000009004a0100000a005c010000020059318810020059318810" +
  "060008000000000000000000000000000000000000000000000000000000000000000000f0bf0000000000003040000000000000004000000000000000000000" +
  "0000000000000700000000000000f03f000000000000000000000000000000000000000000000000000000000000f03f00000000000000000000000000000000" +
  "0000000000000000000000000000f03f00000000000000000000000000000000000000000000000000000000000000000700000000000000f03f000000000000" +
  "000000000000000000000000000000000000000000000000f03f000000000000000000000000000000000000000000000000000000000000f03f000000000000" +
  "00000000000000000000000000000000000000000000000000000c000200000009000000000001000000000002000c000000000000000000",
);

/**
 * Whose a record's GUID says it is. Vectorworks' version-4 GUIDs have their version in the byte at +0x3e (every one here,
 * Mac and Windows), Rodeo's in the one after it (setNewGuidBytes); one in 16 of either has it in both. A drawing from
 * before Vectorworks 2018 has GUIDs of no version.
 */
export function maker(d: Uint8Array): "rodeo" | "vectorworks" | "either" | "neither" {
  if (d.length < GUID + 16 || d.subarray(GUID, GUID + 16).every((b) => b === 0)) return "rodeo";
  if (d[GUID + 8] >> 6 !== 2) return "neither";
  const theirs = d[GUID + 6] >> 4 === 4;
  const ours = d[GUID + 7] >> 4 === 4;
  return theirs && ours ? "either" : theirs ? "vectorworks" : ours ? "rodeo" : "neither";
}

/** Gives `d` a GUID worked out from that of `of`, the same each time: the `k`th. */
export function guidFrom(d: Uint8Array, of: Uint8Array, k: number): void {
  d.set(of.subarray(GUID, GUID + 16), GUID);
  setU32(d, GUID, (u32(of, GUID) ^ Math.imul(k, 0x9e3779b1)) >>> 0);
}

/** An attached record of `type` holding `body`; writeForm gives it its place in the list. */
export function attached(type: number, body: Uint8Array): FormNode {
  const d = new Uint8Array(HEAD + body.length);
  setU64(d, 0, BigInt(d.length));
  d[0x19] = type;
  d[0x1f] = 0x40;
  d[0x2f] = 0x12;
  setNewGuidBytes(d);
  d.set(body, HEAD);
  return { data: d, aux: [], members: [], end: null };
}

export const constant = (body: Uint8Array): FormNode => attached(DICTIONARY, body);

/**
 * A tagged dictionary of number lists by key: "TDMD", 5, the tag, a count and a size, a directory of keys and offsets (from
 * +0x60 of the record), 6 spare bytes, each list as u16 6, u32 count and its numbers, and 6 spare bytes.
 */
export function dictionary(tag: string, lists: readonly (readonly [key: number, values: readonly number[]])[]): FormNode {
  const start = 16 + 6 * lists.length + 6;
  const body = new Uint8Array(lists.reduce((n, [, v]) => n + 6 + 8 * v.length, start) + 6);
  body.set([0x54, 0x44, 0x4d, 0x44, 5, 0], 0);
  for (let i = 0; i < 4; i++) body[6 + i] = tag.charCodeAt(i);
  setU16(body, 10, lists.length);
  setU32(body, 12, body.length - 16 - 6);
  let at = start;
  lists.forEach(([key, values], i) => {
    setU16(body, 16 + 6 * i, key);
    setU32(body, 18 + 6 * i, at - 16);
    setU16(body, at, 6);
    setU32(body, at + 2, values.length);
    values.forEach((v, k) => setF64(body, at + 6 + 8 * k, v));
    at += 6 + 8 * values.length;
  });
  return constant(body);
}

/** A tagged dictionary holding one list of whole numbers under key 0 (as dictionary, the list's kind 8 and its numbers i32s). */
export function indices(tag: string, values: readonly number[]): FormNode {
  const body = new Uint8Array(40 + 4 * values.length);
  body.set([0x54, 0x44, 0x4d, 0x44, 5, 0], 0);
  for (let i = 0; i < 4; i++) body[6 + i] = tag.charCodeAt(i);
  setU16(body, 10, 1);
  setU32(body, 12, body.length - 22);
  setU32(body, 18, 12);
  setU16(body, 28, 8);
  setU32(body, 30, values.length);
  values.forEach((v, i) => setI32(body, 34 + 4 * i, v));
  return constant(body);
}

/** left, top, right, bottom */
export type Rect = readonly [number, number, number, number];
export const NO_RECT: Rect = [MAX, -MAX, -MAX, MAX];
/** y high and low, x high and low, z high and low */
export const NO_BOX: readonly number[] = [-MAX, MAX, -MAX, MAX, -MAX, MAX];

export const real = (v: number): boolean => Number.isFinite(v) && Math.abs(v) < 1e300;

/** An object's own bounds in plan, or none: its record holds top, left, bottom, right. */
export function rectOf(d: Uint8Array): Rect {
  if (d.length < BOX + 32) return NO_RECT;
  const r: Rect = [f64(d, BOX + 8), f64(d, BOX), f64(d, BOX + 24), f64(d, BOX + 16)];
  return r.every(real) && r[0] <= r[2] && r[3] <= r[1] ? r : NO_RECT;
}

/** An object's own bounds in 3D, or none: its record holds the highs x, y, z, then the lows. */
export function boxOf(d: Uint8Array): readonly number[] {
  if (d.length < BOX_3D + 48) return NO_BOX;
  const v = [0, 1, 2, 3, 4, 5].map((i) => f64(d, BOX_3D + 8 * i));
  const some = v.every(real) && [0, 1, 2].every((i) => v[i] >= v[i + 3]) && [0, 1, 2].some((i) => v[i] > v[i + 3]);
  return some ? [v[1], v[4], v[0], v[3], v[2], v[5]] : NO_BOX;
}

export function union(rects: readonly Rect[]): Rect {
  const some = rects.filter((r) => r !== NO_RECT);
  if (!some.length) return NO_RECT;
  return [Math.min(...some.map((r) => r[0])), Math.max(...some.map((r) => r[1])), Math.max(...some.map((r) => r[2])), Math.min(...some.map((r) => r[3]))];
}

/** Bounds of a group: its own, and none for the other two views kept. */
export const groupBounds = (d: Uint8Array): FormNode[] => [
  dictionary("ccDT", [[2, boxOf(d)], [3, NO_BOX]]),
  dictionary("ldom", [[2, rectOf(d)], [3, NO_RECT], [4, NO_RECT]]),
  constant(SCDT),
];

/** A hollow group's bounds as its record holds them: top, left, bottom, right. */
const NO_GROUP_BOX = [-MAX, MAX, MAX, -MAX];

/** A group's own record with the attributes `look`, its bounds in plan `rect` or none, and none in 3D. */
export function groupRecord(look: Uint8Array, rect: Rect | null): Uint8Array {
  const d = new Uint8Array(204);
  setU64(d, 0, BigInt(d.length));
  d[0x19] = GROUP;
  d[0x1f] = 0x40;
  setNewGuidBytes(d);
  d.set(look, HEAD);
  (rect ? [rect[1], rect[0], rect[3], rect[2]] : NO_GROUP_BOX).forEach((v, i) => setF64(d, BOX + 8 * i, v));
  [-MAX, -MAX, -MAX, MAX, MAX, MAX].forEach((v, i) => setF64(d, BOX_3D + 8 * i, v));
  return d;
}
