// Every import's placing the quick way against the way it was (vwx's setQuickPlacing, see
// packages/vwx/src/importPlace.check.ts): the converter's placers (placeDxf, placePage, placeMesh) on made-up DXF,
// PDF and mesh models, and readAny on public samples of each format that places meshes or objects (never
// committed: ~/Desktop/openvwx-scratch/version-samples). Both sides must make the very same records, in the same
// order, and give the same drawing undone and redone. GUIDs and fresh addresses are random: crypto.getRandomValues
// and Math.random are seeded streams here, started again for each side. Run from web/:
//   npx tsx src/convert/importPlace.check.ts            (add `all` for every public sample up to 6 MB, not 4 a format)

import "./node.ts";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { setQuickPlacing } from "@rodeo.build/vwx/edit";
import { exportPdf } from "@rodeo.build/pdf/write";
import { parseDxf } from "@rodeo.build/dxf/read";
import { openPdf } from "@rodeo.build/pdf/read";
import type { EditSession, NewShape } from "@rodeo.build/vwx";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { readAny } from "./index.ts";
import { fixtureDrawing } from "./fixture.ts";
import { placeDxf, placeMesh, placePage } from "./place.ts";

let failed = 0;
let passed = 0;
function check(ok: boolean, what: string): void {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${what}`);
  }
}

let seed = 1;
Object.defineProperty(globalThis.crypto, "getRandomValues", {
  configurable: true,
  writable: true,
  value: <T extends ArrayBufferView | null>(b: T): T => {
    const v = b as ArrayBufferView;
    const u = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    for (let i = 0; i < u.length; i++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      u[i] = seed & 0xff;
    }
    return b;
  },
});
let mathSeed = 1;
Math.random = (): number => {
  mathSeed = (Math.imul(mathSeed, 1103515245) + 12345) >>> 0;
  return mathSeed / 2 ** 32;
};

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

/** A drawing made by `make` the way it was and the quick way: the same records, undone and redone alike. */
async function both(what: string, make: () => Promise<EditSession>): Promise<void> {
  const run = async (quick: boolean): Promise<{ s?: EditSession; error?: string; ms: number }> => {
    setQuickPlacing(quick);
    seed = 0x2545f491;
    mathSeed = 99;
    const t0 = performance.now();
    try {
      const s = await make();
      return { s, ms: performance.now() - t0 };
    } catch (e) {
      return { error: String(e), ms: performance.now() - t0 };
    }
  };
  const old = await run(false);
  const now = await run(true);
  setQuickPlacing(true);
  check(old.error === now.error, `${what}: the same error (${old.error} / ${now.error})`);
  if (!old.s || !now.s) {
    console.log(`ok   ${what}: throws both ways (${now.error})`);
    return;
  }
  const d = differ(old.s.records(), now.s.records());
  check(d === null, `${what}: the same records (${d})`);
  check(old.s.undoDepth === now.s.undoDepth, `${what}: as many steps`);
  const steps = now.s.undoDepth;
  for (let k = 0; k < steps; k++) {
    old.s.undo();
    now.s.undo();
  }
  const u = differ(old.s.records(), now.s.records());
  check(u === null, `${what}: undone, the same drawing (${u})`);
  for (let k = 0; k < steps; k++) {
    old.s.redo();
    now.s.redo();
  }
  const r = differ(old.s.records(), now.s.records());
  check(r === null, `${what}: redone, the same records (${r})`);
  console.log(`ok   ${what}: ${now.s.records().length} records, ${Math.round(old.ms)} ms then ${Math.round(now.ms)} ms`);
}

const blank = (): EditSession => openVwx(blankDrawing("mm"));
const layerOf = (s: EditSession): string => s.doc.layers().find((l) => l.kind === "design")!.id;

function rng(s: number): () => number {
  let x = s >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 2 ** 32;
  };
}

// ---- made-up DXF: every entity placeDxf makes objects and meshes of, on layers, some hidden ------------------------
function madeDxf(count: number): string {
  const r = rng(count);
  const out: string[] = ["0", "SECTION", "2", "TABLES", "0", "TABLE", "2", "LAYER"];
  for (let l = 0; l < 6; l++) out.push("0", "LAYER", "2", `L${l}`, "70", "0", "62", l === 5 ? "-3" : String(l + 1), "6", "CONTINUOUS");
  out.push("0", "ENDTAB", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES");
  const n = (v: number): string => String(Math.round(v * 1000) / 1000);
  for (let k = 0; k < count; k++) {
    const x = r() * 1000;
    const y = r() * 1000;
    const layer = `L${k % 6}`;
    switch (k % 8) {
      case 0:
        out.push("0", "LINE", "8", layer, "62", String(1 + (k % 9)), "10", n(x), "20", n(y), "30", "0", "11", n(x + 5), "21", n(y + 3), "31", "0");
        break;
      case 1:
        out.push("0", "LWPOLYLINE", "8", layer, "90", "4", "70", String(k % 2), "10", n(x), "20", n(y), "10", n(x + 4), "20", n(y), "42", "0.5", "10", n(x + 4), "20", n(y + 4), "10", n(x), "20", n(y + 4));
        break;
      case 2:
        out.push("0", "CIRCLE", "8", layer, "10", n(x), "20", n(y), "30", "0", "40", n(1 + r() * 5));
        break;
      case 3:
        out.push("0", "ARC", "8", layer, "10", n(x), "20", n(y), "30", "0", "40", "3", "50", "10", "51", "200");
        break;
      case 4:
        out.push("0", "TEXT", "8", layer, "10", n(x), "20", n(y), "30", "0", "40", "2.5", "1", `T${k}`, "50", "30");
        break;
      case 5:
        out.push("0", "3DFACE", "8", layer, "62", String(1 + (k % 5)), "10", n(x), "20", n(y), "30", "0", "11", n(x + 3), "21", n(y), "31", "1", "12", n(x + 3), "22", n(y + 3), "32", "2", "13", n(x), "23", n(y + 3), "33", "1");
        break;
      case 6:
        out.push("0", "3DFACE", "8", layer, "10", n(x), "20", n(y), "30", "0", "11", n(x + 3), "21", n(y), "31", "0", "12", n(x), "22", n(y + 3), "32", "0", "13", n(x), "23", n(y + 3), "33", "0");
        break;
      default:
        out.push("0", "ELLIPSE", "8", layer, "10", n(x), "20", n(y), "30", "0", "11", "4", "21", "1", "31", "0", "40", "0.5", "41", "0", "42", "6.283185307179586");
    }
  }
  out.push("0", "ENDSEC", "0", "EOF", "");
  return out.join("\n");
}
for (const count of [10, 400, 5000]) {
  const text = madeDxf(count);
  await both(`placeDxf, ${count} made-up entities`, async () => {
    const s = blank();
    placeDxf(s, layerOf(s), parseDxf(text));
    return s;
  });
}

// ---- made-up PDF pages: the fixture drawing's, and a drawing of many objects -------------------------------------
{
  const fixturePdf = exportPdf(fixtureDrawing().session.doc);
  const src = blank();
  const r = rng(5);
  const shapes: NewShape[] = [];
  for (let k = 0; k < 3000; k++) {
    const x = r() * 500;
    const y = r() * 500;
    shapes.push(
      k % 3 === 0
        ? { kind: "line", a: { x, y }, b: { x: x + 5, y: y + 3 } }
        : k % 3 === 1
          ? { kind: "polygon", points: [{ x, y }, { x: x + 4, y }, { x: x + 4, y: y + 4 }], closed: true }
          : { kind: "arc", center: { x, y }, radius: 2, startAngle: 0, sweepAngle: 360 },
    );
  }
  src.addObjects(layerOf(src), shapes, undefined, shapes.map((_, k) => ({ penFore: 1 + (k % 7), fillPattern: k % 2, fillFore: 3 })));
  const manyPdf = exportPdf(src.doc);
  for (const [what, bytes] of [["the fixture's PDF", fixturePdf], ["a PDF of 3,000 objects", manyPdf]] as const) {
    await both(`placePage, ${what}`, async () => {
      const s = blank();
      const page = await (await openPdf(bytes)).page(0);
      await placePage(s, layerOf(s), page, 1);
      return s;
    });
  }
}

// ---- made-up mesh models: flat (grouped) and a tree with symbols ---------------------------------------------------
function madeMeshFile(parts: number, faces: number, groups: number): MeshFile {
  const r = rng(parts * 31 + faces);
  return {
    parts: Array.from({ length: parts }, (_, i) => ({
      name: `p${i % 7}`,
      faces: Array.from({ length: faces }, (_, f) => {
        const x = Math.round(r() * 50);
        const y = Math.round(r() * 50);
        const z = Math.round(r() * 5);
        return f % 4 === 0 ? [x, y, z, x + 1, y, z, x + 1, y + 1, z, x, y + 1, z] : f % 4 === 1 ? [x, y, z, x + 2, y, z, x + 2, y + 1, z, x + 1, y + 1, z, x + 1, y + 2, z, x, y + 2, z] : [x, y, z, x + 1, y, z + 1, x, y + 1, z];
      }),
      ...(i % 3 ? { color: { r: (i % 5) / 5, g: 0.5, b: (i % 3) / 3 } } : {}),
      ...(i % 2 ? { tag: `Tag ${i % 4}` } : {}),
      ...(groups > 1 ? { group: `G${i % groups}` } : {}),
      ...(i % 5 === 0 ? { opacity: 0.5 } : {}),
    })),
    skipped: {},
    shapes: [
      { shape: { kind: "line", a: { x: 0, y: 0 }, b: { x: 10, y: 10 } }, color: { r: 1, g: 0, b: 0 }, group: "G0" },
      { shape: { kind: "rect", x0: 0, y0: 0, x1: 5, y1: 5 }, fill: null, tag: "Tag 1" },
    ],
  } as unknown as MeshFile;
}
for (const [parts, faces, groups] of [
  [1, 50, 1],
  [40, 30, 3],
  [600, 5, 1],
] as const) {
  const file = madeMeshFile(parts, faces, groups);
  await both(`placeMesh, ${parts} parts of ${faces} faces in ${groups} group(s)`, async () => {
    const s = blank();
    placeMesh(s, layerOf(s), file, { mm: 1, yUp: groups === 3 }, "Model", true);
    return s;
  });
}

// ---- public samples ------------------------------------------------------------------------------------------------
const SAMPLES = join(homedir(), "Desktop/openvwx-scratch/version-samples");
const FORMATS = ["obj", "stl", "ply", "3dm", "skp", "glb", "gltf", "fbx", "3ds", "collada", "3mf", "off", "ifc", "step", "dxf", "dwg", "pdf"];
const every = process.argv.includes("all");
const files = (dir: string): string[] => {
  try {
    return readdirSync(dir)
      .sort()
      .flatMap((n) => {
        const p = join(dir, n);
        const st = statSync(p);
        return st.isDirectory() ? files(p) : st.size <= 6e6 && !/\.(tsv|txt|md|json|bin|png|jpe?g|mtl)$/i.test(n) ? [p] : [];
      });
  } catch {
    return [];
  }
};
let samples = 0;
for (const format of FORMATS) {
  const all = files(join(SAMPLES, format));
  // a few of each folder's, spread over its versions
  const picked = every ? all : all.filter((_, i) => i % Math.max(1, Math.floor(all.length / 4)) === 0).slice(0, 4);
  for (const file of picked) {
    samples++;
    const bytes = new Uint8Array(readFileSync(file));
    const name = `sample.${file.split(".").pop()}`;
    await both(`public ${format} sample ${samples}`, async () => (await readAny(bytes.slice(), name)).session);
  }
}
if (!samples) console.log("(no public samples here)");

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
