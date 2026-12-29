// Placing an import, the quick way against the way it was (edit.ts's setQuickPlacing): instantiateQuickly and
// plainMeshRecords (meshPlace.ts) must give the very records instantiate, meshPieces and meshRecords gave, in the same
// order, and undo and redo must give the same drawings. The object index's mesh plan lines (meshPlanLines.ts) are held
// to a frozen copy of the code they replaced, and meshShowsInPlan with its memo to itself without. GUIDs are random:
// crypto.getRandomValues and Math.random are seeded streams here, started again for each side, so both sides draw the same bytes.
// Run from web/:
//   npx tsx packages/vwx/src/importPlace.check.ts            (made-up models; add `big` for 100,000 faces more)

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { openVwx } from "./index.ts";
import { blankDrawing } from "./blank.ts";
import { setQuickPlacing, meshPieces, meshRecords, flatParts } from "./edit.ts";
import { meshPlanThrough, meshShowsInPlan } from "./model.ts";
import { flatFaces, flatUvs } from "@rodeo.build/format";
import { mapFits, plainFacesOk, plainMeshRecords, plainMeshRecordsCall, sixPlaces, type PlainPart } from "./meshPlace.ts";
import { newUvMapDict, newUvTextureDict } from "./texmap.ts";
import { wasm } from "./wasm.ts";
import type { Template } from "./builtins.ts";
import { f64, u16, u32 } from "./bytes.ts";
import { liftRecord } from "./encode.ts";
import type { Rec } from "./records.ts";
import type { EditSession, MeshModel, MeshNode, NewShape } from "./types.ts";
import type { Model } from "./model.ts";

// the owner the nested route is run for (meshBlock instantiates each part to its owner); the shell is the made-up one, passed in
const OWNER = 0x5151n;
/** The two methods of a Session the nested route is checked through (edit.ts meshBlock and instantiate, both private). */
type NestedHost = {
  meshBlock(shell: { head: Uint8Array; face: Uint8Array; term: Uint8Array }, cls: number, owner: bigint, parts: ReturnType<typeof flatParts>, attrs: undefined, elevation: number): { block: Uint8Array[] };
  instantiate(t: Template, owner: bigint): Uint8Array[];
};

let failed = 0;
let passed = 0;
function check(ok: boolean, what: string): void {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${what}`);
  }
}

// ---- a seeded crypto.getRandomValues ---------------------------------------------------------------------------
let seed = 1;
Object.defineProperty(globalThis.crypto, "getRandomValues", {
  configurable: true,
  writable: true,
  value: <T extends ArrayBufferView | null>(b: T): T => {
    const u = new Uint8Array((b as ArrayBufferView).buffer, (b as ArrayBufferView).byteOffset, (b as ArrayBufferView).byteLength);
    for (let i = 0; i < u.length; i++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      u[i] = seed & 0xff;
    }
    return b;
  },
});

// fresh addresses start at a random spread (EditSession's settleOpen): seeded too
let mathSeed = 1;
Math.random = (): number => {
  mathSeed = (Math.imul(mathSeed, 1103515245) + 12345) >>> 0;
  return mathSeed / 2 ** 32;
};

// ---- made-up faces ---------------------------------------------------------------------------------------------
function rng(s: number): () => number {
  let x = s >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 2 ** 32;
  };
}

/** Faces of every kind meshBlock meets: triangles, quads, convex fans past 10 corners, concave, bow ties, flat, short, broken. */
function madeFaces(r: () => number, count: number, grid = 1): number[][] {
  const out: number[][] = [];
  // a corner on a coarse grid, so neighbouring faces share vertices (and -0 meets 0)
  const c = (): number => {
    const v = Math.round(r() * 20) * grid - 10 * grid;
    return v === 0 && r() < 0.5 ? -0 : v;
  };
  for (let i = 0; i < count; i++) {
    const kind = Math.floor(r() * 16);
    const x = c();
    const y = c();
    const z = c();
    switch (kind) {
      case 0:
      case 1:
      case 2:
        out.push([x, y, z, x + grid, y, z, x, y + grid, z + grid * (kind - 1)]);
        break;
      case 3:
      case 4:
        out.push([x, y, z, x + grid, y, z, x + grid, y + grid, z, x, y + grid, z]);
        break;
      case 5: {
        // a convex polygon of 5 to 24 corners, tilted
        const n = 5 + Math.floor(r() * 20);
        const f: number[] = [];
        for (let k = 0; k < n; k++) {
          const a = (2 * Math.PI * k) / n;
          f.push(x + Math.cos(a) * 3, y + Math.sin(a) * 3, z + Math.cos(a) * 0.5);
        }
        out.push(f);
        break;
      }
      case 6:
        // concave (an L)
        out.push([x, y, z, x + 2, y, z, x + 2, y + 1, z, x + 1, y + 1, z, x + 1, y + 2, z, x, y + 2, z]);
        break;
      case 7:
        // a bow tie, and one twisted evenly
        out.push([x, y, z, x + 1, y + 1, z, x + 1, y, z, x, y + 1, z]);
        out.push([0, 0, 0, 1, 1, 0, 1, 0, 0, 0, 1, 0]);
        break;
      case 8:
        // no area: a line, a point
        out.push([x, y, z, x + 1, y, z, x + 2, y, z]);
        out.push([x, y, z, x, y, z, x, y, z, x, y, z]);
        break;
      case 9:
        // too short, not whole triples, not finite
        out.push([x, y, z, x + 1, y, z]);
        out.push([x, y, z, x + 1, y, z, x, y + 1]);
        out.push([x, y, z, x + 1, y, NaN, x, y + 1, z]);
        out.push([x, y, z, x + 1, y, Infinity, x, y + 1, z]);
        break;
      case 10: {
        // a hole in the array (every skips it, so meshPieces sees undefined)
        const f = [x, y, z, x + 1, y, z, x, y + 1, z];
        delete f[4];
        out.push(f);
        break;
      }
      case 11:
        // a triangle repeating a corner
        out.push([x, y, z, x + 1, y, z, x + 1, y, z, x, y + 1, z]);
        break;
      case 12:
        // fractions, a nearly flat sliver
        out.push([x + r(), y + r(), z + r(), x + 1 + r(), y, z, x + 2, y + 1e-12, z]);
        break;
      case 13:
        // huge and tiny numbers
        out.push([x * 1e15, y, z, x * 1e15 + 1e3, y, z, x * 1e15, y + 1e-300, z + 1e-300]);
        break;
      case 14:
        // a concave quad (an arrowhead)
        out.push([x, y, z, x + 2, y + 1, z, x, y + 2, z, x + 0.5, y + 1, z]);
        break;
      default: {
        // a convex quad not in a plane
        out.push([x, y, z, x + 1, y, z + r(), x + 1, y + 1, z, x, y + 1, z + r()]);
      }
    }
  }
  return out;
}

// ---- the two sides -----------------------------------------------------------------------------------------------
/** The drawing's records as the tree holds them. */
const recsOf = (s: EditSession): readonly Rec[] => (s.doc as unknown as Model).recs;
const fresh = (): EditSession => openVwx(blankDrawing("mm"));
const layerOf = (s: EditSession): string => s.doc.layers().find((l) => l.kind === "design")!.id;

/** Where two drawings' records first differ, or null. */
function differ(a: readonly Uint8Array[], b: readonly Uint8Array[]): string | null {
  if (a.length !== b.length) return `${a.length} records against ${b.length}`;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x.length !== y.length) return `record ${i}: ${x.length} bytes against ${y.length}`;
    for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) return `record ${i} (type ${x[0x19]}), byte 0x${k.toString(16)}: ${x[k]} against ${y[k]}`;
  }
  return null;
}

/** `place` run on a fresh drawing made by `setup`, the way it was and the quick way: the same records, undone and redone alike. */
function both(what: string, place: (s: EditSession, layer: string) => unknown, setup?: (s: EditSession) => void): EditSession {
  const run = (quick: boolean): { s: EditSession; before: Uint8Array[]; after: Uint8Array[]; out: string; error?: string } => {
    setQuickPlacing(quick);
    seed = 0x2545f491;
    mathSeed = 99;
    // the same made-up model on both sides
    r = rng(what.length * 7919 + what.charCodeAt(0));
    const s = fresh();
    setup?.(s);
    const before = s.records().slice();
    let out = "";
    let error: string | undefined;
    try {
      out = JSON.stringify(place(s, layerOf(s)));
    } catch (e) {
      error = String(e);
    }
    return { s, before, after: s.records().slice(), out, error };
  };
  const old = run(false);
  const now = run(true);
  setQuickPlacing(true);
  check(old.error === now.error, `${what}: the same error (${old.error} / ${now.error})`);
  const d = differ(old.after, now.after);
  check(d === null, `${what}: the same records (${d})`);
  check(old.out === now.out, `${what}: the same answer`);
  check(differ(old.before, now.before) === null, `${what}: the same drawing before`);
  check(old.s.undoDepth === now.s.undoDepth, `${what}: as many steps`);
  if (now.s.undoDepth > 0) {
    // every step the placing made (classes, colours and textures made first are steps of their own)
    const steps = now.s.undoDepth;
    for (let k = 0; k < steps; k++) {
      old.s.undo();
      now.s.undo();
    }
    check(differ(old.s.records(), old.before) === null && differ(now.s.records(), now.before) === null, `${what}: undone, the drawing as it was`);
    for (let k = 0; k < steps; k++) {
      old.s.redo();
      now.s.redo();
    }
    const r = differ(old.s.records(), now.s.records());
    check(r === null && differ(now.s.records(), now.after) === null, `${what}: redone, the same records (${r})`);
  }
  console.log(`ok   ${what}: ${now.after.length - now.before.length} records${now.error ? ` (throws: ${now.error})` : ""}`);
  return now.s;
}

// ---- meshPlace against meshPieces and meshRecords, part by part ---------------------------------------------------
{
  const shell = { head: new Uint8Array(0xd4).fill(3), face: new Uint8Array(0xce).fill(5), term: new Uint8Array(0x30).fill(9) };
  const like = new Uint8Array(0xd4).fill(7);
  let flat = 0;
  let nested = 0;
  for (let t = 0; t < 400; t++) {
    const r = rng(1000 + t);
    const faces = madeFaces(r, 1 + Math.floor(r() * 60), t % 3 ? 1 : 0.001);
    const dz = [0, -0, 123.5, 1e301, -7][t % 5];
    const want = (() => {
      const pieces: { like: Uint8Array; corners: number[] }[] = [];
      for (const f of faces) {
        if (f.length % 3 !== 0 || !f.every(Number.isFinite)) continue;
        for (const corners of meshPieces([...f])) pieces.push({ like, corners });
      }
      if (!pieces.length) return null;
      const t = meshRecords(shell, 3, like, pieces);
      // meshBlock raises the mesh made (instantiate's copy) to the layer's elevation
      liftRecord(t.recs[0], 40, dz);
      return t;
    })();
    if (plainFacesOk(faces)) {
      const got = plainMeshRecords(shell, 3, like, flatFaces(faces), meshPieces, dz);
      const d = want && got ? differ(want.recs, got.recs) : want === got ? null : `${want ? "records" : "none"} against ${got ? "records" : "none"}`;
      check(d === null && JSON.stringify(want?.parent) === JSON.stringify(got?.parent), `plainMeshRecords, made-up part ${t}: ${d}`);
      flat++;
      continue;
    }
    // a part with a hole goes meshBlock's nested way: the real method, run on a fresh drawing, with the made-up shell
    // (passed in, as its shell argument) and the same owner, elevation dz and seeded bytes as the reference below.
    // The reference is meshPieces + meshRecords on each face's corners (meshBlock's `like` is shell.head's copy, no attrs),
    // instantiated to the same owner and lifted by the same dz, as meshBlock does for the nested route.
    const real = (() => {
      // the pool of GUID bytes (edit.ts guidPool) empties too, so both sides draw the same bytes
      setQuickPlacing(true);
      seed = 0x2545f491;
      mathSeed = 99;
      const s = fresh() as unknown as NestedHost;
      return s.meshBlock(shell, 3, OWNER, flatParts([faces]), undefined, dz).block;
    })();
    const reference = (() => {
      const headLike = shell.head.slice();
      const pieces: { like: Uint8Array; corners: number[] }[] = [];
      for (const f of faces) {
        if (f === undefined || f.length % 3 !== 0 || !f.every(Number.isFinite)) continue;
        for (const corners of meshPieces([...f])) pieces.push({ like: headLike, corners });
      }
      if (!pieces.length) return [];
      // the pool of GUID bytes (edit.ts guidPool) empties too, so both sides draw the same bytes
      setQuickPlacing(true);
      seed = 0x2545f491;
      mathSeed = 99;
      const s = fresh() as unknown as NestedHost;
      const t2 = meshRecords(shell, 3, headLike, pieces);
      const made = s.instantiate(t2, OWNER);
      liftRecord(made[0], 40, dz);
      return made;
    })();
    const d = differ(reference, real);
    check(d === null, `nested route, made-up part ${t} (hole): ${d}`);
    nested++;
  }
  console.log(`ok   plainMeshRecords and the nested route against meshPieces + meshRecords: ${flat + nested} of 400 made-up parts (${flat} flat, ${nested} nested)`);
  check(flat + nested === 400, `made-up parts compared: ${flat + nested} of 400`);
}

// ---- a whole call's plain parts in vwx.wasm (925) against plainMeshRecords part by part --------------------------------
// Each batch is one call: parts of their own class and `like` (random bytes, so the attributes copied are tested), faces
// as madeFaces makes them. The parts with a hole in a face are not sent (the caller leaves them to plainMeshRecords).
{
  await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
  const shell = { head: new Uint8Array(0xd4).fill(3), face: new Uint8Array(0xce).fill(5), term: new Uint8Array(0x30).fill(9) };
  let sent = 0;
  let calls = 0;
  let mapped = 0;
  for (let batch = 0; batch < 8; batch++) {
    const dz = [0, -0, 123.5, 1e301, -7, 40, 0, 2.5][batch];
    const list: PlainPart[] = [];
    const wants: (Template | null)[] = [];
    for (let t = 0; t < 50; t++) {
      const r = rng(5000 + batch * 100 + t);
      const faces = madeFaces(r, 1 + Math.floor(r() * 60), t % 3 ? 1 : 0.001);
      const like = new Uint8Array(0xd4);
      for (let i = 0; i < like.length; i++) like[i] = Math.floor(r() * 256);
      const cls = 3 + (t % 4);
      if (!plainFacesOk(faces)) continue;
      const flat = flatFaces(faces);
      if (t % 2) {
        // a texture: places a corner (round numbers and -0, so some are alike), in half with a face's too few or not a number
        const uvs = faces.map((f, k) => Array.from({ length: Math.floor((2 * f.length) / 3) - (t % 4 === 1 && k % 5 === 2 ? 1 : 0) }, () => (t % 4 === 1 && r() < 0.01 ? NaN : r() < 0.1 ? -0 : Math.round(r() * 4) / 4)));
        const map = flatUvs(uvs, flat.starts);
        check(mapFits(map, flat.starts) || flat.starts.some((x) => x % 3 !== 0), `batch ${batch} part ${t}: its places fit`);
        if (!mapFits(map, flat.starts)) continue;
        list.push({ cls, like, ...flat, map: { ...map, texture: 200 + t } });
        wants.push(plainMeshRecords(shell, cls, like, flat, meshPieces, dz, { ...map, aux: (n, at, k) => [newUvMapDict(n, at, k), newUvTextureDict(200 + t)].map((b) => { const d = new Uint8Array(0x50 + b.length); d.set(b, 0x50); return d; }) }));
        mapped++;
        continue;
      }
      list.push({ cls, like, ...flat });
      wants.push(plainMeshRecords(shell, cls, like, flat, meshPieces, dz));
    }
    const got = plainMeshRecordsCall(shell, list, dz);
    if (!got) {
      check(false, `vwx.wasm took no call, batch ${batch}`);
      break;
    }
    calls++;
    sent += list.length;
    for (let k = 0; k < list.length; k++) {
      const w = wants[k];
      const g = got[k];
      const d = w && g ? differ(w.recs, g.recs) : w === g ? null : `${w ? "records" : "none"} against ${g ? "records" : "none"}`;
      check(d === null && JSON.stringify(w?.parent) === JSON.stringify(g?.parent), `plainMeshRecordsCall, batch ${batch} part ${k}: ${d}`);
    }
  }
  console.log(`ok   plainMeshRecordsCall (vwx.wasm 925) against plainMeshRecords: ${sent} parts (${mapped} with a texture) in ${calls} calls`);
}

// ---- placings -----------------------------------------------------------------------------------------------------
let r = rng(7);
const big = process.argv.includes("big");

both("addMeshes, one part", (s, layer) => s.addMeshes(layer, [madeFaces(r, 200)]));
both("addMeshes, parts with classes, attributes and names", (s, layer) => {
  const a = s.createClass("A");
  const b = s.createClass("B");
  const parts = Array.from({ length: 30 }, (_, i) => madeFaces(r, 1 + (i % 7) * 5));
  return s.addMeshes(
    layer,
    parts,
    parts.map((_, i) => (i % 2 ? a : b)),
    parts.map((_, i) => (i % 3 ? { fillPattern: 1, fillFore: i % 10, fillBack: i % 10, fillOpacity: 50 + i } : undefined)),
    parts.map((_, i) => (i % 4 ? `part ${i % 5}` : undefined)),
  );
});
both("addMeshes and addMeshGroups, parts held flat beside parts given an array a face", (s, layer) => {
  const parts = Array.from({ length: 12 }, (_, i) => madeFaces(r, 1 + (i % 5) * 9));
  const ids = s.addMeshes(layer, parts.map((p, i) => (i % 3 ? flatFaces(p) : p)));
  return [ids, s.addMeshGroups(layer, [{ name: "flat", parts: parts.slice(0, 5).map(flatFaces) }, { name: "mixed", parts: [parts[5]!, flatFaces(parts[6]!)] }])];
});
{
  // a part is the same records whichever way it is given (the seeds make the GUIDs the same)
  const made = (flat: boolean): Uint8Array[] => {
    // the pool of GUID bytes (edit.ts guidPool) empties too
    setQuickPlacing(true);
    seed = 0x2545f491;
    mathSeed = 99;
    const q = rng(11);
    const s = fresh();
    const parts = Array.from({ length: 20 }, () => madeFaces(q, 30));
    s.addMeshes(layerOf(s), parts.map((p) => (flat ? flatFaces(p) : p)));
    s.addMeshGroups(layerOf(s), [{ name: "g", parts: parts.map((p) => (flat ? flatFaces(p) : p)) }]);
    return s.records().slice();
  };
  const d = differ(made(false), made(true));
  check(d === null, `a part held flat or given an array a face: the same records (${d})`);
}
{
  // groups made with the group around them in one change: the records of groupEach, groupObjects and setObjectName in turn
  const made = (once: boolean, t: number): { recs: Uint8Array[]; tree: string } => {
    setQuickPlacing(true);
    seed = 0x2545f491;
    mathSeed = 99;
    const q = rng(40 + t);
    const s = fresh();
    const layer = layerOf(s);
    if (t % 2) s.setObjectName(s.groupObjects(s.addMeshes(layer, [madeFaces(q, 5), madeFaces(q, 5)])), "house");
    const cls = [s.createClass("A"), s.createClass("B")];
    const n = 4 + Math.floor(q() * 20);
    const ids = s.addMeshes(layer, Array.from({ length: n }, () => flatFaces([[0, 0, 0, 9, 0, 0, 0, q() * 9 + 1, 5]])), Array.from({ length: n }, (_, i) => cls[t % 3 ? 0 : i % 2]!));
    if (t % 5 === 0) s.addMeshes(layer, [madeFaces(q, 5)]);
    // neighbours together, or dealt round so that the groups' objects interleave
    const sets: string[][] = [[], [], []];
    const alone: string[] = [];
    ids.forEach((id, i) => (q() < 0.2 ? alone : sets[t % 4 < 2 ? Math.floor((3 * i) / n) : i % 3]!).push(id));
    const kept = sets.filter((x) => x.length);
    const names = kept.map((_, i) => (i === 1 ? undefined : "house"));
    if (once) s.groupEach(kept, names, { alone, name: "whole" });
    else s.setObjectName(s.groupObjects([...s.groupEach(kept, names), ...alone]), "whole");
    const depth = s.undoDepth;
    s.undo();
    s.redo();
    check(s.undoDepth === depth, "groupEach with a group around: undone and redone");
    return { recs: s.records().slice(), tree: JSON.stringify(s.doc.objects(layer).map((o) => [o.id, o.parentId, o.name, o.bounds])) };
  };
  for (let t = 0; t < 60; t++) {
    const a = made(false, t);
    const b = made(true, t);
    const d = differ(a.recs, b.recs);
    check(d === null && a.tree === b.tree, `groupEach with a group around, drawing ${t}: the records of the three changes (${d})`);
  }
}
{
  // the top group (or the one object) named in the change that places it: the records of setObjectName after it
  const rename = (s: EditSession, id: string, base: string): void => {
    for (let n = 1; n < 1000; n++) {
      try {
        return s.setObjectName(id, n === 1 ? base : `${base} ${n}`);
      } catch {
        // taken: the next number
      }
    }
  };
  const made = (once: boolean, t: number): Uint8Array[] => {
    setQuickPlacing(true);
    seed = 0x2545f491;
    mathSeed = 99;
    const q = rng(70 + t);
    const s = fresh();
    const layer = layerOf(s);
    if (t % 2) s.addMeshes(layer, [madeFaces(q, 5)], undefined, undefined, ["house"]);
    const name = ["house", "one", s.doc.layers()[0]!.name, " two "][t % 4]!;
    if (t % 3) {
      // one set with faces, or two
      const sets = [{ name: "one", parts: [madeFaces(q, 9)], names: ["house"] }, { name: "two", parts: [t % 5 ? madeFaces(q, 4) : []], names: ["two"] }];
      if (once) s.addMeshGroups(layer, sets, undefined, name);
      else rename(s, s.addMeshGroups(layer, sets).id, name.trim());
    } else {
      // a tree: one placed symbol, one mesh, or a group of several
      const part = (): MeshNode => ({ parts: [flatFaces(madeFaces(q, 6))], names: ["house"] });
      const symbols = [{ name: "chair", content: part() }];
      const instance = { symbol: 0, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 5, 5, 0], ...(t % 4 ? { name: "one" } : {}) };
      const top: MeshNode = t % 9 === 0 ? { instances: [instance] } : t % 9 === 3 ? part() : { ...part(), instances: [instance, instance] };
      const r = s.addMeshModel(layer, { symbols, top }, undefined, once ? { name } : {});
      if (!once) rename(s, r.id, name.trim());
    }
    return s.records().slice();
  };
  for (let t = 0; t < 180; t++) {
    const d = differ(made(false, t), made(true, t));
    check(d === null, `the top group named as it is placed, drawing ${t}: the records of naming it after (${d})`);
  }
}
{
  // record formats made in one change: the records of making them one at a time, each with the first free name
  const made = (once: boolean, t: number): { recs: Uint8Array[]; ids: string } => {
    setQuickPlacing(true);
    seed = 0x2545f491;
    mathSeed = 99;
    const q = rng(300 + t);
    const s = fresh();
    if (t % 2) s.createRecordFormat("Size", [{ name: "Width", kind: "number", value: 3 }]);
    const kinds = ["text", "number", "boolean"] as const;
    const formats = Array.from({ length: 1 + Math.floor(q() * 8) }, (_, i) => ({
      name: ["Size", " Size", "", s.doc.layers()[0]!.name, `Set ${i}`][Math.floor(q() * 5)]!,
      fields: Array.from({ length: 1 + Math.floor(q() * 6) }, (_, k) => {
        const kind = kinds[Math.floor(q() * 3)]!;
        return { name: `F${k}`, kind, value: kind === "text" ? "a".repeat(Math.floor(q() * 9)) : kind === "number" ? q() * 100 : q() < 0.5 };
      }),
    }));
    const free = (name: string, make: (n: string) => number): number => {
      const base = name.trim() || "Unnamed";
      for (let n = 1; ; n++) {
        try {
          return make(n === 1 ? base : `${base} ${n}`);
        } catch (err) {
          if (!/already/.test(String(err))) throw err;
        }
      }
    };
    const ids = once ? s.createRecordFormats(formats) : formats.map((f) => free(f.name, (n) => s.createRecordFormat(n, f.fields)));
    return { recs: s.records().slice(), ids: JSON.stringify([ids, s.doc.recordFormats(), ids.map((i) => s.doc.recordFormatFields(i))]) };
  };
  for (let t = 0; t < 80; t++) {
    const a = made(false, t);
    const b = made(true, t);
    const d = differ(a.recs, b.recs);
    check(d === null && a.ids === b.ids, `createRecordFormats, drawing ${t}: the records of one at a time (${d})`);
  }
}
{
  // a normal's number to six places: alike exactly when toFixed(6)'s text is
  const q = rng(5);
  const xs = [0, -0, 1, -1, 1e-9, -1e-9, 5e-7, -5e-7, 4.9999999999e-7, 1 / 128, -1 / 128, 3 / 128, 0.5, NaN];
  for (let i = 0; i < 20000; i++) xs.push(q() * 2 - 1, Math.round(q() * 1e6) / 1e6, (Math.floor(q() * 1e6) + 0.5) / 1e6, -(Math.floor(q() * 1e6) + 0.5) / 1e6, (2 * Math.floor(q() * 64) + 1) / 128);
  const text = new Map<number, string>();
  const place = new Map<string, number>();
  let bad = 0;
  for (const x of xs) {
    const t = x.toFixed(6);
    const p = sixPlaces(x);
    if ((text.get(p) ?? t) !== t || (place.get(t) ?? p) !== p) bad++;
    text.set(p, t);
    place.set(t, p);
  }
  check(bad === 0, `sixPlaces against toFixed(6): ${bad} of ${xs.length} apart`);
}
// parts with a texture: (u, v) an array a face or held flat, some faces' missing, too few or not numbers, corners shared,
// repeated, and at 0 and -0
for (let t = 0; t < 60; t++) {
  const textured = (flat: boolean) => (s: EditSession, layer: string): unknown => {
    const q = rng(900 + t);
    const part = (): { part: ReturnType<typeof flatFaces>; uvs: number[][] } => {
      const faces = madeFaces(q, 1 + Math.floor(q() * 80), t % 7 === 0 ? 1e-3 : 1);
      if (t % 3 === 0) for (const f of faces) if (f.length > 9 && q() < 0.2) f.splice(3, 3, f[0]!, f[1]!, f[2]!);
      const uvs = faces.map((f) => {
        const uv = Array.from({ length: Math.floor((2 * f.length) / 3) }, () => (q() < 0.1 ? -0 : Math.round(q() * 4) / 4));
        const odd = q();
        if (t % 2) return uv;
        return odd < 0.05 ? [] : odd < 0.1 ? uv.slice(2) : odd < 0.15 ? uv.map((x, i) => (i === 1 ? NaN : x)) : uv;
      });
      return { part: flatFaces(faces), uvs };
    };
    const node = (n: number): MeshNode => {
      const ps = Array.from({ length: n }, part);
      return {
        parts: ps.map((p) => p.part),
        textures: ps.map((_, i) => (i % 4 === 3 ? undefined : 5)),
        uvs: ps.map((p) => (flat ? flatUvs(p.uvs, p.part.starts) : p.uvs)),
        attrs: ps.map((_, i) => (i % 2 ? { fillPattern: 1, fillFore: 4, fillBack: 4, fillOpacity: 60 } : undefined)),
        names: ps.map((_, i) => `p${i}`),
      };
    };
    return s.addMeshModel(layer, { symbols: [{ name: "chair", content: node(2) }], top: { ...node(4), instances: [{ symbol: 0, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 5, 5, 0] }] } });
  };
  const a = both(`textured parts ${t}, an array a face`, textured(false));
  const b = both(`textured parts ${t}, held flat`, textured(true));
  void a;
  void b;
}
both("addMeshes, no part with a face", (s, layer) => s.addMeshes(layer, [[[0, 0, 0, 1, 0, 0]], []]));
both("addMeshGroups", (s, layer) =>
  s.addMeshGroups(layer, [
    { name: "one", parts: [madeFaces(r, 40), madeFaces(r, 3)], names: ["x", "y"] },
    { name: "two", parts: [madeFaces(r, 25)], attrs: [{ fillPattern: 1, fillFore: 3, fillBack: 3, fillOpacity: 100 }] },
  ]),
);
both("addMeshSymbols and addMeshElements", (s, layer) => {
  const syms = s.addMeshSymbols([
    { name: "Chair", parts: [flatFaces(madeFaces(r, 30)), flatFaces(madeFaces(r, 12))] },
    { name: "Table", parts: [flatFaces(madeFaces(r, 20))], attrs: [{ fillPattern: 1, fillFore: 5, fillBack: 5, fillOpacity: 100 }], lines: [{ points: [0, 0, 0, 1, 2, 3], closed: false }] },
  ]);
  return s.addMeshElements(layer, [
    { parts: [flatFaces(madeFaces(r, 50))] },
    { parts: [flatFaces(madeFaces(r, 9))], lines: [{ points: [0, 0, 0, 5, 5, 5, 9, 0, 0], closed: false, attrs: { penFore: 6 } }, { points: [1, 1], closed: false }] },
    { parts: [], lines: [{ points: [0, 0, 1, 5, 5, 1], closed: false }] },
    { parts: [flatFaces(madeFaces(r, 10)), flatFaces(madeFaces(r, 11))] },
    { symbol: syms[0], matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 100, 200, 0] },
    { symbol: syms[1], matrix: [0, 1, 0, -1, 0, 0, 0, 0, 1, 5, 5, 5] },
  ]);
});

/** A model of every kind of thing addMeshModel places, nested, with symbols. */
function madeModel(s: EditSession, faces: number, textured: number): MeshModel {
  const classes = [s.createClass("Walls"), s.createClass("Roof")];
  const textures = textured ? [s.createColorTexture("Brick", "#a05030", 200, { large: new Uint8Array(0), small: new Uint8Array(0) })] : [];
  const shapes: NewShape[] = [
    { kind: "line", a: { x: 0, y: 0 }, b: { x: 10, y: 5 } },
    { kind: "rect", x0: 0, y0: 0, x1: 4, y1: 3 },
    { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }], closed: true },
  ];
  const node = (depth: number, n: number): MeshNode => {
    const parts = Array.from({ length: 4 }, () => madeFaces(r, n));
    const uvs = parts.map((p, i) => (i < textured ? p.map((f) => f.flatMap((_, k) => (k % 3 === 2 ? [] : [r()]))) : undefined));
    return {
      parts: parts.map((p) => flatFaces(p)),
      attrs: parts.map((_, i) => (i % 2 ? { fillPattern: 1, fillFore: 2 + i, fillBack: 2 + i, fillOpacity: 100 } : undefined)),
      classes: parts.map((_, i) => classes[i % 2]),
      names: parts.map((_, i) => (i === 1 ? "" : `mesh ${depth}`)),
      textures: parts.map((_, i) => (i < textured ? textures[0] : undefined)),
      uvs,
      lines: [{ points: [0, 0, 0, 1, 1, 1, 2, 0, 1], closed: false }, { points: [0, 0, 0, 1, 0, 0, 1, 1, 0], closed: true, classIndex: classes[0], attrs: { penFore: 4 } }, { points: [0, 0], closed: false }],
      loci: [{ at: [1, 2, 3] }, { at: [1, 2] }],
      shapes: shapes.map((shape, i) => ({ shape, ...(i ? { attrs: { penFore: 6 } } : {}), ...(i === 2 ? { classIndex: classes[1] } : {}) })),
      groups: depth < 2 ? [{ ...node(depth + 1, Math.max(1, n >> 1)), name: `group ${depth}` }, { ...node(depth + 1, 1), name: "", classIndex: classes[1] }] : [],
      instances: depth === 0 ? [{ symbol: 0, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 3, 4, 5], name: "placed" }, { symbol: 1, matrix: [0, 0, 1, 0, 1, 0, -1, 0, 0, 0, 0, 0] }] : [],
    };
  };
  return {
    symbols: [
      { name: "Leg", content: { parts: [flatFaces(madeFaces(r, 8))] } },
      { name: "Leg", content: { parts: [flatFaces(madeFaces(r, 5))], instances: [{ symbol: 0, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1] }] } },
    ],
    top: node(0, faces),
  };
}
both("addMeshModel, nested, with symbols", (s, layer) => s.addMeshModel(layer, madeModel(s, 30, 0)));
both("addMeshModel, loose", (s, layer) => s.addMeshModel(layer, madeModel(s, 12, 0), undefined, { loose: true }));
both("addMeshModel, textured parts", (s, layer) => s.addMeshModel(layer, madeModel(s, 20, 2)));
both("addMeshModel in a batch, after other changes", (s, layer) =>
  s.batch(() => {
    s.addColors(["#123456", "#abcdef"]);
    const made = s.addMeshModel(layer, madeModel(s, 15, 1));
    s.setObjectName(made.id, "Imported");
    return made;
  }),
);
both("addMeshModel, nothing to place", (s, layer) => s.addMeshModel(layer, { symbols: [], top: { parts: [flatFaces([[0, 0, 0]])] } }));
both("addMeshModel, a class it doesn't have", (s, layer) => s.addMeshModel(layer, { symbols: [], top: { parts: [flatFaces(madeFaces(r, 3))], classes: [999] } }));
both("addMeshModel, many small parts", (s, layer) => s.addMeshModel(layer, { symbols: [], top: { groups: [{ name: "g", parts: Array.from({ length: 2000 }, () => flatFaces(madeFaces(r, 3))) }] } }));
both("addObjects, every kind", (s, layer) => {
  const shapes: NewShape[] = [];
  for (let i = 0; i < 500; i++) {
    const x = r() * 100;
    const y = r() * 100;
    shapes.push(
      [
        { kind: "line", a: { x, y }, b: { x: x + 1, y } },
        { kind: "rect", x0: x, y0: y, x1: x + 2, y1: y + 3 },
        { kind: "polygon", points: [{ x, y }, { x: x + 1, y }, { x, y: y + 1 }], closed: i % 2 === 0 },
        { kind: "polyline", points: [{ x, y }, { x: x + 1, y: y + 2 }, { x: x + 3, y }], closed: false, smooth: true },
        { kind: "arc", center: { x, y }, radius: 2, startAngle: 0, sweepAngle: 360 },
        { kind: "text", at: { x, y }, text: `t${i}`, height: 3 },
      ][i % 6] as NewShape,
    );
  }
  const c = s.createClass("Lines");
  return s.addObjects(layer, shapes, shapes.map((_, i) => (i % 3 ? undefined : c)), shapes.map((_, i) => (i % 2 ? { penFore: i % 9 } : undefined)));
});
both("addObjects, a kind it doesn't make", (s, layer) => s.addObjects(layer, [{ kind: "nothing" } as unknown as NewShape]));
both("addMeshModel, 20,000 faces in 40 parts", (s, layer) => s.addMeshModel(layer, { symbols: [], top: { parts: Array.from({ length: 40 }, () => flatFaces(madeFaces(r, 500, 10))) } }));
if (big) both("addMeshModel, 100,000 faces in 1,000 parts", (s, layer) => s.addMeshModel(layer, { symbols: [], top: { parts: Array.from({ length: 1000 }, () => flatFaces(madeFaces(r, 100, 10))) } }));

// ---- the object index's plan lines --------------------------------------------------------------------------------
const MESH = 40;
const MESH_FACE = 41;
const CREASE = Math.cos((20 * Math.PI) / 180);

/** model.ts's meshPlanThrough as it was before meshPlanLines.ts (2026-12-14), frozen. */
function oldMeshPlanThrough(r: Rec, place: readonly number[] | null): Float64Array | null {
  const d = r.data;
  const n = d.length >= 0xd4 ? u32(d, 0xd0) : 0;
  let lines: Float64Array | null = null;
  if (n > 0 && 0xd4 + 28 * n <= d.length) {
    const at = (i: number): [number, number, number] => {
      const o = 0xd4 + 28 * i;
      const [x, y, z] = [f64(d, o), f64(d, o + 8), f64(d, o + 16)];
      if (!place) return [x, y, z];
      const m = place;
      return [x * m[0] + y * m[3] + z * m[6] + m[9], x * m[1] + y * m[4] + z * m[7] + m[10], x * m[2] + y * m[5] + z * m[8] + m[11]];
    };
    const places = new Map<string, number>();
    const placeOf = (i: number): number => {
      const [x, y, z] = at(i);
      const key = `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
      const known = places.get(key);
      if (known !== undefined) return known;
      places.set(key, i);
      return i;
    };
    const sides = new Map<string, { p: number; q: number; normals: [number, number, number][] }>();
    for (const f of r.children) {
      if (f.type !== MESH_FACE || f.data.length < 0xce) continue;
      const k = u16(f.data, 0xcc);
      if (k < 3 || 0xce + 4 * k > f.data.length) continue;
      const stored: number[] = [];
      for (let i = 0; i < k; i++) stored.push(u32(f.data, 0xce + 4 * i) - 1);
      if (stored.some((c) => c < 0 || c >= n)) continue;
      const corners = stored.map(placeOf);
      let [nx, ny, nz] = [0, 0, 0];
      for (let i = 0; i < k; i++) {
        const [a, b] = [at(corners[i]), at(corners[(i + 1) % k])];
        nx += (a[1] - b[1]) * (a[2] + b[2]);
        ny += (a[2] - b[2]) * (a[0] + b[0]);
        nz += (a[0] - b[0]) * (a[1] + b[1]);
      }
      const size = Math.hypot(nx, ny, nz) || 1;
      const normal: [number, number, number] = [nx / size, ny / size, nz / size];
      for (let i = 0; i < k; i++) {
        const [p, q] = [corners[i], corners[(i + 1) % k]];
        if (p === q) continue;
        const key = p < q ? `${p},${q}` : `${q},${p}`;
        const side = sides.get(key);
        if (side) side.normals.push(normal);
        else sides.set(key, { p, q, normals: [normal] });
      }
    }
    const ends: number[] = [];
    for (const { p, q, normals } of sides.values()) {
      if (normals.length === 2) {
        const [a, b] = normals;
        const sharp = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) < CREASE;
        if (!sharp && a[2] * b[2] > 0) continue;
      }
      const [from, to] = [at(p), at(q)];
      ends.push(from[0], from[1], to[0], to[1]);
    }
    lines = Float64Array.from(ends);
  }
  return lines;
}

const sameLines = (a: Float64Array | null, b: Float64Array | null): boolean => (a === null || b === null ? a === b : a.length === b.length && a.every((v, i) => Object.is(v, b[i])));
const PLACES: (readonly number[] | null)[] = [null, [0, 1, 0, -1, 0, 0, 0, 0, 1, 10, 20, 30], [1, 0, 0, 0, 0.6, 0.8, 0, -0.8, 0.6, 0, 0, 0], [2, 0, 0, 0, 2, 0, 0, 0, -1, 1e6, 0, 0]];

/** Every mesh of a drawing: its plan lines as before, placed four ways, and meshShowsInPlan with and without its memo. */
function planLines(what: string, s: EditSession): void {
  let meshes = 0;
  let bad = 0;
  const memo = new Map<Rec, boolean>();
  for (const rec of recsOf(s)) {
    if (rec.type !== MESH) continue;
    meshes++;
    for (const p of PLACES) if (!sameLines(oldMeshPlanThrough(rec, p), meshPlanThrough(rec, p))) bad++;
    if (meshShowsInPlan(rec) !== meshShowsInPlan(rec, memo)) bad++;
  }
  check(bad === 0, `${what}: ${bad} meshes' plan lines differ`);
  console.log(`ok   ${what}: plan lines of ${meshes} meshes, as before`);
}

// broken meshes: vertex counts past the record, corners out of range, NaN and -0 vertices
{
  const s = both("addMeshes, for broken plan lines", (s, layer) => s.addMeshes(layer, [madeFaces(r, 300), madeFaces(r, 40, 0.0004)]));
  const meshes = recsOf(s).filter((x) => x.type === MESH);
  let bad = 0;
  for (let t = 0; t < 300; t++) {
    const m = meshes[t % meshes.length];
    const rr = rng(t + 99);
    const copy = { type: MESH, data: m.data.slice(), children: m.children.map((c) => ({ type: c.type, data: c.data.slice() })) } as unknown as Rec;
    const d = copy.data;
    const nv = u32(d, 0xd0);
    for (let k = 0; k < 4; k++) {
      const at = 0xd4 + 28 * Math.floor(rr() * nv) + 8 * Math.floor(rr() * 3);
      new DataView(d.buffer).setFloat64(at, [NaN, -0, Infinity, 1e300, 0.0004999, -0.0005][Math.floor(rr() * 6)], true);
    }
    const f = copy.children[Math.floor(rr() * copy.children.length)];
    if (f.data.length > 0xd2 && rr() < 0.5) new DataView(f.data.buffer).setUint32(0xce, [0, nv + 1, 2 ** 32 - 1][Math.floor(rr() * 3)], true);
    if (rr() < 0.1) new DataView(d.buffer).setUint32(0xd0, nv + 5, true);
    for (const p of PLACES) if (!sameLines(oldMeshPlanThrough(copy, p), meshPlanThrough(copy, p))) bad++;
  }
  check(bad === 0, `plan lines of broken meshes: ${bad} differ`);
  console.log("ok   plan lines of 300 broken meshes, as before");
  planLines("addMeshes", s);
}
planLines("addMeshModel", both("addMeshModel, for plan lines", (s, layer) => s.addMeshModel(layer, madeModel(s, 40, 1))));

// public Vectorworks samples with meshes (never committed), their plan lines as before
const SAMPLES = join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
let samples = 0;
try {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : /\.vwx$/i.test(n) ? [join(dir, n)] : []));
  for (const file of walk(SAMPLES)) {
    if (statSync(file).size > 40e6) continue;
    let s: EditSession;
    try {
      s = openVwx(new Uint8Array(readFileSync(file)), "sample.vwx");
    } catch {
      continue;
    }
    if (!recsOf(s).some((x) => x.type === MESH)) continue;
    samples++;
    planLines(`public sample ${samples}`, s);
  }
} catch {
  console.log("(no public samples here)");
}

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
