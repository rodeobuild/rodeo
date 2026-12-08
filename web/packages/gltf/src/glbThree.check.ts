// The GLB writer against three.js's GLTFExporter, which wrote Rodeo's .glb files before it (the reference here, so three
// is only a devDependency): for the same drawing both give the same JSON but for the generator, and the same binary
// chunk byte for byte. Built drawings (two layers, see-through and opaque colours, a repeated colour, a hidden layer
// left out, an empty export), and with GLB_VWX_DIR every Vectorworks file in that folder. Run from web/:
//   npx tsx packages/gltf/src/glbThree.check.ts
//   GLB_VWX_DIR=/path/to/vwx-files npx tsx packages/gltf/src/glbThree.check.ts
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { VwxDocument } from "@rodeo.build/vwx/types";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { exportGlb } from "./write.ts";

// the exporter reads its blobs with a FileReader, which Node does not have
class Reader {
  result: ArrayBuffer | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob): void {
    void blob.arrayBuffer().then((r) => {
      this.result = r;
      this.onloadend?.();
    });
  }
}
(globalThis as { FileReader?: unknown }).FileReader = Reader;

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

/** Rodeo's GLB writer before this one: the scene built with three.js and written by its exporter. */
async function threeGlb(doc: VwxDocument, layerIds: ReadonlySet<string>): Promise<Uint8Array> {
  const scene = new THREE.Scene();
  const layers = new Map<string, THREE.Group>();
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  for (const m of doc.model3d().filter((m) => layerIds.has(m.layerId) && m.triangles.length >= 9)) {
    let group = layers.get(m.layerId);
    if (!group) {
      group = new THREE.Group();
      group.name = (doc.layers().find((l) => l.id === m.layerId)?.name || "Layer").replace(/\s+/g, "_");
      layers.set(m.layerId, group);
      scene.add(group);
    }
    const key = `${m.color}/${m.opacity}`;
    let material = materials.get(key);
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color: new THREE.Color(m.color), opacity: m.opacity, transparent: m.opacity < 1, side: THREE.DoubleSide, roughness: 0.8 });
      materials.set(key, material);
    }
    const t = m.triangles;
    const positions = new Float32Array(t.length);
    for (let i = 0; i < t.length; i += 3) {
      positions[i] = t[i]! * 0.001;
      positions[i + 1] = t[i + 2]! * 0.001;
      positions[i + 2] = -t[i + 1]! * 0.001;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    const o = doc.object(m.objectId);
    mesh.name = `${(o?.name || o?.typeName || "Object").replace(/\s+/g, "_")}_${m.objectId.slice(0, 8)}`;
    group.add(mesh);
  }
  const result = await new GLTFExporter().parseAsync(scene, { binary: true });
  if (!(result instanceof ArrayBuffer)) throw new Error("the glTF exporter gave no binary");
  return new Uint8Array(result);
}

/** A GLB's JSON (without its generator) and its binary chunk. */
function chunks(glb: Uint8Array): { json: Record<string, unknown>; bin: Uint8Array } {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLength = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength))) as Record<string, unknown>;
  delete (json.asset as Record<string, unknown>).generator;
  const at = 20 + jsonLength;
  const bin = at < glb.length ? glb.subarray(at + 8, at + 8 + dv.getUint32(at, true)) : new Uint8Array(0);
  return { json, bin };
}

/** Whether the two writers agree on a drawing's layers; the first difference when they don't. */
async function same(doc: VwxDocument, layerIds: ReadonlySet<string>): Promise<string> {
  const ours = exportGlb(doc, layerIds);
  const theirs = await threeGlb(doc, layerIds);
  const a = chunks(ours);
  const b = chunks(theirs);
  const ja = JSON.stringify(a.json);
  const jb = JSON.stringify(b.json);
  if (ja !== jb) {
    let i = 0;
    while (ja[i] === jb[i]) i++;
    return `JSON differs at ${i}: ours …${ja.slice(Math.max(0, i - 60), i + 60)}… three …${jb.slice(Math.max(0, i - 60), i + 60)}…`;
  }
  if (a.bin.length !== b.bin.length) return `binary chunk ${a.bin.length} bytes, three's ${b.bin.length}`;
  for (let i = 0; i < a.bin.length; i++) if (a.bin[i] !== b.bin[i]) return `binary chunk differs at byte ${i}`;
  return "";
}

// built drawings
{
  const s = openVwx(blankDrawing("mm"), "a.vwx");
  const first = s.doc.layers()[0]!;
  const second = s.createLayer("Second Floor");
  const hidden = s.createLayer("Hidden");
  const [teal, coral, grey] = s.addColors(["#2a9d8f", "#e76f51", "#888"]);
  const solid = (c: number, extra: Record<string, unknown> = {}) => ({ fillPattern: 1, fillFore: c, fillBack: c, ...extra }) as never;
  const a = s.addObject(first.id, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 }, undefined, solid(teal, { fillOpacity: 40 }));
  const b = s.addObject(first.id, { kind: "rect", x0: 5000, y0: 0, x1: 6000, y1: 1000 }, undefined, solid(coral));
  const c = s.addObject(second, { kind: "arc", center: { x: 1000, y: 6000 }, radius: 1000, startAngle: 0, sweepAngle: 360 }, undefined, solid(coral));
  const d = s.addObject(second, { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 1500, y: 2500 }], closed: true }, undefined, solid(grey, { fillOpacity: 75 }));
  const e = s.addObject(hidden, { kind: "rect", x0: 0, y0: 0, x1: 100, y1: 100 }, undefined, solid(teal));
  s.extrudeObjects([a], 3000);
  s.extrudeObjects([b], 500);
  s.extrudeObjects([c], 1200);
  s.extrudeObjects([d], 250);
  s.extrudeObjects([e], 10);
  const all = new Set([first.id, second]);
  const meshes = s.doc.model3d().filter((m) => all.has(m.layerId) && m.triangles.length >= 9).length;
  check(meshes >= 4, `the built drawing has ${meshes} meshes on two layers`);
  const diff = await same(s.doc, all);
  check(diff === "", `two layers, four colours and opacities: the same as three.js's${diff ? ` (${diff})` : ""}`);
  const one = await same(s.doc, new Set([second]));
  check(one === "", `one layer: the same${one ? ` (${one})` : ""}`);
  const none = await same(s.doc, new Set());
  check(none === "", `no layers: the same empty file${none ? ` (${none})` : ""}`);
  const glb = exportGlb(s.doc, all);
  const { json } = chunks(glb);
  check(new TextDecoder().decode(glb.subarray(0, 4)) === "glTF" && new DataView(glb.buffer).getUint32(8, true) === glb.length, "the GLB header names glTF and the file's length");
  check((json.materials as unknown[]).length === 3, "three materials: one per colour and opacity, the repeated colour shared");
}

// public drawings
const dir = process.env.GLB_VWX_DIR;
if (dir) {
  let compared = 0;
  let skipped = 0;
  const differ: string[] = [];
  for (const name of readdirSync(dir).filter((n) => /\.vwx$/i.test(n)).sort()) {
    let doc: VwxDocument;
    try {
      doc = openVwx(new Uint8Array(readFileSync(join(dir, name))), name).doc;
    } catch {
      skipped++;
      continue;
    }
    const layers = new Set(doc.layers().filter((l) => l.kind === "design").map((l) => l.id));
    if (!doc.model3d().some((m) => layers.has(m.layerId) && m.triangles.length >= 9)) {
      skipped++;
      continue;
    }
    const diff = await same(doc, layers);
    compared++;
    if (diff) differ.push(`${name}: ${diff}`);
  }
  for (const d of differ.slice(0, 10)) console.log(`     ${d}`);
  check(differ.length === 0, `${compared} drawings with 3D in ${dir}: ${compared - differ.length} the same as three.js's (${skipped} without 3D or unread, left out)`);
} else console.log("     GLB_VWX_DIR not set: no folder of drawings compared");

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
