// Checks the CAD part reader (@rodeo.build/mcad, packages/mcad/src/read.ts) under Node. Run from web/:
//   npx tsx src/import/native.check.ts
// A box is written as a STEP file by packages/step/src/write.ts, and a stand-in converter hands it back as a format's
// reader would (no WebAssembly is needed): the top's title (the file and the app its format names), the
// warnings and level, the box's one part of 12 triangles in millimetres, the formats asked for in order (a
// .prt tries NX, then Creo, and loads Creo only when NX throws), and the plain reasons a file is refused (a
// reader's failure, both failing, a missing build, a STEP with no shapes). The worker's answer is checked for
// a trap (a WebAssembly RuntimeError), which ends its worker. The stand-in is handed to the converter
// (convert/read.ts) for a .SLDPRT. With CADMPEG_CORPUS set to a folder of CAD parts (never committed), every
// .FCStd, .f3d, .SLDPRT, .ipt and .prt under it is read through the real readers (vendor/cadmpeg, loaded by
// convert/node.ts), and a table of each file's format, level, parts, triangles, extents and time is printed.
// Last, a command line without a format's WebAssembly is refused with the plain reason.

import "../convert/node.ts";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { describe, formatOfName, formats, readAny } from "../convert/index.ts";
import { zipFiles } from "@rodeo.build/codecs";
import { libraries, useLibraries } from "../convert/libs.ts";
import { setWasmDir } from "../convert/node.ts";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import { exportStep } from "@rodeo.build/step/write";
import type { MeshFile, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { answerNative, type CadConvert, type Cadmpeg, type CadmpegConverted, type CadFormat, CadReaderMissing, candidatesOf, type Converted, readConverted, readNative, sniffOf, solidEdgeTransmitStreams, type XtMeshStreams } from "@rodeo.build/mcad/read";
import { meshJobs } from "@rodeo.build/vwx/parasolid";
import { loadXtMesherNode } from "../convert/xtNode.ts";
import { occtLib } from "../app/occtLib.ts";
import { faceCount, facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type V3 = [number, number, number];

/** A box's 12 triangles, counter-clockwise from outside, in millimetres. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const c = (i: number): V3 => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  return quads.flatMap(([a, b, d, e]) => [...c(a), ...c(b), ...c(d), ...c(a), ...c(d), ...c(e)]);
}

/** A model of one design layer holding one green box. */
const greenBox = (): Model3D => ({
  layers: [{ id: "L", name: "Design Layer-1", elevation: 0, objects: [{ id: "o0", name: "Box", className: "None", pieces: [{ color: "#00ff00", opacity: 1, triangles: new Float32Array(box(0, 0, 0, 1000, 1000, 1000)) }] }] }],
});

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Joins byte arrays end to end. */
function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * A compound file (OLE2) holding the given files, by path ("Storage/Stream"), as the Microsoft format is laid out:
 * the header, the directory, the mini stream and the FAT. Written here so the sniffs run on real container bytes.
 */
function compoundFile(files: readonly (readonly [string, Uint8Array])[]): Uint8Array {
  const size = 512;
  const END = 0xfffffffe;
  const NONE = 0xffffffff;
  interface Entry {
    name: string;
    type: 1 | 2 | 5;
    children: number[];
    data: Uint8Array;
    start: number;
  }
  const entries: Entry[] = [{ name: "Root Entry", type: 5, children: [], data: new Uint8Array(), start: END }];
  const storages = new Map<string, number>([["", 0]]);
  for (const [path, data] of files) {
    const parts = path.split("/");
    let parent = 0;
    let prefix = "";
    for (const part of parts.slice(0, -1)) {
      prefix += part + "/";
      let i = storages.get(prefix);
      if (i === undefined) {
        i = entries.push({ name: part, type: 1, children: [], data: new Uint8Array(), start: 0 }) - 1;
        storages.set(prefix, i);
        entries[parent].children.push(i);
      }
      parent = i;
    }
    entries[parent].children.push(entries.push({ name: parts[parts.length - 1], type: 2, children: [], data, start: END }) - 1);
  }
  // every stream is small, so all of them live in the mini stream
  const miniFat: number[] = [];
  const miniParts: Uint8Array[] = [];
  for (const e of entries) {
    if (e.type !== 2) continue;
    const n = Math.max(1, Math.ceil(e.data.length / 64));
    e.start = miniFat.length;
    for (let k = 0; k < n; k++) miniFat.push(k === n - 1 ? END : miniFat.length + 1);
    const padded = new Uint8Array(n * 64);
    padded.set(e.data);
    miniParts.push(padded);
  }
  const miniStream = concat(miniParts);
  const sectors: Uint8Array[] = [];
  const fat: number[] = [];
  const put = (data: Uint8Array): number => {
    const start = sectors.length;
    const n = Math.max(1, Math.ceil(data.length / size));
    for (let k = 0; k < n; k++) {
      const s = new Uint8Array(size);
      s.set(data.subarray(k * size, (k + 1) * size));
      sectors.push(s);
      fat.push(k === n - 1 ? END : start + k + 1);
    }
    return start;
  };
  entries[0].start = put(miniStream);
  entries[0].data = miniStream;
  const miniFatStart = put(u32s(miniFat));
  const dir = new Uint8Array(Math.ceil((entries.length * 128) / size) * size);
  const dv = new DataView(dir.buffer);
  for (let i = 0; i < dir.length / 128; i++) {
    const at = i * 128;
    for (const off of [0x44, 0x48, 0x4c]) dv.setUint32(at + off, NONE, true);
    const e = entries[i];
    if (!e) continue;
    for (let k = 0; k < e.name.length; k++) dv.setUint16(at + k * 2, e.name.charCodeAt(k), true);
    dv.setUint16(at + 0x40, (e.name.length + 1) * 2, true);
    dir[at + 0x42] = e.type;
    dir[at + 0x43] = 1;
    const parent = entries.find((p) => p.children.includes(i));
    const next = parent ? parent.children[parent.children.indexOf(i) + 1] : undefined;
    if (next !== undefined) dv.setUint32(at + 0x48, next, true);
    if (e.children.length) dv.setUint32(at + 0x4c, e.children[0], true);
    dv.setUint32(at + 0x74, e.start, true);
    dv.setUint32(at + 0x78, i === 0 ? miniStream.length : e.data.length, true);
  }
  const dirStart = put(dir);
  // one FAT sector covers 128 entries: enough for this check's files
  const fatStart = sectors.length;
  while (fat.length < 128) fat.push(NONE);
  sectors.push(u32s(fat.slice(0, 128)));
  const header = new Uint8Array(size);
  const hv = new DataView(header.buffer);
  header.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  hv.setUint16(0x18, 0x3e, true);
  hv.setUint16(0x1a, 3, true);
  hv.setUint16(0x1c, 0xfffe, true);
  hv.setUint16(0x1e, 9, true);
  hv.setUint16(0x20, 6, true);
  hv.setUint32(0x2c, 1, true);
  hv.setUint32(0x30, dirStart, true);
  hv.setUint32(0x38, 4096, true);
  hv.setUint32(0x3c, miniFatStart, true);
  hv.setUint32(0x40, 1, true);
  hv.setUint32(0x44, END, true);
  hv.setUint32(0x4c, fatStart, true);
  for (let k = 1; k < 109; k++) hv.setUint32(0x4c + k * 4, NONE, true);
  return concat([header, ...sectors]);
}

/** A little-endian u32 array as bytes. */
function u32s(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const v = new DataView(out.buffer);
  values.forEach((x, i) => v.setUint32(i * 4, x, true));
  return out;
}

/** Every part of a tree, its groups' too. */
function partsOf(n: MeshTreeNode): MeshPart[] {
  return [...n.parts, ...n.groups.flatMap(partsOf)];
}

/** The lowest and highest corner of a set of parts, in millimetres. */
function extentOf(parts: readonly MeshPart[]): { lo: V3; hi: V3 } {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of parts)
    for (const f of facesOf(p))
      for (let i = 0; i < f.length; i += 3)
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], f[i + k]);
          hi[k] = Math.max(hi[k], f[i + k]);
        }
  return { lo, hi };
}

/** Whether two extents agree to a tenth of a millimetre. */
const sameExtent = (a: V3, b: V3): boolean => a.every((v, k) => Math.abs(v - b[k]) < 0.1);

/** The faces of a part set, in all: each face is one triangle. */
const triangles = (parts: readonly MeshPart[]): number => parts.reduce((n, p) => n + faceCount(p), 0);

/** A file's top, as a tree: the reader always gives one. */
function topOf(f: MeshFile): MeshTreeNode {
  if (!f.tree) throw new Error("the reader gave no tree");
  return f.tree.top;
}

/** A converted file as a format's reader gives it. */
const converted = (step: Uint8Array, format: string, warnings: string[] = [], level = 6): Converted => ({ step, format, level, warnings });

/**
 * A stand-in for the readers: `answer` gives the converted file for each format asked for, or throws the
 * reason as a reader does. `asked` lists the formats asked for, in order.
 */
function standIn(answer: (format: CadFormat) => Converted): { convert: CadConvert; asked: CadFormat[] } {
  const asked: CadFormat[] = [];
  const convert: CadConvert = async (format) => {
    asked.push(format);
    return answer(format);
  };
  return { convert, asked };
}

/** A reader that refuses the file with `reason`, as its to_step throws a string. */
const refuse = (reason: string): never => {
  throw reason;
};

/** A reader that is not on this computer. */
const missing = (): never => {
  throw new CadReaderMissing("not here");
};

/** Whether `f` throws with exactly `message`. */
async function refused(f: () => unknown, message: string, what: string): Promise<void> {
  try {
    await f();
    check(false, `${what}: refused`);
  } catch (e) {
    check(e instanceof Error && e.message === message, `${what}: refused (${e instanceof Error ? e.message : String(e)})`);
  }
}

// a cadmpeg result as the module gives it: getters, and free counted
let freed = 0;
function moduleResult(step: Uint8Array, format: string, warnings: string, level = 6): CadmpegConverted {
  return {
    get step() {
      return step;
    },
    get format() {
      return format;
    },
    get level() {
      return level;
    },
    get warnings() {
      return warnings;
    },
    free() {
      freed++;
    },
  };
}

const occt = await occtLib();
const load = async () => occt;
const box3 = bytesOf(exportStep(greenBox(), false, "Box", new Date("2026-11-08T12:00:00Z")).text);
const bare = bytesOf(
  "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('check'),'2;1');\nFILE_NAME('bare.stp','2026-11-08T00:00:00',(''),(''),'','','');\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n#1=CARTESIAN_POINT('',(0.,0.,0.));\nENDSEC;\nEND-ISO-10303-21;\n",
);

// a SolidWorks part: the box, its title from the file and the app, the warnings and level, one format asked
{
  const { convert, asked } = standIn(() => converted(box3, "sldprt", ['colour lost on one feature', '2 features not converted'], 7));
  const t0 = performance.now();
  const f = await readNative(box3, "Bracket.SLDPRT", convert, load);
  console.log(`  SolidWorks box read in ${Math.round(performance.now() - t0)} ms`);
  const parts = partsOf(topOf(f));
  check(f.title === "Bracket (SolidWorks part)", `CAD: the top is titled after the file and its app (${f.title})`);
  check(JSON.stringify(f.warnings) === '["colour lost on one feature","2 features not converted"]', `CAD: cadmpeg's warnings come back (${JSON.stringify(f.warnings)})`);
  check(f.level === 7, `CAD: cadmpeg's support level comes back (${f.level})`);
  check(f.frame?.mm === 1 && f.frame.yUp === false, "CAD: the frame is millimetres, z up");
  check(parts.length === 1 && triangles(parts) === 12, `CAD box: one part of 12 triangles (${parts.length} parts, ${triangles(parts)} triangles)`);
  const e = extentOf(parts);
  check(sameExtent(e.lo, [0, 0, 0]) && sameExtent(e.hi, [1000, 1000, 1000]), "CAD box: 1000 mm cube, from the origin");
  check(JSON.stringify(asked) === '["sldprt"]', `CAD: only the SolidWorks reader is asked (${JSON.stringify(asked)})`);
}

// the bytes each format's sniff takes: a compound file with its stream names, a CATIA container, a ZIP package
const solidEdgeFile = compoundFile([["JSitesList", box3], ["PSMroots", box3]]);
const sniffable: Partial<Record<CadFormat, Uint8Array>> = {
  solidedge: solidEdgeFile,
  catia: concat([bytesOf("V5_CFV2\0"), box3]),
  alibre: compoundFile([["STEP_DATA", box3], ["SAB_DATA", box3]]),
  ironcad: compoundFile([["Brep Data", box3], ["Shape Data", box3], ["Document Data", box3]]),
  edrawings: zipFiles([["eModel", box3]]),
  pvz: zipFiles([["Structure.pvs", box3]]),
  shapr3d: zipFiles([["workspace", box3]]),
  plasticity: concat([bytesOf("plasticity"), box3]),
};

// each format names its app; a .prt that the reader names by none is NX or Creo
{
  const apps: [CadFormat, string, string][] = [
    ["sldprt", "Part.SLDPRT", "SolidWorks"],
    ["inventor", "Part.ipt", "Inventor"],
    ["fcstd", "Part.FCStd", "FreeCAD"],
    ["f3d", "Part.f3d", "Fusion 360"],
    ["nx", "Part.prt", "NX"],
    ["creo", "Part.prt", "Creo"],
    ["solidedge", "Part.par", "Solid Edge"],
    ["catia", "Part.CATPart", "CATIA"],
    ["alibre", "Part.AD_PRT", "Alibre"],
    ["ironcad", "Part.ics", "IronCAD"],
    ["edrawings", "Part.eprt", "eDrawings"],
    ["pvz", "Part.pvz", "Creo View"],
    ["xt", "Part.X_T", "Parasolid"],
    ["xt", "Part.xmt_bin", "Parasolid"],
    ["shapr3d", "Part.shapr", "Shapr3D"],
    ["plasticity", "Part.plasticity", "Plasticity"],
  ];
  for (const [id, name, app] of apps) {
    // a .prt tries NX first, so Creo's row refuses NX to reach Creo
    const bytes = sniffable[id] ?? box3;
    const f = await readNative(bytes, name, standIn((fmt) => (id === "creo" && fmt === "nx" ? refuse("not NX") : converted(box3, fmt))).convert, load);
    check(f.title === `Part (${app} part)`, `CAD: format ${id} is titled "${f.title}"`);
  }
  const f = await readNative(box3, "Part.prt", standIn(() => converted(box3, "zzz")).convert, load);
  check(f.title === "Part (NX or Creo part)", `CAD: a .prt whose reader names no known app is titled by its extension (${f.title})`);
}

// the new formats: each name's formats, its sniff (a file that is not the format is refused before its module loads, with
// the reason), the assembly titles, and the sniff function on its own
{
  check(JSON.stringify(candidatesOf("Part.par")) === '["solidedge"]' && JSON.stringify(candidatesOf("Asm.asm")) === '["solidedge"]', "CAD: .par and .asm are Solid Edge");
  check(JSON.stringify(candidatesOf("Part.CATProduct")) === '["catia"]' && JSON.stringify(candidatesOf("Part.AD_ASM")) === '["alibre"]', "CAD: .CATProduct is CATIA and .AD_ASM is Alibre");
  check(JSON.stringify(candidatesOf("Part.edrw")) === "[]" && JSON.stringify(candidatesOf("Part.f3z")) === "[]", "CAD: eDrawings drawings and .f3z packages are not read by name");
  check(sniffOf("nx", box3) === null && sniffOf("sldprt", box3) === null, "CAD: the formats without a sniff pass it");
  check(sniffOf("solidedge", solidEdgeFile) === null && sniffOf("catia", sniffable.catia ?? box3) === null, "CAD sniff: Solid Edge's streams and CATIA's magic pass");
  check(sniffOf("solidedge", box3) === "it is not a compound file", "CAD sniff: a STEP text is not a compound file");
  check(sniffOf("solidedge", compoundFile([["Versions", box3]])) === "no Solid Edge streams (JSitesList and PSMroots) are in it", "CAD sniff: a compound file with other streams is not Solid Edge");
  check(sniffOf("pvz", box3) === "it is not a ZIP package" && sniffOf("edrawings", zipFiles([["other", box3]])) === "it has no eModel member", "CAD sniff: a ZIP without its member or not a ZIP is refused");
  check(sniffOf("shapr3d", bytesOf("SQLite format 3\0")) === null && sniffOf("shapr3d", zipFiles([["other", box3]])) === "it has no workspace member" && sniffOf("shapr3d", box3) === "it is neither a ZIP package nor a workspace database", "CAD sniff: a Shapr3D file is a package with a workspace, or its bare database");
  check(sniffOf("plasticity", box3) === "it does not open with Plasticity's signature", "CAD sniff: a file without Plasticity's name at its start is refused");

  const se = standIn(() => converted(box3, "solidedge"));
  await refused(() => readNative(box3, "Part.par", se.convert, load), "the reader can't open this Solid Edge part (it is not a compound file)", "CAD sniff: a .par that is not a compound file is refused");
  check(se.asked.length === 0, `CAD sniff: a refused file loads no module (asked ${JSON.stringify(se.asked)})`);
  await refused(() => readNative(compoundFile([["Versions", box3]]), "Part.par", standIn(() => converted(box3, "solidedge")).convert, load), "the reader can't open this Solid Edge part (no Solid Edge streams (JSitesList and PSMroots) are in it)", "CAD sniff: a compound file without Solid Edge streams is refused");
  await refused(() => readNative(compoundFile([["Brep Data", box3], ["Shape Data", box3]]), "Part.ics", standIn(() => converted(box3, "ironcad")).convert, load), "the reader can't open this IronCAD part (no IronCAD scene streams (Brep Data, Shape Data, Document Data) are in it)", "CAD sniff: an IronCAD file missing a stream is refused");
  await refused(() => readNative(compoundFile([["STEP_DATA", box3]]), "Part.AD_PRT", standIn(() => converted(box3, "alibre")).convert, load), "the reader can't open this Alibre part (no Alibre streams (STEP_DATA with SAB_DATA or CONSTITUENTS) are in it)", "CAD sniff: an Alibre file without its body stream is refused");
  await refused(() => readNative(box3, "Part.CATPart", standIn(() => converted(box3, "catia")).convert, load), "the reader can't open this CATIA part (it does not open with the V5_CFV2 container magic)", "CAD sniff: a CATIA file without its magic is refused");
  await refused(() => readNative(zipFiles([["other", box3]]), "Part.eprt", standIn(() => converted(box3, "edrawings")).convert, load), "the reader can't open this eDrawings part (it has no eModel member)", "CAD sniff: an eDrawings package without eModel is refused");
  await refused(() => readNative(box3, "Part.pvz", standIn(() => converted(box3, "pvz")).convert, load), "the reader can't open this Creo View part (it is not a ZIP package)", "CAD sniff: a Creo View file that is not a ZIP is refused");
  // Creo's assembly is ASCII (#UGC) and shares the .asm name: the Solid Edge sniff refuses it
  await refused(() => readNative(bytesOf("#UGC:2 PART ASSEMBLY\n"), "Top.asm", standIn(() => converted(box3, "solidedge")).convert, load), "the reader can't open this Solid Edge assembly (it is not a compound file)", "CAD sniff: a Creo .asm is refused by the Solid Edge sniff");

  const asm = await readNative(solidEdgeFile, "Frame.asm", standIn(() => converted(box3, "solidedge")).convert, load);
  check(asm.title === "Frame (Solid Edge assembly)", `CAD: a Solid Edge .asm is titled as an assembly (${asm.title})`);
  const product = await readNative(sniffable.catia ?? box3, "Frame.CATProduct", standIn(() => converted(box3, "catia")).convert, load);
  check(product.title === "Frame (CATIA assembly)", `CAD: a .CATProduct is titled as an assembly (${product.title})`);
  const par = standIn(() => converted(box3, "solidedge"));
  const p = await readNative(solidEdgeFile, "Bracket.PAR", par.convert, load);
  check(p.title === "Bracket (Solid Edge part)" && JSON.stringify(par.asked) === '["solidedge"]', `CAD: a .par that passes its sniff is read by its module alone (${p.title})`);
}

// a Solid Edge part whose solid is a Parasolid transmit file (PARASOLID/STREAM0.X_B): when its module can't read it, or
// isn't here, the stream is meshed from its PS signature (the text header before it left off); its sketch partition
// (.P_B) is not taken, and a part the module reads never reaches the mesher
{
  const header = (file: string): string => `**ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz**************************\n**PART1;\nAPPL=SolidEdge;\nFORMAT=binary;\nFILE=${file};\n**PART3;\n**END_OF_HEADER*****************************************************************\n`;
  const body = bytesOf("PS\0\0\0\x033: TRANSMIT FILE");
  const transmitPart = compoundFile([
    ["JSitesList", box3],
    ["PSMroots", box3],
    ["PARASOLID/SKETCH.P_B", concat([bytesOf(header("SKETCH.P_B")), bytesOf("PS sketch")])],
    ["PARASOLID/STREAM0.X_B", concat([bytesOf(header("STREAM0.X_B")), body])],
  ]);
  const streams = solidEdgeTransmitStreams(transmitPart);
  check(streams.length === 1 && new TextDecoder().decode(streams[0]) === new TextDecoder().decode(body), `Solid Edge transmit: one stream, from its PS signature, the sketch partition left out (${streams.length})`);
  check(solidEdgeTransmitStreams(solidEdgeFile).length === 0 && solidEdgeTransmitStreams(box3).length === 0, "Solid Edge transmit: a part without a transmit stream, and a file that is no compound file, give none");
  const given: Uint8Array[][] = [];
  const oneTriangle: XtMeshStreams = async (list) => {
    given.push([...list]);
    return list.map(() => Float64Array.from([0, 0, 0, 10, 0, 0, 0, 20, 5]));
  };
  const f = await readNative(transmitPart, "Bracket.par", standIn(() => refuse("no partition")).convert, load, oneTriangle);
  const parts = partsOf(topOf(f));
  check(given.length === 1 && parts.length === 1 && faceCount(parts[0]) === 1 && JSON.stringify(facesOf(parts[0])[0]) === "[0,0,0,10,0,0,0,20,5]", `Solid Edge transmit: a part the module refuses is meshed from its stream (${parts.length} parts)`);
  check(f.title === "Bracket (Solid Edge part)" && f.frame?.mm === 1 && f.frame.yUp === false && f.level === 0, `Solid Edge transmit: titled as a module's read, z up in millimetres, level 0 (${f.title})`);
  const noModule = await readNative(transmitPart, "Bracket.par", standIn(missing).convert, load, oneTriangle);
  check(partsOf(topOf(noModule)).length === 1, "Solid Edge transmit: a build without the Solid Edge module reads it from its stream");
  const empty = await readNative(transmitPart, "Bracket.par", standIn(() => converted(bare, "solidedge")).convert, load, oneTriangle);
  check(partsOf(topOf(empty)).length === 1, "Solid Edge transmit: a module read with no solid bodies falls back to the stream");
  given.length = 0;
  await readNative(transmitPart, "Bracket.par", standIn(() => converted(box3, "solidedge")).convert, load, oneTriangle);
  check(given.length === 0, "Solid Edge transmit: a part the module reads is not meshed again");
  await refused(() => readNative(transmitPart, "Bracket.par", standIn(() => refuse("no partition")).convert, load), "the reader can't open this Solid Edge part (no partition)", "Solid Edge transmit: with no mesher the module's refusal stands");
  await refused(() => readNative(transmitPart, "Bracket.par", standIn(() => refuse("no partition")).convert, load, async (list) => list.map(() => null)), "the reader can't open this Solid Edge part (no partition)", "Solid Edge transmit: a stream that meshes to nothing leaves the refusal");
  await refused(() => readNative(solidEdgeFile, "Bracket.par", standIn(() => refuse("no partition")).convert, load, oneTriangle), "the reader can't open this Solid Edge part (no partition)", "Solid Edge transmit: a part with no transmit stream is refused as before");
}

// a .prt tries NX first and loads Creo only when NX throws; NX converting keeps Creo unloaded
{
  const creoOnly = standIn((fmt) => (fmt === "nx" ? refuse("not an NX file") : converted(box3, "creo")));
  const f = await readNative(box3, "Part.prt", creoOnly.convert, load);
  check(f.title === "Part (Creo part)", `CAD .prt: Creo reads what NX refuses (${f.title})`);
  check(JSON.stringify(creoOnly.asked) === '["nx","creo"]', `CAD .prt: NX asked first, then Creo (${JSON.stringify(creoOnly.asked)})`);
  const nxFirst = standIn((fmt) => converted(box3, fmt === "nx" ? "nx" : "creo"));
  const g = await readNative(box3, "Part.prt", nxFirst.convert, load);
  check(g.title === "Part (NX part)" && JSON.stringify(nxFirst.asked) === '["nx"]', `CAD .prt: NX reads it, Creo is never loaded (${g.title}, asked ${JSON.stringify(nxFirst.asked)})`);
}

// warnings that are empty or not a JSON array come back as none or as the text itself; freed once read
{
  freed = 0;
  const c = readConverted(moduleResult(box3, "sldprt", "", 3));
  check(c.warnings.length === 0 && c.level === 3 && c.format === "sldprt" && freed === 1, "CAD: no warnings given is none; the result is freed once");
  check(JSON.stringify(readConverted(moduleResult(box3, "sldprt", "not json")).warnings) === '["not json"]', "CAD: warnings that aren't JSON are kept as text");
  check(JSON.stringify(readConverted(moduleResult(box3, "sldprt", '["a","b"]')).warnings) === '["a","b"]', "CAD: warnings given as a JSON array come back as strings");
}

// a worker's answer: a module's result is done; a RuntimeError is a trap, anything else a plain failure
{
  const ok = await answerNative({ format: "sldprt", bytes: box3, name: "A.SLDPRT" }, async () => ({ to_step: () => moduleResult(box3, "sldprt", "[]") }));
  check(ok.type === "done" && ok.converted.format === "sldprt", "worker: a converted part is answered done");
  const trap = await answerNative({ format: "sldprt", bytes: box3, name: "A.SLDPRT" }, async () => ({
    to_step: () => {
      throw new WebAssembly.RuntimeError("unreachable");
    },
  }));
  check(trap.type === "error" && trap.trap === true && trap.message === "unreachable", "worker: a trap is answered with trap set");
  const plain = await answerNative({ format: "sldprt", bytes: box3, name: "A.SLDPRT" }, async () => ({ to_step: () => refuse("unsupported file version") }));
  check(plain.type === "error" && plain.trap === false && plain.message === "unsupported file version", "worker: a refusal is answered without trap");
  const loadFails = await answerNative({ format: "sldprt", bytes: box3, name: "A.SLDPRT" }, async (): Promise<Cadmpeg> => refuse("could not load"));
  check(loadFails.type === "error" && loadFails.trap === false, "worker: a module that fails to load is answered without trap");
}

// refusals: a reader's failure (with its reason, or without one), a missing build, both .prt readers failing, a file with no shapes
{
  await refused(() => readNative(box3, "Bracket.SLDPRT", standIn(() => refuse("unsupported file version")).convert, load), "the reader can't open this SolidWorks part (unsupported file version)", "CAD: the reader's reason is given");
  await refused(() => readNative(box3, "Bracket.SLDPRT", standIn(() => refuse("")).convert, load), "the reader can't open this SolidWorks part", "CAD: a failure with no reason");
  await refused(() => readNative(box3, "Part.ipt", standIn(() => refuse("x")).convert, load), "the reader can't open this Inventor part (x)", "CAD: an Inventor failure names Inventor");
  await refused(() => readNative(box3, "Bracket.SLDPRT", standIn(missing).convert, load), "SolidWorks parts need the full Rodeo build", "CAD: a SolidWorks part with no reader here needs the full build");
  await refused(() => readNative(box3, "Part.prt", standIn(missing).convert, load), "NX or Creo parts need the full Rodeo build", "CAD: a .prt with neither reader here needs the full build");
  await refused(
    () => readNative(box3, "Part.prt", standIn((fmt) => refuse(fmt === "nx" ? "nx reason" : "creo reason")).convert, load),
    "the reader can't open this NX or Creo part (NX: nx reason; Creo: creo reason)",
    "CAD .prt: both readers refuse, and the error names both",
  );
  await refused(
    () => readNative(box3, "Part.prt", standIn((fmt) => (fmt === "nx" ? missing() : refuse("creo reason"))).convert, load),
    "the reader can't open this NX or Creo part (NX: needs the full Rodeo build; Creo: creo reason)",
    "CAD .prt: a missing NX reader is named with Creo's refusal",
  );
  await refused(() => readNative(bare, "Sketch.SLDPRT", standIn((fmt) => converted(bare, fmt)).convert, load), "no solid bodies could be read from this SolidWorks part, which may hold only sketches or drawings", "CAD: a file of sketches has nothing to import");
}

// the converter reads the same part by its name, through the stand-in handed over in place of the readers
{
  check(formatOfName("Bracket.SLDPRT") === "cad" && formatOfName("a.ipt") === "cad" && formatOfName("a.FCStd") === "cad" && formatOfName("a.f3d") === "cad" && formatOfName("a.prt") === "cad", "converter: the five CAD part extensions are CAD parts");
  check(formatOfName("a.sldasm") === null && formatOfName("a.iam") === null, "converter: assemblies are not read");
  check(formats().read.includes("cad") && !formats().write.includes("cad"), "converter: CAD parts are a read-only format");
  const saved = libraries();
  useLibraries({ ...saved, convertCad: standIn(() => converted(box3, "sldprt", ["one warning"])).convert });
  try {
    const d = describe(await readAny(bytesOf("placeholder"), "Bracket.SLDPRT"));
    check(d.from === "cad" && d.fromName === "CAD", `converter: a .SLDPRT is read as a CAD part (${d.fromName})`);
    check(d.triangles === 12 && d.bounds3d !== null && sameExtent([d.bounds3d.x0, d.bounds3d.y0, d.bounds3d.z0], [0, 0, 0]) && sameExtent([d.bounds3d.x1, d.bounds3d.y1, d.bounds3d.z1], [1000, 1000, 1000]), `converter: its 12 triangles fill the 1000 mm cube (${d.triangles})`);
  } finally {
    useLibraries(saved);
  }
}

// the real readers over a folder of CAD parts (CADMPEG_CORPUS): each file's format, level, parts, triangles, extents, time, or refusal
const corpus = process.env.CADMPEG_CORPUS;
if (!corpus) {
  console.log("skip  CADMPEG_CORPUS is not set: no CAD parts read through the real readers");
} else {
  const dir = corpus.replace(/^~(?=\/)/, homedir());
  const convert = libraries().convertCad;
  // Solid Edge parts kept as Parasolid transmit files are meshed by Rodeo's own Parasolid mesher, as the app does
  const xtMesher = loadXtMesherNode();
  const meshXt: XtMeshStreams = async (streams) => meshJobs(streams.map((xt, id) => ({ id, xt })), await xtMesher).map((r) => r.triangles);
  const files = readdirSync(dir, { recursive: true })
    .map(String)
    .filter((rel) => /\.(fcstd|f3d|sldprt|ipt|prt|par|psm|asm|catpart|catproduct|ics|ad_prt|ad_asm|ad_smp|eprt|easm|pvz)$/i.test(rel) && statSync(join(dir, rel)).isFile())
    .sort();
  console.log("file | format | level | parts | triangles | extents (mm) | ms | warnings");
  let read = 0;
  for (const rel of files) {
    const bytes = new Uint8Array(readFileSync(join(dir, rel)));
    const t0 = performance.now();
    try {
      const f = await readNative(bytes, basename(rel), convert, load, meshXt);
      const ms = Math.round(performance.now() - t0);
      const parts = partsOf(topOf(f));
      const e = extentOf(parts);
      const app = f.title?.match(/\((.*) (part|assembly)\)$/)?.[1] ?? "?";
      const size = e.hi.map((v, k) => (v - e.lo[k]).toFixed(1)).join(" x ");
      console.log(`${rel} | ${app} | L${f.level} | ${parts.length} | ${triangles(parts).toLocaleString("en")} | ${size} | ${ms} | ${f.warnings?.length ?? 0}`);
      read++;
    } catch (err) {
      console.log(`${rel} | ERROR ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  check(files.length > 0, `corpus: ${files.length} CAD parts found, ${read} read through the real readers`);
}

// a command line without a format's WebAssembly (the bundle carries none of the CAD readers): the plain reason
{
  setWasmDir(join(import.meta.dirname, "no-such-folder-for-the-check"));
  await refused(
    () => readAny(bytesOf("placeholder"), "Bracket.SLDPRT"),
    "SolidWorks parts need the full Rodeo build",
    "command line: a SolidWorks part with no reader beside it needs the full build",
  );
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
