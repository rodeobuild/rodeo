// Checks the Allplan reader under Node. Run from web/:
//   npx tsx src/import/allplan.check.ts
//   ALLPLAN_SAMPLES=<folder of .ndw files> npx tsx src/import/allplan.check.ts   (also reads real files)
// Each drawing file is built here, in memory, as the specification lays it out (pages of 32,760 bytes,
// 40-byte record headers) and as Allplan 2027 does (pages of 65,528 bytes, a 16-byte id in each record
// header, a page table naming the name and element pages). The cases are the Open BIM Suite's own tests
// of the reader this one is ported from: prisms and explicit bodies with holes, containers, attribute
// blocks, padding, clip volumes, resynchronising past damage, element records linked by key, macros
// placed moved, turned and mirrored, 2D lines; and Rodeo's model of them, through the converter too.
// Allplan's public 2027 template project (Allplan_IBD_Basic_Planungsdaten_2027.zip, on
// autoupdate.allplan.com) has 448 drawing files to point ALLPLAN_SAMPLES at.

import "../convert/node.ts";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { allplanModel, ARC_CLASS, AUXILIARY_CLASS, LINE_CLASS, MACRO_CLASS, parseAllplan, readAllplan, TEXT_CLASS, type AllplanBody, type AllplanDrawing } from "@rodeo.build/allplan/read";
import { treeFaces, unfoldTree, facesOf } from "@rodeo.build/format";
import { type MeshFile } from "@rodeo.build/vwx/meshFile";
import type { ColourTable } from "@rodeo.build/allplan/allplanColours";
import { ALLPLAN_2027, builders, IDENTITY, MOVE, put, SPEC, TURN, u16, u32, type V3 } from "./allplan.fixture.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** Whether `f` throws an Error whose message has `text`. */
function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

/** Runs `f` on damaged input: fine when it returns or refuses with a reason of its own, not when it trips over the bytes. */
function survives(f: () => unknown): boolean {
  try {
    f();
    return true;
  } catch (e) {
    return e instanceof Error && e.constructor === Error && e.message !== "short record";
  }
}

const same = (a: readonly unknown[], b: readonly unknown[]): boolean => JSON.stringify(a) === JSON.stringify(b);

// ---- damage ----------------------------------------------------------------------------------------------

/** A small xorshift generator, so the damage is the same every run. */
function xorshift(seed: bigint): () => number {
  let s = seed;
  const mask = (1n << 64n) - 1n;
  return () => {
    s ^= (s << 13n) & mask;
    s ^= s >> 7n;
    s ^= (s << 17n) & mask;
    return Number(s & 0xffffffffn);
  };
}

// ---- geometry of what was read --------------------------------------------------------------------------

/** The corners of a face, a run of x, y, z. */
const cornersOf = (face: readonly number[]): V3[] => Array.from({ length: face.length / 3 }, (_, i): V3 => [face[3 * i], face[3 * i + 1], face[3 * i + 2]]);
/** A face's normal times twice its area (Newell's method). */
function newell(face: readonly number[]): V3 {
  const c = cornersOf(face);
  const n: V3 = [0, 0, 0];
  c.forEach((a, i) => {
    const b = c[(i + 1) % c.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  });
  return n;
}
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const centre = (faces: readonly (readonly number[])[]): V3 => {
  const all = faces.flatMap(cornersOf);
  return [0, 1, 2].map((k) => all.reduce((s, p) => s + p[k], 0) / all.length) as V3;
};
/** Every face of a convex body faces away from its middle. */
function outward(faces: readonly (readonly number[])[]): boolean {
  const mid = centre(faces);
  return faces.every((f) => {
    const c = centre([f]);
    return dot(newell(f), [c[0] - mid[0], c[1] - mid[1], c[2] - mid[2]]) > 0;
  });
}
function extent(faces: readonly (readonly number[])[]): { lo: V3; hi: V3 } {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of faces.flatMap(cornersOf))
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p[k]);
      hi[k] = Math.max(hi[k], p[k]);
    }
  return { lo, hi };
}
const near3 = (a: V3, b: V3, tol = 1e-6): boolean => a.every((v, k) => Math.abs(v - b[k]) <= tol);
const extentIs = (faces: readonly (readonly number[])[], lo: V3, hi: V3): boolean => {
  const e = extent(faces);
  return near3(e.lo, lo) && near3(e.hi, hi);
};
const show = (faces: readonly (readonly number[])[]): string => {
  const e = extent(faces);
  return `${e.lo.join(", ")} to ${e.hi.join(", ")}`;
};
/** Area of a body's faces. */
const area = (b: AllplanBody): number => b.faces.reduce((s, f) => s + Math.hypot(...newell(f)) / 2, 0);

// ---- the cases, in each layout --------------------------------------------------------------------------

for (const L of [SPEC, ALLPLAN_2027]) {
  const B = builders(L);
  const tag = `${L.name}:`;

  // the header, the name and the bodies
  {
    const d = readAllplan(B.file(3, "Ground floor plan", B.sampleStream()));
    check(d.name === "Ground floor plan" && d.pages === 3 && d.version === L.version, `${tag} reads the name "${d.name}", ${d.pages} pages, layout ${d.version}`);
    check(d.bodies.length === 4 && d.skippedClip === 1 && d.skippedUnreadable === 0, `${tag} 4 bodies past a container, an attribute block, padding, a 0x62 and a 2D record, garbage; the clip volume left out (${d.bodies.length}, ${d.skippedClip}, ${d.skippedUnreadable})`);
    const rows = d.bodies.map((b) => [b.auxiliary, b.kind, b.triangles]);
    check(
      same(rows, [
        [false, 1, 12],
        [false, 4, 8],
        [true, 1, 12],
        [false, 1, 12],
      ]),
      `${tag} the bodies' kinds and triangles ${JSON.stringify(rows)}`,
    );
    check(d.bodies[0].offset === B.STREAM_START + B.H, `${tag} a body's offset is where its record starts in the file, past the container's header (${d.bodies[0].offset})`);
    check(
      d.bodies.every((b) => b.box !== null && extentIs(b.faces, b.box.lo, b.box.hi)),
      `${tag} every body fills the box its record stores`,
    );

    const model = allplanModel(d);
    const parts = model.tree!.top.parts;
    const visible = parts.filter((p) => p.tag !== AUXILIARY_CLASS).flatMap((p) => facesOf(p));
    const auxiliary = parts.filter((p) => p.tag === AUXILIARY_CLASS).flatMap((p) => facesOf(p));
    check(
      same(
        model.tags!.map((t) => t.name),
        ["Other", LINE_CLASS, AUXILIARY_CLASS],
      ) && same(model.hiddenTags ?? [], [AUXILIARY_CLASS]),
      `${tag} bodies not linked to an element are Other, the stream's 0x82 record a 2D line; the auxiliary class comes in hidden`,
    );
    check(extentIs(visible, [0, 0, -300], [11000, 5500, 5000]), `${tag} the visible bodies stand where the file puts them, in mm (${show(visible)})`);
    check(extentIs(auxiliary, [2000, 0, 0], [3000, 200, 2000]), `${tag} the auxiliary body too (${show(auxiliary)})`);
    check(model.title === "Ground floor plan" && model.frame?.mm === 1 && model.frame.yUp === false, `${tag} the model is titled by the drawing file, millimetres, z up`);
    check(model.skipped["clip volume"] === 1, `${tag} the clip volume is counted among what was left out`);
  }

  // bodies face outwards, by signed volume
  {
    const ring = [
      [0, 0],
      [0, 500],
      [500, 500],
      [500, 0],
    ];
    const clockwise = [...ring.map((p): V3 => [p[0], p[1], 0]), ...ring.map((p): V3 => [p[0], p[1], 800])];
    const cube = [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [0, 1, 0],
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ].map((p) => p.map((c) => 4000 + 1000 * c) as V3);
    const inward = [
      [1, 2, 3, 4],
      [5, 8, 7, 6],
      [1, 5, 6, 2],
      [4, 3, 7, 8],
      [1, 4, 8, 5],
      [2, 6, 7, 3],
    ];
    const s = [
      ...B.prism(0, 0x0301, [0, 0, 0], [1000, 200, 3000]),
      ...B.body({ flags1: 0, kind: 0, form: 0x0301, v: -8, e: 12, f: 6, translate: [0, 0, 0], vertices: clockwise, topology: [] }),
      ...B.explicitBody(
        cube,
        inward.map((f) => [f]),
      ),
    ];
    const d = readAllplan(B.file(3, "Boxes", s));
    check(d.bodies.length === 3 && d.bodies.every((b) => b.triangles === 12 && outward(b.faces)), `${tag} a counter-clockwise prism, a clockwise one and an inward-wound explicit cube all face outwards`);
  }

  // kind 0 prisms and column-major matrices
  {
    const kind0 = B.placedBox(0, 0x0301, IDENTITY);
    const turned = B.placedBox(1, 0x0301, [0, 1, 0, -1, 0, 0, 0, 0, 1, 5000, 0, 100]);
    const unknown = B.placedBox(0, 0x0401, IDENTITY);
    const d = readAllplan(B.file(3, "Kind 0", [...kind0, ...turned, ...unknown]));
    check(kind0.length === B.H + 8 * 48, `${tag} a kind 0 body has no 8 constant bytes (${kind0.length} bytes)`);
    check(d.bodies.length === 2 && d.skippedUnreadable === 1, `${tag} a kind 0 body of an unknown form is left out as unreadable`);
    check(d.bodies[0].kind === 0 && d.bodies[0].triangles === 12 && extentIs(d.bodies[0].faces, [0, 0, 0], [1000, 200, 3000]), `${tag} the kind 0 prism (${show(d.bodies[0].faces)})`);
    check(extentIs(d.bodies[1].faces, [4800, 0, 100], [5000, 1000, 3100]), `${tag} turned 90° about z by a column-major matrix: x' = −y + tx (${show(d.bodies[1].faces)})`);
    check(outward(d.bodies[0].faces) && outward(d.bodies[1].faces), `${tag} both face outwards`);
  }

  // a header with low bits in byte 0 is no record
  {
    const a = B.prism(0, 0x0301, [0, 0, 0], [1000, 200, 3000]);
    const bad = B.prism(0, 0x0301, [2000, 0, 0], [3000, 200, 3000]);
    bad[0] = 0x7b;
    const c = B.prism(0, 0x0301, [4000, 0, 0], [5000, 200, 3000]);
    const d = readAllplan(B.file(3, "Low bits", [...a, ...bad, ...c]));
    check(
      same(
        d.bodies.map((b) => b.offset),
        [B.STREAM_START, B.STREAM_START + a.length + bad.length],
      ),
      `${tag} a body whose byte 0 has low bits set is skipped, the next found again`,
    );
  }

  // a plate's hole is left open
  {
    const d = readAllplan(B.file(3, "Plate", B.plateWithHole([0, 0, 0])));
    const b = d.bodies[0];
    check(Math.abs(area(b) - 750_000) < 1e-6, `${tag} a face with a hole covers 1000² − 500² mm² (${area(b)})`);
    check(
      b.faces.every((f) => cornersOf(f).every((p) => p[0] < 1e6)),
      `${tag} a kind 4 body's vertex slot 0 isn't used`,
    );
  }

  // an empty drawing file, and files that aren't drawing files
  {
    const d = readAllplan(B.file(2, "QUICKSTART", []));
    check(d.name === "QUICKSTART" && d.pages === 2 && d.bodies.length === 0, `${tag} an empty drawing file has no bodies`);
    check(
      throwsWith(() => allplanModel(d), "no 3D bodies"),
      `${tag} and says so when opened`,
    );
    const layout = B.file(3, "Layout", []);
    layout[2] = 0;
    check(
      throwsWith(() => readAllplan(layout), "layout (.npl)"),
      `${tag} a layout is refused as one`,
    );
  }

  // element records linked by key (§8)
  {
    const q = [2.75, 0.24, 9.0, 2.16, 5.94];
    const at = (i: number): number[] => B.prism(0, 0x0301, [1000 * i, 0, 0], [1000 * i + 500, 200, 3000]);
    const s: number[] = [];
    const offsets: number[] = [];
    const add = (record: number[], isBody = false): void => {
      if (isBody) offsets.push(B.STREAM_START + s.length);
      s.push(...record);
    };
    const fill = (v: number): number[] => [v, v, v, v, v];
    // 0: element before its body; the name is a catalogue code
    add(B.element([1, 1], true, "WA-RFC\\", q, [0x01, 0x01], 36));
    add(B.keyed(at(0), [1, 1]), true);
    // 1: body in a container, element after it
    const second = B.keyed(at(1), [2, 1]);
    s.push(...B.header(0x64, 0, 0, second.length / 8));
    add(second, true);
    add(B.element([2, 1], true, "Floor", fill(0.3), [0x01, 0x04], 36));
    // 2: two element records with one key: the first wins
    add(B.keyed(at(2), [3, 1]), true);
    add(B.element([3, 1], true, "First", fill(0.1), [0x01, 0x47], 36));
    add(B.element([3, 1], true, "Second", fill(0.2), [0x01, 0x01], 36));
    // 3: element without '||||': not linked
    add(B.keyed(at(3), [4, 1]), true);
    add(B.element([4, 1], false, "No data", fill(0.4), [0x01, 0x01], 36));
    // 4: element too short for the type: name and quantities only
    add(B.keyed(at(4), [5, 1]), true);
    add(B.element([5, 1], true, "Short", fill(0.5), [0x01, 0x01], 18));
    // 5: no element with this key
    add(B.keyed(at(5), [6, 1]), true);
    // 6: auxiliary window opening
    add(B.keyed(B.prism(1, 0x0301, [6000, 0, 900], [6500, 200, 2100]), [7, 1]), true);
    add(B.element([7, 1], true, "Window", fill(1.2), [0x59, 0x17], 36));
    // 7: a type code not in the table
    add(B.keyed(at(7), [8, 1]), true);
    add(B.element([8, 1], true, "", fill(0), [0x77, 0x01], 36));
    // 8: same u32 as element 0 but another u16: not linked
    add(B.keyed(at(8), [1, 2]), true);
    // 9: a first record without data doesn't count; a later one with data does
    add(B.element([9, 1], false, "No data", fill(0.9), [0x01, 0x01], 36));
    add(B.keyed(at(9), [9, 1]), true);
    add(B.element([9, 1], true, "Later", fill(0.6), [0x01, 0x06], 36));
    // 10: u32 at 24 = 0 is no key: neither the element record nor the body takes part
    add(B.element([0, 5], true, "No key", fill(0.7), [0x01, 0x01], 36));
    add(B.keyed(at(10), [0, 5]), true);

    const d = readAllplan(B.file(3, "Elements", s));
    check(
      same(
        d.bodies.map((b) => b.offset),
        offsets,
      ),
      `${tag} 11 bodies among element records`,
    );
    const elementOf = (i: number) => (d.bodies[i].element === null ? null : d.elements[d.bodies[i].element!]);
    const linked = d.bodies.map((_, i) => elementOf(i) !== null);
    check(same(linked, [true, true, true, false, true, false, true, true, false, true, false]), `${tag} bodies link to the first element record with data of their key ${JSON.stringify(linked)}`);
    const wall = elementOf(0)!;
    check(wall.name === "WA-RFC" && same(wall.quantities, q) && same(wall.typeCode ?? [], [1, 1]), `${tag} a catalogue name loses its \\, quantities and type code read`);
    check(elementOf(2)?.name === "First" && elementOf(9)?.name === "Later" && d.elements.every((e) => e.name !== "No key"), `${tag} the first of two records wins; a record without data doesn't count; key 0 is no key`);
    const short = elementOf(4)!;
    check(short.name === "Short" && short.typeCode === null, `${tag} a record too short for its type mark has none`);

    const model = allplanModel(d);
    const byTag = new Map<string, string[]>();
    for (const p of model.tree!.top.parts) byTag.set(p.tag!, [...(byTag.get(p.tag!) ?? []), p.name]);
    const rows = [...byTag].map(([t, names]) => [t, names.length]);
    check(
      same(
        model.tags!.map((t) => t.name),
        ["Walls", "Slabs", "Beams", "Stairs", "Other", AUXILIARY_CLASS],
      ) &&
        same(rows.sort(), [
          ["Auxiliary bodies", 1],
          ["Beams", 1],
          ["Other", 6],
          ["Slabs", 1],
          ["Stairs", 1],
          ["Walls", 1],
        ]),
      `${tag} bodies go in a class per element type's category ${JSON.stringify(rows)}`,
    );
    check(
      same(byTag.get("Walls")!, ["WA-RFC"]) && same(byTag.get(AUXILIARY_CLASS)!, ["Window"]) && byTag.get("Other")!.includes("Element 77 01") === false && byTag.get("Other")!.includes(""),
      `${tag} parts are named by their element ${JSON.stringify(byTag.get("Other"))}`,
    );
  }

  // macros: read once, placed moved, turned and mirrored (§9)
  {
    const { stream, placements } = B.macroStream();
    const d = readAllplan(B.file(3, "Macros", stream));
    const placed = d.placements.map((p) => (typeof p.placed === "object" ? p.placed.macro : p.placed));
    check(same(placed, [0, 0, 0, "unknown macro", "without 3D", 0, "unreadable"]), `${tag} placements resolve to their macro, or say why not ${JSON.stringify(placed)}`);
    check(
      same(
        d.placements.map((p) => p.offset),
        placements,
      ),
      `${tag} placements' offsets`,
    );
    const chair = d.macros[0];
    const kinds = chair?.bodies.map((b) => [b.kind, b.open, b.auxiliary, b.triangles]);
    check(
      d.macros.length === 1 &&
        chair.number === 7 &&
        chair.name === "Stuhl" &&
        same(kinds, [
          [1, false, false, 12],
          [0, true, false, 1],
          [1, false, true, 12],
        ]),
      `${tag} one definition read, its 3D representation only, not the later duplicate ${JSON.stringify(kinds)}`,
    );
    const surface = d.bodies[0];
    const n = newell(surface.faces[0]);
    const k = Math.hypot(...n);
    check(d.bodies.length === 1 && surface.open && near3([n[0] / k, n[1] / k, n[2] / k], [-1 / Math.sqrt(3), 1 / Math.sqrt(3), 1 / Math.sqrt(3)], 1e-9), `${tag} an open surface keeps the direction of its loop`);

    const model = allplanModel(d);
    const tree = model.tree!;
    const instances = tree.top.instances;
    check(tree.symbols.length === 1 && tree.symbols[0].name === "Stuhl" && tree.symbols[0].content.parts.length === 3, `${tag} the macro is one symbol of its 3 bodies`);
    check(
      same(
        instances.map((i) => i.name),
        ["Chair", "Stuhl", "Mirrored chair", "ID-WD"],
      ) && instances.every((i) => i.tag === MACRO_CLASS && i.symbol === 0),
      `${tag} placed 4 times, each named by its placement or else its macro, in the Macros class`,
    );
    check(
      same(
        tree.symbols[0].content.parts.map((p) => p.tag),
        [MACRO_CLASS, MACRO_CLASS, AUXILIARY_CLASS],
      ),
      `${tag} the macro's opening is an auxiliary body`,
    );
    // the placed parts: the drawing's own surface first, then each instance's three
    const unfolded = unfoldTree(tree);
    const box = (i: number) => facesOf(unfolded[1 + 3 * i]);
    check(extentIs(box(0), [10000, 0, 0], [11000, 200, 3000]) && outward(box(0)), `${tag} moved (${show(box(0))})`);
    check(extentIs(box(1), [-200, 5000, 0], [0, 6000, 3000]) && outward(box(1)), `${tag} turned 90° about z (${show(box(1))})`);
    check(extentIs(box(2), [19000, 0, 0], [20000, 200, 3000]) && outward(box(2)), `${tag} mirrored, still facing outwards (${show(box(2))})`);
    check(
      model.skipped["placement of an unknown macro"] === 1 && model.skipped["macro placement without 3D"] === 1 && model.skipped["unreadable macro placement"] === 1,
      `${tag} the placements not placed are counted ${JSON.stringify(model.skipped)}`,
    );
  }

  // top-level copies of a placed macro's bodies, as Allplan 2027 writes them before the definition with no key
  {
    const box = B.prism(0, 0x0301, [0, 0, 0], [1000, 200, 3000]);
    const leg = B.prism(0, 0x0301, [0, 0, 0], [50, 50, 400]);
    const copy = (record: number[]): number[] => {
      const r = record.slice();
      r[0] = 0x78;
      put(r, 32, u32(4));
      return r;
    };
    const placedTwice = [...copy(box), ...copy(leg), ...B.definition(1, "Koordinationskörper", [B.representation(true, [...box, ...leg])]), ...B.placement(1, "", MOVE), ...B.placement(1, "", TURN)];
    const d = readAllplan(B.file(3, "Copies", placedTwice));
    const model = allplanModel(d);
    check(d.bodies.length === 0 && d.macroCopies === 2 && model.tree!.top.parts.length === 0 && model.tree!.top.instances.length === 2, `${tag} a placed macro's copies at the top level are left out: its placements draw it (${d.bodies.length} bodies, ${d.macroCopies} copies)`);
    const keyedCopy = readAllplan(B.file(3, "Keyed", [...B.keyed(copy(box), [3, 1]), ...B.definition(1, "M", [B.representation(true, box)]), ...B.placement(1, "", MOVE)]));
    const unplaced = readAllplan(B.file(3, "Unplaced", [...copy(box), ...B.definition(1, "M", [B.representation(true, box)])]));
    check(keyedCopy.bodies.length === 1 && unplaced.bodies.length === 1 && unplaced.macroCopies === 0, `${tag} a body of an element (with a key), or a copy of a macro never placed, stays`);
  }

  // a large macro is read once and placed quickly
  {
    const nested: number[] = [];
    for (let i = 0; i < 1320; i++) {
      const x = (i % 60) * 100;
      const y = Math.floor(i / 60) * 100;
      nested.push(...B.prism(0, 0x0301, [x, y, 0], [x + 50, y + 50, 400]));
    }
    const s = B.definition(42, "Shelf", [B.representation(true, nested)]);
    for (let i = 0; i < 25; i++) s.push(...B.placement(42, "Shelf", [1, 0, 0, 0, 1, 0, 0, 0, 1, 10000 * i, 0, 0]));
    const data = B.file(Math.ceil(s.length / B.PAGE) + 2, "Large macro", s);
    const started = performance.now();
    const model = parseAllplan(data);
    const ms = performance.now() - started;
    const tree = model.tree!;
    check(tree.symbols.length === 1 && tree.symbols[0].content.parts.length === 1320 && tree.top.instances.length === 25 && treeFaces(tree) === 1320 * 6, `${tag} one macro of 1320 boxes, placed 25 times, is one symbol (${tree.symbols[0]?.content.parts.length} parts, ${tree.top.instances.length} instances)`);
    check(ms < 2000, `${tag} read in ${ms.toFixed(0)} ms`);
  }

  // inside a macro, byte 0 of a header isn't checked (§9.1)
  {
    const boxed = B.prism(0, 0x0301, [0, 0, 0], [1000, 200, 3000]);
    boxed[0] = 0x7a;
    const container = B.header(0x64, 0, 0, boxed.length / 8);
    container[0] = 0x7e;
    const triangle = B.openTriangle(0, [
      [0, 0, 0],
      [500, 0, 0],
      [0, 500, 0],
    ]);
    triangle[0] = 0x7e;
    const threeD = B.representation(true, [...container, ...boxed, ...triangle]);
    threeD[0] = 0x7e;
    const d = readAllplan(B.file(3, "Low bits in macros", [...B.definition(5, "Cupboard", [threeD]), ...B.placement(5, "Hall cupboard", MOVE)]));
    const bodies = d.macros[0]?.bodies.map((b) => [b.kind, b.triangles]);
    check(
      typeof d.placements[0]?.placed === "object" &&
        same(bodies ?? [], [
          [1, 12],
          [0, 1],
        ]) &&
        d.bodies.length === 0,
      `${tag} nested records with low bits in byte 0 are read in a macro ${JSON.stringify(bodies)}`,
    );
    const alone = B.prism(0, 0x0301, [0, 0, 0], [1000, 200, 3000]);
    alone[0] = 0x7a;
    check(readAllplan(B.file(3, "Low bits", alone)).bodies.length === 0, `${tag} but not in the drawing's own stream`);
  }

  // 2D lines (§12.1)
  {
    const s = [
      ...B.keyed(B.prism(0, 0x0301, [0, 0, 0], [1000, 200, 3000]), [5, 1]),
      ...B.lineRecord(
        [
          [0, 0],
          [1000, 0],
        ],
        [0, 0],
      ),
      ...B.lineRecord(
        [
          [0, 1000],
          [1000, 1000],
          [1000, 2000],
        ],
        [0, 0],
      ),
      // the plan outline of the body: not drawn
      ...B.lineRecord(
        [
          [0, 200],
          [1000, 200],
        ],
        [5, 1],
      ),
      // a key without a 3D body: drawn
      ...B.lineRecord(
        [
          [0, 3000],
          [0, 4000],
        ],
        [6, 1],
      ),
      // not finite, too far out: unreadable
      ...B.lineRecord(
        [
          [NaN, 0],
          [1, 0],
        ],
        [0, 0],
      ),
      ...B.lineRecord(
        [
          [2e7, 0],
          [1, 0],
        ],
        [0, 0],
      ),
      // a polyline of one point (Allplan 2027 writes many): no line, and not counted
      ...B.lineRecord([[5, 5]], [0, 0]),
      // a closed polyline
      ...B.lineRecord(
        [
          [0, 0],
          [100, 0],
          [100, 100],
          [0, 0],
        ],
        [0, 0],
      ),
    ];
    const three = B.lineRecord(
      [
        [0, 0],
        [1, 0],
        [2, 0],
      ],
      [0, 0],
    );
    three[4] = 0x82;
    // stale data at the end of the stream (byte 0 & 7 ≠ 0): no record
    const stale = B.lineRecord(
      [
        [0, 5000],
        [1000, 5000],
      ],
      [0, 0],
    );
    stale[0] = 0x7b;
    const d = readAllplan(B.file(3, "Plan", [...s, ...three, ...stale]));
    const rows = d.lines.map((l) => [l.class, l.points.length]);
    check(
      same(rows, [
        [0x82, 2],
        [0x84, 3],
        [0x82, 2],
        [0x84, 4],
      ]) &&
        d.linesWith3d === 1 &&
        d.linesUnreadable === 3,
      `${tag} 2D lines drawn, the plan of a 3D element and unreadable ones left out ${JSON.stringify(rows)} ${d.linesWith3d} ${d.linesUnreadable}`,
    );
    const model = allplanModel(d);
    const shapes = model.tree!.top.shapes ?? [];
    const kinds = shapes.map((s) => (s.shape.kind === "polyline" ? `polyline${s.shape.closed ? " closed" : ""} ${s.shape.points.length}` : s.shape.kind));
    check(same(kinds, ["line", "polyline 3", "line", "polyline closed 3"]) && shapes.every((s) => s.tag === LINE_CLASS), `${tag} as lines and polylines in the 2D lines class ${JSON.stringify(kinds)}`);
    check(model.skipped["unreadable 2D line"] === 3, `${tag} unreadable lines are counted`);
    const only = parseAllplan(
      B.file(
        3,
        "Plot",
        B.lineRecord(
          [
            [0, 0],
            [5000, 0],
          ],
          [0, 0],
        ),
      ),
    );
    check(only.tags?.length === 1 && only.tags[0].name === LINE_CLASS, `${tag} a drawing file of 2D lines alone opens`);
  }

  // arcs (§12.2) and texts (§12.3): read into the drawing, drawn as arc and text shapes
  {
    // the records of a file, in order
    const filed = (...recs: number[][]): Uint8Array => B.file(3, "Plot", recs.flat());
    const d = readAllplan(
      filed(
        B.arcRecord([1000, 2000], Math.PI / 2, 300, [0, 0]),
        B.textRecord([0, 0, 2000, 500], [100, 110], "Ansicht Nord", [0, 0], 30),
        B.textRecord([0, 1000, 800, 1500], [400, 1250], "A", [0, 0], 30, 25),
      ),
    );
    const a = d.arcs[0];
    check(d.arcs.length === 1 && a.center[0] === 1000 && a.center[1] === 2000 && a.radius === 300 && Math.abs(a.startAngle - Math.PI / 2) < 1e-12, `${tag} an arc reads its centre, radius and start angle`);
    const t = d.texts[0];
    check(d.texts.length === 2 && t.text === "Ansicht Nord" && t.at[0] === 100 && t.at[1] === 110 && t.frame.x0 === 0 && t.frame.y1 === 500 && t.size === 30 && t.found === "field", `${tag} a text reads its string (not the measure before it), anchor, frame and size ${JSON.stringify(t?.text)}`);
    check(d.texts[1]?.text === "A" && d.texts[1].charWidth === 25, `${tag} a one-letter text is read from its field, with its character width (${JSON.stringify(d.texts[1]?.text)})`);
    const m = allplanModel(d);
    const arcs = (m.tree!.top.shapes ?? []).filter((s) => s.tag === ARC_CLASS).map((s) => s.shape);
    const texts = (m.tree!.top.shapes ?? []).filter((s) => s.tag === TEXT_CLASS).map((s) => s.shape);
    check(
      arcs.length === 1 && arcs[0].kind === "arc" && arcs[0].center.x === 1000 && arcs[0].center.y === 2000 && arcs[0].radius === 300 && Math.abs(arcs[0].startAngle - 90) < 1e-9 && arcs[0].sweepAngle === 90,
      `${tag} the arc is drawn in the arcs class, from 90 degrees, a quarter turn`,
    );
    const [t0, t1] = texts;
    check(texts.length === 2 && t0.kind === "text" && t0.text === "Ansicht Nord" && t0.height === 300 && t0.at.x === 100 && t0.hAlign === 1 && t0.vAlign === 4, `${tag} the text is drawn in the texts class, at its anchor (left, on its baseline), 3/5 of its frame high`);
    check(t1?.kind === "text" && t1.hAlign === 2 && t1.vAlign === 3 && t1.height === 300, `${tag} a text anchored at its frame's middle is centred both ways`);
    check(m.tags?.some((x) => x.name === ARC_CLASS) === true && m.tags?.some((x) => x.name === TEXT_CLASS) === true, `${tag} both classes are listed`);
    // what isn't read is counted: an elliptical arc, and a 0x8c with no readable string
    const bad = readAllplan(filed(B.arcRecord([0, 0], 0, 300, [0, 0], 200), B.textRecord([0, 0, 10, 10], [1, 1], "", [0, 0]), B.lineRecord([[0, 0], [1000, 0]], [0, 0])));
    check(bad.arcs.length === 0 && bad.arcsUnreadable === 1 && bad.texts.length === 0 && bad.textsUnreadable === 1, `${tag} an elliptical arc and a text with no string are counted, not drawn`);
    // an arc or text of a 3D element's plan is left out, as its lines are
    const linked = readAllplan(filed(B.keyed(B.prism(0, 0x0301, [0, 0, 0], [1000, 200, 3000]), [5, 1]), B.arcRecord([0, 0], 0, 100, [5, 1]), B.textRecord([0, 0, 10, 10], [1, 1], "Plan", [5, 1])));
    check(linked.arcs.length === 0 && linked.texts.length === 0 && linked.arcsWith3d === 1 && linked.textsWith3d === 1, `${tag} an arc and a text of a 3D element are left out and counted`);
    // a drawing file of arcs and texts alone opens
    const alone = parseAllplan(filed(B.arcRecord([0, 0], 0, 100, [0, 0]), B.textRecord([0, 0, 10, 10], [1, 1], "Plan", [0, 0])));
    check(alone.tags?.length === 2, `${tag} a drawing file of arcs and texts alone opens`);
  }

  // damaged files: refused or read, never tripped over
  {
    const stream = B.sampleStream();
    const data = B.file(3, "Ground floor plan", stream);
    const end = B.STREAM_START + stream.length;
    const cuts = [...Array.from({ length: 64 }, (_, i) => i), ...Array.from({ length: 22 }, (_, i) => 12 + B.PAGE + 7 * i), ...Array.from({ length: Math.ceil((end + 16 - (B.STREAM_START - 8)) / 3) }, (_, i) => B.STREAM_START - 8 + 3 * i)];
    check(
      cuts.every((cut) => survives(() => parseAllplan(data.subarray(0, Math.min(cut, data.length))))),
      `${tag} ${cuts.length} truncations`,
    );
    const next = xorshift(0x2545f4914f6cdd1dn);
    let fine = true;
    for (let round = 0; round < 200; round++) {
      const fuzz = data.slice();
      for (let i = 0; i < 1 + (round % 40); i++) fuzz[B.STREAM_START + (next() % (end - B.STREAM_START))] = next() & 255;
      fine &&= survives(() => parseAllplan(fuzz));
    }
    check(fine, `${tag} 200 files with random bytes in the stream`);
    const long = data.slice(0, B.STREAM_START + 200);
    long.set(u16(0xfffe), 8);
    check(
      survives(() => readAllplan(long)),
      `${tag} a page count far past the end of the file`,
    );
    const { stream: macros } = B.macroStream();
    const m = B.file(3, "Macros", macros);
    const mEnd = B.STREAM_START + macros.length;
    let macrosFine = true;
    for (let cut = B.STREAM_START; cut < mEnd + 8; cut += 5) macrosFine &&= survives(() => parseAllplan(m.subarray(0, cut)));
    const next2 = xorshift(0x9e3779b97f4a7c15n);
    for (let round = 0; round < 300; round++) {
      const fuzz = m.slice();
      for (let i = 0; i < 1 + (round % 30); i++) fuzz[B.STREAM_START + (next2() % (mEnd - B.STREAM_START))] = next2() & 255;
      macrosFine &&= survives(() => parseAllplan(fuzz));
    }
    check(macrosFine, `${tag} broken macros, truncated and with random bytes`);
  }
}

// ---- the specification's layout only --------------------------------------------------------------------

{
  const B = builders(SPEC);
  check(
    throwsWith(() => readAllplan(new Uint8Array()), "isn't an Allplan") && throwsWith(() => readAllplan(new TextEncoder().encode("solid cube\nendsolid\n")), "isn't an Allplan"),
    "other files are refused",
  );
  const odd = B.file(3, "Odd", []);
  odd[4] = 0x00;
  check(
    throwsWith(() => readAllplan(odd), "header isn't one Rodeo knows"),
    "a drawing file of a page size Rodeo doesn't know is refused",
  );

  // a garbage tail up to the end of the last page: the body found by resynchronising is lost, the rest stays
  {
    const stream = B.sampleStream();
    const data = B.file(3, "Ground floor plan", stream);
    const next = xorshift(0x2545f4914f6cdd1dn);
    for (let p = B.STREAM_START + stream.length; p < 12 + 3 * B.PAGE; p++) data[p] = next() & 255;
    const d = readAllplan(data);
    check(d.bodies.length >= 3, `a garbage tail keeps the bodies before it (${d.bodies.length})`);
  }

  // resynchronising past 100,000 headers into one long run of padding is quick
  {
    const pages = 320;
    const data = B.file(pages, "Crafted", []);
    const end = 12 + pages * B.PAGE;
    const headers = 100_000;
    const region = B.STREAM_START + 8 + B.H * headers;
    data.fill(0xff, B.STREAM_START, B.STREAM_START + 8);
    for (let i = 0; i < headers; i++) {
      const q = B.STREAM_START + 8 + B.H * i;
      data.set(B.header(0x82, 0, 0, (region - q - B.H) / 8), q);
    }
    const boxed = B.prism(0, 0x0301, [0, 0, 0], [1000, 200, 3000]);
    const bodyAt = end - 4096;
    data.fill(0xff, bodyAt - 64, bodyAt);
    data.set(boxed, bodyAt);
    const started = performance.now();
    const d = readAllplan(data);
    const ms = performance.now() - started;
    check(d.bodies.length === 1 && d.bodies[0].offset === bodyAt && ms < 2000, `a crafted 10 MB file is read in ${ms.toFixed(0)} ms, its one real body found`);
  }

  // a body followed by padding to the end is kept; padding longer than a page followed by data isn't a resync point
  {
    const s = [...new Array<number>(8).fill(0xff), ...B.prism(0, 0x0301, [0, 0, 0], [1000, 200, 3000])];
    const data = B.file(5, "Last body", s);
    const kept = readAllplan(data).bodies.length;
    data.fill(0xff, 12 + 5 * B.PAGE - 64, 12 + 5 * B.PAGE);
    check(kept === 1 && readAllplan(data).bodies.length === 0, "resynchronising keeps a body followed by padding to the end, not one followed by more than a page of it and data");
  }
}

// ---- Allplan 2027's page table ----------------------------------------------------------------------------

{
  const B = builders(ALLPLAN_2027);
  // the name on page 3 and the elements on page 1, as in some of Allplan's own files; page 2 holds the
  // ids of the records, here a body that mustn't be read
  const stream = B.prism(0, 0x0301, [0, 0, 0], [1000, 200, 3000]);
  const stray = B.prism(0, 0x0301, [9000, 0, 0], [9500, 200, 3000]);
  const data = B.file(4, "EG Grundriss", stream, {
    namePage: 3,
    streamPages: [1],
    fill: (d) => {
      d.set([6, 0, 0, 0, 0x50, 0, 0, 0, 5, 0, 0, 0, 0x18, 0, 0, 0], 12 + 2 * B.PAGE);
      d.set(stray, 12 + 2 * B.PAGE + 16);
    },
  });
  const d = readAllplan(data);
  check(d.name === "EG Grundriss", `the name is read from the page the table names ("${d.name}")`);
  check(d.bodies.length === 1 && d.bodies[0].offset === 12 + B.PAGE && extentIs(d.bodies[0].faces, [0, 0, 0], [1000, 200, 3000]), "the elements from the page it names, and nothing from the others");

  // elements over two pages, a record across the boundary
  const bodies: number[] = [];
  let n = 0;
  while (bodies.length < B.PAGE + 1000) bodies.push(...B.prism(0, 0x0301, [1000 * n, 0, 0], [1000 * n++ + 500, 200, 3000]));
  const two = readAllplan(B.file(5, "Two pages", bodies, { namePage: 4, streamPages: [3, 1] }));
  check(two.bodies.length === n && extentIs(two.bodies[n - 1].faces, [1000 * (n - 1), 0, 0], [1000 * (n - 1) + 500, 200, 3000]), `elements over two pages, in the table's order, are one stream (${two.bodies.length} of ${n} bodies)`);
}

// ---- through the converter, as a drawing ------------------------------------------------------------------

{
  const { readAny, describe } = await import("../convert/index.ts");
  const B = builders(ALLPLAN_2027);
  const { stream } = B.macroStream();
  const elements = [...B.keyed(B.prism(0, 0x0301, [0, -3000, 0], [6000, -2700, 2800]), [1, 1]), ...B.element([1, 1], true, "Außenwand", [2.8, 0.3, 6, 16.8, 5.04], [0x01, 0x01], 36)];
  const drawing = await readAny(B.file(3, "Erdgeschoss", [...stream, ...elements]), "Plan.ndw");
  const summary = describe(drawing);
  const classes = drawing.session.doc.classes().map((c) => c.name);
  check(
    [MACRO_CLASS, "Walls", "Other", AUXILIARY_CLASS].every((c) => classes.includes(c)),
    `the converter reads it into a drawing with classes ${JSON.stringify(classes.filter((c) => c !== "None"))}`,
  );
  const b = summary.bounds3d;
  check(
    summary.symbols >= 1 && b !== null && Math.abs(b.x0 - -200) < 1 && Math.abs(b.x1 - 20000) < 1 && Math.abs(b.y0 - -3000) < 1 && Math.abs(b.z1 - 3000) < 1,
    `the bodies and placed macros stand where the file puts them (${b ? `${b.x0}, ${b.y0}, ${b.z0} to ${b.x1}, ${b.y1}, ${b.z1}` : "none"} ${summary.units})`,
  );
}

// ---- the colour table: a body's colour number takes its colour from animation.cfg -----------------------

{
  const B = builders(ALLPLAN_2027);
  const d = readAllplan(B.file(3, "Ground floor plan", B.sampleStream()));
  // the first body takes colour number 7, the others 0 (no colour): the table says 7 is red and 0 is white
  const numbered: AllplanDrawing = { ...d, bodies: d.bodies.map((b, i) => ({ ...b, colorNumber: i === 0 ? 7 : 0 })) };
  const table: ColourTable = new Map([
    [0, [255, 255, 255]],
    [7, [255, 0, 0]],
  ]);
  const parts = allplanModel(numbered, table).tree!.top.parts;
  const near = (c: { r: number; g: number; b: number } | undefined, v: [number, number, number]): boolean =>
    c !== undefined && Math.abs(c.r - v[0]) < 1e-6 && Math.abs(c.g - v[1]) < 1e-6 && Math.abs(c.b - v[2]) < 1e-6;
  check(
    parts.length >= 2 && near(parts[0].color, [1, 0, 0]) && parts.slice(1).every((p) => !near(p.color, [1, 1, 1]) && !near(p.color, [1, 0, 0])),
    `a body with colour number 7 takes the table's red, and colour 0 keeps its category colour, not the table's white (${parts.map((p) => JSON.stringify(p.color)).join(" ")})`,
  );
  const plain = allplanModel(numbered).tree!.top.parts;
  check(
    plain.length === parts.length && !near(plain[0].color, [1, 0, 0]),
    "without a colour table every body keeps its category colour",
  );
}

// ---- real drawing files, when a folder of them is given -----------------------------------------------------

const samples = process.env.ALLPLAN_SAMPLES;
if (samples) {
  const files = readdirSync(samples).filter((f) => /\.ndw$/i.test(f));
  let read = 0;
  let named = 0;
  let boxes = 0;
  let boxesOff = 0;
  let models = 0;
  const totals = { bodies: 0, macroCopies: 0, macros: 0, placements: 0, lines: 0, arcs: 0, texts: 0, unreadable: 0 };
  // texts and arcs are counted, never printed: the sample files are someone else's drawings
  for (const f of files) {
    let d: AllplanDrawing;
    try {
      d = readAllplan(new Uint8Array(readFileSync(join(samples, f))));
    } catch (e) {
      console.log(`     ${f}: ${(e as Error).message}`);
      continue;
    }
    read++;
    if (d.name) named++;
    for (const b of [...d.bodies, ...d.macros.flatMap((m) => m.bodies)]) {
      if (!b.box) continue;
      boxes++;
      const e = extent(b.faces);
      if (!(near3(e.lo, b.box.lo, 1e-3) && near3(e.hi, b.box.hi, 1e-3))) boxesOff++;
    }
    totals.bodies += d.bodies.length;
    totals.macroCopies += d.macroCopies;
    totals.macros += d.macros.length;
    totals.placements += d.placements.filter((p) => typeof p.placed === "object").length;
    totals.lines += d.lines.length;
    totals.arcs += d.arcs.length;
    totals.texts += d.texts.length;
    totals.unreadable += d.skippedUnreadable + d.linesUnreadable + d.arcsUnreadable;
    let model: MeshFile | null = null;
    try {
      model = allplanModel(d);
    } catch {
      // a drawing file of texts or hatchings alone
    }
    if (model) models++;
  }
  check(read === files.length && named === read, `${read} of ${files.length} sample drawing files read, ${named} with their name`);
  check(boxesOff === 0, `${boxes - boxesOff} of ${boxes} bodies (the drawing's and its macros') fill the box their record stores`);
  console.log(`     ${models} open as models: ${JSON.stringify(totals)}`);
}

console.log(failures ? `${failures} FAILED` : "all checks passed");
if (failures) process.exit(1);
