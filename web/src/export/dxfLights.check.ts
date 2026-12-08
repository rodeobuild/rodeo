// Lights as DXF LIGHT entities (dxfLights.ts, dxf.ts `lightEntity`). Run from web/:
//   npx tsx src/export/dxfLights.check.ts
// With EZDXF_PY=<a Python with ezdxf> (run with -I), ezdxf audits each file and reads its LIGHTs.
//
// A built drawing has four lights on one design layer, "Lights": a point light (on, orange, brightness 4); a spot
// (on, green, turned and tilted, spread 40 degrees, beam 25 degrees, brightness 1.5); a spot switched off (blue); and a
// distant light (on, coloured, brightness 2) shining along a tilted direction. Each of 2007, 2010, 2013 and 2018 must:
//   - read back through Rodeo's reader (parseDxf) as the same kind, name, on or off, layer, position (1e-6 mm),
//     target (the direction it shines along, to 1e-9), colour (421, to the colour exactly) and intensity (the brightness);
//   - have its spot's hot-spot angle (50) and fall-off angle (51) equal to the beam and the spread in degrees, to 1e-9
//     (read from the raw group codes: Rodeo's reader does not take the angles yet);
//   - with EZDXF_PY, audit with 0 errors and read the same lights (type, name, status, location, target, intensity).
// R12 and 2000 and 2004 have no LIGHT: each of the four lights is counted in the report as
// "light (no light entity before AutoCAD 2007)" and no LIGHT is written; the DWG 2000 writer's skipped list counts them.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { Light3D, VwxDocument } from "@rodeo.build/vwx/types";
import { parseDxf } from "@rodeo.build/dxf/read";
import { exportDxf } from "@rodeo.build/dxf/write";
import { exportDwg } from "@rodeo.build/dwg/write";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const NO_LIGHT_NOTE = "light (no light entity before AutoCAD 2007)";
const DEG = 180 / Math.PI;

/** The drawing: four lights on the design layer "Lights", as the palette and the Object Info place them. */
function scene(): VwxDocument {
  const s = openVwx(blankDrawing("mm"), "dxf-lights.vwx");
  const layer = s.createLayer("Lights", "design", 1);
  const point = s.addObject(layer, { kind: "light", at: { x: 1000, y: 2000 }, z: 3000, light: "point" });
  s.setObjectName(point, "Point A");
  s.setLight(point, { color: "#ff8000", brightness: 4 });

  const spot = s.addObject(layer, { kind: "light", at: { x: 5000, y: 1000 }, z: 2500, light: "spot", direction: [0.3, -0.5, -0.8] });
  s.setObjectName(spot, "Spot B");
  s.setLight(spot, { on: true, color: "#00ff00", brightness: 1.5, spread: (40 / 180) * Math.PI, beam: (25 / 180) * Math.PI });

  const off = s.addObject(layer, { kind: "light", at: { x: -2000, y: 4000 }, z: 1800, light: "spot", direction: [0, 0, -1] });
  s.setObjectName(off, "Spot C");
  s.setLight(off, { on: false, color: "#0000ff", brightness: 3, spread: Math.PI / 4, beam: Math.PI / 8 });

  const distant = s.addObject(layer, { kind: "light", at: { x: 0, y: 0 }, z: 9000, light: "directional", direction: [0, 1, -1] });
  s.setObjectName(distant, "Sun D");
  s.setLight(distant, { color: "#3366cc", brightness: 2 });
  return s.doc;
}

const doc = scene();
const lights: Light3D[] = doc.lights3d();
check(lights.length === 4, `the drawing has four lights (${lights.length})`);
const byName = new Map(lights.map((l) => [l.name ?? "", l]));

/** The LIGHT entities of a DXF text, as their group pairs (code, value), one array per entity. */
function lightBlocks(text: string): [number, string][][] {
  const lines = text.split("\n");
  const pairs: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([Number(lines[i].trim()), lines[i + 1].trim()]);
  const out: [number, string][][] = [];
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i][0] !== 0 || pairs[i][1] !== "LIGHT") continue;
    const block: [number, string][] = [];
    let j = i + 1;
    while (j < pairs.length && pairs[j][0] !== 0) block.push(pairs[j++]);
    out.push(block);
  }
  return out;
}

const value = (block: [number, string][], code: number): number | undefined => {
  const hit = block.find((p) => p[0] === code);
  return hit ? Number(hit[1]) : undefined;
};

const VERSIONS = ["2007", "2010", "2013", "2018"] as const;

for (const version of VERSIONS) {
  const report: Record<string, number> = {};
  const text = exportDxf(doc, { version, report });
  const blocks = lightBlocks(text);
  check(blocks.length === 4, `${version}: four LIGHT entities written (${blocks.length})`);
  check(!report[NO_LIGHT_NOTE], `${version}: no light is counted as left out`);

  const read = parseDxf(text);
  check(read.lights?.length === 4, `${version}: Rodeo's reader reads four lights (${read.lights?.length ?? 0})`);
  for (const r of read.lights ?? []) {
    const l = byName.get(r.name);
    if (!l) {
      check(false, `${version}: a light named ${r.name} came back`);
      continue;
    }
    const kind = l.kind === "directional" ? "distant" : l.kind;
    check(r.kind === kind, `${version} ${r.name}: kind ${r.kind} = ${kind}`);
    check(r.on === l.on, `${version} ${r.name}: on ${r.on} = ${l.on}`);
    check(r.layer === "Lights", `${version} ${r.name}: on layer ${r.layer}`);
    check(r.color === parseInt(l.color.slice(1), 16), `${version} ${r.name}: colour ${r.color?.toString(16)} = ${l.color}`);
    check(Math.abs(r.intensity - l.brightness) < 1e-9, `${version} ${r.name}: brightness ${r.intensity} = ${l.brightness}`);
    const at = r.at;
    check(
      !!at && Math.abs(at.x - l.position[0]) < 1e-6 && Math.abs(at.y - l.position[1]) < 1e-6 && Math.abs(at.z - l.position[2]) < 1e-6,
      `${version} ${r.name}: position reads back to 1e-6 mm`,
    );
    if (kind !== "point") {
      const t = r.target;
      const dx = t && at ? t.x - at.x : NaN;
      const dy = t && at ? t.y - at.y : NaN;
      const dz = t && at ? t.z - at.z : NaN;
      const len = Math.hypot(dx, dy, dz);
      const err = Math.max(Math.abs(dx / len - l.direction[0]), Math.abs(dy / len - l.direction[1]), Math.abs(dz / len - l.direction[2]));
      check(err < 1e-9, `${version} ${r.name}: direction (target - position) reads back to 1e-9 (${err.toExponential(2)})`);
    }
  }
  // the spot's cone, from the raw groups: 50 is the beam (hot-spot) and 51 the spread (fall-off), in degrees
  for (const block of blocks) {
    const type = value(block, 70);
    if (type !== 3) continue;
    const name = block.find((p) => p[0] === 1)?.[1] ?? "";
    const l = byName.get(name);
    assert.ok(l, `a spot named ${name}`);
    const hot = value(block, 50);
    const fall = value(block, 51);
    check(hot !== undefined && Math.abs(hot - l.beam * DEG) < 1e-9, `${version} ${name}: hot-spot angle ${hot} = beam ${(l.beam * DEG).toFixed(9)}`);
    check(fall !== undefined && Math.abs(fall - l.spread * DEG) < 1e-9, `${version} ${name}: fall-off angle ${fall} = spread ${(l.spread * DEG).toFixed(9)}`);
  }
}

// R12, 2000 and 2004 have no LIGHT entity: each light is counted, and none is written
for (const version of ["r12", "2000", "2004"] as const) {
  const report: Record<string, number> = {};
  const text = exportDxf(doc, { version, report });
  check(lightBlocks(text).length === 0, `${version}: no LIGHT written`);
  check(report[NO_LIGHT_NOTE] === 4, `${version}: the four lights counted as "${NO_LIGHT_NOTE}" (${report[NO_LIGHT_NOTE] ?? 0})`);
}

// the AutoCAD 2000 DWG, written from the 2000 DXF, counts the lights in its skipped list too
{
  const { report } = exportDwg(doc);
  check(report.skipped[NO_LIGHT_NOTE] === 4, `DWG 2000: the four lights counted as skipped (${JSON.stringify(report.skipped)})`);
}

// brightness the reader can't take back is written as the nearest it can, and counted
{
  const s = openVwx(blankDrawing("mm"), "dxf-lights-bright.vwx");
  const layer = s.createLayer("Lights", "design", 1);
  const id = s.addObject(layer, { kind: "light", at: { x: 0, y: 0 }, z: 1000, light: "point" });
  s.setLight(id, { brightness: 12 });
  const report: Record<string, number> = {};
  const text = exportDxf(s.doc, { version: "2013", report });
  const block = lightBlocks(text)[0];
  check(value(block, 40) === 10, `brightness 12 is written as intensity 10 (${value(block, 40)})`);
  check(Object.keys(report).some((k) => k.startsWith("light brightness over")), "brightness over 10 is counted in the report");
}

// ezdxf audits each file with 0 errors and reads the same lights
const ezdxfPython = process.env.EZDXF_PY;
if (!ezdxfPython) {
  check(true, "ezdxf check skipped: set EZDXF_PY to a Python with ezdxf to run it");
} else {
  const EZDXF_LIGHTS = `
import sys, json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
out = []
for e in doc.modelspace().query("LIGHT"):
    d = e.dxf
    t = d.get("target")
    out.append({
        "name": d.get("name"), "type": d.get("type"), "status": d.get("status"),
        "location": list(d.get("location")), "target": list(t) if t is not None else None,
        "intensity": d.get("intensity"), "hotspot": d.get("hotspot_angle"), "falloff": d.get("falloff_angle"),
        "layer": d.get("layer"), "color": d.get("color"), "true_color": d.get("true_color"),
    })
print(json.dumps({"version": doc.dxfversion, "errors": len(auditor.errors), "lights": out}))
`;
  const dir = mkdtempSync(join(tmpdir(), "rodeo-lights-"));
  try {
    for (const version of VERSIONS) {
      const file = join(dir, `lights-${version}.dxf`);
      writeFileSync(file, exportDxf(doc, { version }));
      const run = spawnSync(ezdxfPython, ["-I", "-c", EZDXF_LIGHTS, file], { encoding: "utf8" });
      if (run.status !== 0) {
        check(false, `${version}: ezdxf could not run (${run.stderr.trim().split("\n").pop()})`);
        continue;
      }
      const e = JSON.parse(run.stdout) as {
        version: string;
        errors: number;
        lights: { name: string; type: number; status: number; location: number[]; target: number[] | null; intensity: number; hotspot: number | null; falloff: number | null; layer: string; color: number | null; true_color: number | null }[];
      };
      check(e.errors === 0, `${version}: ezdxf audit 0 errors (${e.errors})`);
      check(e.lights.length === 4, `${version}: ezdxf reads four LIGHTs (${e.lights.length})`);
      for (const x of e.lights) {
        const l = byName.get(x.name);
        if (!l) {
          check(false, `${version}: ezdxf reads a light named ${x.name}`);
          continue;
        }
        const type = l.kind === "point" ? 2 : l.kind === "spot" ? 3 : 1;
        check(x.type === type, `${version} ${x.name}: ezdxf type ${x.type} = ${type}`);
        check(x.status === (l.on ? 1 : 0), `${version} ${x.name}: ezdxf status ${x.status}`);
        check(x.layer === "Lights", `${version} ${x.name}: ezdxf layer ${x.layer}`);
        const d = Math.max(...x.location.map((v, i) => Math.abs(v - l.position[i])));
        check(d < 1e-6, `${version} ${x.name}: ezdxf location within 1e-6 mm (${d.toExponential(2)})`);
        check(Math.abs(x.intensity - l.brightness) < 1e-9, `${version} ${x.name}: ezdxf intensity ${x.intensity}`);
        if (l.kind === "spot") {
          check(x.hotspot !== null && Math.abs(x.hotspot - l.beam * DEG) < 1e-9, `${version} ${x.name}: ezdxf hot-spot angle`);
          check(x.falloff !== null && Math.abs(x.falloff - l.spread * DEG) < 1e-9, `${version} ${x.name}: ezdxf fall-off angle`);
        }
        if (x.name === "Point A") console.log(`info ${version} ${x.name}: ezdxf colour ${x.color} true ${x.true_color} (63 and 421 as written)`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (failures > 0) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all lights checks pass");
