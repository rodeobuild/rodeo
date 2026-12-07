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
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blankDrawing } from "../core/blank.ts";
import { openVwx } from "../core/index.ts";
import type { Pt, VwxDocument } from "../core/types.ts";
import { type DxfDrawing, type DxfShape, parseDxf } from "../import/dxf.ts";
import { DXF_DEFAULT, DXF_VERSIONS, type DxfVersion, exportDxf } from "./dxf.ts";
import { modelOf } from "./scene3d.ts";
import { placeMesh } from "../convert/place.ts";
import { parseObj } from "../import/mesh.ts";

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
  const longShort = modern && (version === "2000" || version === "2004") ? "ö".repeat(36) : "ö".repeat(200) + "y".repeat(55);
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
    // R12 keeps today's text: characters are written as they are, as UTF-8
    check(text.includes("Größe 5 m²"), "r12: text written as today, as UTF-8");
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
  placeMesh(s, level, parseObj(obj), { mm: 1000, yUp: false }, "mesh", false);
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

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
