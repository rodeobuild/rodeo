// The texts (type 10) of a Vectorworks 2021 file, as Rodeo keeps texts and back.
//
// A text's styles are 26 bytes each up to 2021 and 38 from 2022 on: the first two numbers of one, its size in points twice,
// are u16s there and f64s after. The rest of the record is the same (formTexts.ts has its parts). Rodeo reads and edits the
// later layout, so container.ts gives a 2021 file's texts it as the file is read, and takes it away again as one is written.
// 2020's and before have theirs changed with the rest of their records (legacy2020.ts, legacyEarly.ts).
//
// Until 2026-12-29 2021's were read as they are: their sizes came from the wrong place, and none of them could be seen.

import { concat, f64, setF64, setU16, setU64, u16, u32 } from "./bytes.ts";

const HEAD = 0x50;
const TEXT = 10;
const TABS = 0xa4;
const COUNT = 0xf6;
const LINES = 0x100;
const STYLES = 0x102;
const RUNS = 0x104;
const STARTS = 0x108;
const RUN = 4;
const TAB = 10;
const PER_CHARACTER = 10;
/** a style's bytes from 2022 on, and before */
export const STYLE = 38;
export const OLD_STYLE = 26;

const FORMAT_AT = 0x36;
const FORMAT_2021 = 210;

/** Whether a file with this header is in the 2021 layout. */
export function is2021(header: Uint8Array): boolean {
  return header.length >= FORMAT_AT + 2 && ((header[FORMAT_AT] << 8) | header[FORMAT_AT + 1]) === FORMAT_2021;
}

/** Whether a text's parts add up to its length with styles of `size` bytes. */
function fits(d: Uint8Array, size: number): boolean {
  if (d.length < STARTS || u16(d, COUNT) === 0 || u16(d, STYLES) === 0 || u16(d, LINES) === 0) return false;
  return d.length - STARTS - 2 * (u16(d, LINES) - 1) - size * u16(d, STYLES) - RUN * u16(d, RUNS) - PER_CHARACTER * u16(d, COUNT) === TAB * u16(d, TABS);
}

/** Whether a text has its styles as 2021 and before keep them. */
export const oldStyles = (d: Uint8Array): boolean => fits(d, OLD_STYLE) && !fits(d, STYLE);

/** The record with `styles` styles of `from` bytes made `to` bytes, each by `style`. */
function restyled(d: Uint8Array, from: number, to: number, style: (out: Uint8Array, at: number, was: number) => void): Uint8Array {
  const at = STARTS + 2 * (u16(d, LINES) - 1);
  const styles = u16(d, STYLES);
  const out = new Uint8Array(d.length + (to - from) * styles);
  out.set(d.subarray(0, at));
  for (let i = 0; i < styles; i++) style(out, at + to * i, at + from * i);
  out.set(d.subarray(at + from * styles), at + to * styles);
  setU64(out, 0, BigInt(out.length));
  return out;
}

/** A text of 2021's (or before's) with its styles as 2022 and later keep them. */
export const withLaterStyles = (d: Uint8Array): Uint8Array =>
  restyled(d, OLD_STYLE, STYLE, (out, at, was) => {
    setF64(out, at, u16(d, was));
    setF64(out, at + 8, u16(d, was + 2));
    out.set(d.subarray(was + 4, was + OLD_STYLE), at + 16);
  });

const points = (v: number): number => (v > 0 ? Math.min(0xffff, Math.round(v)) : 0);

/** A text with its styles as 2021 keeps them. */
export const withEarlierStyles = (d: Uint8Array): Uint8Array =>
  restyled(d, STYLE, OLD_STYLE, (out, at, was) => {
    setU16(out, at, points(f64(d, was)));
    setU16(out, at + 2, points(f64(d, was + 8)));
    out.set(d.subarray(was + 16, was + STYLE), at + 4);
  });

/** A record of a 2021 file as Rodeo keeps it: itself, but for a text. */
export const opened2021 = (d: Uint8Array): Uint8Array => (d[0x19] === TEXT && oldStyles(d) ? withLaterStyles(d) : d);

/** A record as a 2021 file has it: itself, but for a text. */
export const saved2021 = (d: Uint8Array): Uint8Array => (d[0x19] === TEXT && fits(d, STYLE) ? withEarlierStyles(d) : d);

/** A record stream with each record as `change` has it: `raw` itself when none changes, and as it is from where it stops reading as records. */
export function eachRecord(raw: Uint8Array, change: (d: Uint8Array) => Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let kept = 0;
  let p = 0;
  while (raw.length - p >= HEAD) {
    const size = u32(raw, p);
    if (u32(raw, p + 4) !== 0 || size < HEAD || p + size > raw.length) break;
    const was = raw.subarray(p, p + size);
    const now = change(was);
    if (now !== was) {
      parts.push(raw.subarray(kept, p), now);
      kept = p + size;
    }
    p += size;
  }
  if (!parts.length) return raw;
  parts.push(raw.subarray(kept));
  return concat(parts);
}
