// The sheet definition of a MicroStation V8 model, read from its model header (the "Dgn~Mh" stream in each
// model's storage, "Dgn-Md/#NNNNNN/Dgn~Mh"). A sheet model keeps the paper it is set up for there: its paper
// name, as MicroStation writes it ("ANSI B (Cut Sheet)"), and some doubles that look like the plot area and the
// scale. This is a read-only probe: nothing here sizes a layout. The record is not decoded (its layout is not
// public, and the doubles are found by value, not by place), so each field is a candidate, reported with its
// offset in the inflated header, and the import does not use it yet (see the Sheet layouts line in dgn.md).
//
// The header is zlib data from its first byte (the Dgn~H stream has a 20-byte prefix; this one does not). It is
// inflated with the platform's DecompressionStream, as dgnV8Header.ts does for Dgn~H.

import { readCompoundFile } from "@rodeo.build/codecs";

/** A plot-area candidate: the two doubles that matched the TxDOT sheets' values (in UORs, at 1000 to the master unit) */
const PLOT_AREA = [1374.99725, 874.99825] as const;
/** the scale candidate: 1000 UORs to the foot over 48, four times over on the TxDOT sheets (a 1:48 sheet) */
const SCALE = 1000 / 48;
/** how close a double must be to a candidate to match it */
const TOLERANCE = 0.001;

/** One doubles-in-place match: where it sits in the inflated header and its value. */
export interface SheetDouble {
  readonly offset: number;
  readonly value: number;
}

/** A model's sheet header as the probe reads it. */
export interface SheetHeader {
  /** the model's storage number, the "#NNNNNN" of its "Dgn-Md" storage (cadkit's `dgn.storage` prop is the same name) */
  readonly storage: string;
  /** the inflated header's length in bytes */
  readonly length: number;
  /** the paper name, when the header carries one ("ANSI B (Cut Sheet)"); null otherwise (a model that is not a sheet) */
  readonly paper: string | null;
  /** the doubles that match the plot-area candidate, as found: the first and second are the width and height */
  readonly plotArea: readonly SheetDouble[];
  /** the doubles that match the scale candidate, in offset order (four on the TxDOT sheets) */
  readonly scale: readonly SheetDouble[];
}

/** The paper names MicroStation writes for a sheet: a standard size and its description in brackets. */
const PAPER = /(?:ANSI|ARCH|ISO) [A-Z0-9]+ \([^)\x00-\x1f]{1,40}\)/;

/**
 * The sheet headers of a V8 design file: one per model storage that has a Dgn~Mh stream. Every model is listed, with
 * a null paper for the ones that carry none. Throws when the file is not a compound file; a header that will not
 * inflate is listed with a length of zero and no fields.
 */
export async function sheetHeadersOf(bytes: Uint8Array): Promise<SheetHeader[]> {
  const out: SheetHeader[] = [];
  for (const [path, read] of readCompoundFile(bytes)) {
    const m = /^Dgn-Md\/(#\d+)\/Dgn~Mh$/.exec(path);
    if (!m) continue;
    let inflated: Uint8Array;
    try {
      inflated = await inflateAll(read());
    } catch {
      out.push({ storage: m[1], length: 0, paper: null, plotArea: [], scale: [] });
      continue;
    }
    out.push(headerOf(m[1], inflated));
  }
  return out.sort((a, b) => a.storage.localeCompare(b.storage));
}

/** The fields of one inflated header: its paper name and the candidate doubles, by offset. */
export function headerOf(storage: string, inflated: Uint8Array): SheetHeader {
  const text = new TextDecoder("latin1").decode(inflated);
  const paper = PAPER.exec(text)?.[0] ?? null;
  const view = new DataView(inflated.buffer, inflated.byteOffset, inflated.byteLength);
  const plotArea: SheetDouble[] = [];
  const scale: SheetDouble[] = [];
  for (let off = 0; off + 8 <= inflated.length; off += 8) {
    const v = view.getFloat64(off, true);
    if (!Number.isFinite(v)) continue;
    if (Math.abs(v - PLOT_AREA[0]) < TOLERANCE || Math.abs(v - PLOT_AREA[1]) < TOLERANCE) plotArea.push({ offset: off, value: v });
    else if (Math.abs(v - SCALE) < TOLERANCE) scale.push({ offset: off, value: v });
  }
  return { storage, length: inflated.length, paper, plotArea, scale };
}

/**
 * The whole of a zlib stream, inflated. A stream whose data ends before the padding is read as its data (the
 * padding is an error for a decompressor, once reached); damage before the data ends throws.
 */
async function inflateAll(zlib: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([zlib as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
    }
  } catch (err) {
    // the padding after the zlib end is the error, so the data read before it is the header
    if (got === 0) throw err;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
