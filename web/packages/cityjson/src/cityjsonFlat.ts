// The MeshModel of cityjson.wasm's flat reading (operation 3, rust/src/read.rs flat_model): the same objects as
// read.ts's parseCityJson gives, to the bit (cityjsonWasm.check.ts compares them), made from a few typed arrays and one
// string instead of decoded object by object. The parts' keys come in read.ts's order; a colour and an object's
// properties are one object for every part that has them, as in read.ts.

import type { MeshModel, MeshPart } from "@rodeo.build/format";
import { flatFaces } from "@rodeo.build/format";

/** Operation 3's answer for a model with no lines or points (see flat_model for each list). */
export interface FlatModel {
  t: string;
  s: Uint32Array;
  f: Float64Array;
  u: Uint32Array;
  c: Float64Array;
  p: Uint32Array;
  n: Float64Array;
  skipped: Record<string, number>;
  warnings: string[];
}

/** No index (u32's largest): a part with no colour or no properties. */
const NONE = 0xffffffff;
const KINDS = ["text", "number", "boolean"] as const;

type Prop = { name: string; kind: "text" | "number" | "boolean"; value: string | number | boolean };

/** The MeshModel operation 3 describes. */
export function modelOfFlat(a: FlatModel): MeshModel {
  const { t, s, f, u, c, p, n } = a;
  const texts: string[] = new Array(s.length >> 1);
  for (let i = 0, k = 0; k < s.length; i++, k += 2) texts[i] = t.slice(s[k]!, s[k + 1]!);
  const colours: { r: number; g: number; b: number }[] = [];
  for (let k = 0; k + 2 < c.length; k += 3) colours.push({ r: c[k]!, g: c[k + 1]!, b: c[k + 2]! });
  // each property list's extras, made the first time a part names it (by its place in p)
  const extrasAt = new Map<number, unknown>();
  const extrasOf = (at: number): unknown => {
    let e = extrasAt.get(at);
    if (e === undefined) {
      const count = p[at]!;
      const props: Prop[] = [];
      for (let k = at + 1, end = at + 1 + count * 3; k < end; k += 3) {
        const kind = KINDS[p[k + 1]!]!;
        const v = p[k + 2]!;
        props.push({ name: texts[p[k]!]!, kind, value: kind === "text" ? texts[v]! : kind === "number" ? n[v]! : v === 1 });
      }
      e = { ifc: { psets: { "CityJSON attributes": props } } };
      extrasAt.set(at, e);
    }
    return e;
  };
  const parts: MeshPart[] = new Array(u.length / 6);
  let at = 0;
  for (let i = 0, k = 0; k < u.length; i++, k += 6) {
    const tris = u[k + 5]!;
    const faces: number[][] = new Array(tris);
    for (let j = 0; j < tris; j++, at += 9) faces[j] = [f[at]!, f[at + 1]!, f[at + 2]!, f[at + 3]!, f[at + 4]!, f[at + 5]!, f[at + 6]!, f[at + 7]!, f[at + 8]!];
    const name = texts[u[k]!]!;
    const group = texts[u[k + 1]!]!;
    const tag = texts[u[k + 2]!]!;
    const ci = u[k + 3]!;
    const ei = u[k + 4]!;
    if (ci !== NONE) {
      const color = colours[ci]!;
      parts[i] = ei !== NONE ? { name, ...flatFaces(faces), tag, group, color, extras: extrasOf(ei) } : { name, ...flatFaces(faces), tag, group, color };
    } else parts[i] = ei !== NONE ? { name, ...flatFaces(faces), tag, group, extras: extrasOf(ei) } : { name, ...flatFaces(faces), tag, group };
  }
  return { parts, skipped: a.skipped, frame: { mm: 1000, yUp: false }, warnings: a.warnings };
}
