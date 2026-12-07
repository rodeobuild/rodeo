// The DIMSTYLE table entry of an AutoCAD 2000 DWG: the dimension variables in the order AutoCAD writes them (the
// R2000 path of ODA's DIMSTYLE layout, which dwg.spec also gives), and the handles it holds after them. The writer
// (dwgWrite.ts) builds each entry from the DXF's DIMSTYLE groups; a group the DXF does not give takes the value
// sample_2000.dwg's "Standard" style holds (DIM_STANDARD below, read with the reader's Bits on 2026-12-07).

import { BitWriter } from "./dwgBits.ts";

/** How a variable is stored in the data stream: BD (a bit double), B (a bit) or BS (a bit short; a colour index as a CMC is one too). */
export type DimKind = "BD" | "B" | "BS";

/** One dimension variable: its DXF group code, its stored kind, and its value in sample_2000.dwg's "Standard" style. */
export interface DimField {
  readonly name: string;
  readonly dxf: number;
  readonly kind: DimKind;
  readonly standard: number;
}

/**
 * The variables after the two text fields (DIMPOST and DIMAPOST), in the order of the data stream. The names are AutoCAD's
 * system variable names; `dxf` is the group code the DXF writes the variable under (DIMLWD and DIMLWE are signed).
 */
export const DIM_FIELDS: readonly DimField[] = [
  { name: "DIMSCALE", dxf: 40, kind: "BD", standard: 1 },
  { name: "DIMASZ", dxf: 41, kind: "BD", standard: 0.18 },
  { name: "DIMEXO", dxf: 42, kind: "BD", standard: 0.0625 },
  { name: "DIMDLI", dxf: 43, kind: "BD", standard: 0.38 },
  { name: "DIMEXE", dxf: 44, kind: "BD", standard: 0.18 },
  { name: "DIMRND", dxf: 45, kind: "BD", standard: 0 },
  { name: "DIMDLE", dxf: 46, kind: "BD", standard: 0 },
  { name: "DIMTP", dxf: 47, kind: "BD", standard: 0 },
  { name: "DIMTM", dxf: 48, kind: "BD", standard: 0 },
  { name: "DIMTOL", dxf: 71, kind: "B", standard: 0 },
  { name: "DIMLIM", dxf: 72, kind: "B", standard: 0 },
  { name: "DIMTIH", dxf: 73, kind: "B", standard: 1 },
  { name: "DIMTOH", dxf: 74, kind: "B", standard: 1 },
  { name: "DIMSE1", dxf: 75, kind: "B", standard: 0 },
  { name: "DIMSE2", dxf: 76, kind: "B", standard: 0 },
  { name: "DIMTAD", dxf: 77, kind: "BS", standard: 0 },
  { name: "DIMZIN", dxf: 78, kind: "BS", standard: 0 },
  { name: "DIMAZIN", dxf: 79, kind: "BS", standard: 0 },
  { name: "DIMTXT", dxf: 140, kind: "BD", standard: 0.18 },
  { name: "DIMCEN", dxf: 141, kind: "BD", standard: 0.09 },
  { name: "DIMTSZ", dxf: 142, kind: "BD", standard: 0 },
  { name: "DIMALTF", dxf: 143, kind: "BD", standard: 25.4 },
  { name: "DIMLFAC", dxf: 144, kind: "BD", standard: 1 },
  { name: "DIMTVP", dxf: 145, kind: "BD", standard: 0 },
  { name: "DIMTFAC", dxf: 146, kind: "BD", standard: 1 },
  { name: "DIMGAP", dxf: 147, kind: "BD", standard: 0.09 },
  { name: "DIMALTRND", dxf: 148, kind: "BD", standard: 0 },
  { name: "DIMALT", dxf: 170, kind: "B", standard: 0 },
  { name: "DIMALTD", dxf: 171, kind: "BS", standard: 2 },
  { name: "DIMTOFL", dxf: 172, kind: "B", standard: 0 },
  { name: "DIMSAH", dxf: 173, kind: "B", standard: 0 },
  { name: "DIMTIX", dxf: 174, kind: "B", standard: 0 },
  { name: "DIMSOXD", dxf: 175, kind: "B", standard: 0 },
  // the colours are colour indexes (a CMC of the R2000 form is its BS index alone)
  { name: "DIMCLRD", dxf: 176, kind: "BS", standard: 0 },
  { name: "DIMCLRE", dxf: 177, kind: "BS", standard: 0 },
  { name: "DIMCLRT", dxf: 178, kind: "BS", standard: 0 },
  { name: "DIMADEC", dxf: 179, kind: "BS", standard: 0 },
  { name: "DIMDEC", dxf: 271, kind: "BS", standard: 4 },
  { name: "DIMTDEC", dxf: 272, kind: "BS", standard: 4 },
  { name: "DIMALTU", dxf: 273, kind: "BS", standard: 2 },
  { name: "DIMALTTD", dxf: 274, kind: "BS", standard: 2 },
  { name: "DIMAUNIT", dxf: 275, kind: "BS", standard: 0 },
  { name: "DIMFRAC", dxf: 276, kind: "BS", standard: 0 },
  { name: "DIMLUNIT", dxf: 277, kind: "BS", standard: 2 },
  { name: "DIMDSEP", dxf: 278, kind: "BS", standard: 46 },
  { name: "DIMTMOVE", dxf: 279, kind: "BS", standard: 0 },
  { name: "DIMJUST", dxf: 280, kind: "BS", standard: 0 },
  { name: "DIMSD1", dxf: 281, kind: "B", standard: 0 },
  { name: "DIMSD2", dxf: 282, kind: "B", standard: 0 },
  { name: "DIMTOLJ", dxf: 283, kind: "BS", standard: 1 },
  { name: "DIMTZIN", dxf: 284, kind: "BS", standard: 0 },
  { name: "DIMALTZ", dxf: 285, kind: "BS", standard: 0 },
  { name: "DIMALTTZ", dxf: 286, kind: "BS", standard: 0 },
  { name: "DIMUPT", dxf: 288, kind: "B", standard: 0 },
  { name: "DIMATFIT", dxf: 289, kind: "BS", standard: 3 },
  { name: "DIMLWD", dxf: 371, kind: "BS", standard: -2 },
  { name: "DIMLWE", dxf: 372, kind: "BS", standard: -2 },
];

/** The text variables that open the data stream, with the DXF codes they come from (3 and 4). */
export const DIM_TEXT_FIELDS: readonly { readonly name: string; readonly dxf: number }[] = [
  { name: "DIMPOST", dxf: 3 },
  { name: "DIMAPOST", dxf: 4 },
];

/**
 * The handles a DIMSTYLE holds after its owner and extension dictionary, in the order sample_2000.dwg has them: five hard
 * pointers, of which the second is the text style (DIMTXSTY, 340: sample_2000's "Standard" style, handle 0x11, is there)
 * and the other four are null in the sample. The first is DIMLDRBLK (341), the three after it DIMBLK, DIMBLK1 and
 * DIMBLK2 (342 to 344); the spec's R2000 list puts DIMTXSTY first, which the sample does not bear out (see the ledger).
 */
export const DIM_HANDLE_CODES: readonly { readonly name: string; readonly dxf: number }[] = [
  { name: "DIMLDRBLK", dxf: 341 },
  { name: "DIMTXSTY", dxf: 340 },
  { name: "DIMBLK", dxf: 342 },
  { name: "DIMBLK1", dxf: 343 },
  { name: "DIMBLK2", dxf: 344 },
];

/** The flag bit of the table entry the sample's dimension styles set (the first bit after the name), as sample_2000 has it. */
export const DIM_ENTRY_FLAG = 1;

/** The values of one DIMSTYLE as the writer gives them: the DXF's group for each variable, or undefined when it has none. */
export interface DimStyleValues {
  readonly texts: ReadonlyMap<string, string>;
  readonly numbers: ReadonlyMap<string, number>;
  /** the handles by DXF group code (340 to 344), as numbers; 0 or absent for none */
  readonly handles: ReadonlyMap<number, number>;
}

/**
 * The data stream of a DIMSTYLE after its table head: the two texts, the variables in DIM_FIELDS order, then the entry's
 * flag bit (group 70 bit 0), each taken from the DXF's value or else sample_2000's "Standard" value.
 */
export function dimStyleData(values: DimStyleValues, flag70: number): BitWriter {
  const d = new BitWriter();
  for (const f of DIM_TEXT_FIELDS) d.tv(values.texts.get(f.name) ?? "");
  for (const f of DIM_FIELDS) {
    const v = values.numbers.get(f.name) ?? f.standard;
    if (f.kind === "BD") d.bd(v);
    else if (f.kind === "B") d.bit(v);
    else d.bs(v);
  }
  d.bit(flag70 & 1);
  return d;
}

/**
 * The handles of a DIMSTYLE after its owner and extension dictionary: the five in DIM_HANDLE_CODES order, each a hard
 * pointer (code 5). The text style defaults to `textStyle` when the DXF names none.
 */
export function dimStyleHandles(handles: ReadonlyMap<number, number>, textStyle: number): number[] {
  return DIM_HANDLE_CODES.map((f) => (f.dxf === 340 ? handles.get(340) ?? textStyle : handles.get(f.dxf) ?? 0));
}
