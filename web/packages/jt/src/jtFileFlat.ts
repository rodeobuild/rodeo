// readJtFile's answer from jt.wasm (operation 4, ../rust/src/file.rs): the file's segments and elements as numbers in
// one Float64Array, with their texts in lists, made here into the JtFile read.ts gives, to the bit: the same objects with
// their keys in the same order, the same Maps in the same order, each element's data a view of its segment's payload,
// and a payload that is the file's own bytes a view of the bytes given (none crosses back).

import type { JtElement, JtFile, JtSegment } from "./read.ts";

/** What operation 4 gives (file.rs has the layout). */
export interface JtFileFlat {
  version: string;
  major: number;
  minor: number;
  lsgSegmentId: string;
  ids: string[];
  typeIds: string[];
  segs: Float64Array;
  els: Float64Array;
  props: Int32Array;
  errors: string[];
  payloads: Uint8Array[];
}

/** Numbers a segment and an element take (file.rs's SEG and EL). */
const SEG = 9;
const EL = 5;
const COMPRESSIONS: JtSegment["compression"][] = ["none", "zlib", "lzma", "unknown"];

/** The JtFile of `bytes`, from operation 4's flat answer for them. */
export function jtFileOfFlat(bytes: Uint8Array, flat: JtFileFlat): JtFile {
  const { ids, typeIds, segs, els, props, errors, payloads } = flat;
  const segments: JtSegment[] = [];
  const elements = new Map<number, JtElement>();
  const bySegmentId = new Map<string, JtSegment>();
  let e = 0;
  let p = 0;
  let err = 0;
  for (let i = 0; i < ids.length; i++) {
    const o = i * SEG;
    const kind = segs[o + 3];
    const payload = kind === 0 ? null : kind === 1 ? bytes.subarray(segs[o + 4], segs[o + 5]) : payloads[segs[o + 4]];
    const error = segs[o + 7] ? errors[err++] : undefined;
    const id = ids[i];
    const seg: JtSegment = { id, type: segs[o], length: segs[o + 1], compression: COMPRESSIONS[segs[o + 2]], payload, elements: [], error };
    if (payload) {
      const count = segs[o + 6];
      const list: JtElement[] = [];
      for (let k = 0; k < count; k++, e += EL) {
        list.push({ typeId: typeIds[els[e]], base: els[e + 1], objectId: els[e + 2], data: payload.subarray(els[e + 3], els[e + 4]) });
      }
      seg.elements = list;
      const nodes = segs[o + 8];
      if (nodes >= 0) {
        const table = new Map<number, Map<number, number>>();
        for (let n = 0; n < nodes; n++) {
          const node = props[p];
          const pairs = props[p + 1];
          p += 2;
          const map = new Map<number, number>();
          for (let k = 0; k < pairs; k++, p += 2) map.set(props[p], props[p + 1]);
          table.set(node, map);
        }
        seg.propertyTable = table;
      }
    }
    for (const el of seg.elements) if (el.objectId >= 0) elements.set(el.objectId, el);
    segments.push(seg);
    bySegmentId.set(id, seg);
  }
  return { version: flat.version, major: flat.major, minor: flat.minor, lsgSegmentId: flat.lsgSegmentId, segments, elements, bySegmentId };
}
