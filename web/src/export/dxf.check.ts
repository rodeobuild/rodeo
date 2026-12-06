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
import type { VwxDocument } from "../core/types.ts";
import { parseDxf, type DxfDrawing } from "../import/dxf.ts";
import { DXF_DEFAULT, DXF_VERSIONS, type DxfVersion, exportDxf } from "./dxf.ts";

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

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
