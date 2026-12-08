// The Cinema 4D HyperFile walker (.c4d): the chunk tree and the values in it, read from the bytes.
// The value tags follow the HYPERFILEVALUE numbers the Maxon C++ SDK uses (START 1, STOP 2, CSTOP 3, CHAR 11,
// UCHAR 12, INT32 15, FLOAT 19, BOOL 21, TIME 22, VECTOR 23, MEMORY 128, STRING 130, ARRAY 140). The enum page
// gives no numbers, so the values are read from the samples; the walk is checked on R12, R13, R20 and 2026 files.
//
// What a file holds, as the walk reads it:
//   START  0x01, then a chunk id (u32 BE) and a level (u32 BE). It opens a chunk.
//   STOP   0x02 and CSTOP 0x03 close the open chunk (no payload).
//   Fixed values: CHAR/UCHAR/BOOL 1 byte, INT32 4, FLOAT 8 (a double), TIME 16, VECTOR 24 (three doubles), MATRIX 96.
//   MEMORY 0x80 and FILENAME/LMEMORY/... 0x81 0x83 0x86: a u32 length then the bytes.
//   STRING 0x82: a u32 length then UTF-16BE text.
//   ARRAY  0x8C: a 6-byte header (00 00, the element type, then 2 bytes). The element count is the INT32 just
//          before it (a tag 0x0F). An ARRAY with no count before it repeats the count of the array before it:
//          a group of arrays shares one count (the X, Y and Z of a point list; the a, b, c and d of a polygon list).
//          Element size: from the type byte (C4D_ELEMENT_SIZES below). Types 0x0C, 0x06 and 0x30 are known from the first
//          samples; the others were sized from the bytes after each array (see C4D_ELEMENT_SIZES and the ledger page).
//
// The walk is checked: a file is walked to its end with the START/STOP balance at zero (see c4d.check.ts).

export type C4dItem =
  | { kind: "i32"; value: number; at: number }
  | { kind: "f64"; value: number; at: number }
  | { kind: "vec"; value: [number, number, number]; at: number }
  | { kind: "matrix"; value: number[]; at: number }
  | { kind: "str"; text: string; at: number }
  | { kind: "blob"; tag: number; length: number; at: number }
  | { kind: "time"; at: number }
  | { kind: "fixed"; tag: number; at: number }
  | { kind: "array"; count: number; elementSize: number; type: number; dataAt: number; at: number };

export interface C4dNode {
  id: number;
  level: number;
  at: number;
  items: C4dItem[];
  children: C4dNode[];
}

export interface C4dWalk {
  root: C4dNode;
  /** the byte offset the walk stopped at (the file length when it reached the end) */
  end: number;
  /** START chunks still open at the end (0 when the file is balanced) */
  openAtEnd: number;
}

/** the byte offset the walk starts from: the first START in the header (the release number is not a tag) */
export const C4D_WALK_START = 13;

const FIXED: Record<number, number> = {
  0x0b: 1, 0x0c: 1, 0x15: 1,
  0x0d: 2, 0x0e: 2,
  0x0f: 4, 0x10: 4, 0x1d: 4,
  0x11: 8, 0x12: 8, 0x13: 8, 0x14: 8,
  0x16: 16,
  0x17: 24, 0x18: 24,
  0x19: 96, 0x1a: 96,
  0x1b: 12,
  0x1c: 48,
};
const BLOBS = new Set([0x80, 0x81, 0x83, 0x86]);
// Element size by the array's type byte. Each size was taken from the samples: the float32 or double run that the
// array's count covers exactly, or the walk that then runs on to the next tag (and, for the coburg, vertexmap and
// 1_volumes_4 scenes, to the end of the file with the chunks balanced). Types 0x0C, 0x06 and 0x30 were known first.
// 4 bytes: 0x26, 0x66 float32 (0x26 in the coburg scenes; 0x66 is 6561 floats, the vertexmap field);
//          0x00, 0x04, 0x0A, 0x12, 0x64 INT32 (0x64 is the identity index list 0, 1, 2 ... of the vertexmap scene;
//          0x00 is INT32 in 2_fields_4: 46 values, then the next array starts exactly 184 bytes on);
//          0x28 (coburg, walks on to the end of the file).
// 8 bytes: 0x08, 0x14, 0x25, 0x4D, 0xCD and 0xE6 (doubles; 0x4D, 0xCD and 0x08 walk to the end of their files;
//          0xE6 is the weakest: the walk runs about 176 KB past it, then meets a 4-byte array).
// 32 bytes: eight float32 or four doubles (as 0x30): 0x03, 0x05, 0x20, 0x24, 0x2E, 0x32, 0x45, 0x51, 0x96.
/** The element size of each array type the walker reads (the check builds one array of each). */
export const C4D_ELEMENT_SIZES: Readonly<Record<number, number>> = {
  0x0c: 8, 0x06: 4, 0x30: 32,
  0x04: 4, 0x0a: 4, 0x12: 4, 0x26: 4, 0x28: 4, 0x64: 4, 0x66: 4,
  0x00: 4, 0x08: 8, 0x14: 8, 0x25: 8, 0x4d: 8, 0xcd: 8, 0xe6: 8,
  0x03: 32, 0x05: 32, 0x20: 32, 0x24: 32, 0x2e: 32, 0x32: 32, 0x45: 32, 0x51: 32, 0x96: 32,
  0x01: 8, 0x72: 4,
};

/**
 * Element sizes that depend on the two bytes after the type byte as well (the array's header is 8C 00 00 TT A B).
 * Keyed "TT/ABAB" in hex. Each was proved by a float or double run that the count covers exactly (see the ledger).
 * The same type byte with another descriptor takes the size in C4D_ELEMENT_SIZES: 0x25 is 8 bytes with 91 06
 * but 24 with 81 06.
 */
export const C4D_ELEMENT_BY_HEADER: Readonly<Record<string, number>> = {
  "25/8106": 24, // 400 vectors (3 doubles) in the local-thickness scene
  "00/3906": 8, // 7 doubles in the point-cloud scene
  "14/4106": 8, // 648 doubles in the volume-tools scene
  "e6/3106": 8, // 7366 doubles in the FaceShift mainView scene
  "01/9106": 8, // 50 doubles in the distance-layer scene
  "00/c906": 8, // 25 doubles in the point-cloud scene (float run 200 bytes)
  "05/6503": 12, // 115 triples of INT32 (0, 114, 114; 2, 119, 119 ...) in the macaw scene
};

export class C4dWalkError extends Error {
  constructor(message: string, readonly at: number) {
    super(message);
  }
}

/** Walks the HyperFile chunk tree from the header to the end of the file. Throws C4dWalkError at the first unknown tag. */
export function walkC4d(b: Uint8Array): C4dWalk {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const root: C4dNode = { id: -1, level: -1, at: C4D_WALK_START, items: [], children: [] };
  const stack: C4dNode[] = [root];
  let i = C4D_WALK_START;
  let lastInt: { at: number; value: number } | null = null;
  let groupCount: number | null = null;
  let prevArrayEnd = -1;
  const u32 = (o: number) => dv.getUint32(o, false);
  const need = (o: number, n: number, what: string) => {
    if (o + n > b.length) throw new C4dWalkError(`${what} runs past the end of the file`, o);
  };

  while (i < b.length) {
    const t = b[i];
    const top = stack[stack.length - 1];
    if (t === 0x01) {
      need(i, 9, "START");
      const node: C4dNode = { id: u32(i + 1), level: u32(i + 5), at: i, items: [], children: [] };
      top.children.push(node);
      stack.push(node);
      i += 9;
      continue;
    }
    if (t === 0x02 || t === 0x03) {
      if (stack.length > 1) stack.pop();
      i += 1;
      continue;
    }
    if (t === 0x0f) {
      need(i, 5, "INT32");
      const value = dv.getInt32(i + 1, false);
      top.items.push({ kind: "i32", value, at: i });
      lastInt = { at: i, value };
      i += 5;
      continue;
    }
    if (t === 0x13) {
      need(i, 9, "FLOAT");
      top.items.push({ kind: "f64", value: dv.getFloat64(i + 1, false), at: i });
      i += 9;
      continue;
    }
    if (t === 0x17) {
      need(i, 25, "VECTOR");
      top.items.push({
        kind: "vec",
        value: [dv.getFloat64(i + 1, false), dv.getFloat64(i + 9, false), dv.getFloat64(i + 17, false)],
        at: i,
      });
      i += 25;
      continue;
    }
    if (t === 0x19 || t === 0x1a) {
      need(i, 97, "MATRIX");
      const value: number[] = [];
      for (let k = 0; k < 12; k++) value.push(dv.getFloat64(i + 1 + 8 * k, false));
      top.items.push({ kind: "matrix", value, at: i });
      i += 97;
      continue;
    }
    if (t === 0x16) {
      need(i, 17, "TIME");
      top.items.push({ kind: "time", at: i });
      i += 17;
      continue;
    }
    if (t === 0x82) {
      need(i, 5, "STRING");
      const n = u32(i + 1);
      need(i + 5, n, "STRING text");
      const text = new TextDecoder("utf-16be").decode(b.subarray(i + 5, i + 5 + n));
      top.items.push({ kind: "str", text, at: i });
      i += 5 + n;
      continue;
    }
    if (BLOBS.has(t)) {
      need(i, 5, "blob");
      const n = u32(i + 1);
      need(i + 5, n, "blob bytes");
      top.items.push({ kind: "blob", tag: t, length: n, at: i });
      i += 5 + n;
      continue;
    }
    if (t === 0x8c) {
      need(i, 6, "ARRAY header");
      const type = b[i + 3];
      const descriptor = ((b[i + 4] << 8) | b[i + 5]).toString(16).padStart(4, "0");
      const size = C4D_ELEMENT_BY_HEADER[`${type.toString(16).padStart(2, "0")}/${descriptor}`] ?? C4D_ELEMENT_SIZES[type];
      if (size === undefined) throw new C4dWalkError(`ARRAY element type 0x${type.toString(16)} is not known`, i);
      let count: number;
      if (lastInt && lastInt.at === i - 5) {
        count = lastInt.value;
        groupCount = count;
      } else if (prevArrayEnd === i && groupCount !== null) {
        count = groupCount;
      } else {
        throw new C4dWalkError("ARRAY has no count before it", i);
      }
      if (count < 0) throw new C4dWalkError("ARRAY count is negative", i);
      need(i + 6, count * size, "ARRAY data");
      top.items.push({ kind: "array", count, elementSize: size, type, dataAt: i + 6, at: i });
      i += 6 + count * size;
      prevArrayEnd = i;
      continue;
    }
    if (FIXED[t] !== undefined) {
      need(i, 1 + FIXED[t], "fixed value");
      top.items.push({ kind: "fixed", tag: t, at: i });
      i += 1 + FIXED[t];
      continue;
    }
    throw new C4dWalkError(`unknown tag 0x${t.toString(16)}`, i);
  }
  return { root, end: i, openAtEnd: stack.length - 1 };
}

/** The first descendant of `node` with this id that holds at least `minArrays` arrays (depth first). */
export function findChunk(node: C4dNode, id: number, minArrays: number): C4dNode | null {
  for (const c of node.children) {
    if (c.id === id && c.items.filter((x) => x.kind === "array").length >= minArrays) return c;
    const hit = findChunk(c, id, minArrays);
    if (hit) return hit;
  }
  return null;
}
