// What writing a building costs the edit path, and that the drawing it makes is the same bytes. The check writes a made-up model
// of 85 rooms into a blank drawing (writeBuilding, every random source seeded, so the bytes repeat), and, when
// VWX_REVIT_SAMPLE names a Revit file, that file's building too (Autodesk's public rac_basic_sample_project, 2014). The sha256
// of each saved drawing is compared with its baseline. Then every step of the write is undone (the bytes must be the blank's)
// and redone (the bytes must be the saved drawing's again). listStats prints what the edits copy: record lists built, and
// their total length, per commit. Each model is written in a child process, as .bwrite/dump.ts does, so the seeds start alike.
// Run from web/: node --expose-gc --import tsx src/app/commitCost.check.ts [revit-file]
// (The default run is the made-up model only; a check run with no Revit file says so.)

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { blankDrawing } from "../../packages/vwx/src/blank.ts";
import { Session } from "../../packages/vwx/src/edit.ts";
import { openVwx } from "../../packages/vwx/src/index.ts";
import type { BuildingModel } from "../../packages/vwx/src/building.ts";
import { listStats } from "../../packages/vwx/src/listStats.ts";
import { writeBuilding } from "./buildingWrite.ts";
import { seedImportRandom } from "../convert/seededImports.ts";

/** the baselines: the saved drawing's sha256 and length, from the edit path before any change of the record lists */
const BASELINE: Record<string, { sha: string; length: number }> = {
  "synth 85": { sha: "e4b619311ddc735f20d59175125abb8590f187aafd79165a426d962cf15cbea6", length: 141206 },
  revit: { sha: "ddf460171b5c4f7c059916764cbd6beb79a126439b4f5fa249c8e0f9a8e5a841", length: 471024 },
};

const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

function synthModel(rooms: number): BuildingModel {
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[][] => {
    const q = (...p: number[][]): number[] => p.flat();
    return [
      q([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]),
      q([x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [x1, y0, z1]),
      q([x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0]),
      q([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]),
      q([x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [x0, y1, z0]),
      q([x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]),
    ];
  };
  const base = { name: "", type: "", properties: {} };
  const rect = (x: number, y: number, w: number, h: number) => [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  const walls = Array.from({ length: 6 }, (_, i) => ({
    ...base,
    storey: i % 2,
    category: 0,
    start: { x: i * 3000, y: 0 },
    end: { x: i * 3000 + 2500, y: 0 },
    thickness: 150,
    bottom: 0,
    height: 2700,
    properties: { Wall: [{ name: "Mark", kind: "text" as const, value: `W${i}` }] },
  }));
  const objects = Array.from({ length: 8 }, (_, i) => ({
    ...base,
    storey: i % 2,
    category: 2,
    typeKey: "Chair: Plain",
    placement: { at: { x: 1000 + i * 700, y: 2500, z: 0 }, turn: 0 },
    bodies: [
      { faces: box(1000 + i * 700, 2500, 0, 1500 + i * 700, 3000, 450), color: { r: 0.6, g: 0.4, b: 0.2 } },
      { faces: box(1000 + i * 700, 2500, 450, 1500 + i * 700, 2600, 900), color: { r: 0.9, g: 0.9, b: 0.9 } },
    ],
  }));
  const plain = Array.from({ length: 4 }, (_, i) => ({ ...base, storey: 0, category: 2, bodies: [{ faces: box(i * 800, 6000, 0, i * 800 + 500, 6500, 500), color: { r: 0.1, g: 0.5, b: 0.3 } }] }));
  const slabs = [{ ...base, storey: 0, category: 1, outline: rect(0, 0, 6000, 5000), bottom: -250, thickness: 250, holes: [rect(1000, 1000, 800, 800)] }];
  const roomList = Array.from({ length: rooms }, (_, i) => ({
    storey: i % 2,
    category: 4,
    outline: i % 5 === 3 ? [{ x: 0, y: 0 }, { x: 900, y: 0 }, { x: 900, y: 0 }, { x: 900, y: 900 }] : rect(i * 4500, -4000 - (i % 3) * 300, 4000, 3000),
    name: i % 4 === 1 ? "" : `Room ${i}`,
    number: i % 3 === 2 ? "" : String(100 + i),
    height: i % 2 ? 0 : 2400,
    properties: i % 3 === 0 ? { Revit: [{ name: "Department", kind: "text" as const, value: "Estates" }, { name: "Floor Finish", kind: "text" as const, value: "Oak" }] } : {},
  }));
  return {
    name: "Synth",
    units: "mm",
    storeys: [
      { name: "Ground", elevation: 0 },
      { name: "First", elevation: 3000 },
    ],
    categories: [{ name: "Walls" }, { name: "Slabs" }, { name: "Furniture" }, { name: "Annotation" }, { name: "Rooms" }],
    materials: [],
    walls,
    slabs,
    openings: [],
    objects: [...objects, ...plain],
    drawing: [{ storey: 0, category: 3, shape: { kind: "line", a: { x: 0, y: -500 }, b: { x: 5000, y: -500 } } }],
    rooms: roomList,
    skipped: {},
    notes: [],
  } as unknown as BuildingModel;
}

async function revitModel(file: string): Promise<BuildingModel> {
  const rvt = await import("../../vendor/rvt-rs/rvt.js");
  rvt.initSync({ module: readFileSync(new URL("../../vendor/rvt-rs/rvt_bg.wasm", import.meta.url)) });
  const { readWith } = await import("@rodeo.build/rvt/rvtModel");
  const { revitBuilding } = await import("@rodeo.build/rvt/rvtBuilding");
  const { revitGrids, revitLevels } = await import("./revitImport.ts");
  const bytes = new Uint8Array(readFileSync(file));
  const name = file.split("/").pop()!;
  const read = readWith(rvt, bytes);
  const grids = revitGrids(rvt, bytes);
  const levels = read.model.building_storeys.length ? undefined : revitLevels(rvt, bytes);
  return revitBuilding(read, name, grids, levels, () => rvt.modelToIfcStep(read.model));
}

/** One model written in this process, printed as a RESULT line. */
async function one(mode: string, arg: string): Promise<void> {
  const model = mode === "revit" ? await revitModel(arg) : synthModel(Number(arg));
  // every random source seeded (the GUIDs too): the same bytes every run
  seedImportRandom(1);
  // (space ids come from randomUUID, which seedImportRandom leaves alone: drawn from the same seeded bytes)
  const bytesOf = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));
  Object.defineProperty(globalThis.crypto, "randomUUID", {
    configurable: true,
    writable: true,
    value: (): string => {
      const b = bytesOf(16);
      b[6] = (b[6]! & 0x0f) | 0x40;
      b[8] = (b[8]! & 0x3f) | 0x80;
      const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    },
  });
  const s = openVwx(blankDrawing(model.units));
  const blank = sha(s.doc.toBytes());

  // count what each commit does to the record lists (the check's only hook: the counter is read, never changed)
  const proto = Session.prototype as unknown as { commit: (...a: unknown[]) => unknown };
  const commit0 = proto.commit;
  let commits = 0;
  proto.commit = function (this: unknown, ...a: unknown[]) {
    commits++;
    return commit0.apply(this, a);
  };
  listStats.copied = 0;
  listStats.flat = 0;
  listStats.dataFlat = 0;
  const t0 = performance.now();
  writeBuilding(s, model);
  const writeMs = performance.now() - t0;
  proto.commit = commit0;
  const copied = listStats.copied;
  const flat = listStats.flat;
  // the datas list (Model.datas, flat for cold readers) built inside the write: none once the edit path holds it as a Chunked
  const dataFlat = listStats.dataFlat;
  const bytes = s.doc.toBytes();
  const written = sha(bytes);

  // undo every step of the write, then redo every step: the blank's bytes, then the saved drawing's again
  const t1 = performance.now();
  let undos = 0;
  while (s.canUndo()) {
    s.undo();
    undos++;
  }
  const undone = sha(s.doc.toBytes());
  // the record list's indexes are the positions (Rec.index derived from its chunk, adoptList), after the undo and the redo
  const positioned = (): boolean => {
    let i = 0;
    // (the Model's flat copy: VwxDocument does not name it)
    const recs = (s.doc as unknown as { recs: { index: number }[] }).recs;
    for (const r of recs) if (r.index !== i++) return false;
    return i === recs.length;
  };
  const undoIndexed = positioned();
  let redos = 0;
  while (s.canRedo()) {
    s.redo();
    redos++;
  }
  const redone = sha(s.doc.toBytes());
  const redoIndexed = positioned();
  const undoMs = performance.now() - t1;

  // one object moved 1,000 times and back (a commit each): the cost of an edit that changes one record in the drawing
  let moveMs = -1;
  const design = s.doc.layers().find((l) => l.kind === "design");
  const id = design ? s.doc.objects(design.id)[0]?.id : undefined;
  if (id) {
    const t2 = performance.now();
    for (let k = 0; k < 1000; k++) s.moveObjects([id], k % 2 ? -5 : 5, 0);
    moveMs = performance.now() - t2;
  }

  const result = { mode, arg, sha: written, length: bytes.length, blankOk: undone === blank, redoOk: redone === written, indexOk: undoIndexed && redoIndexed, undos, redos, commits, copied, flat, dataFlat, writeMs: Math.round(writeMs), undoMs: Math.round(undoMs), moveMs: Math.round(moveMs) };
  console.log(`RESULT ${JSON.stringify(result)}`);
}

async function main(): Promise<void> {
  const revitFile = process.argv[2] ?? process.env.VWX_REVIT_SAMPLE;
  const cases: [string, string, string][] = [["synth 85", "synth", "85"]];
  if (revitFile) cases.push(["revit", "revit", revitFile]);
  else console.log("skip revit: no Revit file given (set VWX_REVIT_SAMPLE or pass a path)");
  let failures = 0;
  for (const [key, mode, arg] of cases) {
    let r: { sha: string; length: number; blankOk: boolean; redoOk: boolean; indexOk: boolean; undos: number; redos: number; commits: number; copied: number; flat: number; dataFlat: number; writeMs: number; undoMs: number; moveMs: number } | null = null;
    try {
      const out = execFileSync(process.execPath, ["--expose-gc", "--import", "tsx", fileURLToPath(import.meta.url), "--one", mode, arg], { encoding: "utf8", timeout: 100_000, maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "inherit"] });
      const line = out.split("\n").find((l) => l.startsWith("RESULT "));
      r = line ? JSON.parse(line.slice(7)) : null;
    } catch (err) {
      console.log(`FAIL ${key}: the write did not finish (${(err as Error).message.split("\n")[0]})`);
      failures++;
      continue;
    }
    if (!r) {
      console.log(`FAIL ${key}: no result`);
      failures++;
      continue;
    }
    const base = BASELINE[key];
    const same = r.sha === base.sha && r.length === base.length;
    const perCommit = r.commits ? (r.copied / r.commits).toFixed(0) : "0";
    const flatPer = r.commits ? (r.flat / r.commits).toFixed(2) : "0";
    console.log(`${same ? "ok  " : "FAIL"} ${key}: ${r.length} bytes, sha256 ${same ? "as the baseline" : `${r.sha} (baseline ${base.sha}, ${base.length} bytes)`}`);
    console.log(`${r.blankOk ? "ok  " : "FAIL"} ${key}: undoing all ${r.undos} steps gives the blank's bytes`);
    console.log(`${r.redoOk ? "ok  " : "FAIL"} ${key}: redoing all ${r.redos} steps gives the saved bytes again`);
    console.log(`info ${key}: ${r.commits} commits, ${r.flat} flat record lists built (${flatPer} per commit), ${r.copied} records copied (${perCommit} per commit), ${r.dataFlat} flat datas builds; write ${r.writeMs} ms, undo and redo ${r.undoMs} ms, 1,000 moves of one object ${r.moveMs} ms`);
    if (r.dataFlat !== 0) console.log(`FAIL ${key}: the write built ${r.dataFlat} flat datas lists (the edit path must hold them as a Chunked)`), failures++;
    if (r.flat !== 0) console.log(`FAIL ${key}: the write built ${r.flat} flat record lists (the edit path must read recChunks, not recs)`), failures++;
    if (!r.indexOk) console.log(`FAIL ${key}: after undo or redo a record is not where its index says`);
    if (!same || !r.blankOk || !r.redoOk || !r.indexOk) failures++;
  }
  if (failures) {
    console.log(`\n${failures} commit cost check(s) failed`);
    process.exit(1);
  }
  console.log("\nall commit cost checks passed");
}

if (process.argv[2] === "--one") await one(process.argv[3], process.argv[4]);
else await main();
