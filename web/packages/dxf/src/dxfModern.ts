// The DXF versions after R12 (AC1009): their version markers, and the helpers that differ from R12 in
// how names and text are spelt, how handles are numbered and how an elliptical arc is described.
// The writer itself, with the tables, blocks and objects, is in dxf.ts.

import type { DxfVersion } from "./write.ts";
import type { Pt } from "@rodeo.build/vwx/types";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The $ACADVER marker each version writes. R12 is handled by dxf.ts and keeps AC1009. */
export const MARKERS: Readonly<Record<Exclude<DxfVersion, "r12">, string>> = {
  "2000": "AC1015",
  "2004": "AC1018",
  "2007": "AC1021",
  "2010": "AC1024",
  "2013": "AC1027",
  "2018": "AC1032",
};

/**
 * Before 2007 a DXF file is plain ASCII: any character past 7-bit ASCII is written as \U+XXXX, and so is
 * a backslash that would otherwise start an escape. R12 too: its readers show raw UTF-8 bytes as mojibake.
 * From 2007 the file is UTF-8 and text is written as it is.
 */
export function escapesText(version: DxfVersion): boolean {
  return version === "r12" || version === "2000" || version === "2004";
}

/** One character as the version stores it. */
export function encodeChar(ch: string, version: DxfVersion): string {
  if (!escapesText(version)) return ch;
  if (ch === "\\") return "\\U+005C";
  if ((ch.codePointAt(0) ?? 0) < 128) return ch;
  // an escape is four digits, so a character above FFFF is its two UTF-16 units
  let out = "";
  for (let i = 0; i < ch.length; i++) out += `\\U+${ch.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0")}`;
  return out;
}

/** The longest prefix of s whose stored form is at most max characters long, never cut inside an escape. */
/** The longest prefix of s within max characters, as the version stores it (dxf.wasm's operation 159). */
export function encodedPrefix(s: string, version: DxfVersion, max: number): string {
  const got = wasm.call(159, [s, version, max]);
  return got === NO_WASM ? encodedPrefixTs(s, version, max) : (got as string);
}

/** encodedPrefix in TypeScript (the module's operation 159 is the same steps, rust/src/layout.rs). */
export function encodedPrefixTs(s: string, version: DxfVersion, max: number): string {
  let out = "";
  for (const ch of s) {
    const piece = encodeChar(ch, version);
    if (out.length + piece.length > max) break;
    out += piece;
  }
  return out;
}

/** Group 1 text as the version stores it: no control characters or line breaks, at most 255 characters. */
export function fitText(s: string, version: DxfVersion): string {
  // per text string: the TypeScript body (encodedPrefix's module op 159 is kept for its check)
  return encodedPrefixTs(s.replace(/[\u0000-\u001f\u007f]/g, " "), version, MAX_STRING);
}

/** The DXF limit on a group 1 string (and so on a layer or linetype name, which is a group 2 string). */
export const MAX_STRING = 255;

/** Characters a layer or linetype name may not hold. */
const FORBIDDEN_NAME = /[<>/\\":;?*|=`\u0000-\u001f\u007f]/g;

/**
 * A symbol-table name for raw: forbidden characters become underscores, it is capped at 255 characters
 * as the version stores it, and it is unique (case-insensitively) among the names in taken.
 */
/**
 * A symbol-table name for raw, unique among taken; the name is added to taken as modernNameTs adds it.
 *
 * TypeScript on purpose: the writer names every layer, class, block and layout, and the routed call (operation 160)
 * copied the whole taken set into the module on every call, so the names cost a quadratic copy and a crossing each
 * (5,000 names: 934 ms routed against 4.7 ms here). Operation 160 stays for dxfLayoutWasm.check.ts, which keeps the two
 * equal.
 */
export function modernName(raw: string, taken: Set<string>, version: DxfVersion): string {
  return modernNameTs(raw, taken, version);
}

/** modernName in TypeScript (the module's operation 160 is the same steps, rust/src/layout.rs). */
export function modernNameTs(raw: string, taken: Set<string>, version: DxfVersion): string {
  const clean = raw.replace(FORBIDDEN_NAME, "_") || "LAYER";
  let name = encodedPrefixTs(clean, version, MAX_STRING);
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    const suffix = `_${n}`;
    name = encodedPrefixTs(clean, version, MAX_STRING - suffix.length) + suffix;
  }
  taken.add(name.toLowerCase());
  return name;
}

/**
 * Handles, the hexadecimal ids every object carries (group 5). They start at 1 and are never reused, and
 * $HANDSEED is written as the first one not yet used, so it is above every handle in the file.
 */
export class Handles {
  private last = 0;

  next(): string {
    this.last++;
    return this.last.toString(16).toUpperCase();
  }

  /** The handle last handed out, as next() wrote it. */
  lastHandle(): string {
    return this.last.toString(16).toUpperCase();
  }

  /** The value of $HANDSEED: the first handle nothing has taken. */
  seed(): string {
    return (this.last + 1).toString(16).toUpperCase();
  }
}

const TWO_PI = 2 * Math.PI;

/** An angle in radians, brought into [0, 2 pi). */
function normRad(a: number): number {
  return ((a % TWO_PI) + TWO_PI) % TWO_PI;
}

/**
 * A DXF ELLIPSE for the part of an ellipse drawn from a0 by sweep degrees (negative sweeps run backwards):
 * the major axis end (group 11) from the centre, the ratio of minor to major axis, and the start and end
 * parameters in radians. DXF parameters run counter-clockwise from the start, so a reversed sweep is
 * written from its lower end. An ellipse with a vertical major axis is measured a quarter turn back.
 */
export function ellipseFrame(
  rx: number,
  ry: number,
  a0: number,
  sweep: number,
  full: boolean,
): { major: Pt; ratio: number; start: number; end: number } {
  const wide = rx >= ry;
  const major = wide ? { x: rx, y: 0 } : { x: 0, y: ry };
  const ratio = wide ? ry / rx : rx / ry;
  // a point at angle a sits at parameter a on a horizontal major axis, and at a - 90 on a vertical one
  const turn = wide ? 0 : -Math.PI / 2;
  if (full) return { major, ratio, start: 0, end: TWO_PI };
  const lo = ((sweep > 0 ? a0 : a0 + sweep) * Math.PI) / 180;
  const span = (Math.abs(sweep) * Math.PI) / 180;
  return { major, ratio, start: normRad(lo + turn), end: normRad(lo + span + turn) };
}
