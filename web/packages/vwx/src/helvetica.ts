// Helvetica's advance widths, from Adobe's standard AFM files, for setting text where there is no font to
// measure with: the PDF writer (whose text is Helvetica) and the readers that place one run of text after
// another (DXF's MTEXT). Rodeo draws text in a sans serif of about these widths.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** Helvetica advance widths (1/1000 em) for ASCII 32-126, from the standard AFM. */
const HELVETICA_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
  260, 334, 584,
];

/** Helvetica-Bold advance widths (1/1000 em) for ASCII 32-126, from the standard AFM. */
const HELVETICA_BOLD_WIDTHS = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611,
  556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389,
  280, 389, 584,
];

/** Width of a line set in Helvetica (or Helvetica-Bold), in ems. */
export function helveticaWidth(text: string, bold = false): number {
  const out = wasm.call(1407, [text, bold]);
  return out === NO_WASM ? helveticaWidthTs(text, bold) : (out as number);
}

/**
 * helveticaWidth for a list of lines in one module call (op 1428, helvetica.rs): one width in ems per line, in order.
 * A caller that measures many runs or characters gathers them and calls this once.
 */
export function helveticaWidths(texts: readonly string[], bold = false): number[] {
  const out = wasm.call(1428, [texts, bold]);
  return out === NO_WASM ? helveticaWidthsTs(texts, bold) : (out as number[]);
}

/** The TypeScript body of helveticaWidths: the fallback (no module, or a hand-off). */
export function helveticaWidthsTs(texts: readonly string[], bold = false): number[] {
  return texts.map((t) => helveticaWidthTs(t, bold));
}

/** The TypeScript body of helveticaWidth: the fallback (no module, or a hand-off). */
export function helveticaWidthTs(text: string, bold = false): number {
  const widths = bold ? HELVETICA_BOLD_WIDTHS : HELVETICA_WIDTHS;
  let w = 0;
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    w += c >= 32 && c <= 126 ? widths[c - 32] : 556;
  }
  return w / 1000;
}
