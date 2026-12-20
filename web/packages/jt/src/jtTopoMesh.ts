// The topologically compressed rep of a JT 9.x Tri-Strip Set Shape LOD: its face degrees, vertex valences, face
// attribute masks and split symbols (the topology, spec 7.1.2.2.3 and Annex D), decoded by the mesh decoder into
// polygons over the vertices, and the vertex records' quantised coordinates (spec 7.1.2.3, 13.2.1).
//
// Reference: the spec's TopoMesh chapter for field layouts, and svr2kos2's JtReader (MIT, see
// web/public/licences/jtreader-svr2kos2.txt) for the decoder's control flow, which the spec's pseudo-code leaves
// ambiguous. The JT 9 compressed data packets are the CDP2 framing (I32 value count first, codec byte 0, 1, 3 or 4),
// read with the JT 9 probability tables (one table, ReadMk2) and the BITLENGTH variants of Decode2.
// JT 10 uses the CDP3 framing (Int32CDP3 in svr2kos2): no chopper shortcut, a move-to-front codec, the BITLENGTH
// nibble form (Decode3) and the probability table of ReadMk3 with a one-bit escape per entry.

import { CodeTextBits, type CdpSource, type JtPredictor, type ProbEntry, arithmeticSymbols, unpackResiduals } from "./jtCodecs.ts";

const CDP_NULL = 0;
const CDP_BITLENGTH = 1;
const CDP_ARITHMETIC = 3;
const CDP_CHOPPER = 4;
const CDP_MOVE_TO_FRONT = 5;

/** The longest run of one value a zero-width BITLENGTH codetext may give (its values read no bits). */
const MAX_UNIFORM_RUN = 1 << 24;

/** How deep a chopper or move-to-front packet may nest its own packets: real files nest one or two. */
const MAX_CDP_DEPTH = 32;

/** The most slots a dual mesh may hold, and the most one record may have. */
const MAX_MESH_SLOTS = 1 << 27;
const MAX_RECORD_SLOTS = 1 << 24;

/** The largest magnitude a stream symbol may have: the NULL codec gives 32 bits, so this admits every real one. */
const MAX_SYMBOL = 2 ** 32;

// ---------------------------------------------------------------------------------------------------------------
// Bits and bytes
// ---------------------------------------------------------------------------------------------------------------

/** Bits read most significant first from a byte array, as svr2kos2's BitStream reads them. */
export class MsbBits {
  pos = 0;
  constructor(
    private readonly bytes: Uint8Array,
    private readonly end: number,
  ) {}

  /** The next `n` bits as an unsigned number; `n` below 1 reads nothing. */
  u(n: number): number {
    if (n < 1) return 0;
    if (n > 32) throw new Error("a JT topology field wider than 32 bits");
    if (this.pos + n > this.end) throw new Error("a JT topology codetext runs past its bit length");
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.bytes[this.pos >> 3];
      v = v * 2 + ((byte >> (7 - (this.pos & 7))) & 1);
      this.pos++;
    }
    return v;
  }

  /** The next `n` bits as two's complement; `n` below 1 reads nothing and gives zero. */
  i(n: number): number {
    if (n < 1) return 0;
    const v = this.u(n);
    return v >= 2 ** (n - 1) ? v - 2 ** n : v;
  }
}

function i32At(bytes: Uint8Array, pos: number): number {
  if (pos + 4 > bytes.length) throw new Error("a JT topology field past the segment");
  return bytes[pos] | (bytes[pos + 1] << 8) | (bytes[pos + 2] << 16) | (bytes[pos + 3] << 24);
}

function takeI32(s: CdpSource): number {
  const v = i32At(s.bytes, s.pos);
  s.pos += 4;
  return v;
}

function takeU8(s: CdpSource): number {
  if (s.pos + 1 > s.bytes.length) throw new Error("a JT topology field past the segment");
  return s.bytes[s.pos++];
}

// ---------------------------------------------------------------------------------------------------------------
// The JT 9 compressed data packet (CDP2 framing)
// ---------------------------------------------------------------------------------------------------------------

/** Bit width of a symbol range, as GetBitFieldWidth: the bits needed for the value (zero needs none). */
export function bitFieldWidth(d: number): number {
  const s = d >>> 0;
  const folded = (s ^ (s >>> 31)) >>> 0;
  return 32 - Math.clz32(folded);
}

/** The BITLENGTH codec's Decode2 (JT 9): a fixed width, or widths that change by runs. Must use every bit. */
export function decodeBitlength2(codeText: Uint8Array, bitLength: number, expected: number): number[] {
  const b = new MsbBits(codeText, bitLength);
  const out: number[] = [];
  if (b.u(1) === 0) {
    const minBits = b.i(6);
    const maxBits = b.i(6);
    const minSymbol = b.i(minBits);
    const maxSymbol = b.i(maxBits);
    const width = bitFieldWidth(maxSymbol - minSymbol);
    if (width === 0 && expected > MAX_UNIFORM_RUN) throw new Error("a JT bitlength codetext of zero width runs too long");
    while (out.length < expected) out.push(b.u(width) + minSymbol);
  } else {
    const mean = b.i(32);
    const valBits = b.u(3);
    const lenBits = b.u(3);
    const decr = -(2 ** (valBits - 1));
    const incr = 2 ** (valBits - 1) - 1;
    let curWidth = 0;
    for (let i = 0; i < expected; ) {
      const before = b.pos;
      let delta: number;
      do {
        delta = b.i(valBits);
        curWidth += delta;
      } while (delta === decr || delta === incr);
      const run = b.u(lenBits);
      // a run of nothing that reads no bits would loop for ever: the stream is damaged
      if (run === 0 && b.pos === before) throw new Error("a JT bitlength codetext makes no progress");
      for (let j = 0; j < run; j++) out.push(b.i(curWidth) + mean);
      i += run;
    }
  }
  if (b.pos !== bitLength || out.length !== expected) {
    throw new Error("a JT bitlength codetext did not use all its bits");
  }
  return out;
}

/** The BITLENGTH codec's Decode3 (JT 10): the widths and mean are nibble-coded, the values as Decode2. */
export function decodeBitlength3(codeText: Uint8Array, bitLength: number, expected: number): number[] {
  const b = new MsbBits(codeText, bitLength);
  const nibbler = (): number => {
    let res = 0;
    let n = 0;
    let more: number;
    do {
      res |= b.u(4) << (n * 4);
      more = b.u(1);
      n++;
    } while (more !== 0);
    const sw = n * 4;
    if (sw < 32) res = (res << (32 - sw)) >> (32 - sw);
    return res;
  };
  const out: number[] = [];
  if (b.u(1) === 0) {
    const minSymbol = nibbler();
    const maxSymbol = nibbler();
    const width = bitFieldWidth(maxSymbol - minSymbol);
    if (width === 0 && expected > MAX_UNIFORM_RUN) throw new Error("a JT bitlength codetext of zero width runs too long");
    while (out.length < expected) out.push(b.u(width) + minSymbol);
  } else {
    const mean = nibbler();
    const decr = -8;
    const incr = 7;
    let curWidth = 0;
    for (let i = 0; i < expected; ) {
      let delta: number;
      do {
        delta = b.i(4);
        curWidth += delta;
      } while (delta === decr || delta === incr);
      const run = b.u(4);
      for (let j = 0; j < run; j++) out.push(b.i(curWidth) + mean);
      i += run;
    }
  }
  if (b.pos !== bitLength || out.length !== expected) {
    throw new Error("a JT 10 bitlength codetext did not use all its bits");
  }
  return out;
}

/** The JT 10 probability table (ReadMk3): one table; each entry an escape bit (0, or -2 for out-of-band) and a count. */
function readMk3(s: CdpSource): { tables: ProbEntry[][]; hasOutOfBand: boolean } {
  const b = new MsbBits(s.bytes, s.bytes.length * 8);
  b.pos = s.pos * 8;
  const count = b.u(16);
  const occurrenceBits = b.u(6);
  const valueBits = b.u(7);
  const minValue = b.i(32);
  const table: ProbEntry[] = [];
  let hasOutOfBand = false;
  for (let j = 0; j < count; j++) {
    const symbol = b.u(1) === 0 ? 0 : -2;
    if (symbol === -2) hasOutOfBand = true;
    const occurrence = b.u(occurrenceBits);
    const value = b.u(valueBits) + minValue;
    table.push({ symbol, occurrence, value, nextContext: 0 });
  }
  s.pos = Math.ceil(b.pos / 8);
  return { tables: [table], hasOutOfBand };
}

/** Move-to-front (svr2kos2's MoveToFront): -1 takes the next value and puts it first, else an entry of the window. */
export function moveToFront(values: number[], offsets: number[]): number[] {
  const window: number[] = [];
  const out: number[] = [];
  let vi = 0;
  for (const o of offsets) {
    if (o === -1) {
      if (vi >= values.length) throw new Error("a JT move-to-front codec ran out of values");
      const v = values[vi++];
      window.unshift(v);
      if (window.length > 16) window.pop();
      out.push(v);
    } else {
      if (o < 0 || o >= window.length) throw new Error("a JT move-to-front offset outside its window");
      const v = window[o];
      window.splice(o, 1);
      window.unshift(v);
      out.push(v);
    }
  }
  return out;
}

/** The JT 9 probability table (ReadMk2): one table, entries with no next context. */
function readMk2(s: CdpSource): ProbEntry[][] {
  const b = new MsbBits(s.bytes, s.bytes.length * 8);
  b.pos = s.pos * 8;
  const count = b.u(16);
  const symbolBits = b.u(6);
  const occurrenceBits = b.u(6);
  const valueBits = b.u(6);
  const minValue = b.i(32);
  const table: ProbEntry[] = [];
  for (let j = 0; j < count; j++) {
    const symbol = b.u(symbolBits) - 2;
    const occurrence = b.u(occurrenceBits);
    const value = b.u(valueBits) + minValue;
    table.push({ symbol, occurrence, value, nextContext: 0 });
  }
  s.pos = Math.ceil(b.pos / 8);
  return [table];
}

/**
 * One compressed data packet of 32-bit integers, for JT 9 (svr2kos2's Int32CDP2.DecodeBytes) or JT 10 (Int32CDP3).
 * The two differ in the codecs allowed, the chopper's shortcut, the probability table, and whether a table's
 * out-of-band values are always or only when it has them.
 */
export function readCdp(s: CdpSource, major: 9 | 10, depth = 0): number[] {
  if (depth > MAX_CDP_DEPTH) throw new Error("a JT topology packet nests too deep");
  const valueCount = takeI32(s);
  if (valueCount <= 0) return [];
  const codec = takeU8(s);
  const allowed = major === 9 ? [CDP_NULL, CDP_BITLENGTH, CDP_ARITHMETIC, CDP_CHOPPER] : [CDP_NULL, CDP_BITLENGTH, CDP_ARITHMETIC, CDP_CHOPPER, CDP_MOVE_TO_FRONT];
  if (!allowed.includes(codec)) throw new Error(`the JT ${major} codec type ${codec} is not read`);
  if (codec === CDP_CHOPPER) {
    const chopBits = takeU8(s);
    if (major === 9 && chopBits === 0) return readCdp(s, major, depth + 1);
    const valueBias = takeI32(s);
    const valueSpanBits = takeU8(s);
    const msb = readCdp(s, major, depth + 1);
    const lsb = readCdp(s, major, depth + 1);
    return msb.map((m, i) => (lsb[i] | (m << (valueSpanBits - chopBits))) + valueBias);
  }
  if (codec === CDP_MOVE_TO_FRONT) {
    const values = readCdp(s, major, depth + 1);
    const offsets = readCdp(s, major, depth + 1);
    return moveToFront(values, offsets);
  }
  if (codec === CDP_NULL) {
    const count = Math.trunc(takeI32(s) / 4);
    const out: number[] = [];
    for (let i = 0; i < count; i++) out.push(takeI32(s));
    return out;
  }
  const codeTextLength = takeI32(s);
  const words = Math.ceil(codeTextLength / 32);
  if (words < 0 || s.pos + words * 4 > s.bytes.length) throw new Error("a JT topology codetext past its segment");
  // The codetext words are little-endian in the file: their bits run from the top of each word.
  const codeText = new Uint8Array(words * 4);
  for (let i = 0; i < words; i++) {
    for (let b = 0; b < 4; b++) codeText[i * 4 + b] = s.bytes[s.pos + i * 4 + 3 - b];
  }
  s.pos += words * 4;
  let tables: ProbEntry[][] | undefined;
  let oob: number[] = [];
  if (codec === CDP_ARITHMETIC) {
    if (major === 9) {
      tables = readMk2(s);
      oob = readCdp(s, major, depth + 1);
    } else {
      const mk3 = readMk3(s);
      tables = mk3.tables;
      if (mk3.hasOutOfBand) oob = readCdp(s, major, depth + 1);
    }
    if (codeTextLength === 0 && oob.length === valueCount) return oob;
  }
  let symbols: number[];
  if (codec === CDP_BITLENGTH) {
    symbols = major === 9
      ? decodeBitlength2(codeText, codeTextLength, valueCount)
      : decodeBitlength3(codeText, codeTextLength, valueCount);
  } else {
    symbols = arithmeticSymbols(tables as ProbEntry[][], new CodeTextBits(codeText, codeTextLength), oob, valueCount, valueCount);
  }
  if (symbols.length !== valueCount) throw new Error(`a JT 9 codetext gave ${symbols.length} values, not ${valueCount}`);
  return symbols;
}

/** A list of values as the reference reads them with a predictor (Int32CDP.ReadVecI32). */
export function readVec(s: CdpSource, predictor: JtPredictor, major: 9 | 10): number[] {
  return unpackResiduals(readCdp(s, major), predictor);
}

/** JT 9 packets (the names the checks use). */
export function readCdp9(s: CdpSource): number[] {
  return readCdp(s, 9);
}

export function readVec9(s: CdpSource, predictor: JtPredictor): number[] {
  return readVec(s, predictor, 9);
}

// ---------------------------------------------------------------------------------------------------------------
// The dual vertex-face mesh (svr2kos2's DualVFMesh, without the attribute indices the output does not use)
// ---------------------------------------------------------------------------------------------------------------------

interface VtxRec {
  cVal: number;
  iVFI: number;
  grp: number;
  flags: number;
}

interface FaceRec {
  cDeg: number;
  cEmpty: number;
  iFVI: number;
}

/** Index arithmetic that wraps around a ring of n slots: decrement, then increment. */
function decMod(val: number, n: number): number {
  return val === 0 ? n - 1 : val - 1;
}

function incMod(val: number, n: number): number {
  return val === n - 1 ? 0 : val + 1;
}

export class DualVFMesh {
  readonly vtx: VtxRec[] = [];
  readonly face: FaceRec[] = [];
  private readonly vf: number[] = [];
  private readonly fv: number[] = [];

  /** Slots the mesh has taken so far, in both rings: a corrupt count must not allocate without limit. */
  private slots = 0;

  private reserve(n: number): void {
    if (n > MAX_RECORD_SLOTS || this.slots + n > MAX_MESH_SLOTS) throw new Error("a JT topology asks for too many slots");
    this.slots += n;
  }

  newVtx(valence: number): number {
    const id = this.vtx.length;
    const r: VtxRec = { cVal: 0, iVFI: -1, grp: -1, flags: 0 };
    this.vtx.push(r);
    if (valence !== 0) {
      this.reserve(valence);
      r.cVal = valence;
      r.iVFI = this.vf.length;
      for (let k = 0; k < valence; k++) this.vf.push(-1);
    }
    return id;
  }

  newFace(cDeg: number): number {
    this.reserve(cDeg);
    const id = this.face.length;
    this.face.push({ cDeg, cEmpty: cDeg, iFVI: this.fv.length });
    for (let k = 0; k < cDeg; k++) this.fv.push(-1);
    return id;
  }

  valence(v: number): number {
    return this.vtx[v].cVal;
  }

  degree(f: number): number {
    return this.face[f].cDeg;
  }

  isValidFace(f: number): boolean {
    return f >= 0 && f < this.face.length && this.face[f].cDeg !== 0;
  }

  /** The face in slot s of vertex v (-1 when empty). */
  faceAt(v: number, s: number): number {
    const r = this.vtx[v];
    if (r.iVFI < 0) return -1;
    return this.vf[r.iVFI + s] ?? -1;
  }

  /** The vertex in slot s of face f (-1 when empty). */
  vtxAt(f: number, s: number): number {
    return this.fv[this.face[f].iFVI + s] ?? -1;
  }

  setVtxFace(v: number, s: number, f: number): void {
    const idx = this.vtx[v].iVFI + s;
    if (idx >= MAX_MESH_SLOTS) throw new Error("a JT topology writes past its slots");
    this.vf[idx] = f;
  }

  setFaceVtx(f: number, s: number, v: number): void {
    const idx = this.face[f].iFVI + s;
    if (idx >= MAX_MESH_SLOTS) throw new Error("a JT topology writes past its slots");
    if (this.fv[idx] !== v) this.face[f].cEmpty -= 1;
    this.fv[idx] = v;
  }

  findVtxSlot(f: number, target: number): number {
    const r = this.face[f];
    for (let s = 0; s < r.cDeg; s++) if (this.fv[r.iFVI + s] === target) return s;
    return -1;
  }

  findFaceSlot(v: number, target: number): number {
    const r = this.vtx[v];
    for (let s = 0; s < r.cVal; s++) if (this.vf[r.iVFI + s] === target) return s;
    return -1;
  }

  emptySlots(f: number): number {
    return this.face[f].cEmpty;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The symbol streams and the mesh decoder
// ---------------------------------------------------------------------------------------------------------------

/** The streams of the topologically compressed rep, read in their order in the file (see readTopoRep). */
export interface TopoStreams {
  /** The 8 face-degree streams, one per degree context. */
  degrees: number[][];
  /** Vertex valences, one per vertex in creation order. */
  valences: number[];
  /** Vertex groups, parallel to the valences. */
  groups: number[];
  /** Vertex flags: 1 marks a vertex that covers its face (read with a Lag1 predictor). */
  flags: number[];
  /** The 8 attribute-mask streams: 30 low bits per context. */
  masks30: number[][];
  /** The next 30 bits of the context-7 masks. */
  masks30Next: number[];
  /** The last 4 bits of the context-7 masks (major 9 only). */
  masks4: number[];
  /** Masks of faces whose degree is above 64, as 32-bit words. */
  highMasks: number[];
  /** Split face symbols: the offset back along the active faces. */
  splitFaces: number[];
  /** Split positions: the slot in the face. */
  splitPositions: number[];
}

/** Popcount of a 64-bit mask given as a BigInt. */
function popcount64(m: bigint): number {
  let n = 0;
  for (let x = m; x > 0n; x >>= 1n) if (x & 1n) n++;
  return n;
}

class MeshDecoder {
  private readonly mesh = new DualVFMesh();
  private readonly active: number[] = [];
  private readonly removed = new Set<number>();
  private readonly iDeg = [0, 0, 0, 0, 0, 0, 0, 0];
  private readonly iMask = [0, 0, 0, 0, 0, 0, 0, 0];
  private iVal = 0;
  private iGrp = 0;
  private iFlag = 0;
  private iHigh = 0;
  private iSplitFace = 0;
  private iSplitPos = 0;

  constructor(private readonly t: TopoStreams) {}

  // --- symbol readers (-1 when a stream is exhausted, as the reference's readers give) ---

  private nextVal(): number {
    return this.iVal < this.t.valences.length ? this.t.valences[this.iVal++] : -1;
  }

  private nextGrp(): number {
    return this.iGrp < this.t.groups.length ? this.t.groups[this.iGrp++] : -1;
  }

  private nextFlag(): number {
    return this.iFlag < this.t.flags.length ? this.t.flags[this.iFlag++] : 0;
  }

  private nextDeg(ctx: number): number {
    const list = this.t.degrees[ctx];
    return this.iDeg[ctx] < list.length ? list[this.iDeg[ctx]++] : -1;
  }

  /** The 64-bit attribute mask of a face of degree 2 to 64, from context `ctx`. */
  private nextMask(ctx: number): bigint {
    const pos = this.iMask[ctx]++;
    let m = BigInt(this.t.masks30[ctx][pos] ?? 0);
    if (ctx === 7) {
      m |= BigInt(this.t.masks30Next[pos] ?? 0) << 30n;
      m |= BigInt(this.t.masks4[pos] ?? 0) << 60n;
    }
    return m;
  }

  /** The words of a face mask above degree 64, or none when they are used up. */
  private nextHighMask(cDeg: number): number[] {
    const nWords = Math.ceil(cDeg / 32);
    if (this.iHigh >= this.t.highMasks.length) return [];
    const words = this.t.highMasks.slice(this.iHigh, this.iHigh + nWords);
    this.iHigh += nWords;
    return words;
  }

  private nextSplitFace(): number {
    return this.iSplitFace < this.t.splitFaces.length ? this.t.splitFaces[this.iSplitFace++] : -1;
  }

  private nextSplitPos(): number {
    return this.iSplitPos < this.t.splitPositions.length ? this.t.splitPositions[this.iSplitPos++] : -1;
  }

  // --- the decoder (svr2kos2's MeshDecoder, in the same order of reads and writes) ---

  /** The context of a vertex's next face degree, from the faces already known around it. */
  private faceContext(v: number): number {
    const cVal = this.mesh.valence(v);
    let nKnown = 0;
    let totalDeg = 0;
    for (let i = 0; i < cVal; i++) {
      const f = this.mesh.faceAt(v, i);
      if (!this.mesh.isValidFace(f)) continue;
      nKnown++;
      totalDeg += this.mesh.degree(f);
    }
    if (cVal === 3) return totalDeg < nKnown * 6 ? 0 : totalDeg === nKnown * 6 ? 1 : 2;
    if (cVal === 4) return totalDeg < nKnown * 4 ? 3 : totalDeg === nKnown * 4 ? 4 : 5;
    if (cVal === 5) return 6;
    return 7;
  }

  private ioVtx(): number {
    const eSym = this.nextVal();
    if (eSym <= -1) return -1;
    const v = this.mesh.newVtx(eSym);
    this.mesh.vtx[v].grp = this.nextGrp();
    this.mesh.vtx[v].flags = this.nextFlag();
    return v;
  }

  private ioFace(v: number): number {
    const ctx = this.faceContext(v);
    const eSym = this.nextDeg(ctx);
    if (eSym < 0) throw new Error("a JT topology ran out of face degrees");
    if (eSym === 0) return -1;
    const cDeg = eSym;
    let nAttrs = 0;
    if (cDeg <= 64) {
      const mask = this.nextMask(Math.min(7, Math.max(0, cDeg - 2)));
      nAttrs = popcount64(mask);
    } else {
      const words = this.nextHighMask(cDeg);
      for (let i = 0; i < cDeg; i++) if (((words[i >> 5] ?? 0) >>> (i & 31)) & 1) nAttrs++;
    }
    if (nAttrs > cDeg) throw new Error("a JT topology face with more attributes than vertices");
    return this.mesh.newFace(cDeg);
  }

  private ioSplitFace(): number {
    const eSym = this.nextSplitFace();
    if (eSym < -1) throw new Error("a JT topology split face symbol is invalid");
    if (eSym <= -1) return -1;
    const cLen = this.active.length;
    if (eSym <= 0 || eSym > cLen) throw new Error("a JT topology split face is outside the active faces");
    return this.active[cLen - eSym];
  }

  private ioSplitPos(): number {
    const eSym = this.nextSplitPos();
    if (eSym < -1) throw new Error("a JT topology split position is invalid");
    return eSym > -1 ? eSym : -1;
  }

  private activateF(v: number, slot: number): number {
    const f = this.ioFace(v);
    if (f >= 0) {
      this.mesh.setVtxFace(v, slot, f);
      this.mesh.setFaceVtx(f, 0, v);
      this.active.push(f);
      return f;
    }
    if (f === -1) {
      const g = this.ioSplitFace();
      const jFSlot = this.ioSplitPos();
      if (g < 0) throw new Error("a JT topology split with no face");
      this.mesh.setVtxFace(v, slot, g);
      this.addVtxToFace(v, slot, g, jFSlot);
      return g;
    }
    return f;
  }

  private activateV(f: number, slot: number): number {
    const v = this.ioVtx();
    if (v < 0) throw new Error("a JT topology ran out of vertex valences");
    this.mesh.setVtxFace(v, 0, f);
    this.addVtxToFace(v, 0, f, slot);
    return v;
  }

  private completeV(f: number): void {
    let j: number;
    while ((j = this.mesh.findVtxSlot(f, -1)) !== -1) {
      const v = this.activateV(f, j);
      if (this.mesh.vtxAt(f, j) !== v || this.mesh.faceAt(v, 0) !== f) {
        throw new Error("a JT topology found an invalid vertex-face pair");
      }
      this.completeF(v, j);
    }
  }

  private completeF(v: number, slot: number): void {
    const cVal = this.mesh.valence(v);
    let vp = this.mesh.faceAt(v, 0);
    let jp = slot;
    let i = 1;
    let vn: number;
    while ((vn = this.mesh.faceAt(v, i)) !== -1) {
      jp = decMod(jp, this.mesh.degree(vp));
      const v2 = this.mesh.vtxAt(vp, jp);
      if (v2 === -1) break;
      let jn = this.mesh.findVtxSlot(vn, v2);
      if (jn <= -1) throw new Error(`a JT topology found an illegal slot index: ${jn}`);
      jn = decMod(jn, this.mesh.degree(vn));
      this.addVtxToFace(v, i, vn, jn);
      vp = vn;
      jp = jn;
      i++;
      if (i >= cVal) return;
    }
    const ilast0 = i;
    vp = this.mesh.faceAt(v, 0);
    jp = slot;
    i = this.mesh.valence(v) - 1;
    while ((vn = this.mesh.faceAt(v, i)) !== -1) {
      jp = incMod(jp, this.mesh.degree(vp));
      const v2 = this.mesh.vtxAt(vp, jp);
      if (v2 === -1) break;
      let jn = this.mesh.findVtxSlot(vn, v2);
      if (jn <= -1) throw new Error(`a JT topology found an illegal slot index: ${jn}`);
      jn = incMod(jn, this.mesh.degree(vn));
      this.addVtxToFace(v, i, vn, jn);
      vp = vn;
      jp = jn;
      i--;
      if (i < ilast0) return;
    }
    for (let ilast = ilast0; ilast <= i; ilast++) {
      const f = this.activateF(v, ilast);
      if (f < -1) throw new Error(`a JT topology found an illegal face index: ${f}`);
    }
  }

  /** Adds vertex v to face f at its slot `faceSlot`, and fills the vertex's neighbouring face slots. */
  private addVtxToFace(v: number, jFSlot: number, f: number, faceSlot: number): void {
    const m = this.mesh;
    let cw = faceSlot;
    let ccw = faceSlot;
    ccw = incMod(ccw, m.degree(f));
    cw = decMod(cw, m.degree(f));
    m.setFaceVtx(f, faceSlot, v);
    const fp = m.vtxAt(f, cw);
    if (fp !== -1) {
      let ip = m.findFaceSlot(fp, f);
      let slotCCW = jFSlot;
      slotCCW = incMod(slotCCW, m.valence(v));
      if (m.faceAt(v, slotCCW) === -1) {
        ip = decMod(ip, m.valence(fp));
        m.setVtxFace(v, slotCCW, m.faceAt(fp, ip));
      }
    }
    const fn = m.vtxAt(f, ccw);
    if (fn !== -1) {
      let inVal = m.findFaceSlot(fn, f);
      let slotCW = jFSlot;
      slotCW = decMod(slotCW, m.valence(v));
      if (m.faceAt(v, slotCW) === -1) {
        inVal = incMod(inVal, m.valence(fn));
        m.setVtxFace(v, slotCW, m.faceAt(fn, inVal));
      }
    }
  }

  /** The next active face to complete: the one with fewest empty slots among the last 16 active faces. */
  private nextActiveFace(): number {
    while (this.active.length > 0 && this.removed.has(this.active[this.active.length - 1])) this.active.pop();
    let best = -1;
    let lowest = 9999999;
    for (let i = this.active.length - 1; i >= Math.max(0, this.active.length - 16); i--) {
      const f = this.active[i];
      if (this.removed.has(f)) {
        this.active.splice(i, 1);
        continue;
      }
      const e = this.mesh.emptySlots(f);
      if (e < lowest) {
        lowest = e;
        best = f;
      }
    }
    return best;
  }

  private runComponent(): boolean {
    const v = this.ioVtx();
    if (v === -1) return false;
    const cVal = this.mesh.valence(v);
    for (let i = 0; i < cVal; i++) this.activateF(v, i);
    let f: number;
    while ((f = this.nextActiveFace()) !== -1) {
      this.completeV(f);
      this.removed.add(f);
    }
    return true;
  }

  /** Decodes every component, then checks that each stream was used up. Returns the mesh. */
  run(): DualVFMesh {
    while (this.runComponent()) {
      // each pass decodes one connected component from a new seed vertex
    }
    const t = this.t;
    if (this.iVal !== t.valences.length || this.iGrp !== t.groups.length || this.iFlag !== t.flags.length) {
      throw new Error("a JT topology left vertex symbols unread");
    }
    for (let c = 0; c < 8; c++) {
      if (this.iDeg[c] !== t.degrees[c].length) throw new Error("a JT topology left face-degree symbols unread");
      if (this.iMask[c] !== t.masks30[c].length) throw new Error("a JT topology left attribute-mask symbols unread");
    }
    if (this.iHigh !== t.highMasks.length) throw new Error("a JT topology left high-degree masks unread");
    if (this.iSplitFace !== t.splitFaces.length || this.iSplitPos !== t.splitPositions.length) {
      throw new Error("a JT topology left split symbols unread");
    }
    return this.mesh;
  }
}

/**
 * The polygons of a topologically compressed rep. The decoder works on the dual of the mesh: its vertices are the
 * mesh's faces (a valence is a face's corner count) and its faces are the mesh's vertices (a degree is a vertex's
 * valence, and the face index is the coordinate index). So each polygon is the ring of a dual vertex's faces,
 * which are the coordinates of the mesh face's corners (svr2kos2's DualVFMeshWrapper swaps the two the same way).
 * Returns the rings of coordinate indices, and the number of coordinates the topology uses.
 */
export function decodeTopology(t: TopoStreams): { rings: number[][]; vertexCount: number } {
  // Every symbol is a whole number of modest size: the decoder indexes its slots with them (checked here, once).
  const streams: number[][] = [...t.degrees, t.valences, t.groups, t.flags, ...t.masks30, t.masks30Next, t.masks4, t.highMasks, t.splitFaces, t.splitPositions];
  for (const list of streams) {
    for (const x of list) {
      if (!Number.isInteger(x) || Math.abs(x) > MAX_SYMBOL) throw new Error("a JT topology symbol is not a whole number of a sane size");
    }
  }
  const mesh = new MeshDecoder(t).run();
  const rings: number[][] = [];
  for (let v = 0; v < mesh.vtx.length; v++) {
    if (mesh.vtx[v].grp < 0) continue;
    const ring: number[] = [];
    for (let s = 0; s < mesh.valence(v); s++) {
      const f = mesh.faceAt(v, s);
      if (f < 0) throw new Error("a JT topology face with an empty corner");
      ring.push(f);
    }
    rings.push(ring);
  }
  return { rings, vertexCount: mesh.face.length };
}

// ---------------------------------------------------------------------------------------------------------------
// The vertex records and the rep
// ---------------------------------------------------------------------------------------------------------------

/** The dequantised value of a code, from the range (13.2.1): code over 2^bits - 1 scaled, from the minimum. */
export function dequantizeCode(code: number, min: number, max: number, bits: number): number {
  const top = bits < 32 ? 2 ** bits - 1 : 0xffffffff;
  const range = max - min;
  return range === 0 || top === 0 ? min : (code * range) / top + min;
}

function readUniform(s: CdpSource): { min: number; max: number; bits: number } {
  const dv = new DataView(s.bytes.buffer, s.bytes.byteOffset, s.bytes.byteLength);
  if (s.pos + 9 > s.bytes.length) throw new Error("a JT quantiser past its segment");
  const min = dv.getFloat32(s.pos, true);
  const max = dv.getFloat32(s.pos + 4, true);
  const bits = s.bytes[s.pos + 8];
  s.pos += 9;
  if (bits > 32) throw new Error("a JT quantiser of more than 32 bits");
  return { min, max, bits };
}

/** The coordinate array of the vertex records: x, y, z per vertex, flattened (ReadV9 for JT 9, ReadV10 for JT 10). */
function readCoordinates(s: CdpSource, major: 9 | 10): number[] {
  const unique = takeI32(s);
  takeU8(s); // the number of components
  const q = [readUniform(s), readUniform(s), readUniform(s)];
  const bits = q[0].bits;
  if (q[1].bits !== bits || q[2].bits !== bits) throw new Error("a JT topology with a quantiser of different bits per axis");
  let axes: number[][];
  if (bits === 0) {
    axes = [];
    if (major === 9) {
      // Unquantised, JT 9: each component is its exponents and mantissae, an IEEE float rebuilt from them.
      for (let c = 0; c < 3; c++) {
        const exps = readVec(s, "lag1", 9);
        const mants = readVec(s, "lag1", 9);
        const dv = new DataView(new ArrayBuffer(4));
        axes.push(
          exps.map((e, j) => {
            dv.setInt32(0, ((e << 23) | mants[j]) | 0, true);
            return dv.getFloat32(0, true);
          }),
        );
      }
    } else {
      // Unquantised, JT 10: each component is a list of 32-bit patterns, read as floats.
      for (let c = 0; c < 3; c++) {
        const words = readVec(s, "lag1", 10);
        const dv = new DataView(new ArrayBuffer(4));
        axes.push(
          words.map((w) => {
            dv.setInt32(0, w | 0, true);
            return dv.getFloat32(0, true);
          }),
        );
      }
    }
  } else {
    axes = [0, 1, 2].map((c) =>
      readVec(s, "lag1", major).map((code) => dequantizeCode(code >>> 0, q[c].min, q[c].max, bits)),
    );
  }
  if (axes[0].length !== unique || axes[1].length !== unique || axes[2].length !== unique) {
    throw new Error("a JT topology whose coordinate count is not its stated one");
  }
  const out: number[] = [];
  for (let i = 0; i < unique; i++) out.push(axes[0][i], axes[1][i], axes[2][i]);
  takeU32(s);
  return out;
}

function takeU32(s: CdpSource): number {
  const v = i32At(s.bytes, s.pos) >>> 0;
  s.pos += 4;
  return v;
}

/** The rep of a topologically compressed Tri-Strip LOD, from the position after its version (Figure 89). */
export function readTopoRep(s: CdpSource, major: 9 | 10): { polygons: number[][]; positions: number[] } {
  const degrees: number[][] = [];
  for (let c = 0; c < 8; c++) degrees.push(readVec(s, "null", major));
  const valences = readVec(s, "null", major);
  const groups = readVec(s, "null", major);
  const flags = readVec(s, "lag1", major);
  const masks30: number[][] = [];
  for (let c = 0; c < 8; c++) masks30.push(readVec(s, "null", major));
  const masks30Next = readVec(s, "null", major);
  const masks4 = major === 9 ? readVec(s, "null", major) : [];
  const nHigh = takeI32(s);
  const highMasks: number[] = [];
  for (let i = 0; i < nHigh; i++) highMasks.push(takeU32(s));
  const splitFaces = readVec(s, "lag1", major);
  const splitPositions = readVec(s, "null", major);
  takeU32(s); // the composite hash of the topology (Annex C), not checked here
  // The vertex records: bindings, the quantisation parameters of the other attributes, then the coordinates.
  const bindings = readU64(s);
  s.pos += 4; // bits per vertex, normal bits factor, texture bits, colour bits
  const numTopologicalVertices = takeI32(s);
  if (numTopologicalVertices <= 0) throw new Error("a JT topology with no topological vertices");
  takeI32(s); // the number of vertex attributes
  if (((bindings >> 1n) & 7n) === 0n) throw new Error("a JT topology with no vertex coordinates");
  const positions = readCoordinates(s, major);
  const { rings, vertexCount } = decodeTopology({
    degrees,
    valences,
    groups,
    flags,
    masks30,
    masks30Next,
    masks4,
    highMasks,
    splitFaces,
    splitPositions,
  });
  if (vertexCount !== numTopologicalVertices || positions.length !== 3 * numTopologicalVertices) {
    throw new Error("a JT topology whose vertex count is not its coordinate count");
  }
  return { polygons: rings, positions };
}

function readU64(s: CdpSource): bigint {
  const lo = BigInt(takeU32(s));
  const hi = BigInt(takeU32(s));
  return (hi << 32n) | lo;
}

/** The rep of JT 9 (kept for the checks): from the position after its version. */
export function readTopoRep9(s: CdpSource): { polygons: number[][]; positions: number[] } {
  return readTopoRep(s, 9);
}

/**
 * The triangles of a JT 9 or JT 10 Tri-Strip Set Shape LOD whose mesh is topologically compressed, as flat x, y, z
 * per triangle, in the shape's own coordinates. Polygons are fanned into triangles. The headers differ by version:
 * JT 10 has one-byte versions, a header block (length, type GUID, base type, object id) after the vertex bindings.
 */
export function readTopoMesh(data: Uint8Array, major: 9 | 10): number[][] {
  const s: CdpSource = { bytes: data, pos: 0 };
  if (major === 9) {
    s.pos += 2; // the base shape LOD's version (I16 in JT 9)
    s.pos += 2; // the vertex shape LOD's version
    readU64(s); // its vertex bindings
  } else {
    s.pos += 1; // the base shape LOD's version (U8 in JT 10)
    s.pos += 1; // the vertex shape LOD's version
    readU64(s);
    takeI32(s); // the header's length
    s.pos += 16; // the header's type GUID
    s.pos += 1; // its base type
    takeI32(s); // its object id
  }
  s.pos += major === 9 ? 2 : 1; // the topo LOD's version
  takeU32(s); // the vertex records' object id
  s.pos += major === 9 ? 2 : 1; // the topologically compressed LOD's version number
  const { polygons, positions } = readTopoRep(s, major);
  const triangles: number[][] = [];
  for (const ring of polygons) {
    for (const v of ring) {
      if (3 * v + 2 >= positions.length || v < 0) throw new Error("a JT topology vertex outside its coordinates");
    }
    for (let j = 1; j + 1 < ring.length; j++) {
      const tri: number[] = [];
      for (const v of [ring[0], ring[j], ring[j + 1]]) tri.push(positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]);
      triangles.push(tri);
    }
  }
  return triangles;
}

/** JT 9 (kept for the checks and the 9.5 path). */
export function readTopoMesh9(data: Uint8Array): number[][] {
  return readTopoMesh(data, 9);
}
