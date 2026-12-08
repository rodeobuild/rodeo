// Checks the Solid Edge probe (solidEdgeProbe.ts) under Node. Run from web/:
//   npx tsx packages/mcad/src/solidEdgeProbe.check.ts
// Built here, in code, with no environment: a compound file with a root class id (a part), DocVersion2, BuildVersions,
// Versions, and a PARASOLID storage holding a plain transmit stream (STREAM0.X_B) and a partition (SKETCH.P_B), each
// with its Parasolid text header and PS payload; the same with a sheet-metal and an assembly class id; a file that
// isn't a compound file (refused). The streams are padded to 4096 bytes so the compound file's own reader keeps them in
// regular sectors. CADMPEG_CORPUS=<folder> also walks a folder of Solid Edge files (.par, .psm, .asm), one row per file:
// its kind, DocVersion2 and BuildVersions, and each Parasolid stream's role, schema and description.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { probeSolidEdge, type ParasolidStream } from "./solidEdgeProbe.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const enc = new TextEncoder();
const NOSTREAM = 0xffffffff;
const END = 0xfffffffe;
const FATSECT = 0xfffffffd;
const FREE = 0xffffffff;

/** A GUID in canonical text as the 16 bytes a directory stores (the first three fields little-endian). */
function guidBytes(guid: string): number[] {
  const hex = guid.replace(/-/g, "");
  const bytes = hex.match(/../g)!.map((h) => parseInt(h, 16));
  return [...bytes.slice(0, 4).reverse(), ...bytes.slice(4, 6).reverse(), ...bytes.slice(6, 8).reverse(), ...bytes.slice(8)];
}

interface Node {
  name: string;
  /** 5 root, 1 storage, 2 stream. */
  type: 1 | 2 | 5;
  clsid?: string;
  data?: Uint8Array;
  /** Indexes of the siblings and of the first child, in the directory; NOSTREAM when none. */
  right?: number;
  child?: number;
}

/**
 * A minimal version 3 compound file (512-byte sectors, no mini stream, one FAT sector): the header, the FAT, the
 * directory (root first), then each stream's sectors. Every stream is padded to at least 4096 bytes so the reader takes
 * it from the regular sectors, not the mini stream.
 */
function buildCfb(nodes: Node[]): Uint8Array {
  const SECT = 512;
  const dirSectors = Math.ceil(nodes.length / 4);
  const streamSectors = nodes.map((n) => (n.type === 2 && n.data ? Math.ceil(Math.max(n.data.length, 4096) / SECT) : 0));
  const total = 1 + dirSectors + streamSectors.reduce((a, b) => a + b, 0);
  if (total > 128) throw new Error("the test file needs more than one FAT sector");
  const fat = new Uint32Array(128).fill(FREE);
  fat[0] = FATSECT;
  const chain = (start: number, count: number): void => {
    for (let i = 0; i < count; i++) fat[start + i] = i === count - 1 ? END : start + i + 1;
  };
  chain(1, dirSectors);
  const starts: number[] = [];
  let next = 1 + dirSectors;
  nodes.forEach((n, i) => {
    starts[i] = n.type === 2 && n.data ? next : END;
    if (streamSectors[i]) {
      chain(next, streamSectors[i]);
      next += streamSectors[i];
    }
  });

  const out = new Uint8Array((1 + total) * SECT);
  const dv = new DataView(out.buffer);
  // header
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  dv.setUint16(0x18, 0x3e, true);
  dv.setUint16(0x1a, 3, true);
  dv.setUint16(0x1c, 0xfffe, true);
  dv.setUint16(0x1e, 9, true);
  dv.setUint16(0x20, 6, true);
  dv.setUint32(0x2c, 1, true);
  dv.setUint32(0x30, 1, true);
  dv.setUint32(0x38, 4096, true);
  dv.setUint32(0x3c, END, true);
  dv.setUint32(0x44, END, true);
  for (let i = 0; i < 109; i++) dv.setUint32(0x4c + i * 4, i === 0 ? 0 : FREE, true);
  // FAT sector (sector 0) at file offset 512
  for (let i = 0; i < 128; i++) dv.setUint32(SECT + i * 4, fat[i], true);
  // directory: entries of 128 bytes from sector 1 (file offset 1024)
  nodes.forEach((n, i) => {
    const at = (2 + Math.floor(i / 4)) * SECT + (i % 4) * 128;
    const nameBytes = [...enc.encode(n.name)].flatMap((b) => [b, 0]);
    out.set(nameBytes.slice(0, 62), at);
    dv.setUint16(at + 0x40, nameBytes.length + 2, true);
    out[at + 0x42] = n.type;
    out[at + 0x43] = 1;
    dv.setUint32(at + 0x44, NOSTREAM, true);
    dv.setUint32(at + 0x48, n.right ?? NOSTREAM, true);
    dv.setUint32(at + 0x4c, n.child ?? NOSTREAM, true);
    if (n.clsid) out.set(guidBytes(n.clsid), at + 0x50);
    dv.setUint32(at + 0x74, starts[i], true);
    dv.setUint32(at + 0x78, n.type === 2 && n.data ? n.data.length : 0, true);
  });
  // stream sectors
  nodes.forEach((n, i) => {
    if (n.type !== 2 || !n.data) return;
    out.set(n.data, (starts[i] + 1) * SECT);
  });
  return out;
}

/** A stream's bytes, padded to 4096 with zeros (the compound file reader takes it from regular sectors). */
const padded = (text: number[] | Uint8Array | string): Uint8Array => {
  const body = typeof text === "string" ? enc.encode(text) : text instanceof Uint8Array ? text : Uint8Array.from(text);
  const out = new Uint8Array(Math.max(4096, body.length));
  out.set(body, 0);
  return out;
};

/** A Parasolid stream as Solid Edge writes it: its text header to END_OF_HEADER, then PS, the length-prefixed description and token. */
function parasolidStream(role: "transmit" | "transmit_partition", key: string, schema: string, version: string, description: string): Uint8Array {
  const file = `${key}.${role === "transmit" ? "X_B" : "P_B"}`;
  const head =
    "**ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz**************************\n" +
    '**PARASOLID !"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~0123456789**************************\n' +
    "**PART1;\nAPPL=SolidEdge;\nFORMAT=binary;\n" +
    `GUISE=${role};\nKEY=${key};\nFILE=${file};\nDATE=Tue, Mar 24 26;\n` +
    `**PART2;\nSCH=${schema};\nUSFLD_SIZE=0;\n**PART3;\n**END_OF_HEADER*****************************************************************\n`;
  const be = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const desc = enc.encode(`: ${description} version ${version}`);
  const token = enc.encode(`${schema}_13006`);
  return padded([
    ...enc.encode(head),
    0x50, 0x53, // PS
    ...be(desc.length), ...desc,
    ...be(token.length), ...token,
  ]);
}

/** A part (or another kind by its class id): DocVersion2 15 and 105 (as on ST5), BuildVersions 105, and the streams. */
function buildPart(clsid: string, withSketch = true): Uint8Array {
  const nodes: Node[] = [
    { name: "Root Entry", type: 5, clsid, child: 1 },
    { name: "DocVersion2", type: 2, data: padded([0x0f, 0x00, 0x69, 0x00]), right: 2 },
    { name: "BuildVersions", type: 2, data: padded([0x66, 0x00, 0x00, 0x69, 0x66, 0x00, 0x00, 0x69]), right: 3 },
    { name: "Versions", type: 2, data: padded([0x01, 0, 0, 0, 0x42, 0x63, 0, 0, 0xf0, 0x5c, 0, 0]), right: 4 },
    { name: "PARASOLID", type: 1, child: 5 },
    { name: "STREAM0.X_B", type: 2, data: parasolidStream("transmit", "STREAM0", "SCH_3800150_37102", "3800150", "TRANSMIT FILE created by modeller") , right: withSketch ? 6 : NOSTREAM },
  ];
  if (withSketch) nodes.push({ name: "SKETCH.P_B", type: 2, data: parasolidStream("transmit_partition", "SKETCH", "SCH_3800150_37102", "3800150", "TRANSMIT FILE (partition) created by modeller") });
  return buildCfb(nodes);
}

// --- built bytes ---

const part = probeSolidEdge(buildPart("23c52e80-4698-11ce-b307-0800363a1e02"));
check(part.rootClsid === "23c52e80-4698-11ce-b307-0800363a1e02", "root class id read in canonical form");
check(part.kind === "part", "class id 23c52e80 is a part");
check(part.docVersion2 !== null && part.docVersion2.words[0] === 15 && part.docVersion2.words[1] === 105, "DocVersion2: u16 words 15 and 105");
check(part.buildVersions !== null && part.buildVersions.release === 105 && part.buildVersions.build === 102 && part.buildVersions.repeated, "BuildVersions: release 105 (top byte), build 102, both halves equal");
check(part.versions !== null && part.versions.words[0] === 1 && part.versions.words[1] === 25410 && part.versions.words[2] === 23792, "Versions: u32 words 1, 25410, 23792 (the first three words of the stream, as read from the ST5 part)");
check(part.streams.includes("DocVersion2") && part.streams.includes("PARASOLID/STREAM0.X_B") && part.streams.includes("PARASOLID/SKETCH.P_B"), "streams: root and PARASOLID paths listed");
const byPath = (p: ParasolidStream[], path: string) => p.find((s) => s.path === path);
const transmit = byPath(part.parasolid, "PARASOLID/STREAM0.X_B");
const sketch = byPath(part.parasolid, "PARASOLID/SKETCH.P_B");
check(part.parasolid.length === 2, "PARASOLID: two streams read");
check(transmit !== undefined && transmit.role === "transmit", "STREAM0.X_B: role transmit by its extension");
check(transmit !== undefined && transmit.fields.GUISE === "transmit" && transmit.fields.KEY === "STREAM0" && transmit.fields.FILE === "STREAM0.X_B", "STREAM0.X_B: GUISE, KEY and FILE from the text header");
check(transmit !== undefined && transmit.fields.SCH === "SCH_3800150_37102", "STREAM0.X_B: SCH from PART2");
check(transmit !== undefined && transmit.binaryPs && transmit.description === ": TRANSMIT FILE created by modeller version 3800150", "STREAM0.X_B: PS, then the length-prefixed description");
check(transmit !== undefined && transmit.schemaToken === "SCH_3800150_37102_13006", "STREAM0.X_B: the binary token after the description (schema and max node type)");
check(sketch !== undefined && sketch.role === "partition" && sketch.fields.GUISE === "transmit_partition", "SKETCH.P_B: role partition, GUISE transmit_partition");

const sheet = probeSolidEdge(buildPart("dd8522e0-2375-11d0-ac05-080036fd1802", false));
check(sheet.kind === "sheet metal", "class id dd8522e0 is a sheet metal part");
const asm = probeSolidEdge(buildPart("00c6bf00-483b-11ce-951a-08003601be52", false));
check(asm.kind === "assembly", "class id 00c6bf00 is an assembly");
const none = probeSolidEdge(buildPart("04d613a0-a322-40b5-a2a4-36ca0de6f5d9", false));
check(none.kind === "family of assemblies", "class id 04d613a0 is a family of assemblies");
check(throwsWith(() => probeSolidEdge(new TextEncoder().encode("not a compound file")), "compound file"), "a file that isn't a compound file is refused");

function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

// --- public files ---

const corpus = process.env.CADMPEG_CORPUS;
if (corpus) {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(par|psm|asm)$/i.test(name)) found.push(path);
    }
  };
  walk(corpus);
  found.sort();
  console.log(`\n${found.length} Solid Edge file(s) under ${corpus}`);
  console.log("file\tbytes\tkind\tDocVersion2\trelease\tbuild\tParasolid streams (role, schema)");
  for (const path of found) {
    const bytes = new Uint8Array(readFileSync(path));
    const name = path.split("/").pop()!;
    try {
      const p = probeSolidEdge(bytes);
      const dv = p.docVersion2 ? p.docVersion2.words.join(",") : "-";
      const streams = p.parasolid.map((s) => `${s.path.replace(/^parasolid\//i, "")}:${s.role}:${s.schemaToken ?? "-"}`).join(" ");
      console.log([name, bytes.length, p.kind ?? "-", dv, p.buildVersions?.release ?? "-", p.buildVersions?.build ?? "-", streams || "none"].join("\t"));
      check(p.kind !== null && p.streams.length > 0, `${name}: class id and streams read`);
      check(p.docVersion2 !== null && p.buildVersions !== null, `${name}: DocVersion2 and BuildVersions read`);
    } catch (e) {
      console.log(`${name}\t${bytes.length}\tERROR ${(e as Error).message}`);
      check(false, `${name}: probed`);
    }
  }
}

console.log(failures === 0 ? "\nall Solid Edge probe checks passed" : `\n${failures} Solid Edge probe check(s) FAILED`);
if (failures > 0) process.exit(1);
