// A read-only walker for Solid Edge files (.par, .psm, .asm): the root storage's class id (which kind of document
// it is), the root and PARASOLID streams, the version declarations (DocVersion2, BuildVersions, Versions) and each
// Parasolid stream's text header and binary start (its schema token and modeller description). It reads no geometry
// and writes nothing; the solid itself is read by cadmpeg (read.ts) or by Rodeo's Parasolid mesher
// (solidEdgeTransmitStreams). The layout is cadmpeg's solidedge.md sections 1 to 3 and 5; the version fields are
// read here from the public files and are not documented by cadmpeg.

import { isCompoundFile, readCompoundFile } from "@rodeo.build/codecs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The document kind a Solid Edge root storage's class id names (solidedge.md §1.1). */
export type SolidEdgeKind = "part" | "sheet metal" | "assembly" | "family of assemblies";

const KIND_BY_CLSID: Record<string, SolidEdgeKind> = {
  "23c52e80-4698-11ce-b307-0800363a1e02": "part",
  "dd8522e0-2375-11d0-ac05-080036fd1802": "sheet metal",
  "00c6bf00-483b-11ce-951a-08003601be52": "assembly",
  "04d613a0-a322-40b5-a2a4-36ca0de6f5d9": "family of assemblies",
};

/** One stream of the PARASOLID storage: its text header and what its binary payload starts with. */
export interface ParasolidStream {
  /** The path, as the compound file names it, e.g. "PARASOLID/STREAM0.X_B". */
  path: string;
  size: number;
  /** Its role by the extension: `.P_B` a partition, `.D_B` deltas, `.X_B` a plain transmit file. */
  role: "partition" | "deltas" | "transmit" | "other";
  /** The text header's KEY=VALUE fields (PART1 to PART3), the first value of each key. */
  fields: Record<string, string>;
  /** Where the text header ends (the byte after its END_OF_HEADER line), or -1 when there is none. */
  headerEnd: number;
  /** The binary payload opens with the PS signature. */
  binaryPs: boolean;
  /** The length-prefixed description (u32 big-endian length, then text) after PS, or null. */
  description: string | null;
  /** The length-prefixed schema token after the description, or null. */
  schemaToken: string | null;
}

export interface SolidEdgeProbe {
  size: number;
  /** The root storage's class id, canonical form, or null when the directory has none. */
  rootClsid: string | null;
  kind: SolidEdgeKind | null;
  /** Every stream path, as the compound file names it. */
  streams: string[];
  /** DocVersion2's bytes, hex, and its u16 little-endian words. Null when the stream is absent. */
  docVersion2: { hex: string; words: number[] } | null;
  /** BuildVersions: its 8 bytes, and the release and build its first u32 gives (the top byte is the release). */
  buildVersions: { hex: string; release: number; build: number; repeated: boolean } | null;
  /** Versions: its u32 little-endian words, as read. */
  versions: { hex: string; words: number[] } | null;
  parasolid: ParasolidStream[];
}

/** The class id in canonical form: the first three fields are stored little-endian (solidedge.md §1.1). */
function clsidOf(bytes: Uint8Array, at: number): string {
  const hex = (from: number, len: number): string =>
    Array.from(bytes.subarray(from, from + len), (b) => b.toString(16).padStart(2, "0")).join("");
  const le = (from: number, len: number): string => hex(from, len).match(/../g)!.reverse().join("");
  return [le(at, 4), le(at + 4, 2), le(at + 6, 2), hex(at + 8, 2), hex(at + 10, 6)].join("-");
}

/**
 * The root storage's class id: the first directory entry is the root (its CLSID at +0x50 of the 128-byte entry). The
 * directory starts at the sector named by the header's u32 at 0x30, and sectors are (n + 1) << shift bytes into the file.
 */
function rootClsidOf(bytes: Uint8Array): string | null {
  const shift = bytes[0x1e] | (bytes[0x1f] << 8);
  if (shift !== 9 && shift !== 12) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const firstDir = dv.getUint32(0x30, true);
  const at = (firstDir + 1) * (1 << shift) + 0x50;
  if (at + 16 > bytes.length) return null;
  const clsid = clsidOf(bytes, at);
  return clsid === "00000000-0000-0000-0000-000000000000" ? null : clsid;
}

const u16le = (b: Uint8Array, at: number): number => b[at] | (b[at + 1] << 8);
const u32le = (b: Uint8Array, at: number): number => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
const u32be = (b: Uint8Array, at: number): number => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const hexOf = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const text = (b: Uint8Array, from: number, to: number): string => {
  let out = "";
  for (let i = from; i < to; i++) out += String.fromCharCode(b[i]);
  return out;
};

/** Where END_OF_HEADER's line ends (after its LF), or -1. */
function headerEndOf(b: Uint8Array): number {
  const marker = "END_OF_HEADER";
  const limit = Math.min(b.length, 64 * 1024);
  const at = text(b, 0, limit).indexOf(marker);
  if (at < 0) return -1;
  const lf = b.indexOf(0x0a, at);
  return lf < 0 ? -1 : lf + 1;
}

/** One Parasolid stream: its text header's fields and the PS payload's description and schema token (solidedge.md §3). */
function parasolidStreamOf(path: string, data: Uint8Array): ParasolidStream {
  const role = /\.p_b$/i.test(path) ? "partition" : /\.d_b$/i.test(path) ? "deltas" : /\.x_b$/i.test(path) ? "transmit" : "other";
  const headerEnd = headerEndOf(data);
  const fields: Record<string, string> = {};
  if (headerEnd >= 0) {
    const head = text(data, 0, headerEnd);
    for (const m of head.matchAll(/([A-Z][A-Z0-9_]*)=([^;\n]*)/g)) if (!(m[1] in fields)) fields[m[1]] = m[2];
  }
  let binaryPs = false;
  let description: string | null = null;
  let schemaToken: string | null = null;
  if (headerEnd >= 0 && headerEnd + 2 <= data.length && data[headerEnd] === 0x50 && data[headerEnd + 1] === 0x53) {
    binaryPs = true;
    let at = headerEnd + 2;
    if (at + 4 <= data.length) {
      const len = u32be(data, at);
      if (at + 4 + len <= data.length) {
        description = text(data, at + 4, at + 4 + len);
        at += 4 + len;
        if (at + 4 <= data.length) {
          const len2 = u32be(data, at);
          if (at + 4 + len2 <= data.length) schemaToken = text(data, at + 4, at + 4 + len2);
        }
      }
    }
  }
  return { path, size: data.length, role, fields, headerEnd, binaryPs, description, schemaToken };
}

/**
 * A Solid Edge file's kind, root streams, version declarations and Parasolid streams, read in solid_edge.rs once `wasm`
 * has the module, else in probeSolidEdgeTs. Throws when the file isn't a compound file.
 */
export function probeSolidEdge(bytes: Uint8Array): SolidEdgeProbe {
  const out = wasm.call(2, [bytes]);
  return out === NO_WASM ? probeSolidEdgeTs(bytes) : (out as SolidEdgeProbe);
}

/** The TypeScript reading (probeSolidEdge's fallback). A stream that won't read is left out of the list it belongs to, not thrown. */
export function probeSolidEdgeTs(bytes: Uint8Array): SolidEdgeProbe {
  if (!isCompoundFile(bytes)) throw new Error("this isn't a compound file, so it isn't a Solid Edge file");
  const streams = readCompoundFile(bytes);
  const read = (path: string): Uint8Array | null => {
    const get = streams.get(path);
    if (!get) return null;
    try {
      return get();
    } catch {
      return null;
    }
  };
  const rootClsid = rootClsidOf(bytes);
  const dv2 = read("DocVersion2");
  const bv = read("BuildVersions");
  const vs = read("Versions");

  let buildVersions: SolidEdgeProbe["buildVersions"] = null;
  if (bv && bv.length >= 8) {
    const first = u32le(bv, 0);
    buildVersions = {
      hex: hexOf(bv.subarray(0, 8)),
      release: first >>> 24,
      build: first & 0xffff,
      repeated: u32le(bv, 4) === first,
    };
  }
  const wordsOf = (b: Uint8Array, step: number, reader: (b: Uint8Array, at: number) => number): number[] => {
    const out: number[] = [];
    for (let at = 0; at + step <= b.length; at += step) out.push(reader(b, at));
    return out;
  };

  const parasolid: ParasolidStream[] = [];
  for (const path of [...streams.keys()].sort()) {
    if (!/^parasolid\/[^/]+$/i.test(path)) continue;
    const data = read(path);
    if (data) parasolid.push(parasolidStreamOf(path, data));
  }

  return {
    size: bytes.length,
    rootClsid,
    kind: rootClsid ? KIND_BY_CLSID[rootClsid] ?? null : null,
    streams: [...streams.keys()].sort(),
    docVersion2: dv2 ? { hex: hexOf(dv2), words: wordsOf(dv2, 2, u16le) } : null,
    buildVersions,
    versions: vs ? { hex: hexOf(vs), words: wordsOf(vs, 4, u32le) } : null,
    parasolid,
  };
}
