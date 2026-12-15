// Checks the FBX writer's versions under Node. Run from web/:
//   npx tsx src/export/fbx.check.ts
// Every version (7.2, 7.3, 7.4, 7.5, 7.7) writes the same drawing: two layers, a cube in two colours,
// a see-through pillar in a group, a slab, and the symbol model (a chair placed twice and a leg in it).
// Each file must carry its version twice (after the magic and in the footer), and Rodeo's own reader
// (@rodeo.build/fbx/read) must read it back with the same triangles, corners, colours, opacity and names. The
// 7.4 file (the default) must stay byte for byte what it was before versions were added, which is
// checked against a SHA-256 taken from the file written then. With BLENDER set to the Blender binary
// (BLENDER=/Applications/Blender.app/Contents/MacOS/Blender), Blender imports every version's files
// too: it must say the version it read, find the drawing's three objects with their triangles and
// bounds, and place the symbol model's objects as it does from the 7.4 file.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportFbx, FBX_DEFAULT, FBX_VERSIONS, type FbxVersion } from "@rodeo.build/fbx/write";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import { parseFbx } from "@rodeo.build/fbx/read";
import { checkSymbolTrip, SYMBOL_MODEL } from "../import/symbols.fixture.ts";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { faceCount, facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type V3 = [number, number, number];
const near = (a: number, b: number, tol = 1e-4): boolean => Math.abs(a - b) <= tol;

/** The version id to the u32 the file carries (7.2 is 7200 ...). */
const FILE_VERSION: Record<FbxVersion, number> = { "7.2": 7200, "7.3": 7300, "7.4": 7400, "7.5": 7500, "7.7": 7700 };

/** A box's triangles for the named faces (two per face), each turned outwards, 9 floats a triangle, mm z up. */
function boxTriangles(lo: V3, hi: V3, faces: string[]): Float32Array {
  const [x0, y0, z0] = lo;
  const [x1, y1, z1] = hi;
  const rings: Record<string, V3[]> = {
    "-x": [[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]],
    "+x": [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]],
    "-y": [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
    "+y": [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]],
    "-z": [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]],
    "+z": [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
  };
  const out: number[] = [];
  for (const name of faces) {
    const ring = rings[name];
    for (const k of [0, 1, 2, 0, 2, 3]) out.push(...ring[k]);
  }
  return Float32Array.from(out);
}

const ALL = ["-x", "+x", "-y", "+y", "-z", "+z"];
const RED = "#d62828";
const BLUE = "#1d4ed8";
const GREEN = "#00aa44";
const GREY = "#cccccc";

// the drawing: 6 + 6 + 12 + 12 = 36 triangles in four pieces, one per colour
const drawing: Model3D = {
  layers: [
    {
      id: "walls",
      name: "Walls",
      elevation: 0,
      objects: [
        {
          id: "cube",
          name: "Cube",
          className: "Wall",
          pieces: [
            { color: RED, opacity: 1, triangles: boxTriangles([0, 0, 0], [1000, 1000, 1000], ["+z", "-z", "+x"]) },
            { color: BLUE, opacity: 1, triangles: boxTriangles([0, 0, 0], [1000, 1000, 1000], ["-x", "+y", "-y"]) },
          ],
        },
        {
          id: "pillar",
          name: "Pillar",
          className: "None",
          groups: [{ id: "frame", name: "Frame" }],
          pieces: [{ color: GREEN, opacity: 0.5, triangles: boxTriangles([2000, 0, 0], [2500, 500, 3000], ALL) }],
        },
      ],
    },
    {
      id: "roof",
      name: "Roof",
      elevation: 3000,
      objects: [{ id: "slab", name: "Slab", className: "None", pieces: [{ color: GREY, opacity: 1, triangles: boxTriangles([0, 0, 3000], [3000, 3000, 3100], ALL) }] }],
    },
  ],
};

const WHEN = new Date("2026-11-01T10:00:00Z");

/** The corners of every face in a file, in its own units (centimetres, y up for FBX). */
function cornersOf(file: MeshFile): V3[] {
  return file.parts.flatMap((p) => facesOf(p).flatMap((f) => Array.from({ length: f.length / 3 }, (_, i) => [f[3 * i], f[3 * i + 1], f[3 * i + 2]] as V3)));
}

/** Whether some corner of the file is at `p` (within 1e-3 of a centimetre). */
const hasCorner = (file: MeshFile, p: V3): boolean => cornersOf(file).some((c) => near(c[0], p[0], 1e-3) && near(c[1], p[1], 1e-3) && near(c[2], p[2], 1e-3));

// ---- the default is the file it always was ----------------------------------------------------

// the 7.4 file of the symbol model at WHEN, as it was written before versions (sha256 of its bytes)
const SYMBOL_7_4_SHA256 = "a032949aeada7a105409447707eb7b4e52c8ec51d4b6016b394f500dcc1767dc";
const defaultBytes = exportFbx(SYMBOL_MODEL, WHEN);
check(FBX_DEFAULT === "7.4", "the default version is 7.4");
check(createHash("sha256").update(defaultBytes).digest("hex") === SYMBOL_7_4_SHA256, "no version given writes the same bytes as before versions were added");
check(exportFbx(SYMBOL_MODEL, WHEN, "7.4").every((b, i) => b === defaultBytes[i]) && exportFbx(SYMBOL_MODEL, WHEN, "7.4").length === defaultBytes.length, "7.4 given is the default file");
check(FBX_VERSIONS.join(" ") === "7.2 7.3 7.4 7.5 7.7", "the versions written, oldest first");

let refused = "";
try {
  exportFbx(drawing, WHEN, "7.6" as FbxVersion);
} catch (e) {
  refused = (e as Error).message;
}
check(refused === "Rodeo doesn't write FBX 7.6 (it writes 7.2, 7.3, 7.4, 7.5, 7.7)", `an unknown version is refused (${refused})`);

// ---- every version: marker, layout, read back ---------------------------------------------------

for (const version of FBX_VERSIONS) {
  const label = `FBX ${version}`;
  const bytes = exportFbx(drawing, WHEN, version);
  const marker = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const want = FILE_VERSION[version];
  check(new TextDecoder().decode(bytes.subarray(0, 20)) === "Kaydara FBX Binary  " && bytes[20] === 0 && bytes[21] === 0x1a, `${label}: binary magic`);
  check(marker.getUint32(23, true) === want, `${label}: marker after the magic is ${want}`);
  check(marker.getUint32(bytes.length - 140, true) === want, `${label}: footer repeats ${want}`);

  const back = parseFbx(bytes);
  const frame = back.frame;
  check(frame?.mm === 10 && frame.yUp === true, `${label}: read as centimetres, y up`);
  check(back.parts.map((p) => p.name).join(",") === "Cube,Cube,Pillar,Slab", `${label}: parts named after their objects (${back.parts.map((p) => p.name).join(", ")})`);
  const triangles = back.parts.reduce((n, p) => n + faceCount(p), 0);
  check(triangles === 36 && back.parts.every((p) => facesOf(p).every((f) => f.length === 9)), `${label}: 36 triangles, each of 3 corners`);
  const hex = (c?: { r: number; g: number; b: number }): string => (c ? `#${[c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}` : "none");
  const colours = back.parts.map((p) => `${p.name} ${hex(p.color)}`);
  check(
    back.parts.some((p) => p.name === "Cube" && p.color && near(p.color.r * 255, 0xd6, 0.5) && near(p.color.g * 255, 0x28, 0.5) && near(p.color.b * 255, 0x28, 0.5)) &&
      back.parts.some((p) => p.name === "Cube" && p.color && near(p.color.r * 255, 0x1d, 0.5) && near(p.color.g * 255, 0x4e, 0.5) && near(p.color.b * 255, 0xd8, 0.5)) &&
      back.parts.some((p) => p.name === "Pillar" && p.color && near(p.color.g * 255, 0xaa, 0.5)) &&
      back.parts.some((p) => p.name === "Slab" && p.color && near(p.color.r * 255, 0xcc, 0.5)),
    `${label}: colours (${colours.join(", ")})`,
  );
  check(hasCorner(back, [0, 300, 0]) && hasCorner(back, [300, 310, -300]), `${label}: the slab's corners at (0, 300, 0) and (300, 310, -300) cm`);
  const lo = [0, 1, 2].map((i) => Math.min(...cornersOf(back).map((c) => c[i])));
  const hi = [0, 1, 2].map((i) => Math.max(...cornersOf(back).map((c) => c[i])));
  check(near(lo[0], 0) && near(hi[0], 300) && near(lo[1], 0) && near(hi[1], 310) && near(lo[2], -300) && near(hi[2], 0), `${label}: bounds 0..300 x, 0..310 y, -300..0 z cm`);
  check(Object.keys(back.skipped).length === 0, `${label}: nothing skipped`);

  checkSymbolTrip(label, parseFbx(exportFbx(SYMBOL_MODEL, WHEN, version)), check);
}

// ---- every version: Blender reads it --------------------------------------------------------------

/** Blender's script: imports argv[0] and prints the FBX version it read and each mesh object's triangles, bounds (metres, z up) and parent. */
const BLENDER_IMPORT = `import bpy, sys, json
argv = sys.argv[sys.argv.index("--") + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=argv[0])
bpy.context.view_layer.update()
out = {}
for o in bpy.data.objects:
    if o.type != 'MESH':
        continue
    pts = [o.matrix_world @ v.co for v in o.data.vertices]
    out[o.name] = {"polygons": len(o.data.polygons), "parent": o.parent.name if o.parent else None,
                   "min": [round(min(p[i] for p in pts), 4) for i in range(3)], "max": [round(max(p[i] for p in pts), 4) for i in range(3)]}
print("JSON " + json.dumps(out, sort_keys=True))
`;

const blender = process.env.BLENDER;
if (!blender) {
  console.log("skip Blender checks: set BLENDER to the Blender executable to run them");
} else {
  const dir = mkdtempSync(join(tmpdir(), "rodeo-fbx-versions-"));
  const script = join(dir, "import.py");
  writeFileSync(script, BLENDER_IMPORT);
  type Seen = { version: number; objects: Record<string, { polygons: number; parent: string | null; min: V3; max: V3 }> };
  /** What Blender reads in a file: the version its importer reports, and the mesh objects. */
  const blenderReads = (file: string): Seen => {
    const log = execFileSync(blender, ["--background", "--factory-startup", "--python", script, "--", file], { encoding: "utf8", maxBuffer: 1 << 26, timeout: 600_000 });
    const json = log.split("\n").find((l) => l.startsWith("JSON "));
    return { version: Number(/FBX version: (\d+)/.exec(log)?.[1] ?? NaN), objects: json ? JSON.parse(json.slice(5)) : {} };
  };
  // the drawing in metres, z up, as Blender places it
  const want: Record<string, { min: V3; max: V3 }> = {
    Cube: { min: [0, 0, 0], max: [1, 1, 1] },
    Pillar: { min: [2, 0, 0], max: [2.5, 0.5, 3] },
    Slab: { min: [0, 0, 3], max: [3, 3, 3.1] },
  };
  let symbol74 = "";
  const symbols: [FbxVersion, string][] = [];
  for (const version of FBX_VERSIONS) {
    const label = `FBX ${version} in Blender`;
    const drawingFile = join(dir, `drawing-${version}.fbx`);
    writeFileSync(drawingFile, exportFbx(drawing, WHEN, version));
    const seen = blenderReads(drawingFile);
    check(seen.version === FILE_VERSION[version], `${label}: Blender reads it as version ${seen.version}`);
    const names = Object.keys(seen.objects).sort().join(",");
    const problems: string[] = [];
    if (names !== "Cube,Pillar,Slab") problems.push(`objects ${names}`);
    for (const [name, w] of Object.entries(want)) {
      const o = seen.objects[name];
      if (!o) continue;
      if (o.polygons !== 12) problems.push(`${name} has ${o.polygons} triangles`);
      if (![0, 1, 2].every((i) => near(o.min[i], w.min[i]) && near(o.max[i], w.max[i]))) problems.push(`${name} spans ${o.min} to ${o.max}`);
    }
    check(problems.length === 0, `${label}: Cube, Pillar and Slab, 12 triangles each, where the drawing has them${problems.length ? ` (${problems.join("; ")})` : ""}`);
    const symbolFile = join(dir, `symbol-${version}.fbx`);
    writeFileSync(symbolFile, exportFbx(SYMBOL_MODEL, WHEN, version));
    const symbol = JSON.stringify(blenderReads(symbolFile).objects);
    if (version === "7.4") symbol74 = symbol;
    symbols.push([version, symbol]);
  }
  const count = Object.keys(JSON.parse(symbol74 || "{}")).length;
  for (const [version, symbol] of symbols) {
    if (version === "7.4") continue;
    check(count > 0 && symbol === symbol74, `FBX ${version} in Blender: the symbol model's ${count} objects, triangles, bounds and parents as from the 7.4 file`);
  }
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
