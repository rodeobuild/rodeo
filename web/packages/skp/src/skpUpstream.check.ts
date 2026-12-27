// The two writers skp.wasm runs (ClassicRecorder, 2013 to 2020; VffRecorder, 2021 on) against openskp itself, call by call,
// for what openskp has changed since 1.8.0: a two-point line is a plain edge and no curve, a face's hole is saved wound
// against its outside whichever way it is given, and a colour's own alpha is its opacity. Run from web/:
//   npx tsx packages/skp/src/skpUpstream.check.ts
// The clock is frozen and the GUIDs come from a seeded source, so both must give the same bytes.

import { readFileSync } from "node:fs";
import { create, createVff } from "openskp";
import { ClassicRecorder } from "./classicRecord.ts";
import { type Shadow, VffRecorder } from "./vffRecord.ts";
import { wasm } from "./wasm.ts";

await wasm.use(new WebAssembly.Module(readFileSync(new URL("../skp.wasm", import.meta.url))));

const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...a: unknown[]) {
    super(...((a.length ? a : [1767225600000]) as [number]));
  }
  static now(): number {
    return 1767225600000;
  }
} as DateConstructor;
let seed = 0;
globalThis.crypto.getRandomValues = (<T extends ArrayBufferView>(a: T): T => {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16;
  return a;
}) as Crypto["getRandomValues"];

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type P = [number, number, number];
/** the calls the writers make, on openskp's builder or a recorder */
interface Target {
  addMaterial(name: string, rgba: [number, number, number, number]): unknown;
  addComponentDefinition(name: string, build: (def: Target) => void, options?: object): unknown;
  addFace(points: P[], options?: object): unknown;
  addPolyline(points: P[], options?: object): unknown;
  addInstance(def: unknown, options?: object): unknown;
}
const OUT: P[] = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]];
const HOLE: P[] = [[2, 2, 0], [4, 2, 0], [4, 4, 0], [2, 4, 0]];
const CASES: [string, (t: Target) => void][] = [
  ["a two-point line in a component", (t) => t.addInstance(t.addComponentDefinition("line", (d) => void d.addPolyline([[0, 0, 0], [5, 0, 0]])))],
  ["a two-point line, then a line of three that shares its edge", (t) =>
    t.addInstance(t.addComponentDefinition("lines", (d) => {
      d.addPolyline([[0, 0, 0], [5, 0, 0]]);
      d.addPolyline([[0, 0, 0], [5, 0, 0], [5, 5, 0]]);
    }))],
  ["a hole wound as its outside is", (t) => t.addInstance(t.addComponentDefinition("hole", (d) => void d.addFace(OUT, { holes: [HOLE] })))],
  ["a hole wound against its outside", (t) => t.addInstance(t.addComponentDefinition("hole", (d) => void d.addFace(OUT, { holes: [[...HOLE].reverse()] })))],
  ["a see-through colour given by its alpha", (t) => {
    const glass = t.addMaterial("glass", [90, 160, 200, 77]);
    t.addInstance(t.addComponentDefinition("pane", (d) => void d.addFace(OUT, { material: glass })));
  }],
];

for (const [name, make] of CASES)
  for (const [year, openskp, own] of [
    ["2017", () => create(), () => new ClassicRecorder(create())],
    ["2025", () => createVff(), () => new VffRecorder(createVff() as unknown as Shadow)],
  ] as [string, () => { toBytes(): Uint8Array }, () => { toBytes(): Uint8Array }][]) {
    const bytes = [openskp, own].map((b) => {
      seed = 7;
      try {
        const t = b();
        make(t as unknown as Target);
        return Buffer.from(t.toBytes());
      } catch (err) {
        return Buffer.from(String(err));
      }
    });
    check(bytes[0].equals(bytes[1]), `${name}, ${year}: openskp's bytes (${bytes[0].length}${bytes[0].equals(bytes[1]) ? "" : ` against ${bytes[1].length}: ${bytes[1].subarray(0, 120).toString("latin1").replace(/[^ -~]/g, ".")}`})`);
  }

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
