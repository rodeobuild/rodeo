// The property lines of an IFC file (IfcRelDefinesByProperties, IfcPropertySet, IfcPropertySingleValue), read in one pass
// over the file's bytes by ifc.wasm (rust/src/props.rs) instead of one web-ifc GetLine each: web-ifc's handover of a line
// to JavaScript is most of the reader's property pass. Each line comes out as the object web-ifc gives for it, holding the
// fields the reader reads and as those fields read (a reference is {type: 5, value: id}, a string {value}, a number
// {_representationValue}, a boolean {value}), so the reader's code is the same for both. A line the pass doesn't read
// exactly is left out; web-ifc reads it as before. Without ifc.wasm there are no such lines, and web-ifc reads them all.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The module's operation: propertyLines(bytes). */
export const PROPERTY_LINES_OP = 102;

/** The module's answer: flat arrays by line, the strings as one text joined by newlines (rust/src/props.rs, `to_value`). */
interface PropertyLinesOut {
  id: number[];
  code: number[];
  def: number[];
  listAt: number[];
  list: number[];
  name: number[];
  nominal: number[];
  typeName: number[];
  payload: number[];
  text: string;
}

/** The kinds of line, as props.rs numbers them. */
const REL_DEFINES = 1;
const PSET = 2;
const SINGLE = 3;

/** The nominal value's kinds, as props.rs numbers them. */
const NOM_STRING = 1;
const NOM_BOOL = 2;
const NOM_NUMBER = 3;

/**
 * Whether the pass is quicker than web-ifc for a file of `size` bytes with `values` property values: web-ifc takes about
 * 2.7 us a line, the pass 1 ms or so a megabyte and less than 1 us a line (measured 2026-12-22, Node).
 */
export function worthPass(values: number, size: number): boolean {
  return values * 1500 > size;
}

/**
 * The file's property lines that ifc.wasm reads exactly, by line id, as web-ifc's GetLine objects would hold them for the
 * reader (see the top of this file). Null when ifc.wasm isn't in use, so the reader asks web-ifc for every line.
 */
export function propertyLines(bytes: Uint8Array): Map<number, object> | null {
  const out = wasm.inUse() ? (wasm.call(PROPERTY_LINES_OP, bytes) as PropertyLinesOut | typeof NO_WASM) : NO_WASM;
  if (out === NO_WASM) return null;
  return linesOf(out as PropertyLinesOut);
}

/** The line objects of the module's answer (exported for the check, which compares them with web-ifc's). */
export function linesOf(out: PropertyLinesOut): Map<number, object> {
  const lines = new Map<number, object>();
  const strings = out.text.split("\n");
  const str = (i: number): string => strings[i];
  const refsOf = (from: number, to: number): { type: number; value: number }[] => {
    const refs: { type: number; value: number }[] = [];
    for (let k = from; k < to; k++) refs.push({ type: 5, value: out.list[k] });
    return refs;
  };
  for (let i = 0; i < out.id.length; i++) {
    const id = out.id[i];
    const code = out.code[i];
    const from = out.listAt[i];
    const to = out.listAt[i + 1];
    if (code === REL_DEFINES) {
      const def = out.def[i];
      lines.set(id, {
        expressID: id,
        RelatingPropertyDefinition: def < 0 ? null : { type: 5, value: def },
        RelatedObjects: refsOf(from, to),
      });
    } else if (code === PSET) {
      lines.set(id, { expressID: id, Name: nameOf(out.name[i]), HasProperties: refsOf(from, to) });
    } else if (code === SINGLE) {
      lines.set(id, { expressID: id, Name: nameOf(out.name[i]), NominalValue: nominalOf(i) });
    }
  }
  return lines;

  function nameOf(s: number): { type: number; value: string } | null {
    return s < 0 ? null : { type: 1, value: str(s) };
  }
  function nominalOf(i: number): object | null {
    const kind = out.nominal[i];
    if (kind === 0) return null;
    const name = str(out.typeName[i]);
    if (kind === NOM_STRING) return { type: 1, name, value: str(out.payload[i]) };
    if (kind === NOM_BOOL) return { type: 3, name, value: out.payload[i] === 1 };
    if (kind === NOM_NUMBER) return { type: 4, name, _representationValue: parseFloat(str(out.payload[i])) };
    throw new Error(`a nominal value of kind ${kind}`);
  }
}
