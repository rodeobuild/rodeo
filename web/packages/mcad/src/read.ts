// SolidWorks, Inventor, FreeCAD, Fusion 360, NX and Creo parts, Solid Edge, CATIA, Alibre, IronCAD, eDrawings
// and Creo View files, the reading side (no DOM). cadmpeg, a Rust library compiled to WebAssembly, turns a
// part's file into a STEP file, and readStep (@rodeo.build/step) reads that as it reads any STEP file: the part comes in
// as a STEP import's does, its shapes as parts, coloured where the STEP keeps colour. The top of the tree is
// named after the file and the app it came from ("Bracket (SolidWorks part)"). cadmpeg's warnings (what it
// could not convert) come back with the model, and a file it can't read, or one with no shapes in it (a file
// of sketches or drawings), is refused with the reason.
//
// The formats are split over several WebAssembly modules, which the program loads and passes in as `convert` (the editor's
// loaders are web/src/app/cadmpegLoaders.ts), only for a file of that format, once. A .prt is NX or Creo: NX is tried first, Creo only when NX can't read it. Before a module is
// loaded, the file's bytes are sniffed (sniffOf): a compound file must hold the stream names of its format,
// a CATIA file must open with its V5_CFV2 magic, and a ZIP package must hold its own structure member. A file
// that fails its sniff is refused with the reason and no module is loaded. The modules are built to abort on
// a panic, which leaves the module unusable, so a browser converts in a worker (app/nativeImport.worker.ts)
// that the page ends after such a trap; Node calls the modules directly.
//
// A Solid Edge part may keep its solid as a Parasolid transmit file (PARASOLID/STREAM0.X_B) and not as the
// partition (.P_B) cadmpeg's Solid Edge module reads. When that module can't read a part, or isn't here, its
// transmit streams are meshed by the Parasolid mesher the program passes in as `xt` (Rodeo's is the one it ships for Vectorworks solids).

import { isCompoundFile, readCompoundFile } from "@rodeo.build/codecs";
import { readFcstd } from "@rodeo.build/fcstd";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { OcctLoader } from "@rodeo.build/brep";
import { readStep } from "@rodeo.build/step/read";
import { NO_WASM, type FlatFaces } from "@rodeo.build/format";
import { sniffOf } from "./sniff.ts";
import { wasm } from "./wasm.ts";

export { sniffOf } from "./sniff.ts";

/** The formats cadmpeg reads. */
export type CadFormat = "sldprt" | "inventor" | "fcstd" | "f3d" | "nx" | "creo" | "solidedge" | "catia" | "alibre" | "ironcad" | "edrawings" | "pvz" | "xt" | "shapr3d" | "plasticity";

/** What a format's to_step gives, as the module's Converted object does: the STEP file, the format read, its support level and its warnings (a JSON array of strings). */
export interface CadmpegConverted {
  readonly step: Uint8Array;
  readonly format: string;
  readonly level: number;
  readonly warnings: string;
  free(): void;
}

/** A format's module, loaded: to_step turns a file's bytes into a STEP file, or throws with the reason. */
export interface Cadmpeg {
  to_step(bytes: Uint8Array, fileName: string): CadmpegConverted;
}

/** A converted file: the STEP bytes, the format cadmpeg read (an id such as "sldprt"), its support level and its warnings. */
export interface Converted {
  step: Uint8Array;
  format: string;
  level: number;
  warnings: string[];
}

/** Converts a part's bytes with the reader for `format`. Throws with the reason when that reader can't read them, or CadReaderMissing when the format's WebAssembly isn't here. */
export type CadConvert = (format: CadFormat, bytes: Uint8Array, name: string) => Promise<Converted>;

/** A format whose WebAssembly is not on this computer (the command line's bundle doesn't carry them). */
export class CadReaderMissing extends Error {}

/**
 * Meshes bare Parasolid streams (each opening with its PS signature): for each, its triangles as x, y, z corners
 * in millimetres, nine numbers a triangle, or null where nothing meshed. Throws when the mesher can't run.
 */
export type XtMeshStreams = (streams: readonly Uint8Array[]) => Promise<(Float64Array | null)[]>;

/** A part read: the model as readStep gives it, with the title its top takes, its warnings and cadmpeg's support level (0 when read from its Parasolid transmit streams). */
export interface NativeFile extends MeshFile {
  level: number;
}

/** A conversion for a worker: the file, its format's reader to use, and the name it is read by. */
export interface NativeRequest {
  format: CadFormat;
  bytes: Uint8Array;
  name: string;
}

/** A worker's answer: the converted file, or the reason it failed. `trap` when the module trapped (a panic), so its instance can't run again. */
export type NativeReply = { type: "done"; converted: Converted } | { type: "error"; message: string; trap: boolean };

/** The app each format names, as the part's title and refusals say it. */
const APPS: Readonly<Record<CadFormat, string>> = {
  sldprt: "SolidWorks",
  inventor: "Inventor",
  fcstd: "FreeCAD",
  f3d: "Fusion 360",
  nx: "NX",
  creo: "Creo",
  solidedge: "Solid Edge",
  catia: "CATIA",
  alibre: "Alibre",
  ironcad: "IronCAD",
  edrawings: "eDrawings",
  pvz: "Creo View",
  xt: "Parasolid",
  shapr3d: "Shapr3D",
  plasticity: "Plasticity",
};

/** A file name's entry: the formats it may be read as, in the order they are tried, the app it says, and whether the file is a part or an assembly. */
interface Named {
  test: RegExp;
  formats: readonly CadFormat[];
  app: string;
  kind?: "part" | "assembly";
}

/** The formats a file's name may be read as, in the order they are tried, and the app its name says (a .prt is NX or Creo, which only the reader tells apart). */
const BY_EXTENSION: readonly Named[] = [
  { test: /\.sldprt$/i, formats: ["sldprt"], app: "SolidWorks" },
  { test: /\.ipt$/i, formats: ["inventor"], app: "Inventor" },
  { test: /\.fcstd$/i, formats: ["fcstd"], app: "FreeCAD" },
  { test: /\.f3d$/i, formats: ["f3d"], app: "Fusion 360" },
  { test: /\.prt$/i, formats: ["nx", "creo"], app: "NX or Creo" },
  // Solid Edge parts and sheet-metal parts, and its assemblies (a .asm is Creo's too: the sniff tells them apart)
  { test: /\.(par|psm)$/i, formats: ["solidedge"], app: "Solid Edge" },
  { test: /\.asm$/i, formats: ["solidedge"], app: "Solid Edge", kind: "assembly" },
  { test: /\.catpart$/i, formats: ["catia"], app: "CATIA" },
  { test: /\.catproduct$/i, formats: ["catia"], app: "CATIA", kind: "assembly" },
  { test: /\.ics$/i, formats: ["ironcad"], app: "IronCAD" },
  { test: /\.ad_(prt|smp)$/i, formats: ["alibre"], app: "Alibre" },
  { test: /\.ad_asm$/i, formats: ["alibre"], app: "Alibre", kind: "assembly" },
  { test: /\.eprt$/i, formats: ["edrawings"], app: "eDrawings" },
  { test: /\.easm$/i, formats: ["edrawings"], app: "eDrawings", kind: "assembly" },
  { test: /\.pvz$/i, formats: ["pvz"], app: "Creo View" },
  // Parasolid's own transmit files, text and binary, under both of the suffixes programs give them
  { test: /\.(x_t|x_b|xmt_txt|xmt_bin)$/i, formats: ["xt"], app: "Parasolid" },
  { test: /\.shapr$/i, formats: ["shapr3d"], app: "Shapr3D" },
  { test: /\.plasticity$/i, formats: ["plasticity"], app: "Plasticity" },
];

/** The formats a file's name may be read as, in the order they are tried; none for a name that isn't a CAD part. */
export function candidatesOf(name: string): readonly CadFormat[] {
  return BY_EXTENSION.find(({ test }) => test.test(name))?.formats ?? [];
}

/**
 * A part's file read as a model: its format's reader turns it into a STEP file, which readStep reads.
 * A .prt tries NX, then Creo when NX throws. Throws with a plain reason when no reader can read it.
 */
export async function readNative(
  bytes: Uint8Array,
  name: string,
  convert: CadConvert,
  occt: OcctLoader,
  xt?: XtMeshStreams,
  ownRead?: () => ReturnType<typeof readFcstd>,
): Promise<NativeFile> {
  const named = BY_EXTENSION.find(({ test }) => test.test(name));
  const guess = named?.app ?? "CAD";
  // a FreeCAD document is read by Rodeo's own reader first (fcstd.ts): the objects FreeCAD shows, with their labels, colours
  // and groups. A file it can't take (see readFcstd) goes to cadmpeg as before; cadmpeg's own level is then given
  if (/\.fcstd$/i.test(name)) {
    let own: Awaited<ReturnType<typeof readFcstd>> | null = null;
    try {
      // the page may have read it already (a worker of its own, occtRead.ts): its outcome, read the same way
      own = await (ownRead ? ownRead() : readFcstd(bytes, occt));
    } catch {
      own = null;
    }
    if (own && "file" in own) {
      const base = name.replace(/\.[^.]+$/, "") || "FreeCAD";
      return { ...own.file, title: `${base} (FreeCAD part)`, level: 0 };
    }
  }
  const tried: Attempt[] = [];
  let out: Converted | null = null;
  // OpenCascade starts while the format's module converts the file (the STEP it reads comes after): the first load
  // takes that start, every later one is a fresh instance as before. A start that fails fails the read as a load would.
  let started: ReturnType<OcctLoader> | null = null;
  const reader: OcctLoader = () => {
    const ready = started ?? occt();
    started = null;
    return ready;
  };
  for (const format of candidatesOf(name)) {
    const notThisFormat = sniffOf(format, bytes);
    if (notThisFormat) {
      tried.push({ format, reason: notThisFormat, missing: false });
      continue;
    }
    try {
      if (!started) {
        started = occt();
        started.catch(() => undefined);
      }
      out = await convert(format, bytes, name);
      break;
    } catch (err) {
      tried.push({ format, reason: reasonOf(err), missing: err instanceof CadReaderMissing });
    }
  }
  // a Solid Edge part cadmpeg can't read (or whose module isn't here): its Parasolid transmit streams, when it has them
  const transmit = async (): Promise<NativeFile | null> => (candidatesOf(name).includes("solidedge") && xt ? fromTransmitStreams(bytes, name, named?.kind ?? "part", xt) : null);
  if (!out) {
    const meshed = await transmit();
    if (meshed) return meshed;
    throw refusalOf(guess, named?.kind ?? "part", tried);
  }
  const app = APPS[out.format as CadFormat] ?? guess;
  let file: MeshFile;
  try {
    file = await readStep(out.step, reader);
  } catch {
    const meshed = await transmit();
    if (meshed) return meshed;
    throw new Error(
      named?.kind === "assembly"
        ? `no solid bodies could be read from this ${app} assembly: open its parts, or export the assembly as STEP from ${app} and import that`
        : `no solid bodies could be read from this ${app} part, which may hold only sketches or drawings`,
    );
  }
  const base = name.replace(/\.[^.]+$/, "") || app;
  return { ...file, title: `${base} (${app} ${named?.kind ?? "part"})`, warnings: out.warnings, level: out.level };
}

/**
 * A Solid Edge file's Parasolid transmit streams (any `.X_B` stream in its PARASOLID storage; its sketches are
 * partitions, `.P_B`, and are not taken), each from the PS signature after the text header that ends at
 * END_OF_HEADER, in path order. None for a file that isn't a compound file or holds no such stream. Scanned in
 * transmit.rs once `wasm` has the module, else in solidEdgeTransmitStreamsTs.
 */
export function solidEdgeTransmitStreams(bytes: Uint8Array): Uint8Array[] {
  const out = wasm.call(3, [bytes]);
  return out === NO_WASM ? solidEdgeTransmitStreamsTs(bytes) : (out as Uint8Array[]);
}

/** The TypeScript scan (solidEdgeTransmitStreams' fallback). */
export function solidEdgeTransmitStreamsTs(bytes: Uint8Array): Uint8Array[] {
  if (!isCompoundFile(bytes)) return [];
  let streams: Map<string, () => Uint8Array>;
  try {
    streams = readCompoundFile(bytes);
  } catch {
    return [];
  }
  const out: Uint8Array[] = [];
  for (const path of [...streams.keys()].sort()) {
    if (!/(^|\/)parasolid\/[^/]+\.x_b$/i.test(path)) continue;
    let data: Uint8Array;
    try {
      data = streams.get(path)!();
    } catch {
      continue;
    }
    const header = indexOfText(data, "END_OF_HEADER", 0);
    const ps = header < 0 ? -1 : indexOfText(data, "PS", header);
    if (ps >= 0) out.push(data.subarray(ps));
  }
  return out;
}

/** Where `text` (ASCII) first comes in `bytes` at or after `from`, or -1. */
function indexOfText(bytes: Uint8Array, text: string, from: number): number {
  const codes = [...text].map((c) => c.charCodeAt(0));
  for (let i = from; i + codes.length <= bytes.length; i++) if (codes.every((c, k) => bytes[i + k] === c)) return i;
  return -1;
}

/**
 * A mesher's triangles (nine numbers a triangle, its corners' x, y, z) as a part's flat faces: the same numbers, one face
 * per whole triangle, as triangleRows then flatFaces gave them, without an array a face.
 */
function triangleFlat(t: ArrayLike<number>): FlatFaces {
  const n = Math.floor(t.length / 9);
  const xyz = new Float64Array(9 * n);
  for (let i = 0; i < xyz.length; i++) xyz[i] = t[i]!;
  const starts = new Uint32Array(n + 1);
  for (let i = 0; i <= n; i++) starts[i] = 9 * i;
  return { xyz, starts };
}

/**
 * A Solid Edge file read from its Parasolid transmit streams: one part a stream that meshed, on the top of its
 * tree, z up, in millimetres, titled as its module's read would be. Null when it has no such stream, none meshes, or the mesher
 * can't run, so the caller refuses the file as before.
 */
async function fromTransmitStreams(bytes: Uint8Array, name: string, kind: "part" | "assembly", xt: XtMeshStreams): Promise<NativeFile | null> {
  const streams = solidEdgeTransmitStreams(bytes);
  if (!streams.length) return null;
  let meshed: (Float64Array | null)[];
  try {
    meshed = await xt(streams);
  } catch {
    return null;
  }
  const base = name.replace(/\.[^.]+$/, "") || "Solid Edge";
  const parts = meshed.flatMap((t, i) => {
    if (!t || t.length < 9) return [];
    return [{ name: meshed.length > 1 ? `${base} ${i + 1}` : base, ...triangleFlat(t) }];
  });
  if (!parts.length) return null;
  // a tree, as a STEP read gives one, so the part comes in as the module's reads do
  return { parts: [], skipped: {}, frame: { mm: 1, yUp: false }, tree: { symbols: [], top: { parts, groups: [], instances: [] } }, title: `${base} (Solid Edge ${kind})`, warnings: [], level: 0 };
}

/** One reader's try at a file: its format, why it failed, and whether its WebAssembly is missing. */
interface Attempt {
  format: CadFormat;
  reason: string;
  missing: boolean;
}

/** The refusal for a file no reader converted: the missing build when none was there, else the reasons each reader gave. */
function refusalOf(app: string, kind: "part" | "assembly", tried: readonly Attempt[]): Error {
  const what = `${app} ${kind}`;
  if (tried.length > 0 && tried.every((t) => t.missing)) return new Error(`${app} ${kind === "assembly" ? "assemblies" : "parts"} need the full Rodeo build`);
  const why =
    tried.length === 1
      ? tried[0].reason
      : tried.map((t) => `${APPS[t.format]}: ${t.missing ? "needs the full Rodeo build" : t.reason || "no reason given"}`).join("; ");
  if (!why) return new Error(`the reader can't open this ${what}`);
  return new Error(`the reader can't open this ${what} (${why})`);
}

/** A converted file read out of cadmpeg's object, which is freed once read. */
export function readConverted(c: CadmpegConverted): Converted {
  try {
    return { step: c.step, format: c.format, level: c.level, warnings: warningsOf(c.warnings) };
  } finally {
    c.free();
  }
}

/** One conversion as the worker runs it: the format's module (from `load`) converts the file. A failure is an error reply; a trap, a WebAssembly RuntimeError, says so. */
export async function answerNative(req: NativeRequest, load: (format: CadFormat) => Promise<Cadmpeg>): Promise<NativeReply> {
  try {
    const cad = await load(req.format);
    return { type: "done", converted: readConverted(cad.to_step(req.bytes, req.name)) };
  } catch (err) {
    return { type: "error", message: reasonOf(err), trap: err instanceof WebAssembly.RuntimeError };
  }
}

/** The reason a thrown value gives, as text ("" when it gives none). */
function reasonOf(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).trim();
}

/** cadmpeg's warnings, a JSON array of strings; text that isn't one is kept as a single warning. */
function warningsOf(json: string): string[] {
  const text = json.trim();
  if (!text) return [];
  try {
    const v = JSON.parse(text) as unknown;
    return Array.isArray(v) ? v.map(String) : [text];
  } catch {
    return [text];
  }
}
