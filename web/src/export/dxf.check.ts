// Node check of the DXF writer, for every version it writes. Run from web/: npx tsx src/export/dxf.check.ts
// One drawing holds every kind of object exportDxf draws (a line, a rectangle, a polygon, an open and a
// closed polyline, a circle, a circular arc, a full ellipse, an elliptical arc, a reversed elliptical arc,
// a locus, texts with a non-ASCII character and with more than 255 characters, a dashed line on a visible
// layer and a line on a hidden layer). Each version is written, its $ACADVER marker is checked, and it is
// read back with Rodeo's own DXF reader (parseDxf): the entities by kind, their layers, the hidden layer,
// the text, the dashed line type and the geometry survive. For the versions after R12 the handles are also
// checked (unique, with $HANDSEED above them, and every owner one of them), and the text is checked for the
// encoding each version uses: escapes before 2007, UTF-8 from 2007.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { readContainer } from "@rodeo.build/vwx/container";
import { openVwx } from "@rodeo.build/vwx";
import { type Rec, buildTree, splitRecords } from "@rodeo.build/vwx/records";
import type { FillMapping, GradientStop, HatchFill, ObjectInfo, Pt, VwxDocument } from "@rodeo.build/vwx/types";
import { boxOf, hatchFamilies, hatchStrokes } from "@rodeo.build/vwx/hatchLines";
import { patternLineOf } from "@rodeo.build/dxf/dxfHatch";
import { type DxfDrawing, type DxfShape, parseDxf } from "@rodeo.build/dxf/read";
import { parseDwg } from "@rodeo.build/dwg/read";
import { DXF_DEFAULT, DXF_VERSIONS, type DxfVersion, exportDxf } from "@rodeo.build/dxf/write";
import { type AnyDimensionFacts, type AnyDimensionLayout, type OrdinateFacts, type WrittenDimensionFacts, anyDimensionLayout } from "@rodeo.build/dxf/dxfDimension";
import { normalOf, ordinateDrawing, ordinateFrame, ordinateLength } from "../app/dimension.ts";
import { dimensionFactsOf } from "@rodeo.build/vwx/vwxDimension";
import { modelOf } from "@rodeo.build/vwx/scene3d";
import { shapeBounds } from "@rodeo.build/vwx/bounds";
import { placeMesh } from "../convert/place.ts";
import { parseObj } from "@rodeo.build/obj";

const MARKER: Readonly<Record<DxfVersion, string>> = {
  r12: "AC1009",
  "2000": "AC1015",
  "2004": "AC1018",
  "2007": "AC1021",
  "2010": "AC1024",
  "2013": "AC1027",
  "2018": "AC1032",
};

/** What the optional ezdxf audit reads back of a file: its version, its audit errors and the LINEs' colours and weights. */
interface EzdxfRead {
  version: string;
  errors: number;
  lines: { y: number; color: number | null; true: number | null; lw: number | null }[];
}

/** The Python that reads a DXF with ezdxf and prints EzdxfRead as JSON (run with -I). */
const EZDXF_READ = `
import sys, json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
lines = [{"y": e.dxf.start.y, "color": e.dxf.get("color"), "true": e.dxf.get("true_color"), "lw": e.dxf.get("lineweight")}
         for e in doc.modelspace().query("LINE")]
print(json.dumps({"version": doc.dxfversion, "errors": len(auditor.errors), "lines": lines}))
`;

/** The drawing every version is written from. */
function drawing(): VwxDocument {
  const s = openVwx(blankDrawing("mm"), "dxf-check.vwx");
  const ground = s.doc.layers()[0].id;
  // a colon and spaces: R12 turns the name into underscores and cuts it at 31 characters
  s.renameLayer(ground, "Ground level plan: site and fence");
  const upper = s.createLayer("Upper", "design", 100);
  s.setLayerVisibility(upper, "hidden");
  s.createLineType("Dash test", [0.1, 0.05], new Map());
  // an object's line style is the negative style the document lists for its line type
  const dash = s.doc.lineTypes().find((t) => t.name === "Dash test")?.style;
  if (dash === undefined) throw new Error("the dashed line type was not made");

  s.addObject(ground, { kind: "rect", x0: 0, y0: 0, x1: 2000, y1: 1000 });
  s.addObject(ground, { kind: "polygon", points: [{ x: 3000, y: 0 }, { x: 4000, y: 0 }, { x: 3500, y: 800 }], closed: true });
  s.addObject(ground, { kind: "polyline", points: [{ x: 0, y: 1200 }, { x: 1000, y: 1400 }, { x: 2000, y: 1200 }], closed: false });
  s.addObject(ground, { kind: "polyline", points: [{ x: 3000, y: 1200 }, { x: 4000, y: 1400 }, { x: 3500, y: 1900 }], closed: true });
  s.addObject(ground, { kind: "line", a: { x: 0, y: 1500 }, b: { x: 2000, y: 1500 } });
  s.addObject(ground, { kind: "line", a: { x: 0, y: 2000 }, b: { x: 2000, y: 2000 } }, undefined, { lineStyle: dash });
  s.addObject(ground, { kind: "arc", center: { x: 3000, y: 500 }, radius: 400, startAngle: 0, sweepAngle: 360 });
  s.addObject(ground, { kind: "arc", center: { x: 6000, y: 500 }, radius: 400, startAngle: 0, sweepAngle: 90 });
  s.addObject(ground, { kind: "arc", center: { x: 9000, y: 500 }, radius: 300, radiusY: 150, startAngle: 0, sweepAngle: 360 });
  s.addObject(ground, { kind: "arc", center: { x: 12000, y: 500 }, radius: 300, radiusY: 150, startAngle: 30, sweepAngle: 120 });
  s.addObject(ground, { kind: "arc", center: { x: 15000, y: 500 }, radius: 150, radiusY: 300, startAngle: 0, sweepAngle: -90 });
  s.addObject(ground, { kind: "locus", at: { x: 500, y: -500 } });
  s.addObject(ground, { kind: "text", at: { x: 0, y: -600 }, text: "Größe 5 m²", height: 250 });
  s.addObject(ground, { kind: "text", at: { x: 0, y: -1200 }, text: "ö".repeat(200) + "y".repeat(100), height: 250 });
  s.addObject(upper, { kind: "line", a: { x: 0, y: 5000 }, b: { x: 1000, y: 5000 } });
  return s.doc;
}

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The group code / value pairs of a DXF text, in order. */
function pairsOf(text: string): [number, string][] {
  const lines = text.split("\n");
  const out: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) out.push([Number(lines[i].trim()), lines[i + 1]]);
  return out;
}

/** Shape kinds of the read-back entities, counted. */
function kindCounts(d: DxfDrawing): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const e of d.entities) counts[e.shape.kind] = (counts[e.shape.kind] ?? 0) + 1;
  return counts;
}

const doc = drawing();
const GROUND = { r12: "Ground_level_plan__site_and_fen", modern: "Ground level plan_ site and fence" };

// The default is R12 and is the same text as asking for it.
check(exportDxf(doc) === exportDxf(doc, { version: "r12" }), "the default version is R12, the same text as asking for r12");
check(DXF_DEFAULT === "r12", "DXF_DEFAULT is r12");
assert.throws(() => exportDxf(doc, { version: "2020" as unknown as DxfVersion }), /Rodeo doesn't write DXF 2020 \(it writes r12, 2000/);
check(true, "an unknown version is refused, naming the ones it writes");

for (const version of DXF_VERSIONS) {
  const modern = version !== "r12";
  const text = exportDxf(doc, { version });
  const pairs = pairsOf(text);
  const marker = pairs.findIndex(([c, v]) => c === 9 && v === "$ACADVER");
  check(marker >= 0 && pairs[marker + 1][1] === MARKER[version], `${version}: $ACADVER is ${MARKER[version]}`);
  check(pairs.every(([c, v]) => c !== 1 || v.length <= 255), `${version}: no text is longer than 255 characters`);
  check(pairs.some(([c, v]) => c === 9 && v === "$DWGCODEPAGE") === modern, `${version}: $DWGCODEPAGE only after R12`);

  const d = parseDxf(text);
  const kinds = kindCounts(d);
  // R12 has no ELLIPSE, so its ellipses are 64-segment polylines; the later versions have arcs with a radiusY
  const expected = modern
    ? { point: 1, line: 3, polyline: 4, arc: 5, text: 2 }
    : { point: 1, line: 3, polyline: 7, arc: 2, text: 2 };
  check(JSON.stringify(Object.entries(kinds).sort()) === JSON.stringify(Object.entries(expected).sort()),
    `${version}: entities by kind ${JSON.stringify(kinds)}`);
  check(d.entities.length === 15, `${version}: 15 entities read back (${d.entities.length})`);
  check(d.hiddenLayers.has("UPPER"), `${version}: the hidden layer is read as hidden`);
  const layers = new Set(d.entities.map((e) => e.layer));
  check(layers.has(modern ? GROUND.modern : GROUND.r12) && layers.has("Upper"), `${version}: layers ${[...layers].join(", ")}`);

  const line = d.entities.find((e) => e.shape.kind === "line" && e.shape.a.y === 1500);
  check(line !== undefined && line.shape.kind === "line" && line.shape.b.x === 2000, `${version}: a line keeps its ends`);

  const dashed = d.entities.find((e) => e.shape.kind === "line" && e.shape.a.y === 2000);
  check(dashed !== undefined && /^Dash[ _]test[ _]1-\d+$/.test(dashed.style.lineType?.name ?? "") && (dashed.style.lineType?.dashes.length ?? 0) === 2,
    `${version}: a dashed line with its line type (${dashed?.style.lineType?.name})`);

  const accent = d.entities.find((e) => e.shape.kind === "text" && e.shape.text.startsWith("Größe"));
  const longText = d.entities.find((e) => e.shape.kind === "text" && e.shape.text.startsWith("ö"));
  check(accent !== undefined && accent.shape.kind === "text" && accent.shape.text === "Größe 5 m²",
    `${version}: the text with ö and ² reads back as "Größe 5 m²"`);
  // before 2007 a character past ASCII is \U+XXXX, which reads back as the character; 255 characters at most
  const longShort = !modern || version === "2000" || version === "2004" ? "ö".repeat(36) : "ö".repeat(200) + "y".repeat(55);
  check(longText !== undefined && longText.shape.kind === "text" && longText.shape.text === longShort,
    `${version}: long text is cut at 255 characters (${longText?.shape.kind === "text" ? longText.shape.text.length : 0} read back)`);

  const circle = d.entities.find((e) => e.shape.kind === "arc" && e.shape.center.x === 3000);
  check(circle !== undefined && circle.shape.kind === "arc" && circle.shape.radius === 400 && Math.abs(circle.shape.sweepAngle) === 360,
    `${version}: a full circle of radius 400 at (3000, 500)`);
  const arcs = d.entities.filter((e) => e.shape.kind === "arc" && e.shape.center.x === 6000);
  check(arcs.length === 1 && arcs[0].shape.kind === "arc" && Math.abs(arcs[0].shape.sweepAngle - 90) < 1e-6,
    `${version}: a circular arc sweeping 90 degrees`);

  if (modern) {
    // handles: every one unique, $HANDSEED above all of them, and every owner (330) one of them
    // the value after $HANDSEED is the seed itself, not a handle in use
    const seedIndex = pairs.findIndex(([c, v]) => c === 9 && v === "$HANDSEED");
    const seed = parseInt(pairs[seedIndex + 1][1], 16);
    const handles = pairs.filter(([c], i) => c === 5 && i !== seedIndex + 1).map(([, v]) => v);
    check(new Set(handles).size === handles.length, `${version}: every handle is unique (${handles.length})`);
    check(handles.every((h) => parseInt(h, 16) < seed), `${version}: $HANDSEED is above every handle`);
    const owners = pairs.filter(([c]) => c === 330).map(([, v]) => v);
    check(owners.every((o) => o === "0" || handles.includes(o)), `${version}: every owner is a handle in the file`);
    check(text.includes("\n100\nAcDbEntity\n") && text.includes("\n100\nAcDbBlockBegin\n"), `${version}: entities and blocks carry their subclass markers`);
    const ascii = /^[\x00-\x7f]*$/.test(text);
    check(ascii === (version === "2000" || version === "2004"), `${version}: ${ascii ? "ASCII only" : "UTF-8 text"}`);
    if (version === "2000" || version === "2004") {
      check(text.includes("Gr\\U+00F6\\U+00DFe 5 m\\U+00B2"), `${version}: the accents are \\U+ escapes`);
    } else {
      check(text.includes("Größe 5 m²"), `${version}: text written as it is (UTF-8)`);
    }
  } else {
    check(!text.includes("\n5\n") && !text.includes("LWPOLYLINE") && !text.includes("ELLIPSE"), "r12: no handles, LWPOLYLINE or ELLIPSE");
    // R12 has no UTF-8: its characters past ASCII are escapes too
    check(text.includes("Gr\\U+00F6\\U+00DFe 5 m\\U+00B2") && /^[\x00-\x7f]*$/.test(text), "r12: ASCII only, the accents are \\U+ escapes");
  }
}

// A layer named beyond ASCII: before 2007 its name is escaped in the file, and it reads back as it was named.
{
  const s = openVwx(blankDrawing("mm"), "dxf-names.vwx");
  const level = s.doc.layers()[0].id;
  s.renameLayer(level, "Étage süd");
  s.addObject(level, { kind: "line", a: { x: 0, y: 0 }, b: { x: 500, y: 0 } });
  for (const version of DXF_VERSIONS.filter((v) => v !== "r12")) {
    const text = exportDxf(s.doc, { version });
    const escaped = Number(version) < 2007;
    check(text.includes("\\U+00C9tage s\\U+00FCd") === escaped && text.includes("Étage süd") === !escaped, `${version}: the layer name is ${escaped ? "escaped" : "written as it is"} in the file`);
    const back = parseDxf(text);
    check(back.entities.length === 1 && back.entities[0].layer === "Étage süd", `${version}: the line reads back on layer "Étage süd" (${back.entities[0]?.layer})`);
  }
}

// Colours and weights: each object's pen colour and line weight are written and read back. R12 has only the
// index colour (62) and no weight; a file from 2000 on has the exact colour (420) and the weight (370) too.
// When EZDXF_PY names a Python with ezdxf (the venv in openvwx-scratch), every written version is also
// audited by ezdxf: it must read the version asked for with no errors, and read the same colours and weights.
{
  const s = openVwx(blankDrawing("mm"), "dxf-colours.vwx");
  const level = s.doc.layers()[0].id;
  const [red, navy, white] = s.addColors(["#ff0000", "#000080", "#ffffff"]);
  s.addObject(level, { kind: "line", a: { x: 0, y: 0 }, b: { x: 1000, y: 0 } }, undefined, { penFore: red, lineWeight: 35 });
  s.addObject(level, { kind: "line", a: { x: 0, y: 100 }, b: { x: 1000, y: 100 } }, undefined, { penFore: navy, lineWeight: 0 });
  s.addObject(level, { kind: "line", a: { x: 0, y: 200 }, b: { x: 1000, y: 200 } }, undefined, { penFore: white, lineWeight: 9 });
  check(s.doc.colors().some((c) => c.index === navy && c.css === "#000080"), "the navy colour is in the document palette");
  const lineAt = (d: DxfDrawing, y: number) => d.entities.find((e) => e.shape.kind === "line" && e.shape.a.y === y);

  for (const version of DXF_VERSIONS) {
    const text = exportDxf(s.doc, { version });
    const pairs = pairsOf(text);
    const modern = version !== "r12";
    const colourCodes = pairs.filter(([c]) => c === 62).map(([, v]) => Number(v));
    check(colourCodes.length >= 3 && colourCodes.every((v) => v >= 1 && v <= 255), `${version}: every object has an index colour (62) in range (${colourCodes.join(" ")})`);
    check(pairs.some(([c]) => c === 420) === modern, `${version}: true colour (420) ${modern ? "written" : "not written before 2000"}`);
    check(pairs.some(([c]) => c === 370) === modern, `${version}: line weight (370) ${modern ? "written" : "not written in R12"}`);

    const d = parseDxf(text);
    const red = lineAt(d, 0);
    const navyLine = lineAt(d, 100);
    const whiteLine = lineAt(d, 200);
    if (modern) {
      check(red?.style.color === 0xff0000 && navyLine?.style.color === 0x000080 && whiteLine?.style.color === 0xffffff,
        `${version}: red, navy and white read back exact (420)`);
      // 35 mils is 0.889 mm, and 9 mils 0.229 mm: each takes the nearest weight DXF has (0.90 and 0.25)
      check(red?.style.weight === 0.9 && navyLine?.style.weight === 0 && whiteLine?.style.weight === 0.25,
        `${version}: weights 35, 0 and 9 mils read back as 0.90, 0 and 0.25 mm (${red?.style.weight}, ${navyLine?.style.weight}, ${whiteLine?.style.weight})`);
    } else {
      check(red?.style.color === 0xff0000 && red.style.index === 1, `${version}: red is index colour 1, which reads back red`);
      check(whiteLine?.style.index === 7 && whiteLine.style.color === 0x000000, `${version}: white is index 7, black on paper`);
      check(red?.style.weight === null && navyLine?.style.weight === null, `${version}: no line weight is read back (R12 has none)`);
    }
  }

  // by class, a layer takes its class's colour and weight: the Wall class is red at 50 mils (1.27 mm, 120 in DXF)
  const wall = s.createClass("Wall");
  s.setClassAttributes(wall, { penFore: red, lineWeight: 50 });
  s.addObject(level, { kind: "line", a: { x: 0, y: 300 }, b: { x: 1000, y: 300 } }, wall);
  for (const version of DXF_VERSIONS) {
    const pairs = pairsOf(exportDxf(s.doc, { version, layersFrom: "classes" }));
    const at = pairs.findIndex(([c, v]) => c === 2 && v === "Wall");
    const end = pairs.findIndex(([c], i) => i > at && c === 0);
    const record = at < 0 ? [] : pairs.slice(at, end);
    const colour = record.find(([c]) => c === 62)?.[1];
    const weight = record.find(([c]) => c === 370)?.[1];
    const modern = version !== "r12";
    check(colour === "1" && (modern ? record.some(([c, v]) => c === 420 && v === "16711680") && weight === "120" : weight === undefined),
      `${version}: the Wall layer is red (62 1${modern ? ", 420 red, 370 120" : ""}) (${JSON.stringify(record)})`);
  }

  const ezdxfPython = process.env.EZDXF_PY;
  if (!ezdxfPython) {
    check(true, "ezdxf audit skipped: set EZDXF_PY to a Python with ezdxf to run it");
  } else {
    const dir = mkdtempSync(join(tmpdir(), "dxf-check-"));
    try {
      for (const version of DXF_VERSIONS) {
        const file = join(dir, `${version}.dxf`);
        writeFileSync(file, exportDxf(s.doc, { version }));
        const run = spawnSync(ezdxfPython, ["-I", "-c", EZDXF_READ, file], { encoding: "utf8" });
        if (run.status !== 0) {
          check(false, `${version}: ezdxf could not run (${run.stderr.trim().split("\n").pop()})`);
          continue;
        }
        const out = JSON.parse(run.stdout) as EzdxfRead;
        check(out.version === MARKER[version] && out.errors === 0, `${version}: ezdxf reads it as ${out.version} with ${out.errors} errors`);
        const at = (y: number) => out.lines.find((l) => l.y === y);
        if (version === "r12") {
          check(at(0)?.color === 1 && at(200)?.color === 7, `${version}: ezdxf reads index colours 1 and 7`);
        } else {
          check(at(0)?.true === 0xff0000 && at(100)?.true === 0x000080 && at(200)?.true === 0xffffff,
            `${version}: ezdxf reads the true colours red, navy and white`);
          check(at(0)?.lw === 90 && at(100)?.lw === 0 && at(200)?.lw === 25, `${version}: ezdxf reads the same weights, 90, 0 and 25`);
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

// Drawn features, written in every version: a fill with a hole cut from it (a HATCH with two loops), a filled
// rectangle, a filled circle and a filled rounded rectangle, an unfilled rounded rectangle, a smooth open
// polyline (a SPLINE from 2000), a two-line aligned text (MTEXT from 2000), a right-aligned text, and an extrude
// (a MESH from 2010, a polyface mesh before). Read back by parseDxf, and with EZDXF_PY by ezdxf, which reads each
// entity's own data (loops and bulges, spline degree and knots, MTEXT text, mesh corners and faces).
const ROUND_FILL_NOTE = "solid fill in R12 (outline only: R12 has no HATCH)";
const QUARTER = Math.tan(Math.PI / 8); // num() writes six decimals, so bulges are compared to 1e-5

/** What the optional ezdxf read of the features file reports, per entity kind. */
interface FeatureRead {
  version: string;
  errors: number;
  types: Record<string, number>;
  hatchLoops: number[];
  hatchBulges: number[][];
  bulges: number[];
  spline: { degree: number; knots: number[]; control: number } | null;
  mtext: string[];
  attach: number | null;
  texts: [string, number][];
  meshes: { type: string; vertices: number; faces: number }[];
}

/** The Python that reads the features file with ezdxf and prints FeatureRead as JSON (run with -I). */
const EZDXF_FEATURES = `
import sys, json
from collections import Counter
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
msp = doc.modelspace()
out = {"version": doc.dxfversion, "errors": len(auditor.errors), "types": dict(Counter(e.dxftype() for e in msp)),
       "hatchLoops": [], "hatchBulges": [], "bulges": [], "spline": None, "mtext": [], "meshes": [], "attach": None, "texts": []}
for e in msp.query("HATCH"):
    out["hatchLoops"].append(len(e.paths))
    for p in e.paths:
        if p.path_type_flags & 2:
            out["hatchBulges"].append([v[2] for v in p.vertices])
for e in msp.query("LWPOLYLINE"):
    out["bulges"] += [b for (x, y, b) in e.get_points(format="xyb") if b]
for e in msp.query("POLYLINE"):
    if e.is_poly_face_mesh:
        verts = [v for v in e.vertices if v.dxf.flags == 192]
        faces = [v for v in e.vertices if v.dxf.flags == 128]
        out["meshes"].append({"type": "POLYFACE", "vertices": len(verts), "faces": len(faces)})
    elif not e.is_3d_polyline and not e.is_polygon_mesh:
        out["bulges"] += [v.dxf.bulge for v in e.vertices if v.dxf.bulge]
for e in msp.query("SPLINE"):
    out["spline"] = {"degree": e.dxf.degree, "knots": list(e.knots), "control": len(e.control_points)}
for e in msp.query("MTEXT"):
    out["mtext"].append(e.plain_text())
    out["attach"] = e.dxf.attachment_point
out["texts"] = [[e.dxf.text, e.dxf.get("halign", 0)] for e in msp.query("TEXT")]
for e in msp.query("MESH"):
    out["meshes"].append({"type": "MESH", "vertices": len(e.vertices), "faces": len(e.faces)})
print(json.dumps(out))
`;

/** Builds the features drawing: every object of the list above, with its fill, its outline and its text. */
function featureDrawing(): VwxDocument {
  const s = openVwx(blankDrawing("mm"), "dxf-features.vwx");
  const level = s.doc.layers()[0].id;
  const [green] = s.addColors(["#00aa00"]);
  const fill = { fillPattern: 1, fillBack: green, fillFore: green, fillOpacity: 100 };
  // a square with a hole cut from it: the outline runs out along the left edge to the hole, round it, and back
  const holed = [
    { x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 2000 }, { x: 0, y: 2000 }, { x: 0, y: 1000 },
    { x: 500, y: 1000 }, { x: 1000, y: 1000 }, { x: 1000, y: 500 }, { x: 500, y: 500 }, { x: 500, y: 1000 }, { x: 0, y: 1000 },
  ];
  s.addObject(level, { kind: "polygon", points: holed, closed: true }, undefined, fill);
  s.addObject(level, { kind: "rect", x0: 3000, y0: 0, x1: 4000, y1: 1000 }, undefined, fill);
  s.addObject(level, { kind: "arc", center: { x: 5000, y: 500 }, radius: 400, startAngle: 0, sweepAngle: 360 }, undefined, fill);
  s.addObject(level, { kind: "roundrect", x0: 6000, y0: 0, x1: 8000, y1: 1000, rx: 250, ry: 250 }, undefined, fill);
  s.addObject(level, { kind: "roundrect", x0: 9000, y0: 0, x1: 11000, y1: 1000, rx: 250, ry: 250 });
  s.addObject(level, { kind: "polyline", points: [{ x: 0, y: -1000 }, { x: 1000, y: -400 }, { x: 2000, y: -1000 }, { x: 3000, y: -400 }], closed: false, smooth: true, vertices: ["corner", "bezier", "bezier", "corner"] });
  s.addObject(level, { kind: "text", at: { x: 0, y: -3000 }, text: "Line one\nLine two", height: 250, hAlign: 2, vAlign: 3, angle: 15 });
  s.addObject(level, { kind: "text", at: { x: 5000, y: -3000 }, text: "Right", height: 250, hAlign: 3, vAlign: 1 });
  s.extrudeObjects([s.addObject(level, { kind: "rect", x0: 12000, y0: 0, x1: 13000, y1: 1000 })], 2000);
  return s.doc;
}

{
  const doc = featureDrawing();
  const pieces = modelOf(doc, new Set(doc.layers().map((l) => l.id))).layers.flatMap((l) => l.objects.flatMap((o) => o.pieces));
  const triangles = pieces.reduce((n, p) => n + p.triangles.length / 9, 0);
  check(triangles === 12, `features: the extrude is ${pieces.length} piece(s) of ${triangles} triangles (a box: 12)`);
  const ezdxfPython = process.env.EZDXF_PY;

  for (const version of DXF_VERSIONS) {
    const modern = version !== "r12";
    const report: Record<string, number> = {};
    const text = exportDxf(doc, { version, report });
    const types = new Set(pairsOf(text).filter(([c]) => c === 0).map(([, v]) => v));
    const d = parseDxf(text);
    const fills = d.entities.filter((e) => e.shape.kind === "fill");
    const meshFaces = d.meshes.reduce((n, m) => n + m.faces.length, 0);
    check(d.meshes.length === pieces.length && meshFaces === triangles,
      `${version}: the extrude reads back as ${d.meshes.length} mesh with ${meshFaces} faces (${triangles} triangles)`);
    check(d.meshes.every((m) => /-3D$/i.test(m.layer) && d.hiddenLayers.has(m.layer.toUpperCase())),
      `${version}: the mesh is on its own frozen 3D layer (${[...new Set(d.meshes.map((m) => m.layer))].join(", ")})`);
    const boxPlan = d.entities.filter((e) => !/-3D$/i.test(e.layer) && JSON.stringify(e.shape).includes("13000"));
    check(boxPlan.length >= 1, `${version}: the extruded rectangle's plan outline is still written on its own layer`);
    if (modern) {
      check(types.has("HATCH") && types.has("SPLINE") && types.has("MTEXT") && types.has("LWPOLYLINE"),
        `${version}: HATCH, SPLINE, MTEXT and LWPOLYLINE are written`);
      check(types.has(Number(version) >= 2010 ? "MESH" : "POLYLINE"), `${version}: the extrude is a ${Number(version) >= 2010 ? "MESH" : "polyface POLYLINE"}`);
      check(fills.length === 4 && fills.some((e) => e.shape.kind === "fill" && e.shape.rings.length === 2),
        `${version}: four solid fills read back, one with its hole as a second ring (${fills.length})`);
      check(fills.some((e) => e.shape.kind === "fill" && e.shape.rings.some((r) => r.length >= 2 * 8)),
        `${version}: the rounded fill's ring has its corner arcs' vertices`);
    } else {
      check(!types.has("HATCH") && !types.has("SPLINE") && !types.has("MTEXT") && !types.has("MESH"),
        "r12: no HATCH, SPLINE, MTEXT or MESH: fills are outlines, curves are points, multi-line text is TEXT");
      check(fills.length === 0 && report[ROUND_FILL_NOTE] === 4,
        `r12: the four fills are outlines, counted as ${report[ROUND_FILL_NOTE] ?? 0}`);
    }
    check(report["picture left out (IMAGE needs its picture file beside the DXF)"] === undefined, `${version}: no picture in the drawing`);
    if (ezdxfPython) {
      const dir = mkdtempSync(join(tmpdir(), "dxf-features-"));
      try {
        const file = join(dir, `${version}.dxf`);
        writeFileSync(file, text);
        const run = spawnSync(ezdxfPython, ["-I", "-c", EZDXF_FEATURES, file], { encoding: "utf8" });
        if (run.status !== 0) {
          check(false, `${version}: ezdxf could not read the features (${run.stderr.trim().split("\n").pop()})`);
          continue;
        }
        const f = JSON.parse(run.stdout) as FeatureRead;
        check(f.errors === 0, `${version}: ezdxf audit of the features has ${f.errors} errors`);
        const bulgesOk = f.bulges.length === 8 && f.bulges.every((b) => Math.abs(b - QUARTER) < 1e-5);
        check(bulgesOk, `${version}: the two rounded rectangles' outlines carry eight quarter-turn bulges (${f.bulges.length})`);
        if (modern) {
          check(f.texts.some(([t, h]) => t === "Right" && h === 2), `${version}: the right-aligned text is a TEXT with 72 = 2 (right)`);
          check(f.hatchLoops.length === 4 && f.hatchLoops.includes(2) && f.hatchLoops.filter((n) => n === 1).length === 3,
            `${version}: ezdxf reads four HATCHes with loops ${f.hatchLoops.join(",")}`);
          check(f.hatchBulges.some((b) => b.length === 2 && b.every((x) => Math.abs(x - 1) < 1e-5)),
            `${version}: the filled circle is two half turns of bulge 1 in ezdxf`);
          check(f.hatchBulges.some((b) => b.filter((x) => Math.abs(x - QUARTER) < 1e-5).length === 4),
            `${version}: the filled rounded rectangle has four quarter-turn bulges in its HATCH`);
          check(f.spline !== null && f.spline.degree === 2 && f.spline.knots.join(",") === "0,0,0,1,2,2,2" && f.spline.control === 4,
            `${version}: the smooth polyline is a degree ${f.spline?.degree} spline, knots ${f.spline?.knots.join(",")} (a clamped quadratic through four points), ${f.spline?.control} control points`);
          check(f.attach === 5, `${version}: the centred two-line text is attached at middle centre (${f.attach})`);
          check(f.mtext.length === 1 && f.mtext[0].replace(/\r/g, "").split("\n").join("|") === "Line one|Line two",
            `${version}: ezdxf reads the MTEXT as "${f.mtext[0]}"`);
          const meshType = Number(version) >= 2010 ? "MESH" : "POLYFACE";
          const mesh = f.meshes.find((m) => m.type === meshType);
          check(mesh !== undefined && mesh.faces === 12 && mesh.vertices === 8, `${version}: ezdxf reads the extrude as a ${meshType} of 8 corners and 12 faces (${JSON.stringify(mesh)})`);
        } else {
          const poly = f.meshes.find((m) => m.type === "POLYFACE");
          check(poly !== undefined && poly.faces === 12 && poly.vertices === 8, `r12: ezdxf reads the extrude as a polyface of 8 corners and 12 faces (${JSON.stringify(poly)})`);
          check(f.types.MTEXT === undefined && f.types.SPLINE === undefined, "r12: ezdxf finds no MTEXT or SPLINE");
          check(f.texts.some(([t, h]) => t === "Right" && h === 2), "r12: the right-aligned text is a TEXT with 72 = 2 (right)");
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
}

// A symbol: two lines made into a definition, the instance left where they were, and two more placed at other
// points. Each is an INSERT of the block (the default), so the lines read back where each instance sits.
{
  const s = openVwx(blankDrawing("mm"), "dxf-symbol.vwx");
  const level = s.doc.layers()[0].id;
  const ids = [
    s.addObject(level, { kind: "line", a: { x: 0, y: 0 }, b: { x: 1000, y: 0 } }),
    s.addObject(level, { kind: "line", a: { x: 0, y: 500 }, b: { x: 1000, y: 500 } }),
  ];
  s.createSymbol(ids, "Pair", { x: 0, y: 0 });
  const index = s.doc.symbolDefs().find((d) => d.name === "Pair")?.index;
  if (index === undefined) throw new Error("the symbol was not made");
  s.insertSymbol(level, index, { x: 20000, y: 0 });
  s.insertSymbol(level, index, { x: 22000, y: 0 });
  for (const version of DXF_VERSIONS) {
    const lines = parseDxf(exportDxf(s.doc, { version })).entities.filter((e) => e.shape.kind === "line").map((e) => e.shape);
    const placed = lines.filter((l) => l.kind === "line" && l.a.x >= 19000);
    check(lines.length === 6 && placed.length === 4, `${version}: the symbol's two lines at the origin and two placed copies of them (${lines.length} lines, ${placed.length} placed)`);
    check(placed.some((l) => l.kind === "line" && l.a.x === 20000 && l.a.y === 500 && l.b.x === 21000 && l.b.y === 500)
      && placed.some((l) => l.kind === "line" && l.a.x === 22000 && l.a.y === 0 && l.b.x === 23000 && l.b.y === 0),
    `${version}: the copies' lines sit at their insertion points`);
  }
}

// A drawing of 3D alone (a mesh placed as an OBJ import places it, no plan drawing): its 3D layer is written on,
// not frozen, so the file does not open blank; the features drawing above, whose layer has 2D on it, has it frozen.
{
  const s = openVwx(blankDrawing("mm"), "dxf-mesh-only.vwx");
  const level = s.doc.layers()[0].id;
  const obj = "v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 1\nf 1 2 3\nf 1 3 4\n";
  placeMesh(s, level, parseObj(obj), { mm: 1000, yUp: false }, false);
  for (const version of DXF_VERSIONS) {
    const d = parseDxf(exportDxf(s.doc, { version }));
    const layers = [...new Set(d.meshes.map((m) => m.layer))];
    check(d.entities.length === 0 && d.meshes.length === 1 && layers.length === 1 && /-3D$/i.test(layers[0]) && !d.hiddenLayers.has(layers[0].toUpperCase()),
      `${version}: a drawing of 3D alone writes its mesh on a 3D layer left on (${layers.join(", ")}, ${d.entities.length} 2D)`);
  }
}

/** A read-back INSERT: its block's name, where its base point lands, its turn in degrees and its x and y scale. */
interface Placed {
  name: string;
  x: number;
  y: number;
  rot: number;
  sx: number;
  sy: number;
}

/** What ezdxf reads of a block file: its version, its audit errors, the INSERTs of the model space and of each block. */
interface EzdxfBlocks {
  version: string;
  errors: number;
  inserts: Placed[];
  blocks: Record<string, Placed[]>;
}

/** The Python that reads a block file with ezdxf and prints EzdxfBlocks as JSON (run with -I). */
const EZDXF_BLOCKS = `
import sys, json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
def inserts(layout):
    return [{"name": e.dxf.name, "x": e.dxf.insert.x, "y": e.dxf.insert.y, "rot": e.dxf.get("rotation", 0.0),
             "sx": e.dxf.get("xscale", 1.0), "sy": e.dxf.get("yscale", 1.0)} for e in layout.query("INSERT")]
blocks = {b.name: inserts(b) for b in doc.blocks if not b.name.startswith("*")}
print(json.dumps({"version": doc.dxfversion, "errors": len(auditor.errors), "inserts": inserts(doc.modelspace()), "blocks": blocks}))
`;

/** The line segments of a read-back shape: a line, and the edges of a polyline (closed or not). */
function segmentsOf(s: DxfShape): [Pt, Pt][] {
  if (s.kind === "line") return [[s.a, s.b]];
  if (s.kind === "polyline") {
    const out: [Pt, Pt][] = [];
    for (let i = 0; i + 1 < s.points.length; i++) out.push([s.points[i], s.points[i + 1]]);
    if (s.closed && s.points.length > 2) out.push([s.points[s.points.length - 1], s.points[0]]);
    return out;
  }
  return [];
}

/** Whether two lists of segments are the same, each segment matched by one of the other list within 1e-6 mm. */
function sameSegments(a: [Pt, Pt][], b: [Pt, Pt][]): boolean {
  const near = (p: Pt, q: Pt): boolean => Math.hypot(p.x - q.x, p.y - q.y) <= 1e-6;
  const left = [...b];
  for (const [p, q] of a) {
    const at = left.findIndex(([r, t]) => (near(p, r) && near(q, t)) || (near(p, t) && near(q, r)));
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return left.length === 0;
}

/** Whether two lists of INSERTs are the same: each wanted one read with its name, point, turn and scales within 1e-6. */
function sameInserts(read: Placed[], want: Placed[]): boolean {
  if (read.length !== want.length) return false;
  const near = (x: number, y: number): boolean => Math.abs(x - y) <= 1e-6;
  const left = [...read];
  for (const w of want) {
    const at = left.findIndex((r) => r.name === w.name && near(r.x, w.x) && near(r.y, w.y) && near(r.rot, w.rot) && near(r.sx, w.sx) && near(r.sy, w.sy));
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return true;
}

// Symbols as BLOCKs and INSERTs. A symbol is one BLOCK per definition, each placement an INSERT: a plain one, one
// turned by 30 degrees, one mirrored and scaled in x (a negative x scale), and a nested symbol (an INSERT inside its
// outer block) scaled in x and y. A skewed placement is written flat. Each version is read back by Rodeo's own reader
// and must give the same world geometry as the flat export (symbols: "flat"), segment for segment within 1e-6 mm.
// With EZDXF_PY, ezdxf must read the file with no audit errors and find the INSERTs with the names, points, turns and
// scales written, and the nested INSERT inside the outer block.
{
  const s = openVwx(blankDrawing("mm"), "dxf-blocks.vwx");
  const level = s.createLayer("Blocks", "design", 1);
  const a = s.addObject(level, { kind: "line", a: { x: 0, y: 0 }, b: { x: 1000, y: 0 } });
  const b = s.addObject(level, { kind: "line", a: { x: 0, y: 500 }, b: { x: 1000, y: 500 } });
  s.createSymbol([a, b], "Pair", { x: 0, y: 0 });
  const indexOf = (name: string): number => {
    const found = s.doc.symbolDefs().find((d) => d.name === name);
    if (!found) throw new Error(`the symbol ${name} was not made`);
    return found.index;
  };
  const pair = indexOf("Pair");
  // the nested instance goes into the outer symbol with a line of its own
  const nestedPair = s.insertSymbol(level, pair, { x: 0, y: 2000 });
  const c = s.addObject(level, { kind: "line", a: { x: 0, y: 3000 }, b: { x: 500, y: 3000 } });
  s.createSymbol([nestedPair, c], "Outer", { x: 0, y: 0 });
  const outer = indexOf("Outer");
  s.insertSymbol(level, pair, { x: 20000, y: 0 });
  const turned = s.insertSymbol(level, pair, { x: 30000, y: 0 });
  const turn = Math.PI / 6;
  s.transformObjects([turned], { a: Math.cos(turn), b: Math.sin(turn), c: -Math.sin(turn), d: Math.cos(turn), e: 0, f: 0 });
  const mirrored = s.insertSymbol(level, pair, { x: 40000, y: 0 });
  s.transformObjects([mirrored], { a: -2, b: 0, c: 0, d: 1, e: 0, f: 0 });
  const scaled = s.insertSymbol(level, outer, { x: 60000, y: 0 });
  s.transformObjects([scaled], { a: 2, b: 0, c: 0, d: 3, e: 0, f: 0 });
  const skewed = s.insertSymbol(level, pair, { x: 50000, y: 0 });
  s.transformObjects([skewed], { a: 1, b: 0, c: 0.5, d: 1, e: 0, f: 0 });

  // the placements a file should give: the top-level INSERTs (createSymbol leaves one of each symbol at the origin)
  const expectTop: Placed[] = [
    { name: "Pair", x: 0, y: 0, rot: 0, sx: 1, sy: 1 },
    { name: "Outer", x: 0, y: 0, rot: 0, sx: 1, sy: 1 },
    { name: "Pair", x: 20000, y: 0, rot: 0, sx: 1, sy: 1 },
    { name: "Pair", x: 30000 * Math.cos(turn), y: 30000 * Math.sin(turn), rot: 30, sx: 1, sy: 1 },
    { name: "Pair", x: -80000, y: 0, rot: 0, sx: -2, sy: 1 },
    { name: "Outer", x: 120000, y: 0, rot: 0, sx: 2, sy: 3 },
  ];
  const expectBlocks: Record<string, Placed[]> = { Outer: [{ name: "Pair", x: 0, y: 2000, rot: 0, sx: 1, sy: 1 }], Pair: [] };

  // Rodeo's own reader: the block file and the flat file, read back, give the same segments
  for (const version of DXF_VERSIONS) {
    const blocksText = exportDxf(s.doc, { version });
    const flatText = exportDxf(s.doc, { version, symbols: "flat" });
    const blocked = parseDxf(blocksText).entities.flatMap((e) => segmentsOf(e.shape));
    const flat = parseDxf(flatText).entities.flatMap((e) => segmentsOf(e.shape));
    // the name each BLOCK entity gives (its group 2, found within the entity's first pairs)
    const pairs = pairsOf(blocksText);
    const names = pairs.flatMap(([code, v], i) => (code === 0 && v === "BLOCK" ? pairs.slice(i + 1, i + 9).filter(([c]) => c === 2).map(([, n]) => n) : []));
    check(names.filter((n) => !n.startsWith("*")).sort().join(",") === "Outer,Pair", `${version}: the BLOCKs Pair and Outer are in the file (${names.join(", ")})`);
    check(flat.length === blocked.length && sameSegments(flat, blocked),
      `${version}: the block file reads back the same ${flat.length} segments as the flat export, within 1e-6 mm (${blocked.length} read)`);
    check(!flatText.includes("\nINSERT\n"), `${version}: the flat export has no INSERT (symbols: "flat" writes the drawables where they sit)`);
  }

  // a file by class: the same segments as its flat export, the symbol's entities on their classes' layers
  for (const version of ["r12", "2018"] as const) {
    const blocked = parseDxf(exportDxf(s.doc, { version, layersFrom: "classes" })).entities.flatMap((e) => segmentsOf(e.shape));
    const flat = parseDxf(exportDxf(s.doc, { version, layersFrom: "classes", symbols: "flat" })).entities.flatMap((e) => segmentsOf(e.shape));
    check(flat.length === blocked.length && sameSegments(flat, blocked), `${version}: by class, the block file reads back the flat export's ${flat.length} segments`);
  }

  // ezdxf: the same file, read with no audit errors, its INSERTs and their names, points, turns and scales as written
  const ezdxfPython = process.env.EZDXF_PY;
  if (!ezdxfPython) {
    check(true, "ezdxf INSERT audit skipped: set EZDXF_PY to a Python with ezdxf to run it");
  } else {
    const dir = mkdtempSync(join(tmpdir(), "rodeo-blocks-"));
    try {
      for (const version of DXF_VERSIONS) {
        const file = join(dir, `blocks-${version}.dxf`);
        writeFileSync(file, exportDxf(s.doc, { version }));
        const run = spawnSync(ezdxfPython, ["-I", "-c", EZDXF_BLOCKS, file], { encoding: "utf8" });
        if (run.status !== 0) {
          check(false, `${version}: ezdxf could not run (${run.stderr.trim().split("\n").pop()})`);
          continue;
        }
        const read = JSON.parse(run.stdout) as EzdxfBlocks;
        check(read.errors === 0, `${version}: ezdxf audits the block file with no errors (${read.errors} found)`);
        check(sameInserts(read.inserts, expectTop), `${version}: ezdxf reads the top-level INSERTs as written (${read.inserts.length} of ${expectTop.length})`);
        const names = Object.keys(read.blocks).sort();
        check(names.join(",") === "Outer,Pair", `${version}: ezdxf finds the blocks Outer and Pair (${names.join(", ")})`);
        check(sameInserts(read.blocks.Outer ?? [], expectBlocks.Outer) && (read.blocks.Pair ?? []).length === 0,
          `${version}: the nested Pair INSERT sits inside block Outer, and Pair holds no INSERT`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

// ---- dimensions ---------------------------------------------------------------------------------
// A dimension goes out as a DIMENSION naming its anonymous block (*D1, *D2 ...), which holds the lines, arcs and text
// it is drawn with: a linear one (its type 0 or 1), a three-point angular one (5), a radius (4) and a diameter (3).
// The built-in drawing has six dimensions made in code (an aligned one, rotated ones at 0 and 90 degrees, and one of
// each other kind): their lines, arcs and text are drawn on the layer and then taken over as each dimension's
// children, so the same document can be written as dimensions (it gives their facts) or flat (it does not), and the
// two read back to the same drawing. With EZDXF_PY the files are audited and read by ezdxf. With ROSETTA_DIR the
// public Vectorworks cases with dimensions are written too, and their DIMENSION points are compared with the DWG
// Vectorworks exports of the same drawing.

/** A linear dimension made in code: its measured points, its direction, its offset and the text it shows. */
interface DimSpec {
  a: Pt;
  b: Pt;
  u: Pt;
  offset: number;
  value: string;
}

const DIM_SPECS: DimSpec[] = [
  { a: { x: 1000, y: 2000 }, b: { x: 4000, y: 2000 }, u: { x: 1, y: 0 }, offset: 500, value: "3000" }, // aligned
  { a: { x: 0, y: 0 }, b: { x: 3000, y: 4000 }, u: { x: 1, y: 0 }, offset: -300, value: "5000" }, // rotated, 0 degrees
  { a: { x: 6000, y: 0 }, b: { x: 9000, y: 4000 }, u: { x: 0, y: 1 }, offset: 250, value: "5000" }, // rotated, 90 degrees
];

interface DimPart {
  id: string;
  facts: WrittenDimensionFacts;
  kids: string[];
  /** the text's box as the drawing has it, its middle is the DIMENSION's group 11 */
  textBox: { x0: number; y0: number; x1: number; y1: number } | null;
}

type Session = ReturnType<typeof openVwx>;
type NewShape = Parameters<Session["addObject"]>[1];

/** A dimension part whose children are the given shapes on the ground layer (the last text one is its text). */
function addPart(s: Session, ground: string, id: string, facts: WrittenDimensionFacts, shapes: NewShape[]): DimPart {
  const kids = shapes.map((sh) => s.addObject(ground, sh));
  const textId = kids.filter((_, i) => shapes[i].kind === "text").pop();
  const textObj = textId ? s.doc.objects(ground).find((o) => o.id === textId) : undefined;
  const box = textObj?.shape ? shapeBounds(textObj.shape) : null;
  return { id, facts, kids, textBox: box ? { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 } : null };
}

/** The blank drawing with the dimensions drawn on its first layer, each one's lines, arcs and text as children. */
function dimensionDrawing(): { base: VwxDocument; ground: string; parts: DimPart[] } {
  const s = openVwx(blankDrawing("mm"), "dimension-check.vwx");
  const ground = s.doc.layers()[0].id;
  const linear = DIM_SPECS.map((d, i): DimPart => {
    const n = { x: -d.u.y, y: d.u.x };
    const along = (p: Pt, v: Pt, k: number): Pt => ({ x: p.x + v.x * k, y: p.y + v.y * k });
    const foot = (p: Pt): Pt => along(d.a, d.u, (p.x - d.a.x) * d.u.x + (p.y - d.a.y) * d.u.y);
    const side = d.offset > 0 ? 1 : -1;
    const fa = along(foot(d.a), n, d.offset);
    const fb = along(foot(d.b), n, d.offset);
    const len = Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y);
    const textAt = along(along(fa, d.u, len / 2), n, side * 350);
    return addPart(s, ground, `dimension-${i + 1}`, { a: d.a, b: d.b, u: d.u, offset: d.offset }, [
      { kind: "line", a: along(d.a, n, side * 100), b: along(fa, n, side * 300) },
      { kind: "line", a: along(d.b, n, side * 100), b: along(fb, n, side * 300) },
      { kind: "line", a: along(fa, d.u, -200), b: along(fb, d.u, 200) },
      { kind: "text", at: textAt, text: d.value, height: 250 },
    ]);
  });
  // a three-point angular dimension: the vertex (12000, 8000), its two measured points on the lines through it and the
  // arc of radius 3000 whose point at 45 degrees is the arc point (group 10)
  const k = Math.SQRT1_2;
  const v = { x: 12000, y: 8000 };
  const angular = addPart(s, ground, "dimension-4", { kind: "angular", a: { x: 16000, y: 8000 }, b: { x: 12000, y: 12000 }, vertex: v, arc: { x: v.x + 3000 * k, y: v.y + 3000 * k } }, [
    { kind: "line", a: { x: 13000, y: 8000 }, b: { x: 16500, y: 8000 } },
    { kind: "line", a: { x: 12000, y: 9000 }, b: { x: 12000, y: 12500 } },
    { kind: "arc", center: v, radius: 3000, startAngle: 0, sweepAngle: 90 },
    { kind: "text", at: { x: 14600, y: 10200 }, text: "90", height: 250 },
  ]);
  // a radius: the circle's centre (20000, 4000) is the first point and the point on it (25000, 4000) the second
  const radius = addPart(s, ground, "dimension-5", { kind: "radial", diameter: false, a: { x: 20000, y: 4000 }, b: { x: 25000, y: 4000 } }, [
    { kind: "line", a: { x: 25000, y: 4000 }, b: { x: 26500, y: 4000 } },
    { kind: "line", a: { x: 26500, y: 4000 }, b: { x: 28000, y: 4000 } },
    { kind: "text", at: { x: 27000, y: 4250 }, text: "5000", height: 250 },
  ]);
  // a diameter: two points on the circle (35000, 4000) and (45000, 4000), opposite each other
  const diameter = addPart(s, ground, "dimension-6", { kind: "radial", diameter: true, a: { x: 35000, y: 4000 }, b: { x: 45000, y: 4000 } }, [
    { kind: "line", a: { x: 45000, y: 4000 }, b: { x: 46500, y: 4000 } },
    { kind: "line", a: { x: 46500, y: 4000 }, b: { x: 48000, y: 4000 } },
    { kind: "text", at: { x: 47000, y: 4250 }, text: "10000", height: 250 },
  ]);
  return { base: s.doc, ground, parts: [...linear, angular, radius, diameter] };
}

/**
 * The document with its dimensions as the record would have them: the dimension objects (type 63, no shape) on the
 * ground layer, each with its drawables as children. `withFacts` gives the dimensions' facts (dimensionOf); without
 * them the same drawables are written flat, which is the export a document that gives no facts makes.
 */
function withDimensions(base: VwxDocument, ground: string, parts: DimPart[], withFacts: boolean): VwxDocument {
  const childIds = new Set(parts.flatMap((p) => p.kids));
  const at = new Map(base.objects(ground).map((o): [string, ObjectInfo] => [o.id, o]));
  const synthetic: ObjectInfo[] = parts.flatMap((p): ObjectInfo[] => {
    const dim: ObjectInfo = { id: p.id, type: 63, typeName: "type-63", kind: "other", layerId: ground, parentId: null, classIndex: 0, className: "None", shape: null, attrs: null };
    const kids = p.kids.map((id): ObjectInfo => ({ ...(at.get(id) as ObjectInfo), parentId: p.id }));
    return [dim, ...kids];
  });
  const extra: Record<string | symbol, unknown> = {
    objects: (layerId: string): ObjectInfo[] =>
      layerId === ground ? [...base.objects(layerId).filter((o) => !childIds.has(o.id)), ...synthetic] : base.objects(layerId),
  };
  if (withFacts) extra.dimensionOf = (id: string): WrittenDimensionFacts | null => parts.find((p) => p.id === id)?.facts ?? null;
  return new Proxy(base, {
    get(target, prop) {
      if (prop in extra) return extra[prop];
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** An ordinate the tool makes from `origin` to `feature`, its line run through `cursor`, as its lines and text on the layer. */
function ordinatePart(s: Session, ground: string, id: string, origin: Pt, feature: Pt, cursor: Pt, value: string): DimPart {
  const frame = ordinateFrame(origin, cursor);
  const drawing = ordinateDrawing(feature, cursor, frame, 1, value);
  const n = normalOf(frame);
  const off = (cursor.x - feature.x) * n.x + (cursor.y - feature.y) * n.y;
  const facts: OrdinateFacts = {
    kind: "ordinate",
    origin,
    feature,
    leader: { x: feature.x + n.x * off, y: feature.y + n.y * off },
    xType: frame.axis === "horizontal",
    measurement: ordinateLength(origin, feature, frame),
  };
  const shapes: NewShape[] = [
    ...drawing.lines.map((l): NewShape => ({ kind: "line", a: l.a, b: l.b })),
    { kind: "text", at: drawing.text.at, text: drawing.text.value, height: drawing.text.height },
  ];
  return addPart(s, ground, id, facts, shapes);
}

/** The DIMENSIONs of a symbol's block and of model space, the INSERTs of the named block, and the audit errors, by ezdxf. */
const EZDXF_SYMBOL = `
import sys, json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
name = sys.argv[2]
inserts = sum(1 for e in doc.modelspace().query("INSERT") if e.dxf.name == name)
block = doc.blocks.get(name)
print(json.dumps({"errors": len(auditor.errors), "inserts": inserts, "modelspace": len(list(doc.modelspace().query("DIMENSION"))),
                  "block": len(list(block.query("DIMENSION"))) if block is not None else -1,
                  "blockNames": sorted(b.name for b in doc.blocks if b.name.startswith("*D"))}))
`;

/** The groups of each entity of a type, in the order the file has them (the entity's own groups, its 0 left out). */
function entitiesNamed(text: string, type: string): [number, string][][] {
  const out: [number, string][][] = [];
  let cur: [number, string][] | null = null;
  for (const p of pairsOf(text)) {
    if (p[0] === 0) {
      cur = p[1] === type ? [] : null;
      if (cur) out.push(cur);
    } else if (cur) cur.push(p);
  }
  return out;
}

/** The first value of a group code in an entity's groups, or undefined. */
const groupOf = (ps: [number, string][], code: number): string | undefined => ps.find(([c]) => c === code)?.[1];
/** A point from an entity's groups: x at `code`, y at code 20 and z at 30 on, as written. */
const pointOf = (ps: [number, string][], code: number): Pt => ({ x: Number(groupOf(ps, code)), y: Number(groupOf(ps, code + 10)) });

/** The names of the BLOCKs in a file, as the BLOCKS section names them (group 2 of each BLOCK). */
function blockNamesOf(text: string): string[] {
  const pairs = pairsOf(text);
  return pairs.flatMap(([code, v], i) => (code === 0 && v === "BLOCK" ? pairs.slice(i + 1, i + 9).filter(([c]) => c === 2).map(([, n]) => n) : []));
}

/** Read-back line segments and shape kinds of a DXF text, as the reader gives them. */
function drawnOf(text: string): { segments: [Pt, Pt][]; kinds: Record<string, number> } {
  const d = parseDxf(text);
  return { segments: d.entities.flatMap((e) => segmentsOf(e.shape)), kinds: kindCounts(d) };
}

/** The rosetta corpus folder, when given (the public Vectorworks cases with dimensions). */
const ROSETTA_CASES = ROSETTA_DIMENSION_CASES();

function ROSETTA_DIMENSION_CASES(): string[] {
  const dir = process.env.ROSETTA_DIR;
  if (!dir || !existsSync(`${dir}/files`)) return [];
  return readdirSync(`${dir}/files`).filter((c) => c.startsWith("annotation.dimension.") && existsSync(`${dir}/files/${c}/${c}.v2023.vwx`));
}

/** The Python that reads a DXF's DIMENSIONs with ezdxf and prints their points, type and measurement as JSON (run with -I). */
const EZDXF_DIMS = `
import sys, json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
dims = []
def vec(v):
    return [v.x, v.y] if hasattr(v, "x") else v
ents = list(doc.modelspace().query("DIMENSION"))
for b in doc.blocks:
    if not b.name.startswith("*"):
        ents += list(b.query("DIMENSION"))
for e in ents:
    d = e.dxf
    dims.append({"block": d.get("geometry", ""), "defpoint": [d.defpoint.x, d.defpoint.y], "defpoint2": [d.defpoint2.x, d.defpoint2.y],
                 "defpoint3": [d.defpoint3.x, d.defpoint3.y], "defpoint4": [d.defpoint4.x, d.defpoint4.y], "dimtype": d.get("dimtype", 0), "angle": d.get("angle", None),
                 "leader_length": d.get("leader_length", None), "measurement": d.get("actual_measurement", None), "get_measurement": vec(e.get_measurement())})
print(json.dumps({"version": doc.dxfversion, "errors": len(auditor.errors), "anonymous": sorted(b.name for b in doc.blocks if b.name.startswith("*D")), "dims": dims}))
`;

interface EzdxfDim {
  block: string;
  defpoint: [number, number];
  defpoint2: [number, number];
  defpoint3: [number, number];
  defpoint4: [number, number];
  dimtype: number;
  angle: number | null;
  leader_length: number | null;
  measurement: number | null;
  get_measurement: number | number[] | null;
}

interface EzdxfDims {
  version: string;
  errors: number;
  anonymous: string[];
  dims: EzdxfDim[];
}

/**
 * What a DIMENSION should read as: its block, its type (group 70 without the own-block bit), its points (10, and 13 to 15
 * where the kind has them), its measurement (group 42 when written, what ezdxf measures), its angle (50), its leader
 * length (40) and its subclass markers.
 */
interface WantDim {
  block: string;
  /** 0 rotated linear, 1 aligned, 3 diameter, 4 radius, 5 three-point angular, 6 ordinate; plus 64 for an X-type ordinate */
  type: number;
  p10: Pt;
  /** group 11, checked when given */
  text: Pt | null;
  p13?: Pt;
  p14?: Pt;
  p15?: Pt;
  /** group 42, written for a linear dimension only */
  length?: number;
  /** group 50, written for a rotated linear dimension only */
  angle?: number;
  /** group 40, written for a radius and a diameter only */
  leader?: number;
  /** what ezdxf's get_measurement gives: a length, or an angle in degrees for the angular kind */
  measure: number;
  /** an ordinate's get_measurement is the vector from its datum to its feature point (ezdxf's get_feature_location) */
  vector?: Pt;
  markers: string[];
}

/** The DIMENSION a layout is written as, with the groups and markers the writer gives it. */
function wantOf(block: string, l: AnyDimensionLayout, text: Pt | null): WantDim {
  const base = ["AcDbEntity", "AcDbDimension"];
  if (l.kind === "ordinate") {
    return { block, type: 6 | (l.xType ? 64 : 0), p10: l.origin, text, p13: l.feature, p14: l.leader, length: l.measurement, vector: { x: l.feature.x - l.origin.x, y: l.feature.y - l.origin.y }, measure: 0, markers: [...base, "AcDbOrdinateDimension"] };
  }
  if (l.kind === "linear") {
    return { block, type: l.aligned ? 1 : 0, p10: l.line, text, p13: l.b, p14: l.a, length: l.length, angle: l.aligned ? undefined : l.angle, measure: l.length, markers: [...base, l.aligned ? "AcDbAlignedDimension" : "AcDbRotatedDimension"] };
  }
  if (l.kind === "angular") {
    return { block, type: 5, p10: l.arc, text, p13: l.a, p14: l.b, p15: l.vertex, measure: l.angle, markers: [...base, "AcDb3PointAngularDimension"] };
  }
  return { block, type: l.diameter ? 3 : 4, p10: l.a, text, p15: l.b, leader: 0, measure: l.length, markers: [...base, l.diameter ? "AcDbDiametricDimension" : "AcDbRadialDimension"] };
}

/** Whether the DIMENSIONs of a written file are the ones wanted, in order, each group within 1e-6 mm. */
function dimensionsAsWanted(text: string, wanted: WantDim[], version: DxfVersion): string[] {
  const problems: string[] = [];
  const ents = entitiesNamed(text, "DIMENSION");
  if (ents.length !== wanted.length) problems.push(`${ents.length} DIMENSIONs for ${wanted.length} dimensions`);
  const names = new Set(blockNamesOf(text));
  const records = new Set(entitiesNamed(text, "BLOCK_RECORD").map((ps) => groupOf(ps, 2)));
  ents.forEach((ps, i) => {
    const w = wanted[i];
    if (!w) return;
    const near = (p: Pt, q: Pt): boolean => Math.hypot(p.x - q.x, p.y - q.y) <= 1e-6;
    if (groupOf(ps, 2) !== w.block) problems.push(`#${i}: block ${groupOf(ps, 2)} not ${w.block}`);
    if (!names.has(w.block)) problems.push(`#${i}: block ${w.block} is not in BLOCKS`);
    if (version !== "r12" && !records.has(w.block)) problems.push(`#${i}: block ${w.block} has no BLOCK_RECORD`);
    if (!near(pointOf(ps, 10), w.p10)) problems.push(`#${i}: point 10 ${JSON.stringify(pointOf(ps, 10))}`);
    if (w.p13 && !near(pointOf(ps, 13), w.p13)) problems.push(`#${i}: point 13 ${JSON.stringify(pointOf(ps, 13))}`);
    if (w.p14 && !near(pointOf(ps, 14), w.p14)) problems.push(`#${i}: point 14 ${JSON.stringify(pointOf(ps, 14))}`);
    if (w.p15 && !near(pointOf(ps, 15), w.p15)) problems.push(`#${i}: point 15 ${JSON.stringify(pointOf(ps, 15))}`);
    const length = groupOf(ps, 42);
    if (w.length === undefined ? length !== undefined : Math.abs(Number(length) - w.length) > 1e-6) problems.push(`#${i}: measurement ${length} not ${w.length ?? "absent"}`);
    if (groupOf(ps, 70) !== String(w.type | 32)) problems.push(`#${i}: type ${groupOf(ps, 70)}`);
    if (w.text && !near(pointOf(ps, 11), w.text)) problems.push(`#${i}: text point 11 is not the text's middle`);
    const angle = groupOf(ps, 50);
    if (w.angle === undefined ? angle !== undefined : angle === undefined || Math.abs(Number(angle) - w.angle) > 1e-6) problems.push(`#${i}: angle ${angle}, wanted ${w.angle ?? "none"}`);
    const leader = groupOf(ps, 40);
    if (w.leader === undefined ? leader !== undefined : leader === undefined || Number(leader) !== w.leader) problems.push(`#${i}: leader length ${leader}`);
    const markers = ps.filter(([c]) => c === 100).map(([, v]) => v);
    const want = version === "r12" ? [] : w.markers;
    if (JSON.stringify(markers) !== JSON.stringify(want)) problems.push(`#${i}: subclass markers ${markers.join(",") || "none"}`);
  });
  return problems;
}

/** The wanted DIMENSIONs of the built-in drawing: each part's facts with its layout, in the order they are written. */
function builtinWanted(parts: DimPart[]): WantDim[] {
  return parts.map((p, i): WantDim => {
    const l = anyDimensionLayout(p.facts, p.textBox ? { x: (p.textBox.x0 + p.textBox.x1) / 2, y: (p.textBox.y0 + p.textBox.y1) / 2 } : null);
    return wantOf(`*D${i + 1}`, l, l.text);
  });
}

/**
 * What ezdxf makes of one written file's DIMENSIONs: no audit errors, the anonymous blocks it finds, and each DIMENSION's
 * block, points, type, angle and measurement as wanted. Returns the problems (none when all is well).
 */
function ezdxfDimensionProblems(python: string, dir: string, text: string, version: DxfVersion, wanted: WantDim[]): string[] {
  const file = join(dir, `dims-${version}-${Math.random().toString(36).slice(2, 8)}.dxf`);
  writeFileSync(file, text);
  const run = spawnSync(python, ["-I", "-c", EZDXF_DIMS, file], { encoding: "utf8" });
  if (run.status !== 0) return [`ezdxf could not run (${run.stderr.trim().split("\n").pop()})`];
  const read = JSON.parse(run.stdout) as EzdxfDims;
  const problems: string[] = [];
  if (read.errors !== 0) problems.push(`${read.errors} audit errors`);
  const wantedBlocks = wanted.map((w) => w.block).sort().join(",");
  if (read.anonymous.slice().sort().join(",") !== wantedBlocks) problems.push(`anonymous blocks ${read.anonymous.join(", ")}`);
  if (read.dims.length !== wanted.length) problems.push(`${read.dims.length} DIMENSIONs for ${wanted.length}`);
  wanted.forEach((w, i) => {
    const d = read.dims[i];
    const near = (p: number[], q: Pt): boolean => Math.hypot(p[0] - q.x, p[1] - q.y) <= 1e-6;
    if (!d) return;
    if (d.block !== w.block) problems.push(`block ${d.block}`);
    if (!near(d.defpoint, w.p10)) problems.push(`defpoint ${d.defpoint}`);
    if (w.p13 && !near(d.defpoint2, w.p13)) problems.push(`defpoint2 ${d.defpoint2}`);
    if (w.p14 && !near(d.defpoint3, w.p14)) problems.push(`defpoint3 ${d.defpoint3}`);
    if (w.p15 && !near(d.defpoint4, w.p15)) problems.push(`defpoint4 ${d.defpoint4}`);
    if (w.length !== undefined && (d.measurement === null || Math.abs(d.measurement - w.length) > 1e-6)) problems.push(`measurement ${d.measurement}`);
    if (w.vector) {
      if (!Array.isArray(d.get_measurement) || !near(d.get_measurement, w.vector)) problems.push(`get_measurement ${JSON.stringify(d.get_measurement)}, wanted the feature's vector`);
    } else if (typeof d.get_measurement !== "number" || Math.abs(d.get_measurement - w.measure) > 1e-6) problems.push(`get_measurement ${JSON.stringify(d.get_measurement)}, wanted ${w.measure}`);
    if ((d.dimtype & 7) !== (w.type & 7) || (d.dimtype & 32) === 0) problems.push(`dimtype ${d.dimtype}`);
    if (((d.dimtype & 64) !== 0) !== ((w.type & 64) !== 0)) problems.push(`dimtype ${d.dimtype}: X-type bit`);
    if (w.angle !== undefined && (d.angle === null || Math.abs(d.angle - w.angle) > 1e-6)) problems.push(`angle ${d.angle}`);
    if (w.leader !== undefined && (d.leader_length === null || Math.abs(d.leader_length - w.leader) > 1e-6)) problems.push(`leader_length ${d.leader_length}`);
  });
  return problems;
}

// (1) the built-in drawing, written in every version: its DIMENSIONs as wanted, its anonymous blocks, and read back
// the same as the flat export of the same drawing.
{
  const built = dimensionDrawing();
  const asDims = withDimensions(built.base, built.ground, built.parts, true);
  const flat = withDimensions(built.base, built.ground, built.parts, false);
  const wanted = builtinWanted(built.parts);
  const kinds = wanted.map((w) => w.type);
  check(wanted.length === 6 && kinds.filter((t) => t === 0).length === 2 && kinds.includes(1) && kinds.includes(5) && kinds.includes(3) && kinds.includes(4),
    "built-in: two rotated, one aligned, one three-point angular, one radius and one diameter are laid out");
  const ezdxfPython = process.env.EZDXF_PY;
  const dir = ezdxfPython ? mkdtempSync(join(tmpdir(), "rodeo-dims-")) : null;
  try {
    for (const version of DXF_VERSIONS) {
      const text = exportDxf(asDims, { version });
      const flatText = exportDxf(flat, { version });
      const problems = dimensionsAsWanted(text, wanted, version);
      check(problems.length === 0, `${version}: the built-in drawing's DIMENSIONs are as laid out${problems.length ? ` (${problems.slice(0, 3).join("; ")})` : ""}`);
      check(!flatText.includes("\nDIMENSION\n"), `${version}: a document with no facts writes its dimensions flat (no DIMENSION)`);
      const back = drawnOf(text);
      const flatBack = drawnOf(flatText);
      check(JSON.stringify(back.kinds) === JSON.stringify(flatBack.kinds) && back.segments.length === flatBack.segments.length && sameSegments(back.segments, flatBack.segments),
        `${version}: read back, the DIMENSIONs draw the same ${flatBack.segments.length} segments and shapes as the flat export (${JSON.stringify(back.kinds)})`);
      if (ezdxfPython && dir) {
        const problems = ezdxfDimensionProblems(ezdxfPython, dir, text, version, wanted);
        check(problems.length === 0, `${version}: ezdxf audits the DIMENSION file and reads each DIMENSION as written${problems.length ? ` (${problems.slice(0, 4).join("; ")})` : ""}`);
      } else if (version === "r12") {
        check(true, "ezdxf DIMENSION audit skipped: set EZDXF_PY to a Python with ezdxf to run it");
      }
    }
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

// (5) through (7) use the facts the document would give for an ordinate, a dimension inside a symbol and a dimension on a
// sheet. The ordinate is made by the tool's own code (app/dimension.ts) as plain lines and text; the document keeps no
// record of it yet, so its facts come through dimensionOf here, as the built-in drawing's kinds do.

/** The round trip every case makes: each version's DIMENSIONs as laid out, the flat export with none, the read back, and ezdxf. */
function roundTrip(label: string, asDims: VwxDocument, flat: VwxDocument, wanted: WantDim[]): void {
  const ezdxfPython = process.env.EZDXF_PY;
  const dir = ezdxfPython ? mkdtempSync(join(tmpdir(), "rodeo-dims-")) : null;
  try {
    for (const version of DXF_VERSIONS) {
      const text = exportDxf(asDims, { version });
      const flatText = exportDxf(flat, { version });
      const problems = dimensionsAsWanted(text, wanted, version);
      check(problems.length === 0, `${label} ${version}: its DIMENSIONs are as laid out${problems.length ? ` (${problems.slice(0, 3).join("; ")})` : ""}`);
      check(!flatText.includes("\nDIMENSION\n"), `${label} ${version}: a document with no facts writes it flat (no DIMENSION)`);
      const back = drawnOf(text);
      const flatBack = drawnOf(flatText);
      check(JSON.stringify(back.kinds) === JSON.stringify(flatBack.kinds) && back.segments.length === flatBack.segments.length && sameSegments(back.segments, flatBack.segments),
        `${label} ${version}: read back, the DIMENSIONs draw the same ${flatBack.segments.length} segments and shapes as the flat export (${JSON.stringify(back.kinds)})`);
      if (ezdxfPython && dir) {
        const audit = ezdxfDimensionProblems(ezdxfPython, dir, text, version, wanted);
        check(audit.length === 0, `${label} ${version}: ezdxf audits the file and reads each DIMENSION as written${audit.length ? ` (${audit.slice(0, 4).join("; ")})` : ""}`);
      } else if (version === "r12") {
        check(true, `${label}: ezdxf DIMENSION audit skipped: set EZDXF_PY to a Python with ezdxf to run it`);
      }
    }
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

// (5) ordinates. An X-type one: the frame measures along x (dragged up or down), so its dimension line runs across and its
// extension line stands upright. A Y-type one: dragged across, so it measures along y. Each is written as an ordinate
// DIMENSION (type 6, bit 64 for the X-type), with its datum (10), feature point (13), leader end (14) and measurement (42).
{
  const s = openVwx(blankDrawing("mm"), "dimension-ordinate-check.vwx");
  const ground = s.doc.layers()[0].id;
  const origin = { x: 1000, y: 2000 };
  const ordinates = [
    ordinatePart(s, ground, "ordinate-x", origin, { x: 4000, y: 3500 }, { x: 4000, y: 6000 }, "3000"),
    ordinatePart(s, ground, "ordinate-y", origin, { x: 6500, y: 6000 }, { x: 9000, y: 6000 }, "4000"),
  ];
  const wantedOrdinates = builtinWanted(ordinates);
  check(wantedOrdinates.map((w) => w.type).join(",") === "70,6", "ordinates: the X-type one is type 70 (6 with bit 64) and the Y-type one 6");
  roundTrip("ordinates", withDimensions(s.doc, ground, ordinates, true), withDimensions(s.doc, ground, ordinates, false), wantedOrdinates);
}

// (6) a linear dimension inside a symbol definition, the symbol placed twice. Its DIMENSION goes into the symbol's BLOCK,
// naming its own anonymous block, so each INSERT shows it; with no facts its lines and text are drawn flat, as before.
{
  const s = openVwx(blankDrawing("mm"), "dimension-symbol-check.vwx");
  const level = s.createLayer("Symbols", "design", 1);
  const facts: AnyDimensionFacts = { a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, u: { x: 1, y: 0 }, offset: 500 };
  const part = addPart(s, level, "symbol-dimension", facts, [
    { kind: "line", a: { x: 0, y: 100 }, b: { x: 0, y: 600 } },
    { kind: "line", a: { x: 4000, y: 100 }, b: { x: 4000, y: 600 } },
    { kind: "line", a: { x: 0, y: 500 }, b: { x: 4000, y: 500 } },
    { kind: "text", at: { x: 2000, y: 600 }, text: "4000", height: 250 },
  ]);
  const outline = s.addObject(level, { kind: "line", a: { x: 0, y: -500 }, b: { x: 4000, y: -500 } });
  s.createSymbol([outline, ...part.kids], "Dimmed", { x: 0, y: 0 });
  const dimmed = s.doc.symbolDefs().find((d) => d.name === "Dimmed");
  if (!dimmed) throw new Error("the symbol Dimmed was not made");
  s.insertSymbol(level, dimmed.index, { x: 20000, y: 5000 });
  const dimId = part.id;
  const withSymbolDims = (withFacts: boolean): VwxDocument => {
    const kids = new Set(part.kids);
    const dimObj: ObjectInfo = { id: dimId, type: 63, typeName: "type-63", kind: "other", layerId: level, parentId: null, classIndex: 0, className: "None", shape: null, attrs: null };
    const extra: Record<string | symbol, unknown> = {
      symbolObjects: (index: number): ObjectInfo[] => {
        const real = s.doc.symbolObjects(index);
        if (index !== dimmed.index) return real;
        return [dimObj, ...real.map((o): ObjectInfo => (kids.has(o.id) ? { ...o, parentId: dimId } : o))];
      },
    };
    if (withFacts) extra.dimensionOf = (id: string): WrittenDimensionFacts | null => (id === dimId ? facts : null);
    return new Proxy(s.doc, {
      get(target, prop) {
        if (prop in extra) return extra[prop];
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };
  const wantedSymbol = builtinWanted([part]);
  roundTrip("symbol dimension", withSymbolDims(true), withSymbolDims(false), wantedSymbol);
  // the file by ezdxf: the DIMENSION sits in the symbol's block, not in model space, and the symbol is placed twice
  const sample = exportDxf(withSymbolDims(true), { version: "2018" });
  const ezdxfPython = process.env.EZDXF_PY;
  if (ezdxfPython) {
    const dir = mkdtempSync(join(tmpdir(), "rodeo-symbol-dims-"));
    try {
      const file = join(dir, "symbol-dimension.dxf");
      writeFileSync(file, sample);
      const run = spawnSync(ezdxfPython, ["-I", "-c", EZDXF_SYMBOL, file, "Dimmed"], { encoding: "utf8" });
      const read = run.status === 0 ? (JSON.parse(run.stdout) as { errors: number; inserts: number; modelspace: number; block: number; blockNames: string[] }) : null;
      check(read !== null && read.errors === 0 && read.inserts === 2 && read.modelspace === 0 && read.block === 1,
        `symbol dimension: ezdxf finds 2 INSERTs of Dimmed, no DIMENSION in model space and 1 in its block, with 0 audit errors (${run.status === 0 ? run.stdout.trim() : run.stderr.trim().split("\n").pop()})`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } else {
    check(true, "symbol dimension: ezdxf placement check skipped: set EZDXF_PY to a Python with ezdxf to run it");
  }
}

// (7) a dimension on a sheet layer. A sheet's objects are written in model space in R12 and on its paper (a layout, dxfLayouts.check.ts)
// from 2000 on; the DIMENSION is only written for a design layer, so a sheet's dimension goes out flat even when the document gives
// its facts. Both exports here put the sheet the same way, so the comparison holds in every version.
{
  const s = openVwx(blankDrawing("mm"), "dimension-sheet-check.vwx");
  const sheet = s.createLayer("Sheet", "sheet", 1);
  const sheetDim = addPart(s, sheet, "sheet-dimension", { a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, u: { x: 1, y: 0 }, offset: 500 }, [
    { kind: "line", a: { x: 0, y: 100 }, b: { x: 0, y: 600 } },
    { kind: "line", a: { x: 4000, y: 100 }, b: { x: 4000, y: 600 } },
    { kind: "line", a: { x: 0, y: 500 }, b: { x: 4000, y: 500 } },
    { kind: "text", at: { x: 2000, y: 600 }, text: "4000", height: 250 },
  ]);
  const asSheet = withDimensions(s.doc, sheet, [sheetDim], true);
  const flatSheet = withDimensions(s.doc, sheet, [sheetDim], false);
  for (const version of DXF_VERSIONS) {
    const text = exportDxf(asSheet, { version });
    const flatText = exportDxf(flatSheet, { version });
    check(!text.includes("\nDIMENSION\n"), `${version}: a dimension on a sheet layer is not written as a DIMENSION, even with facts`);
    check(JSON.stringify(drawnOf(text)) === JSON.stringify(drawnOf(flatText)), `${version}: a sheet's dimension draws the same as the flat export`);
  }
}

// (2) the public Vectorworks cases: each dimension record's facts (by its kind, dimensionFactsOf) are the DWG's own
// DIMENSION points: a linear one's 13 and 14 with 10, a three-point angular one's 13, 14, 15 and 10, a radius's or
// diameter's 10 and 15 with the DWG kind that says which. The DIMENSIONs written from the records are read back and
// audited the same way.
const rosettaDir = process.env.ROSETTA_DIR;
if (rosettaDir && ROSETTA_CASES.length) {
  const matched: Record<string, [number, number]> = { linear: [0, 0], angular: [0, 0], radial: [0, 0] };
  const ezdxfPython = process.env.EZDXF_PY;
  const rdir = ezdxfPython ? mkdtempSync(join(tmpdir(), "rodeo-rosetta-dims-")) : null;
  const kindOf = (f: AnyDimensionFacts): string => ("kind" in f ? f.kind : "linear");
  for (const c of ROSETTA_CASES) {
    const dir = `${rosettaDir}/files/${c}`;
    const vwxPath = `${dir}/${c}.v2023.vwx`;
    const bytes = new Uint8Array(readFileSync(vwxPath));
    const roots = buildTree(splitRecords(readContainer(bytes).raw));
    const recs = new Map<string, Rec>();
    const walk = (r: Rec): void => {
      if (r.type === 63) recs.set(r.guid, r);
      r.children.forEach(walk);
    };
    roots.forEach(walk);
    const facts = (id: string): AnyDimensionFacts | null => {
      const r = recs.get(id);
      return r ? dimensionFactsOf(r.data, r.children) : null;
    };
    const session = openVwx(bytes, `${c}.v2023.vwx`);
    // the opened drawing gives its linear dimensions' facts itself (Model.dimensionOf); they must be the record's
    const withModel = session.doc as VwxDocument & { dimensionOf?(id: string): AnyDimensionFacts | null };
    const docIds = session.doc.layers().flatMap((l) => session.doc.objects(l.id).filter((o) => o.type === 63).map((o) => o.id));
    const linearIds = docIds.filter((id) => facts(id) && kindOf(facts(id) as AnyDimensionFacts) === "linear");
    check(typeof withModel.dimensionOf === "function" && linearIds.every((id) => JSON.stringify(withModel.dimensionOf?.(id) ?? null) === JSON.stringify(facts(id))),
      `rosetta ${c}: the opened drawing gives each linear dimension's facts as its record holds them (${linearIds.length})`);
    // the export reads each dimension's facts from its record, so the kinds other than linear are written as DIMENSIONs
    // even where the opened drawing's dimensionOf gives only the linear ones
    const fromRecords = new Proxy(session.doc, {
      get(target, prop) {
        if (prop === "dimensionOf") return facts;
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as VwxDocument;
    const flatRecords = new Proxy(session.doc, {
      get(target, prop) {
        if (prop === "dimensionOf") return undefined;
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as VwxDocument;
    const all = docIds.map((id) => facts(id)).filter((f): f is AnyDimensionFacts => f !== null);
    // the DWG's own DIMENSION points, in the drawing's units (the case name says them, as dimension63.check.ts reads them)
    const unit = c.endsWith(".cm") ? 10 : c.endsWith(".m") ? 1000 : c.endsWith(".inch") || c.endsWith(".feet_inch") ? 25.4 : 1;
    const dwgPath = `${dir}/${c}.visible-only.dwg`;
    const dwg = existsSync(dwgPath) ? parseDwg(new Uint8Array(readFileSync(dwgPath))) : null;
    const dwgDims = ((dwg as unknown as { dimensions?: { code: number; value: string }[][] } | null)?.dimensions ?? []).map((pairs) => {
      const pts = new Map<number, Pt>();
      for (const code of [10, 13, 14, 15]) {
        const x = pairs.find((p) => p.code === code);
        const y = pairs.find((p) => p.code === code + 10);
        if (x && y) pts.set(code, { x: Number(x.value) * unit, y: Number(y.value) * unit });
      }
      return { pts, type: Number(pairs.find((p) => p.code === 70)?.value ?? NaN) & 7 };
    });
    const near = (p: Pt, q: Pt | undefined): boolean => !!q && Math.hypot(p.x - q.x, p.y - q.y) <= 1e-6;
    for (const f of all) {
      // a case with no DWG of its own has no DWG points to compare with
      if (!dwg) continue;
      const kind = kindOf(f);
      const l = anyDimensionLayout(f, null);
      let ok = false;
      if (l.kind === "linear") {
        const d = dwgDims.find((dd) => near(l.b, dd.pts.get(13)) && near(l.a, dd.pts.get(14)));
        ok = !!d && near(l.line, d.pts.get(10));
      } else if (l.kind === "angular") {
        const d = dwgDims.find((dd) => dd.type === 5 && near(l.a, dd.pts.get(13)) && near(l.b, dd.pts.get(14)));
        ok = !!d && near(l.vertex, d.pts.get(15)) && near(l.arc, d.pts.get(10));
      } else if (l.kind === "radial") {
        const d = dwgDims.find((dd) => (dd.type === 3 || dd.type === 4) && near(l.a, dd.pts.get(10)) && near(l.b, dd.pts.get(15)));
        ok = !!d && d.type === (l.diameter ? 3 : 4);
      }
      const m = matched[kind];
      m[1]++;
      if (ok) m[0]++;
    }
    // what each DIMENSION should read as: its record's facts, with its text's place left to the exporter
    const rows: WantDim[] = all.map((f, i) => wantOf(`*D${i + 1}`, anyDimensionLayout(f, null), null));
    for (const version of DXF_VERSIONS) {
      const text = exportDxf(fromRecords, { version });
      const back = drawnOf(text);
      const flatBack = drawnOf(exportDxf(flatRecords, { version }));
      check(back.segments.length === flatBack.segments.length && sameSegments(back.segments, flatBack.segments),
        `rosetta ${c} ${version}: read back, the DIMENSIONs draw the flat export's ${flatBack.segments.length} segments`);
      const problems = dimensionsAsWanted(text, rows, version);
      check(problems.length === 0, `rosetta ${c} ${version}: its ${rows.length} DIMENSIONs read as their records give them${problems.length ? ` (${problems.slice(0, 3).join("; ")})` : ""}`);
      if (ezdxfPython && rdir) {
        const audit = ezdxfDimensionProblems(ezdxfPython, rdir, text, version, rows);
        check(audit.length === 0, `rosetta ${c} ${version}: ezdxf audits it and reads each DIMENSION as written${audit.length ? ` (${audit.slice(0, 3).join("; ")})` : ""}`);
      }
    }
  }
  if (rdir) rmSync(rdir, { recursive: true, force: true });
  check(matched.linear[1] > 0 && matched.linear[0] === matched.linear[1], `rosetta: each linear dimension's 13, 14 and 10 are the DWG's (${matched.linear[0]} of ${matched.linear[1]})`);
  check(matched.angular[1] > 0 && matched.angular[0] === matched.angular[1], `rosetta: each angular dimension's 13, 14, 15 and 10 are the DWG's three-point angular DIMENSION (${matched.angular[0]} of ${matched.angular[1]})`);
  check(matched.radial[1] > 0 && matched.radial[0] === matched.radial[1], `rosetta: each radius and diameter's 10 and 15 are the DWG's, with its kind (${matched.radial[0]} of ${matched.radial[1]})`);
}

// Named hatches and gradients. A hatch resource is written as its ground (a SOLID HATCH under its lines, unless the
// ground is white, which Vectorworks' own DWG leaves out) and one HATCH per line family, each with that family's pattern
// line in the drawing's coordinates. A gradient is one HATCH with a gradient from 2004 on. Read back: Rodeo's reader lays
// each pattern line as the canvas lays it (hatchLines.ts is the canvas's rule), so the strokes it draws are the canvas's
// segments to 1e-6. With EZDXF_PY, ezdxf reads the same pattern lines, the names, the ground and the gradient, and the
// ROSETTA_DIR case compares the lines with Vectorworks' DWG HATCH of the same rectangle. R12 has no HATCH.
const EZDXF_HATCH = `
import sys, json
from ezdxf import recover
doc, auditor = recover.readfile(sys.argv[1])
out = {"version": doc.dxfversion, "errors": len(auditor.errors), "hatches": []}
for e in doc.modelspace().query("HATCH"):
    d = e.dxf
    h = {"name": d.pattern_name, "solid": bool(d.solid_fill), "lines": [], "gradient": None}
    if e.has_pattern_fill:
        for pl in e.pattern.lines:
            h["lines"].append({"angle": pl.angle, "base": [pl.base_point.x, pl.base_point.y], "offset": [pl.offset.x, pl.offset.y], "dashes": list(pl.dash_length_items)})
    if e.has_gradient_data:
        g = e.gradient
        h["gradient"] = {"name": str(g.name), "color1": list(g.color1), "color2": list(g.color2), "rotation": float(g.rotation)}
    out["hatches"].append(h)
print(json.dumps(out))
`;

interface EzHatch {
  name: string;
  solid: boolean;
  lines: { angle: number; base: [number, number]; offset: [number, number]; dashes: number[] }[];
  gradient: { name: string; color1: number[]; color2: number[]; rotation: number } | null;
}

/** ezdxf's reading of a DXF's HATCHes (run with -I): its version, its audit errors and each HATCH's pattern lines and gradient. */
function ezdxfHatches(python: string, file: string): { version: string; errors: number; hatches: EzHatch[] } | null {
  const run = spawnSync(python, ["-I", "-c", EZDXF_HATCH, file], { encoding: "utf8" });
  if (run.status !== 0) return null;
  return JSON.parse(run.stdout) as { version: string; errors: number; hatches: EzHatch[] };
}

/** Two lists of segments are the same: each segment of `a` matches one of `b` at either end, to 1e-6. */
function sameStrokes(a: readonly (readonly [Pt, Pt])[], b: readonly (readonly [Pt, Pt])[]): boolean {
  if (a.length !== b.length) return false;
  const near = (p: Pt, q: Pt): boolean => Math.abs(p.x - q.x) <= 1e-6 && Math.abs(p.y - q.y) <= 1e-6;
  const used = new Array<boolean>(b.length).fill(false);
  for (const [p, q] of a) {
    const k = b.findIndex((s, i) => !used[i] && ((near(s[0], p) && near(s[1], q)) || (near(s[0], q) && near(s[1], p))));
    if (k < 0) return false;
    used[k] = true;
  }
  return true;
}

/** A hatch on one rectangle (0 0 30 20 by default) in a design layer of 1:`scale` (or the first layer), written at `version`. */
function hatchCase(
  build: (colour: (css: string) => number) => HatchFill,
  o: { version: DxfVersion; box?: [number, number, number, number]; map?: FillMapping; scale?: number },
): { text: string; report: Record<string, number>; hatch: HatchFill; rings: Pt[][] } {
  const s = openVwx(blankDrawing("mm"), "dxf-hatch.vwx");
  const colour = (css: string): number => s.addColors([css])[0];
  const hatch = build(colour);
  const index = s.createHatch("Check hatch", hatch, new Map());
  const layer = o.scale ? s.createLayer(`Scale ${o.scale}`, "design", o.scale) : s.doc.layers()[0].id;
  const [x0, y0, x1, y1] = o.box ?? [0, 0, 30, 20];
  const id = s.addObject(layer, { kind: "rect", x0, y0, x1, y1 }, undefined, { fillPattern: -index });
  if (o.map) s.setFillMapping(id, o.map);
  const report: Record<string, number> = {};
  const text = exportDxf(s.doc, { version: o.version, report });
  return { text, report, hatch, rings: [[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]] };
}

/** Two line families: a solid one in red and a dashed one in blue with its own offset (Vectorworks' Rosetta hatch), over `ground`. */
function twoFamilies(colour: (css: string) => number, ground: string, page = false): HatchFill {
  return {
    page,
    background: colour(ground),
    lines: [
      { base: { x: 0, y: 0 }, period: { x: 38.1, y: 57.15 }, offset: { x: 6.35, y: -19.05 }, dash: 1, color: colour("#ff0000"), weight: 1 },
      { base: { x: 0, y: 12.7 }, period: { x: -31.75, y: 76.2 }, offset: { x: 12.7, y: 3.175 }, dash: 0.4, color: colour("#0000ff"), weight: 2 },
    ],
  };
}

const ROSETTA_MAP: FillMapping = { origin: { x: 15, y: 10 }, u: { x: 1285, y: 10 }, v: { x: 15, y: 1280 }, shape: 1 };
const HATCH_VERSIONS = DXF_VERSIONS.filter((v) => v !== "r12");
for (const version of HATCH_VERSIONS) {
  // (1) a yellow ground: one SOLID under two HATCHes, one per family, each the canvas's lines and its own colour
  const c = hatchCase((colour) => twoFamilies(colour, "#ffff00"), { version });
  const d = parseDxf(c.text);
  const hs = d.entities.filter((e) => e.type === "HATCH");
  const want = hatchStrokes(c.hatch, undefined, c.rings, 1);
  check(hs.length === 3 && hs[0].shape.kind === "fill", `${version}: a yellow ground is a SOLID HATCH, then one HATCH per line family (${hs.length})`);
  check(want.length === 2, `${version}: the canvas lays two families in the rectangle (${want.map((w) => w.segments.length).join(", ")} segments)`);
  for (let i = 0; i < want.length; i++) {
    const got = hs[i + 1]?.shape;
    check(got?.kind === "strokes" && sameStrokes(want[i].segments, got.segments), `${version}: family ${i + 1} reads back as the canvas's ${want[i].segments.length} segments, to 1e-6`);
  }
  // (2) the same drawing with a white ground (Vectorworks' DWG writes none): two HATCHes and no SOLID
  const w = hatchCase((colour) => twoFamilies(colour, "#ffffff"), { version, map: ROSETTA_MAP });
  const wd = parseDxf(w.text).entities.filter((e) => e.type === "HATCH");
  check(wd.length === 2 && wd.every((e) => e.shape.kind === "strokes"), `${version}: a white ground writes no SOLID, only the two family HATCHes (${wd.length})`);
  const wantW = hatchStrokes(w.hatch, ROSETTA_MAP, w.rings, 1);
  check(wd.length === 2 && wantW.every((f, i) => wd[i].shape.kind === "strokes" && sameStrokes(f.segments, (wd[i].shape as { segments: readonly (readonly [Pt, Pt])[] }).segments)),
    `${version}: under the fill mapping (origin 15, 10) the families read back as the canvas's lines, to 1e-6`);
  // (3) a page hatch on a 1:50 layer: its lines are 50 times the hatch's own size, the object's pattern scale does not apply
  const p = hatchCase((colour) => twoFamilies(colour, "#ffffff", true), { version, scale: 50, box: [0, 0, 1500, 1000] });
  const pd = parseDxf(p.text).entities.filter((e) => e.type === "HATCH");
  const wantP = hatchStrokes(p.hatch, undefined, p.rings, 50);
  check(pd.length === 2 && wantP.length === 2 && wantP.every((f, i) => pd[i].shape.kind === "strokes" && sameStrokes(f.segments, (pd[i].shape as { segments: readonly (readonly [Pt, Pt])[] }).segments)),
    `${version}: a page hatch on 1:50 reads back as its lines at 50 times their size (${wantP.map((f) => f.segments.length).join(", ")} segments)`);
  // (4) a turned fill mapping, skewed so its u and v are not square to each other
  const turned: FillMapping = { origin: { x: 100, y: 100 }, u: { x: 170.71, y: 170.71 }, v: { x: 70, y: 180 }, shape: 1 };
  const t = hatchCase((colour) => twoFamilies(colour, "#ffffff"), { version, map: turned, box: [0, 0, 300, 300] });
  const td = parseDxf(t.text).entities.filter((e) => e.type === "HATCH");
  const wantT = hatchStrokes(t.hatch, turned, t.rings, 1);
  check(td.length === 2 && wantT.length === 2 && wantT.every((f, i) => td[i].shape.kind === "strokes" && sameStrokes(f.segments, (td[i].shape as { segments: readonly (readonly [Pt, Pt])[] }).segments)),
    `${version}: a turned, skewed fill mapping reads back as the canvas's lines, to 1e-6 (${wantT.map((f) => f.segments.length).join(", ")} segments)`);
  // (5) ezdxf reads the pattern lines as written: each family's angle, base, offset and dashes
  const ez = process.env.EZDXF_PY ? ezdxfHatchCheck(process.env.EZDXF_PY, version, c.text, c.hatch) : null;
  if (process.env.EZDXF_PY) check(ez === null || ez.length === 0, `${version}: ezdxf audits the hatch file and reads each family's pattern line as written${ez?.length ? ` (${ez.slice(0, 2).join("; ")})` : ""}`);
}

/**
 * The ezdxf checks of the two-family hatch case, one HATCH per family: the names, the pattern lines' angle, base,
 * offset and dashes, and the SOLID ground. Returns the problems found (none when all agree).
 */
function ezdxfHatchCheck(python: string, version: string, text: string, hatch: HatchFill): string[] {
  const rdir = mkdtempSync(join(tmpdir(), "rodeo-hatch-"));
  try {
    const file = join(rdir, `hatch-${version}.dxf`);
    writeFileSync(file, text);
    const read = ezdxfHatches(python, file);
    if (!read) return [`${version}: ezdxf could not read the file`];
    const problems: string[] = [];
    if (read.errors !== 0) problems.push(`${version}: ${read.errors} audit errors`);
    const ground = read.hatches.filter((h) => h.solid);
    const families = read.hatches.filter((h) => !h.solid);
    if (ground.length !== 1 || families.length !== 2) problems.push(`${version}: ezdxf finds ${ground.length} SOLID and ${families.length} pattern HATCHes`);
    const want = hatchFamilies(hatch, undefined, boxOf([[{ x: 0, y: 0 }, { x: 30, y: 20 }]])!, 1).map(patternLineOf);
    want.forEach((w, i) => {
      const got = families[i]?.lines[0];
      if (!got) return problems.push(`${version}: family ${i + 1} has no pattern line`);
      const same = Math.abs(got.angle - w.angle) <= 1e-6 && Math.abs(got.base[0] - w.base.x) <= 1e-6 && Math.abs(got.base[1] - w.base.y) <= 1e-6
        && Math.abs(got.offset[0] - w.offset.x) <= 1e-6 && Math.abs(got.offset[1] - w.offset.y) <= 1e-6
        && got.dashes.length === w.dashes.length && got.dashes.every((v, k) => Math.abs(v - w.dashes[k]) <= 1e-6);
      if (!same) problems.push(`${version}: family ${i + 1} reads ${JSON.stringify(got)}, wanted ${JSON.stringify(w)}`);
    });
    return problems;
  } finally {
    rmSync(rdir, { recursive: true, force: true });
  }
}

// (6) the gradients: radial (SPHERICAL, colour 1 the last stop, colour 2 the first, the middle stop left out) and linear
// (LINEAR from the origin to u), from 2004 on; before 2004 a gradient is outline only and R12 has no HATCH.
const GRADIENT_STOPS: GradientStop[] = [
  { at: 0, color: "#ffffff", opacity: 1, midpoint: 0.5 },
  { at: 0.3125, color: "#ffff00", opacity: 1, midpoint: 0.5 },
  { at: 1, color: "#000000", opacity: 1, midpoint: 1 },
];
function gradientCase(map: FillMapping | undefined, version: DxfVersion): { text: string; report: Record<string, number> } {
  const s = openVwx(blankDrawing("mm"), "dxf-gradient.vwx");
  const index = s.createGradient("Check gradient", GRADIENT_STOPS, new Map());
  const id = s.addObject(s.doc.layers()[0].id, { kind: "rect", x0: 0, y0: 0, x1: 400, y1: 200 }, undefined, { fillPattern: -index });
  if (map) s.setFillMapping(id, map);
  const report: Record<string, number> = {};
  return { text: exportDxf(s.doc, { version, report }), report };
}
const RADIAL_MAP: FillMapping = { origin: { x: 200, y: 100 }, u: { x: 400, y: 100 }, v: { x: 200, y: 300 }, shape: 2 };
const LINEAR_MAP: FillMapping = { origin: { x: 0, y: 0 }, u: { x: 400, y: 0 }, v: { x: 0, y: 200 }, shape: 1 };
for (const version of HATCH_VERSIONS.filter((v) => Number(v) >= 2004 || v === "2000")) {
  const radial = gradientCase(RADIAL_MAP, version);
  const linear = gradientCase(LINEAR_MAP, version);
  const from2004 = Number(version) >= 2004;
  if (from2004) {
    check(radial.report["gradient middle stops left out (DXF gradients have two colours)"] === 1, `${version}: a three-stop gradient leaves out its middle stop, counted once`);
    const parsed = parseDxf(radial.text).entities.filter((e) => e.type === "HATCH" && e.style.gradient);
    check(parsed.length === 1 && parsed[0].style.gradient?.name.toUpperCase() === "SPHERICAL", `${version}: a radial gradient reads back as SPHERICAL (${parsed.map((e) => e.style.gradient?.name).join(",")})`);
    const ez = process.env.EZDXF_PY ? ezdxfHatches(process.env.EZDXF_PY, writeGradientFile(radial.text, version)) : null;
    const g = ez?.hatches.find((h) => h.gradient)?.gradient;
    check(!process.env.EZDXF_PY || (g?.name.toUpperCase() === "SPHERICAL" && g.color1.join(",") === "0,0,0" && g.color2.join(",") === "255,255,255"),
      `${version}: ezdxf reads the radial gradient SPHERICAL, colour 1 black and colour 2 white (${g ? `${g.name} ${g.color1} ${g.color2}` : "no gradient"})`);
    const lin = parseDxf(linear.text).entities.filter((e) => e.type === "HATCH" && e.style.gradient);
    check(lin.length === 1 && lin[0].style.gradient?.name.toUpperCase() === "LINEAR", `${version}: a linear gradient reads back as LINEAR`);
  } else {
    check(!radial.text.includes("\n450\n"), `${version}: a gradient before 2004 is outline only (no 450 group)`);
    check(radial.report["gradient fill before 2004 (outline only)"] === 1, `${version}: a gradient before 2004 is counted as outline only`);
  }
}
{
  const r12 = hatchCase((colour) => twoFamilies(colour, "#ffff00"), { version: "r12" });
  check(!r12.text.includes("\nHATCH\n") && r12.report["named hatch (outline only: R12 has no HATCH)"] === 1, "r12: a named hatch is outline only, counted (R12 has no HATCH)");
}

/** A gradient's DXF written to a temporary file for ezdxf to read (the caller reads and removes nothing: the folder is the tmp one). */
function writeGradientFile(text: string, version: string): string {
  const file = join(mkdtempSync(join(tmpdir(), "rodeo-gradient-")), `gradient-${version}.dxf`);
  writeFileSync(file, text);
  return file;
}

// (7) Vectorworks' own DWG of resource.hatch.placed (ROSETTA_DIR): each family is the same set of lines in both files, on the
// same spacing and at the same angle, but not in the same place. The DWG anchors a family at its own base point with the
// HATCH's origin at the drawing's origin, so its lines lie on the lattice through (0, 0) + base. The canvas, and so the DXF,
// lays the same family from the fill mapping's origin (15, 10), so its lines lie on the lattice through that origin + base.
// Each segment's perpendicular position is checked against its own lattice, to 1e-6, and the offset between the two lattices
// is reported: that offset is the reason the two files' lines are not the same, and the DXF follows the canvas.
const rosettaHatch = process.env.ROSETTA_DIR ? `${process.env.ROSETTA_DIR}/files/resource.hatch.placed` : null;
if (rosettaHatch && existsSync(`${rosettaHatch}/resource.hatch.placed.dwg`)) {
  const dwg = parseDwg(new Uint8Array(readFileSync(`${rosettaHatch}/resource.hatch.placed.dwg`)));
  const dwgLines = dwg.entities.filter((e) => e.type === "HATCH" && e.shape.kind === "strokes").map((e) => (e.shape as { segments: readonly (readonly [Pt, Pt])[] }).segments);
  const session = openVwx(new Uint8Array(readFileSync(`${rosettaHatch}/resource.hatch.placed.v2023.vwx`)), "resource.hatch.placed.v2023.vwx");
  const rect = session.doc.layers().flatMap((l) => session.doc.objects(l.id)).find((o) => o.attrs && o.attrs.fillPattern < 0 && o.fillMap);
  const res = rect?.attrs ? session.doc.resources().find((r) => r.index === -rect.attrs!.fillPattern) : undefined;
  const hatchFill = res?.hatch;
  const dxf = parseDxf(exportDxf(session.doc, { version: "2010" })).entities.filter((e) => e.type === "HATCH" && e.shape.kind === "strokes");
  check(dwgLines.length === 2 && dxf.length === 2 && !!hatchFill && !!rect?.fillMap, `rosetta: Vectorworks' DWG and Rodeo's DXF each hold two line families (${dwgLines.length}, ${dxf.length})`);
  if (hatchFill && rect?.fillMap && rect.shape) {
    const box = boxOf([rect.shape.kind === "rect" || rect.shape.kind === "polygon" ? rect.shape.points : []])!;
    const families = hatchFamilies(hatchFill, rect.fillMap, box, 1);
    const origin = rect.fillMap.origin;
    const mod = (v: number, s: number): number => ((v % s) + s) % s;
    const onLattice = (p: Pt, n: Pt, anchor: number, s: number): boolean => {
      const r = mod(n.x * p.x + n.y * p.y - anchor, s);
      return r < 1e-6 || s - r < 1e-6;
    };
    for (let i = 0; i < Math.min(families.length, dwgLines.length, dxf.length); i++) {
      const fam = families[i];
      const n = { x: -fam.dir.y, y: fam.dir.x };
      const spacing = Math.abs(n.x * fam.offset.x + n.y * fam.offset.y);
      const baseH = hatchFill.lines[i].base;
      const anchorDwg = n.x * baseH.x + n.y * baseH.y;
      const anchorDxf = n.x * fam.base.x + n.y * fam.base.y;
      const dwgSegs = dwgLines[i];
      const dxfSegs = (dxf[i].shape as { segments: readonly (readonly [Pt, Pt])[] }).segments;
      const parallel = (p: Pt, q: Pt): boolean => Math.abs((q.x - p.x) * fam.dir.y - (q.y - p.y) * fam.dir.x) <= 1e-6 * Math.hypot(q.x - p.x, q.y - p.y);
      const dwgOn = dwgSegs.every(([p, q]) => parallel(p, q) && onLattice(p, n, anchorDwg, spacing) && onLattice(q, n, anchorDwg, spacing));
      const dxfOn = dxfSegs.every(([p, q]) => onLattice(p, n, anchorDxf, spacing) && onLattice(q, n, anchorDxf, spacing));
      check(dwgOn && dwgSegs.length > 0, `rosetta family ${i + 1}: the DWG's ${dwgSegs.length} segments run at the family's angle and lie on its lines through the drawing origin, spacing ${spacing.toFixed(4)}, to 1e-6`);
      check(dxfOn && dxfSegs.length > 0, `rosetta family ${i + 1}: Rodeo's ${dxfSegs.length} DXF segments lie on its lines through the fill origin (${origin.x}, ${origin.y}), to 1e-6`);
      const shift = mod(anchorDxf - anchorDwg, spacing);
      check(Math.min(shift, spacing - shift) > 1e-3, `rosetta family ${i + 1}: the two lattices differ by ${Math.min(shift, spacing - shift).toFixed(4)} across the lines (the fill origin's offset), so the lines are not the same`);
    }
  }
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
