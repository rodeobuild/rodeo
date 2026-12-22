// Checks that an edit to objects inside groups (an imported drawing is one group) leaves the object index as building it whole
// makes it (objectIndex.ts's patchInside, and patchHeld where whole objects come or go). Run from web/:
//   npx tsx packages/vwx/src/objectIndexInside.check.ts [drawing.vwx ...]
// A made-up drawing, and each drawing given, has its objects put in groups, some in groups of groups, then random edits: moves,
// colours, classes, sizes, turns, order, shadows, copies, deletes, undo and redo. After each the index kept from edit to edit
// reads the same as one built whole for the same records: every layer's objects in order, each by its id, its record, the
// objects shown, and what each class counts. Objects the edit did not touch are the very same objects where patchInside answered.

import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";
import { ObjectIndex } from "./objectIndex.ts";
import type { NewShape, ObjectInfo } from "./types.ts";

let seed = 20261222;
const rnd = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const int = (n: number): number => Math.floor(rnd() * n);

let failures = 0;
let checks = 0;
const used = new Map<string, [number, number]>();
let step = "";
let inside = 0;
const proto = ObjectIndex.prototype as unknown as { patchInside(...a: unknown[]): unknown };
const patchInside = proto.patchInside;
proto.patchInside = function (...a: unknown[]): unknown {
  const out = patchInside.apply(this, a);
  const n = used.get(step) ?? used.set(step, [0, 0]).get(step)!;
  n[out ? 0 : 1]++;
  if (out) inside++;
  return out;
};

const usedHeld = new Map<string, [number, number]>();
const held = ObjectIndex.prototype as unknown as { patchHeld(...a: unknown[]): unknown };
const patchHeld = held.patchHeld;
held.patchHeld = function (...a: unknown[]): unknown {
  const out = patchHeld.apply(this, a);
  const n = usedHeld.get(step) ?? usedHeld.set(step, [0, 0]).get(step)!;
  n[out ? 0 : 1]++;
  return out;
};

const json = (v: unknown): string => JSON.stringify(v, (_k, x) => (ArrayBuffer.isView(x) ? Array.from(x as Uint8Array) : x instanceof Map ? [...x] : x));

interface Held {
  idx: { byLayer: Map<string, ObjectInfo[]>; objects: Map<string, ObjectInfo>; recs: Map<string, { index: number }>; classCounts: Map<number, number> } | null;
  objectIndex: ObjectIndex;
}

function read(m: Held, layers: readonly { id: string }[], doc: { objects(id: string): ObjectInfo[] }): string[] {
  const out: string[] = [];
  for (const l of layers) for (const o of doc.objects(l.id)) out.push(`${l.id} ${json(o)}`);
  const { objects, recs, classCounts } = m.idx!;
  out.push(...[...objects].map(([id, o]) => `id ${id} ${o.id} ${recs.get(id)?.index} ${o.typeName} ${json(o.shape)} ${json(o.attrs)}`).sort());
  out.push(...[...recs].map(([id, r]) => `rec ${id} ${r.index}`).sort());
  out.push(...[...classCounts].map((c) => `class ${c}`).sort());
  return out;
}

const shapes = (n: number): NewShape[] =>
  Array.from({ length: n }, (_, i): NewShape => {
    const x = 40 * i;
    if (i % 4 === 0) return { kind: "rect", x0: x, y0: 0, x1: x + 30, y1: 20 };
    if (i % 4 === 1) return { kind: "line", a: { x, y: 0 }, b: { x: x + 30, y: 25 } };
    if (i % 4 === 2) return { kind: "polygon", points: [{ x, y: 0 }, { x: x + 30, y: 0 }, { x: x + 15, y: 30 }], closed: true };
    return { kind: "arc", center: { x: x + 15, y: 15 }, radius: 10, startAngle: 0, sweepAngle: 360 };
  });

function run(name: string, bytes: Uint8Array | null, edits: number): void {
  const s = openVwx(bytes ?? blankDrawing("mm"), `${name}.vwx`);
  const m = s.doc as unknown as Held;
  const a = s.doc.layers()[0].id;
  const walls = s.createClass("Index check walls");
  if (!bytes) {
    s.addObjects(a, shapes(60));
    s.addObjects(s.createLayer("Second", "design", 50), shapes(12));
    s.addMeshes(a, [[[0, 0, 0, 500, 0, 0, 500, 400, 0], [0, 0, 100, 500, 0, 100, 500, 400, 100]]], walls);
  }
  const attempt = (what: string, f: () => void): boolean => {
    step = what;
    try {
      f();
      return true;
    } catch {
      return false;
    }
  };
  const compare = (what: string): void => {
    checks++;
    const kept = read(m, s.doc.layers(), s.doc);
    const held = { idx: m.idx, objectIndex: m.objectIndex };
    m.idx = null;
    m.objectIndex = new ObjectIndex();
    const whole = read(m, s.doc.layers(), s.doc);
    m.idx = held.idx;
    m.objectIndex = held.objectIndex;
    let at = 0;
    while (at < whole.length && kept[at] === whole[at]) at++;
    if (at === whole.length && at === kept.length) return;
    if (failures++ < 5) console.log(`FAIL ${name}: ${what}\n  kept  ${kept[at]?.slice(0, 300)}\n  whole ${whole[at]?.slice(0, 300)}`);
  };
  // put the objects of each layer in groups, some of them in a second group
  for (const l of s.doc.layers()) {
    const tops = s.doc.objects(l.id).filter((o) => o.parentId === null).map((o) => o.id);
    if (tops.length < 3) continue;
    let g = "";
    if (attempt("group", () => (g = s.groupObjects(tops.slice(0, Math.ceil(tops.length / 2))))) && rnd() < 0.7) attempt("group", () => s.groupObjects([g, ...tops.slice(Math.ceil(tops.length / 2)).slice(0, 5)]));
  }
  compare("grouped");
  for (let n = 0; n < edits; n++) {
    const layers = s.doc.layers();
    const l = layers[int(layers.length)].id;
    const list = s.doc.objects(l).filter((o) => !o.id.includes("/") && o.type !== 31);
    if (!list.length) continue;
    const pick = (most: number): string[] => [...new Set(Array.from({ length: 1 + int(most) }, () => list[int(list.length)].id))];
    const before = new Map(s.doc.objects(l).map((o) => [o.id, o]));
    const was = inside;
    const ids = pick(rnd() < 0.5 ? 1 : 5);
    const what = ["move", "move", "move", "copy", "delete", "delete", "undo", "group", "ungroup", "colour", "class", "turn", "order", "shadow", "copy", "delete", "undo", "undo", "redo", "name", "scale", "two moves", "hide a layer", "layer scale", "layer name"][int(25)];
    attempt(what, () => {
      if (what === "move") s.moveObjects(ids, int(20) - 10, int(20) - 10);
      else if (what === "colour") s.setAttributes(ids, { penFore: int(200) });
      else if (what === "class") s.setObjectClass(ids, rnd() < 0.5 ? walls : 1);
      else if (what === "turn") {
        const t = (Math.PI / 12) * (1 + int(5));
        s.transformObjects(ids, { a: Math.cos(t), b: Math.sin(t), c: -Math.sin(t), d: Math.cos(t), e: 0, f: 0 });
      }
      else if (what === "order") s.arrangeObjects(ids, rnd() < 0.5 ? "back" : "front");
      else if (what === "shadow") s.setDropShadow(ids, { offset: 0.1, angle: 315, blur: 0.05, opacity: 50, color: 0 });
      else if (what === "copy") s.duplicateObjects(ids, 5, 5);
      else if (what === "delete") s.deleteObjects(ids.slice(0, 1));
      else if (what === "group") s.groupObjects(ids);
      else if (what === "ungroup") s.ungroupObjects(list.filter((o) => o.type === 11).slice(-1).map((o) => o.id));
      else if (what === "undo") s.undo();
      else if (what === "redo") s.redo();
      else if (what === "name") s.setObjectName(ids[0], `n${n}`);
      else if (what === "scale") s.transformObjects(ids, { a: 1.1, b: 0, c: 0, d: 1.1, e: 0, f: 0 });
      else if (what === "hide a layer") s.setLayerVisibility(l, rnd() < 0.5 ? "hidden" : "visible");
      else if (what === "layer scale") s.setLayerScale(l, 1 + int(50));
      else if (what === "layer name") s.renameLayer(l, `Layer ${n}`);
      else {
        s.moveObjects(ids, 1, 1);
        s.moveObjects(pick(2), 2, 0);
      }
    });
    // (the read builds the index: any patchInside runs here)
    const now = s.doc.objects(l);
    if (inside > was && !["undo", "redo", "two moves"].includes(what)) {
      const same = now.filter((o) => before.get(o.id) === o).length;
      checks++;
      if (same < now.length - 200 && same < now.length / 2 && failures++ < 5) console.log(`FAIL ${name}: ${what}: only ${same} of ${now.length} objects kept`);
    }
    compare(`${what} (${n})`);
  }
}

// an object in a group and one beside the group, brought to the front together: each goes last in its own list, and nothing is
// written twice (the group's objects went in once with the layer's list and once more as their own until 2026-12-22)
for (const to of ["front", "back"] as const) {
  const s = openVwx(blankDrawing("mm"), "order.vwx");
  const a = s.doc.layers()[0].id;
  const ids = s.addObjects(a, shapes(8));
  const g = s.groupObjects(ids.slice(0, 5));
  const list = (): ObjectInfo[] => openVwx(s.doc.toBytes(), "again.vwx").doc.objects(a);
  const was = list().length;
  s.arrangeObjects([ids[2], ids[6]], to);
  const now = list();
  const kids = (id: string | null): string[] => now.filter((o) => o.parentId === id).map((o) => o.id);
  const [inGroup, beside] = to === "front" ? [[0, 1, 3, 4, 2], [5, 7, 6]] : [[2, 0, 1, 3, 4], [6, 5, 7]];
  const tops = kids(null).filter((id) => id !== g);
  checks++;
  if (now.length !== was || kids(g).join() !== inGroup.map((i) => ids[i]).join() || tops.join() !== beside.map((i) => ids[i]).join()) {
    failures++;
    console.log(`FAIL ${to} at two levels: ${was} objects, then ${now.length}`);
  }
}

// a mesh in a group shows its own lines in plan only where nothing beside it draws: a line taken out of the group, put back and
// copied changes the mesh, which no record of its own says (patchHeld must read it again)
{
  const s = openVwx(blankDrawing("mm"), "mesh.vwx");
  const a = s.doc.layers()[0].id;
  s.addMeshes(a, [[[0, 0, 0, 500, 0, 0, 500, 400, 0], [0, 0, 100, 500, 0, 100, 500, 400, 100]]], s.createClass("Meshes"));
  const mesh = s.doc.objects(a).find((o) => o.type === 40)!.id;
  const lines = s.addObjects(a, shapes(40));
  s.groupObjects([mesh, lines[1]]);
  const plan = (d: { object(id: string): ObjectInfo | null }): string => json(d.object(mesh)?.planLines ?? null);
  const seen = new Set<string>();
  const same = (what: string): void => {
    checks++;
    s.doc.objects(a);
    const got = plan(s.doc);
    seen.add(got);
    if (got !== plan(openVwx(s.doc.toBytes(), "again.vwx").doc)) {
      failures++;
      console.log(`FAIL a mesh beside a line: ${what}: not as the file reopened`);
    }
  };
  same("grouped");
  s.deleteObjects([lines[1]]);
  same("the line deleted");
  s.undo();
  same("the line back");
  s.redo();
  same("the line gone again");
  checks++;
  if (seen.size < 2) {
    failures++;
    console.log("FAIL a mesh beside a line: its plan never changed, so nothing was checked");
  }
}

for (let k = 0; k < 6; k++) run(`made up ${k}`, null, 220);
for (const f of process.argv.slice(2)) run(basename(f), new Uint8Array(readFileSync(f)), 60);
for (const what of ["move", "colour", "class", "turn", "undo"]) {
  checks++;
  if (!used.get(what)?.[0]) {
    failures++;
    console.log(`FAIL patchInside never answered for: ${what}`);
  }
}
for (const what of ["copy", "delete", "group", "ungroup", "undo"]) {
  checks++;
  if (!usedHeld.get(what)?.[0]) {
    failures++;
    console.log(`FAIL patchHeld never answered for: ${what}`);
  }
}
console.log(`objects put in or taken out: ${[...usedHeld].map(([k, [y, n]]) => `${k} ${y}/${y + n}`).join(", ")}`);
console.log([...used].map(([k, [y, n]]) => `${k} ${y}/${y + n}`).join(", "));
console.log(`${checks} checks, ${inside} edits patched inside their groups, ${failures} failed`);
process.exit(failures ? 1 : 0);
